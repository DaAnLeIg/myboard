-- Run only against a fresh disposable PostgreSQL database, never production.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;

\ir ../sql/staged_room_authorization.sql

set role anon;
do $$begin
  begin perform public.mb_create_room(); raise exception 'anonymous caller unexpectedly admitted';
  exception when insufficient_privilege then null; end;
end$$;
reset role;
set role authenticated;

do $$
declare
  owner_id constant uuid := '00000000-0000-4000-8000-000000000001';
  editor_id constant uuid := '00000000-0000-4000-8000-000000000002';
  viewer_id constant uuid := '00000000-0000-4000-8000-000000000003';
  outsider_id constant uuid := '00000000-0000-4000-8000-000000000004';
  obj constant uuid := '00000000-0000-4000-8000-000000000010';
  other_obj constant uuid := '00000000-0000-4000-8000-000000000011';
  room uuid; other_room uuid; e jsonb; v jsonb; state jsonb;
begin
  -- No JWT identity, even with the authenticated role, must be denied.
  perform set_config('request.jwt.claim.sub','',true);
  begin perform public.mb_create_room(); raise exception 'Missing actor accepted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  room := public.mb_create_room();
  other_room := public.mb_create_room();
  e := public.mb_make_invite(room,'editor');
  v := public.mb_make_invite(room,'viewer');
  if (public.mb_read_room(room)->>'role') <> 'owner' then raise exception 'Owner role missing'; end if;
  if public.mb_write_object(room,obj,'draw','{"content":"initial"}',0) <> 1 then raise exception 'Initial revision'; end if;
  if jsonb_array_length(public.mb_list_invites(room)) <> 2 then raise exception 'Wrong invitations'; end if;
  if public.mb_list_invites(room)::text like '%'||(e->>'token')||'%' then raise exception 'Token leaked'; end if;

  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  begin perform public.mb_read_room(room); raise exception 'Uninvited read';
  exception when insufficient_privilege then null; end;
  begin perform public.mb_join_room(room,repeat('0',64)); raise exception 'Invalid invite accepted';
  exception when insufficient_privilege then null; end;
  begin perform public.mb_join_room(other_room,e->>'token'); raise exception 'Cross-room invite accepted';
  exception when insufficient_privilege then null; end;
  begin perform * from myboard_private.invites; raise exception 'Direct token table read';
  exception when insufficient_privilege then null; end;
  begin perform myboard_private.role_for(room,owner_id,owner_id); raise exception 'Internal authorization callable';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  if public.mb_join_room(room,e->>'token') <> 'editor' then raise exception 'Editor admission failed'; end if;
  if public.mb_write_object(room,obj,'draw','{"content":"editor"}',1) <> 2 then raise exception 'Editor write failed'; end if;
  if public.mb_write_object(room,other_obj,'text','{"content":"independent"}',0) <> 1 then raise exception 'Independent write failed'; end if;
  begin perform public.mb_make_invite(room,'editor'); raise exception 'Guest invited others';
  exception when insufficient_privilege then null; end;
  begin perform public.mb_manage_invite(room,(v->>'inviteId')::uuid,'revoke'); raise exception 'Guest revoked another';
  exception when insufficient_privilege then null; end;
  begin perform public.mb_list_invites(room); raise exception 'Guest listed invites';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',viewer_id::text,true);
  begin perform public.mb_join_room(room,e->>'token'); raise exception 'Claimed invite reused';
  exception when insufficient_privilege then null; end;
  if public.mb_join_room(room,v->>'token') <> 'viewer' then raise exception 'Viewer admission failed'; end if;
  if jsonb_array_length(public.mb_read_room(room)->'objects') <> 2 then raise exception 'Viewer cannot read'; end if;
  begin perform public.mb_write_object(room,obj,'draw','{"content":"bad"}',2); raise exception 'Viewer wrote';
  exception when insufficient_privilege then null; end;
  begin perform public.mb_write_object(room,obj,'draw',null,2,true); raise exception 'Viewer deleted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  -- Both edits started at revision 1; owner wins even when arriving second.
  if public.mb_write_object(room,obj,'draw','{"content":"owner"}',1) <> 3 then raise exception 'Owner priority failed'; end if;
  state := public.mb_read_room(room);
  if not (state->'objects' @> '[{"payload":{"content":"owner"},"revision":3},{"payload":{"content":"independent"}}]') then
    raise exception 'Conflict handling lost unrelated object'; end if;

  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  begin perform public.mb_write_object(room,obj,'draw','{"content":"stale editor"}',2); raise exception 'Stale editor overwrote owner';
  exception when serialization_failure then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if not public.mb_manage_invite(room,(e->>'inviteId')::uuid,'viewer') then raise exception 'Role change failed'; end if;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  if public.mb_read_room(room)->>'role' <> 'viewer' then raise exception 'Role change not effective'; end if;
  begin perform public.mb_write_object(room,obj,'draw','{"content":"after downgrade"}',3); raise exception 'Downgraded guest wrote';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if not public.mb_manage_invite(room,(e->>'inviteId')::uuid,'revoke') then raise exception 'Revocation failed'; end if;
  perform set_config('request.jwt.claim.sub',editor_id::text,true);
  -- No new login/session/token refresh: access must already be revoked.
  begin perform public.mb_read_room(room); raise exception 'Revoked guest read';
  exception when insufficient_privilege then null; end;
  begin perform public.mb_write_object(room,obj,'draw','{"content":"after revocation"}',3); raise exception 'Revoked guest wrote';
  exception when insufficient_privilege then null; end;
  begin perform public.mb_join_room(room,e->>'token'); raise exception 'Revoked link reused';
  exception when insufficient_privilege then null; end;
  raise notice 'Room authorization checks passed';
end$$;
reset role;
