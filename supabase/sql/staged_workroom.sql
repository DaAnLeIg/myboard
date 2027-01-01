-- Private room file proposals, copy authorization and presence heartbeats.
-- Apply after room authorization. No legacy tables or data modified.
begin;
alter table myboard_private.rooms add column allow_guest_copy boolean not null default false;
create table myboard_private.proposals (
 id uuid primary key default gen_random_uuid(), room_id uuid not null references myboard_private.rooms(id),
 actor uuid not null, name text not null, project jsonb not null, created_at timestamptz not null default now()
);
create table myboard_private.session_presence (
 room_id uuid not null references myboard_private.rooms(id), actor uuid not null, seen_at timestamptz not null,
 primary key(room_id,actor)
);
alter table myboard_private.proposals enable row level security;
alter table myboard_private.session_presence enable row level security;
revoke all on myboard_private.proposals,myboard_private.session_presence from public,anon,authenticated;
create function myboard_private.workroom(p_room uuid,p_action text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=myboard_private.require_actor(); owner uuid; role text; proposal myboard_private.proposals%rowtype;
 item jsonb; layer text; source_count integer; item_id uuid; copy_allowed boolean;
begin
 owner:=myboard_private.lock_room(p_room);
 role:=myboard_private.role_for(p_room,v_actor,owner);
 select r.allow_guest_copy into copy_allowed from myboard_private.rooms r where r.id=p_room;
 if p_action='pulse' then
  insert into myboard_private.session_presence(room_id,actor,seen_at) values(p_room,v_actor,clock_timestamp())
   on conflict(room_id,actor) do update set seen_at=excluded.seen_at;
  return jsonb_build_object('copyAllowed',role='owner' or copy_allowed,
   'ownerOnline',exists(select 1 from myboard_private.session_presence s where s.room_id=p_room and s.actor=owner and s.seen_at>clock_timestamp()-interval '25 seconds'),
   'guestCount',(select count(*) from myboard_private.session_presence s join myboard_private.invites i on i.room_id=s.room_id and i.guest_id=s.actor and i.revoked_at is null where s.room_id=p_room and s.seen_at>clock_timestamp()-interval '25 seconds'));
 elsif p_action='copy_permission' then
  return to_jsonb(role='owner' or copy_allowed);
 elsif p_action='set_copy' then
  if role<>'owner' then raise exception 'Owner required' using errcode='42501'; end if;
  if jsonb_typeof(p_data->'allowed') is distinct from 'boolean' then raise exception 'Invalid setting' using errcode='22023'; end if;
  update myboard_private.rooms set allow_guest_copy=(p_data->>'allowed')::boolean where id=p_room;
  return p_data->'allowed';
 elsif p_action='copy_setting' then
  if role<>'owner' then raise exception 'Owner required' using errcode='42501'; end if;
  return to_jsonb(copy_allowed);
 elsif p_action='submit' then
  if jsonb_typeof(p_data->'project') is distinct from 'object' or octet_length((p_data->'project')::text)>5242880
   or p_data->'project'->>'format' is distinct from 'myboard' or p_data->'project'->>'version' is distinct from '1'
   or jsonb_typeof(p_data->'project'->'snapshot'->'imgLayer'->'objects') is distinct from 'array'
   or jsonb_typeof(p_data->'project'->'snapshot'->'textLayer'->'objects') is distinct from 'array'
   or jsonb_typeof(p_data->'project'->'snapshot'->'drawLayer'->'objects') is distinct from 'array'
   then raise exception 'Invalid project' using errcode='22023'; end if;
  source_count:=jsonb_array_length(p_data->'project'->'snapshot'->'imgLayer'->'objects')+jsonb_array_length(p_data->'project'->'snapshot'->'textLayer'->'objects')+jsonb_array_length(p_data->'project'->'snapshot'->'drawLayer'->'objects');
  if source_count<1 or source_count>1000 or (select count(*) from myboard_private.proposals p where p.room_id=p_room)>=5 then
   raise exception 'Proposal limit reached' using errcode='22023'; end if;
  insert into myboard_private.proposals(room_id,actor,name,project) values(p_room,v_actor,left(coalesce(nullif(p_data->'project'->>'name',''),'MyBoard'),120),p_data->'project') returning * into proposal;
  return to_jsonb(proposal.id);
 elsif p_action='list' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'createdAt',p.created_at,'mine',p.actor=v_actor) order by p.created_at) from myboard_private.proposals p where p.room_id=p_room),'[]'::jsonb);
 elsif p_action in ('view','discard','accept') then
  select * into proposal from myboard_private.proposals p where p.room_id=p_room and p.id=(p_data->>'id')::uuid;
  if not found then raise exception 'Proposal unavailable' using errcode='42501'; end if;
  if p_action='view' then return proposal.project; end if;
  if p_action='discard' then
   if role<>'owner' and proposal.actor<>v_actor then raise exception 'Owner or author required' using errcode='42501'; end if;
   delete from myboard_private.proposals where id=proposal.id;
   return 'true'::jsonb;
  end if;
  if role<>'owner' then raise exception 'Owner required' using errcode='42501'; end if;
  if jsonb_typeof(p_data->'objects') is distinct from 'array' or octet_length((p_data->'objects')::text)>5242880 then raise exception 'Invalid merge' using errcode='22023'; end if;
  for layer in select unnest(array['img','text','draw']) loop
   source_count:=jsonb_array_length(proposal.project->'snapshot'->(layer||'Layer')->'objects');
   if source_count<>(select count(*) from jsonb_array_elements(p_data->'objects') x where x->>'layer'=layer) then raise exception 'Incomplete merge' using errcode='22023'; end if;
  end loop;
  for item in select value from jsonb_array_elements(p_data->'objects') loop
   item_id:=(item->>'id')::uuid;
   if item_id is null or exists(select 1 from myboard_private.objects o where o.room_id=p_room and o.object_id=item_id) then raise exception 'Object already exists' using errcode='22023'; end if;
   if item->>'layer'='img' and (item->'payload'->>'mbStoragePath' is null or left(item->'payload'->>'mbStoragePath',37)<>p_room::text||'/') then raise exception 'Invalid room image' using errcode='22023'; end if;
   perform myboard_private.write_object(p_room,item_id,item->>'layer',item->'payload',0,false);
  end loop;
  delete from myboard_private.proposals where id=proposal.id;
  return 'true'::jsonb;
 end if;
 raise exception 'Unknown action' using errcode='22023';
end $$;
revoke all on function myboard_private.workroom(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function myboard_private.workroom(uuid,text,jsonb) to authenticated;
create function public.mb_workroom(p_room uuid,p_action text,p_data jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select myboard_private.workroom(p_room,p_action,p_data)$$;
revoke all on function public.mb_workroom(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.mb_workroom(uuid,text,jsonb) to authenticated;
commit;
