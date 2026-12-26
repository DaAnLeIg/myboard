-- Protect drafts even when an earlier cleanup function still requests five minutes.
create or replace function public.cleanup_expired_drafts(p_before timestamptz default now() - interval '30 days')
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_deleted integer := 0;
begin
  delete from public.drawings d
  where d.room_id like 'draft:%'
    and coalesce(d.updated_at, d.created_at) < least(p_before, now() - interval '30 days');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.cleanup_expired_drafts(timestamptz) from public;
grant execute on function public.cleanup_expired_drafts(timestamptz) to service_role;
