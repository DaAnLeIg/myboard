-- Staged authorization backend for NEW collaboration rooms.
-- Deliberately separate from legacy drawings/canvas_documents/storage:
-- legacy ownership is not known and existing documents must not be assigned
-- to a guessed owner. Do not apply to production until cutover is tested.
begin;
create schema if not exists myboard_private;
revoke all on schema myboard_private from public, anon, authenticated;
create table myboard_private.rooms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  created_at timestamptz not null default now()
);
create table myboard_private.invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references myboard_private.rooms(id),
  token_hash bytea not null unique,
  role text not null check (role in ('viewer','editor')),
  guest_id uuid,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique(room_id,guest_id)
);
create table myboard_private.objects (
  room_id uuid not null references myboard_private.rooms(id),
  object_id uuid not null,
  layer text not null check(layer in ('img','text','draw')),
  payload jsonb,
  revision bigint not null check (revision>0),
  deleted boolean not null default false,
  updated_by uuid not null,
  primary key(room_id,object_id)
);
alter table myboard_private.rooms enable row level security;
alter table myboard_private.invites enable row level security;
alter table myboard_private.objects enable row level security;
revoke all on all tables in schema myboard_private from public, anon, authenticated;

-- Each RPC validates identity and authorization on the server. All room
-- operations serialize against the room row, including revocation.
create function myboard_private.require_actor() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null then raise exception 'Sign-in session required' using errcode='42501'; end if;
  return actor;
end $$;

create function myboard_private.lock_room(p_room uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare owner uuid;
begin
  select r.owner_id into owner from myboard_private.rooms r where r.id=p_room for update;
  if owner is null then raise exception 'Room access denied' using errcode='42501'; end if;
  return owner;
end $$;

create function myboard_private.role_for(p_room uuid, p_actor uuid, p_owner uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare result text;
begin
  if p_actor=p_owner then return 'owner'; end if;
  select i.role into result from myboard_private.invites i
    where i.room_id=p_room and i.guest_id=p_actor and i.revoked_at is null;
  if result is null then raise exception 'Room access denied' using errcode='42501'; end if;
  return result;
end $$;

create function myboard_private.create_room() returns uuid
language plpgsql security definer set search_path = '' as $$
declare result uuid; actor uuid := myboard_private.require_actor();
begin
  insert into myboard_private.rooms(owner_id) values(actor) returning id into result;
  return result;
end $$;

create function myboard_private.make_invite(p_room uuid,p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := myboard_private.require_actor(); owner uuid; secret text; invite uuid;
begin
  owner := myboard_private.lock_room(p_room);
  if actor<>owner then raise exception 'Owner required' using errcode='42501'; end if;
  if p_role is null or p_role not in ('viewer','editor') then raise exception 'Invalid role' using errcode='22023'; end if;
  if (select count(*) from myboard_private.invites i where i.room_id=p_room and i.revoked_at is null)>=19 then
    raise exception 'Room invitation limit reached' using errcode='22023';
  end if;
  secret := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into myboard_private.invites(room_id,token_hash,role)
    values(p_room,sha256(convert_to(secret,'UTF8')),p_role) returning id into invite;
  return jsonb_build_object('inviteId',invite,'token',secret);
end $$;

create function myboard_private.join_room(p_room uuid,p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare actor uuid := myboard_private.require_actor(); owner uuid; invitation myboard_private.invites%rowtype;
begin
  owner := myboard_private.lock_room(p_room);
  if actor=owner then return 'owner'; end if;
  if p_token is null or length(p_token)<>64 then raise exception 'Invitation denied' using errcode='42501'; end if;
  select * into invitation from myboard_private.invites i
    where i.room_id=p_room and i.token_hash=sha256(convert_to(p_token,'UTF8')) and i.revoked_at is null;
  if not found or (invitation.guest_id is not null and invitation.guest_id<>actor) then
    raise exception 'Invitation denied' using errcode='42501';
  end if;
  -- A revoked identity cannot re-enter with another outstanding invitation.
  if exists(select 1 from myboard_private.invites i where i.room_id=p_room and i.guest_id=actor and i.revoked_at is not null) then
    raise exception 'Room access denied' using errcode='42501';
  end if;
  if invitation.guest_id is null then
    update myboard_private.invites set guest_id=actor where id=invitation.id;
  end if;
  return invitation.role;
end $$;

create function myboard_private.manage_invite(p_room uuid,p_invite uuid,p_action text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare actor uuid := myboard_private.require_actor(); owner uuid;
begin
  owner := myboard_private.lock_room(p_room);
  if actor<>owner then raise exception 'Owner required' using errcode='42501'; end if;
  if p_action='revoke' then
    update myboard_private.invites set revoked_at=now() where id=p_invite and room_id=p_room and revoked_at is null;
  elsif p_action in ('viewer','editor') then
    update myboard_private.invites set role=p_action where id=p_invite and room_id=p_room and revoked_at is null;
  else raise exception 'Invalid invitation action' using errcode='22023';
  end if;
  return found;
end $$;

create function myboard_private.list_invites(p_room uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := myboard_private.require_actor(); owner uuid;
begin
  owner := myboard_private.lock_room(p_room);
  if actor<>owner then raise exception 'Owner required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('inviteId',i.id,'role',i.role,'joined',i.guest_id is not null,'revokedAt',i.revoked_at,'createdAt',i.created_at) order by i.created_at)
      from myboard_private.invites i where i.room_id=p_room),'[]'::jsonb);
end $$;

create function myboard_private.read_room(p_room uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := myboard_private.require_actor(); owner uuid; role text;
begin
  owner := myboard_private.lock_room(p_room);
  role := myboard_private.role_for(p_room,actor,owner);
  return jsonb_build_object('role',role,'objects',coalesce(
    (select jsonb_agg(jsonb_build_object('id',o.object_id,'layer',o.layer,'payload',o.payload,'revision',o.revision,'deleted',o.deleted) order by o.object_id)
       from myboard_private.objects o where o.room_id=p_room),'[]'::jsonb));
end $$;

create function myboard_private.write_object(p_room uuid,p_id uuid,p_layer text,p_payload jsonb,p_base bigint,p_delete boolean default false) returns bigint
language plpgsql security definer set search_path = '' as $$
declare actor uuid := myboard_private.require_actor(); owner uuid; role text; old_revision bigint; old_layer text; next_revision bigint;
begin
  owner := myboard_private.lock_room(p_room);
  role := myboard_private.role_for(p_room,actor,owner);
  if role='viewer' then raise exception 'Read-only access' using errcode='42501'; end if;
  if p_id is null or p_layer is null or p_layer not in ('img','text','draw') or p_base is null or p_base<0 or p_delete is null then
    raise exception 'Invalid object' using errcode='22023';
  end if;
  if not p_delete and (p_payload is null or jsonb_typeof(p_payload)<>'object' or pg_column_size(p_payload)>1048576) then
    raise exception 'Invalid object payload' using errcode='22023';
  end if;
  select o.revision,o.layer into old_revision,old_layer from myboard_private.objects o where o.room_id=p_room and o.object_id=p_id;
  if old_layer is not null and old_layer<>p_layer then raise exception 'Object layer is immutable' using errcode='22023'; end if;
  if p_base>coalesce(old_revision,0) or (p_base<>coalesce(old_revision,0) and role<>'owner') then
    raise exception 'Object revision conflict' using errcode='40001';
  end if;
  next_revision := coalesce(old_revision,0)+1;
  insert into myboard_private.objects(room_id,object_id,layer,payload,revision,deleted,updated_by)
    values(p_room,p_id,p_layer,case when p_delete then null else p_payload end,next_revision,p_delete,actor)
    on conflict(room_id,object_id) do update set payload=excluded.payload, revision=excluded.revision, deleted=excluded.deleted, updated_by=excluded.updated_by;
  return next_revision;
end $$;

-- Only the explicitly granted entry points are callable. Private schema must
-- remain outside PostgREST exposed schemas; no table access is granted.
revoke all on all functions in schema myboard_private from public, anon, authenticated;
grant usage on schema myboard_private to authenticated;
grant execute on function myboard_private.create_room(),myboard_private.make_invite(uuid,text),myboard_private.join_room(uuid,text),
  myboard_private.manage_invite(uuid,uuid,text),myboard_private.list_invites(uuid),myboard_private.read_room(uuid),
  myboard_private.write_object(uuid,uuid,text,jsonb,bigint,boolean) to authenticated;

create function public.mb_create_room() returns uuid language sql security invoker set search_path='' as $$select myboard_private.create_room()$$;
create function public.mb_make_invite(p_room uuid,p_role text) returns jsonb language sql security invoker set search_path='' as $$select myboard_private.make_invite(p_room,p_role)$$;
create function public.mb_join_room(p_room uuid,p_token text) returns text language sql security invoker set search_path='' as $$select myboard_private.join_room(p_room,p_token)$$;
create function public.mb_manage_invite(p_room uuid,p_invite uuid,p_action text) returns boolean language sql security invoker set search_path='' as $$select myboard_private.manage_invite(p_room,p_invite,p_action)$$;
create function public.mb_list_invites(p_room uuid) returns jsonb language sql security invoker set search_path='' as $$select myboard_private.list_invites(p_room)$$;
create function public.mb_read_room(p_room uuid) returns jsonb language sql security invoker set search_path='' as $$select myboard_private.read_room(p_room)$$;
create function public.mb_write_object(p_room uuid,p_id uuid,p_layer text,p_payload jsonb,p_base bigint,p_delete boolean default false) returns bigint language sql security invoker set search_path='' as $$select myboard_private.write_object(p_room,p_id,p_layer,p_payload,p_base,p_delete)$$;
revoke all on function public.mb_create_room(),public.mb_make_invite(uuid,text),public.mb_join_room(uuid,text),
  public.mb_manage_invite(uuid,uuid,text),public.mb_list_invites(uuid),public.mb_read_room(uuid),
  public.mb_write_object(uuid,uuid,text,jsonb,bigint,boolean) from public, anon, authenticated;
grant execute on function public.mb_create_room(),public.mb_make_invite(uuid,text),public.mb_join_room(uuid,text),
  public.mb_manage_invite(uuid,uuid,text),public.mb_list_invites(uuid),public.mb_read_room(uuid),
  public.mb_write_object(uuid,uuid,text,jsonb,bigint,boolean) to authenticated;
commit;
