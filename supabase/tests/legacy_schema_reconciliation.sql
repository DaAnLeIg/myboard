-- Disposable PostgreSQL only. Mirrors the observed legacy schema, including
-- the permissive policies that must be removed. No live user data is used.
\set ON_ERROR_STOP on
do $$begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end$$;
create table public.drawings (
  id uuid primary key default gen_random_uuid(),created_at timestamptz default now(),
  name text,content jsonb,preview_url text,room_id text
);
create table public.canvas_documents (
  id text primary key,img_layer jsonb,text_layer jsonb,draw_layer jsonb,
  canvas_height integer,updated_at timestamptz
);
insert into public.drawings(id,name,content,room_id,created_at) values
 ('00000000-0000-4000-8000-000000000100','Legacy A','{"keep":true}','draft:legacy',now()-interval '365 days'),
 ('00000000-0000-4000-8000-000000000101','Legacy B','{"keep":true}','legacy',now());
insert into public.canvas_documents(id,img_layer) values('legacy','{"objects":[]}');
alter table public.drawings enable row level security;
alter table public.canvas_documents enable row level security;
grant all on public.drawings,public.canvas_documents to anon,authenticated;
create policy "Universal access" on public.drawings for all using(true) with check(true);
create policy drawings_select_all on public.drawings for select using(true);
create policy canvas_documents_select_all on public.canvas_documents for select using(true);
\ir ../sql/staged_legacy_schema_reconciliation.sql
do $$begin
  if (select count(*) from public.drawings where owner_token is null and content='{"keep":true}'::jsonb)<>2 then
    raise exception 'Legacy drawings altered or assigned to unknown owner';
  end if;
  if (select count(*) from public.canvas_documents)<>1 then raise exception 'Legacy canvas data lost'; end if;
  if public.cleanup_expired_drafts(now())<>0 then raise exception 'Cleanup not disabled'; end if;
end$$;

set role anon;
do $$
declare a constant text := '00000000-0000-4000-8000-000000000001';
  b constant text := '00000000-0000-4000-8000-000000000002';
  d constant uuid := '00000000-0000-4000-8000-000000000200';
  obj constant text := '00000000-0000-4000-8000-000000000300';
  legacy constant uuid := '00000000-0000-4000-8000-000000000100';
  n integer;
begin
  perform set_config('request.headers','{}',true);
  if exists(select 1 from public.drawings) then raise exception 'Unauthenticated legacy data visible'; end if;
  begin insert into public.drawings(name,owner_token) values('bad','');
    raise exception 'Empty owner credential accepted'; exception when insufficient_privilege then null; end;
  perform set_config('request.headers','{"x-owner-token":"server-owner-token"}',true);
  begin insert into public.drawings(name,owner_token) values('bad','server-owner-token');
    raise exception 'Fixed SSR token accepted'; exception when insufficient_privilege then null; end;

  perform set_config('request.headers',jsonb_build_object('x-owner-token',a)::text,true);
  insert into public.drawings(id,name,owner_token,content,room_id) values(d,'Owned',a,'{}','new-room');
  if (select count(*) from public.drawings)<>1 then raise exception 'Owner cannot read or sees legacy rows'; end if;
  insert into public.canvas_objects(id,drawing_id,object_id,layer,payload) values(d::text||':'||obj,d,obj,'draw','{"type":"Path"}');
  update public.canvas_objects set payload='{"type":"Path","stroke":"red"}' where drawing_id=d;
  if not exists(select 1 from public.canvas_objects where drawing_id=d and payload->>'stroke'='red') then raise exception 'Owner object update failed'; end if;
  begin update public.drawings set owner_token=b where id=d;
    raise exception 'Owner token reassignment permitted'; exception when insufficient_privilege then null; end;
  update public.drawings set name='edited' where id=d;
  if not exists(select 1 from public.drawings where id=d and name='edited') then raise exception 'Owner edit failed'; end if;
  update public.drawings set name='claimed' where id=legacy;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'Unknown owner legacy row edited'; end if;

  perform set_config('request.headers',jsonb_build_object('x-owner-token',b)::text,true);
  if exists(select 1 from public.drawings) or exists(select 1 from public.canvas_objects) then raise exception 'Cross-owner read'; end if;
  update public.drawings set name='stolen' where id=d;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'Cross-owner update'; end if;
  delete from public.drawings where id=d;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'Cross-owner delete'; end if;
  begin insert into public.canvas_objects(id,drawing_id,object_id,layer,payload) values(d::text||':intruder',d,'intruder','draw','{}');
    raise exception 'Cross-owner object insert'; exception when insufficient_privilege then null; end;
  begin perform * from public.canvas_documents;
    raise exception 'Unowned legacy canvas visible'; exception when insufficient_privilege then null; end;
  perform set_config('request.headers',jsonb_build_object('x-owner-token',a)::text,true);
  if not exists(select 1 from public.drawings where id=d and name='edited') then raise exception 'Owner data lost'; end if;
  delete from public.drawings where id=d;
  if exists(select 1 from public.canvas_objects where drawing_id=d) then raise exception 'Owned child not removed'; end if;
end$$;
reset role;
do $$begin
  if (select count(*) from public.drawings)<>2 or (select count(*) from public.canvas_documents)<>1 then
    raise exception 'Existing data changed during checks';
  end if;
  if exists(select 1 from public.canvas_objects) then raise exception 'Object cascade failed'; end if;
  raise notice 'Legacy schema reconciliation and isolation checks passed';
end$$;
