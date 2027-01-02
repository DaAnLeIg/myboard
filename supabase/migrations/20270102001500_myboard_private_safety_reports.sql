create table myboard_private.safety_reports(
 room_id uuid not null, reporter_id uuid not null, reason text not null check (reason in ('content','conduct')),
 reported_at timestamptz not null default now(),primary key(room_id,reporter_id,reason)
);
alter table myboard_private.safety_reports enable row level security;
revoke all on myboard_private.safety_reports from public,anon,authenticated;
create function public.mb_safety_report(p_room uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); holder uuid;
begin
 select owner_id into holder from myboard_private.rooms where id=p_room;
 if actor is null or holder is null then raise exception 'Denied' using errcode='42501';end if;
 perform myboard_private.role_for(p_room,actor,holder);
 insert into myboard_private.safety_reports(room_id,reporter_id,reason) values (p_room,actor,p_reason)
 on conflict (room_id,reporter_id,reason) do update set reported_at=now();
end $$;
revoke all on function public.mb_safety_report(uuid,text) from public,anon,authenticated;
grant execute on function public.mb_safety_report(uuid,text) to authenticated;
