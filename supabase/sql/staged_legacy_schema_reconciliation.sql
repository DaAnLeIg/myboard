-- REVIEW CANDIDATE ONLY: do not run on the live database before owner recovery and
-- private Storage/client cutover. Tested on disposable PostgreSQL by CI.
-- Baseline observed 2026-12-29: drawings (no owner_token/updated_at),
-- canvas_documents (unowned), no canvas_objects and no migration history.
-- This script intentionally preserves unknown-owner rows with NULL ownership.
-- It must replace, not follow, the old random-owner backfill migration.
begin;
lock table public.drawings, public.canvas_documents in access exclusive mode;
alter table public.drawings add column if not exists owner_token text;
alter table public.drawings add column if not exists updated_at timestamptz not null default now();
alter table public.drawings alter column owner_token drop not null;
create index if not exists drawings_owner_token_idx on public.drawings(owner_token);
create index if not exists drawings_room_id_idx on public.drawings(room_id);
create table if not exists public.canvas_objects (
  id text primary key,
  drawing_id uuid not null references public.drawings(id) on delete cascade,
  object_id text not null,
  layer text not null check(layer in ('img','text','draw')),
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  updated_at timestamptz not null default now(),
  last_updated_at timestamptz not null default now(),
  last_sync_tstamp timestamptz not null default now(),
  unique(drawing_id,object_id),
  check(id=drawing_id::text||':'||object_id)
);
create index if not exists canvas_objects_drawing_id_idx on public.canvas_objects(drawing_id);
-- The existing browser supplies a cryptographically generated UUID in a
-- request header. No empty or fixed SSR token is accepted.
create or replace function public.mb_legacy_request_owner() returns text
language sql stable security invoker set search_path='' as $$
  select case when t ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then t end
  from (select nullif(current_setting('request.headers',true),'')::jsonb->>'x-owner-token' as t) s
$$;
revoke all on function public.mb_legacy_request_owner() from public;
grant execute on function public.mb_legacy_request_owner() to anon,authenticated;
-- PostgreSQL permissive policies are ORed; replacing only the named owner
-- policy would leave "Universal access" and other broad policies effective.
do $$declare p record;
begin
  for p in select tablename,policyname from pg_policies
    where schemaname='public' and tablename in ('drawings','canvas_objects','canvas_documents')
  loop execute format('drop policy %I on public.%I',p.policyname,p.tablename); end loop;
end$$;
alter table public.drawings enable row level security;
alter table public.canvas_objects enable row level security;
alter table public.canvas_documents enable row level security;
-- Unknown-owner documents remain in place; no browser may claim a legacy
-- row by presenting a room ID or choosing its own owner token.
revoke all on public.drawings,public.canvas_objects,public.canvas_documents from public,anon,authenticated;
grant select,insert,delete on public.drawings to anon,authenticated;
grant update(name,content,preview_url,room_id) on public.drawings to anon,authenticated;
grant select,insert,update,delete on public.canvas_objects to anon,authenticated;
create policy mb_drawings_read on public.drawings for select to anon,authenticated
  using(owner_token=(select public.mb_legacy_request_owner()));
create policy mb_drawings_create on public.drawings for insert to anon,authenticated
  with check(owner_token=(select public.mb_legacy_request_owner()));
create policy mb_drawings_edit on public.drawings for update to anon,authenticated
  using(owner_token=(select public.mb_legacy_request_owner()))
  with check(owner_token=(select public.mb_legacy_request_owner()));
create policy mb_drawings_delete on public.drawings for delete to anon,authenticated
  using(owner_token=(select public.mb_legacy_request_owner()));
create policy mb_objects_owner on public.canvas_objects for all to anon,authenticated
  using(exists(select 1 from public.drawings d where d.id=canvas_objects.drawing_id
    and d.owner_token=(select public.mb_legacy_request_owner())))
  with check(exists(select 1 from public.drawings d where d.id=canvas_objects.drawing_id
    and d.owner_token=(select public.mb_legacy_request_owner())));
-- canvas_documents has no ownership evidence; preserve all rows but leave
-- it inaccessible to API roles until an administrator can map proven owners.
create or replace function public.mb_touch_drawing() returns trigger
language plpgsql security invoker set search_path='' as $$begin new.updated_at=now(); return new; end$$;
drop trigger if exists mb_touch_drawing on public.drawings;
create trigger mb_touch_drawing before update on public.drawings for each row execute function public.mb_touch_drawing();
-- Disable any legacy cleanup entry point until ownership recovery is complete.
-- No row deletion during schema repair or subsequent scheduled cleanup.
create or replace function public.cleanup_expired_drafts(p_before timestamptz default now()-interval '30 days')
returns integer language sql security invoker set search_path='' as $$select 0$$;
revoke all on function public.cleanup_expired_drafts(timestamptz) from public,anon,authenticated;
grant execute on function public.cleanup_expired_drafts(timestamptz) to service_role;
commit;
