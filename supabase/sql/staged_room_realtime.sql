-- Additive private Realtime authorization for secure-room topics.
-- Never publish board objects via Realtime: authoritative content uses room RPCs.
begin;
create function myboard_private.realtime_allowed(p_topic text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); room uuid;
begin
 if actor is null or p_topic is null or p_topic !~ '^myboard-secure:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
 room:=split_part(p_topic,':',2)::uuid;
 return exists(select 1 from myboard_private.rooms r where r.id=room and r.owner_id=actor)
  or exists(select 1 from myboard_private.invites i where i.room_id=room and i.guest_id=actor and i.revoked_at is null);
end $$;
revoke all on function myboard_private.realtime_allowed(text) from public,anon,authenticated;
grant execute on function myboard_private.realtime_allowed(text) to anon,authenticated;
create policy mb_secure_realtime_read_guard on realtime.messages as restrictive for select to public
using(case when (select realtime.topic()) like 'myboard-secure:%' then myboard_private.realtime_allowed((select realtime.topic())) else true end);
create policy mb_secure_realtime_write_guard on realtime.messages as restrictive for insert to public
with check(case when (select realtime.topic()) like 'myboard-secure:%' then myboard_private.realtime_allowed((select realtime.topic())) else true end);
create policy mb_secure_realtime_read on realtime.messages for select to authenticated
using(extension in ('broadcast','presence') and myboard_private.realtime_allowed((select realtime.topic())));
create policy mb_secure_realtime_write on realtime.messages for insert to authenticated
with check(extension in ('broadcast','presence') and myboard_private.realtime_allowed((select realtime.topic())));
commit;
