-- Staging only; apply AFTER staged_room_authorization.sql to an isolated backend.
-- No changes to the legacy public images bucket or its data.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('myboard-room-media','myboard-room-media',false,10485760,array['image/png','image/jpeg','image/webp','image/gif']);
-- Fail closed on malformed paths; membership is looked up for every Storage operation.
create function myboard_private.media_allowed(p_name text,p_write boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); room uuid; owner uuid;
begin
 if actor is null or p_name is null or p_write is null or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|gif)$' then return false; end if;
 room:=split_part(p_name,'/',1)::uuid;
 select r.owner_id into owner from myboard_private.rooms r where r.id=room;
 if owner is null then return false; end if;
 if owner=actor then return true; end if;
 return exists(select 1 from myboard_private.invites i where i.room_id=room and i.guest_id=actor and i.revoked_at is null and (not p_write or i.role='editor'));
end $$;
revoke all on function myboard_private.media_allowed(text,boolean) from public,anon,authenticated;
-- Anonymous needs schema/function access for restrictive policies, but no tables or other functions.
grant usage on schema myboard_private to anon;
grant execute on function myboard_private.media_allowed(text,boolean) to anon,authenticated;
-- RESTRICTIVE policies prevent old broad permissive policies from opening this bucket.
-- The CASE expression leaves all existing buckets unaffected.
create policy mb_media_read_guard on storage.objects as restrictive for select to public
 using(case when bucket_id='myboard-room-media' then myboard_private.media_allowed(name,false) else true end);
create policy mb_media_insert_guard on storage.objects as restrictive for insert to public
 with check(case when bucket_id='myboard-room-media' then myboard_private.media_allowed(name,true) else true end);
-- Object names are immutable. Do not permit physical deletes before garbage collection is designed.
create policy mb_media_update_guard on storage.objects as restrictive for update to public
 using(bucket_id<>'myboard-room-media') with check(bucket_id<>'myboard-room-media');
create policy mb_media_delete_guard on storage.objects as restrictive for delete to public
 using(bucket_id<>'myboard-room-media');
create policy mb_media_read on storage.objects for select to authenticated
 using(bucket_id='myboard-room-media' and myboard_private.media_allowed(name,false));
create policy mb_media_insert on storage.objects for insert to authenticated
 with check(bucket_id='myboard-room-media' and myboard_private.media_allowed(name,true));
commit;
