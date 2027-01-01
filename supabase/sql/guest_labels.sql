-- Room-local labels. No access checks or tokens change.
set local lock_timeout='3s';
alter table myboard_private.invites
 add column ask_name boolean not null default false,
 add column guest_number integer check(guest_number>0),
 add column guest_name text check(char_length(guest_name) between 1 and 32),
 add constraint guest_label_exclusive check(guest_number is null or guest_name is null),
 add constraint room_guest_number unique(room_id,guest_number);

-- Existing rooms have no historical join timestamps. Seed active guests only.
with existing as (
 select id,row_number() over(partition by room_id order by created_at,id) as n
 from myboard_private.invites where guest_id is not null and revoked_at is null
)
update myboard_private.invites i set guest_number=e.n from existing e where i.id=e.id;

create function myboard_private.guest_label(p_room uuid,p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=myboard_private.require_actor(); item myboard_private.invites%rowtype;
begin
 perform myboard_private.lock_room(p_room);
 select * into item from myboard_private.invites where room_id=p_room and guest_id=actor and revoked_at is null;
 if not found then raise exception 'Guest access required' using errcode='42501'; end if;
 if item.guest_number is null and item.guest_name is null and (p_name is not null or not item.ask_name) then
   item.guest_name:=nullif(left(btrim(regexp_replace(coalesce(p_name,''),U&'[[:cntrl:]\202A-\202E\2066-\2069]','','g')),32),'');
   if item.guest_name is null then
     select coalesce(max(i.guest_number),0)+1 into item.guest_number from myboard_private.invites i where i.room_id=p_room;
   end if;
   update myboard_private.invites set guest_number=item.guest_number,guest_name=item.guest_name where id=item.id;
 end if;
 return jsonb_build_object('guestNumber',item.guest_number,'guestName',item.guest_name);
end $$;
create function public.mb_guest_label(p_room uuid,p_name text) returns jsonb
language sql security invoker set search_path='' as $$select myboard_private.guest_label(p_room,p_name)$$;
revoke all on function public.mb_guest_label(uuid,text),myboard_private.guest_label(uuid,text) from public,anon;
grant execute on function public.mb_guest_label(uuid,text),myboard_private.guest_label(uuid,text) to authenticated;

create or replace function myboard_private.list_invites(p_room uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=myboard_private.require_actor(); owner uuid;
begin
 owner:=myboard_private.lock_room(p_room);
 if actor<>owner then raise exception 'Owner required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('inviteId',i.id,'role',i.role,
 'joined',i.guest_id is not null,'revokedAt',i.revoked_at,'createdAt',i.created_at,
 'guestNumber',i.guest_number,'guestName',i.guest_name) order by i.created_at)
 from myboard_private.invites i where i.room_id=p_room),'[]'::jsonb);
end $$;

-- Preserve the existing invitation format, including on Android.
create function myboard_private.make_named_invite(p_room uuid,p_role text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=myboard_private.make_invite(p_room,p_role);
 update myboard_private.invites set ask_name=true where id=(result->>'inviteId')::uuid and room_id=p_room;
 return result;
end $$;
create function public.mb_make_named_invite(p_room uuid,p_role text) returns jsonb
language sql security invoker set search_path='' as $$select myboard_private.make_named_invite(p_room,p_role)$$;
revoke all on function public.mb_make_named_invite(uuid,text),myboard_private.make_named_invite(uuid,text) from public,anon;
grant execute on function public.mb_make_named_invite(uuid,text),myboard_private.make_named_invite(uuid,text) to authenticated;
