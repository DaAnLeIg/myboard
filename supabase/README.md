## Security release gate — 2026-12-29

**Do not apply the older migration sequence below to the live project yet.**
Read-only inspection on 2026-12-29 found two existing drawings and one
legacy canvas document, no recorded migrations, missing `drawings.owner_token`
and `drawings.updated_at`, no `canvas_objects`, and permissive public policies.
There is no verified ownership mapping for the legacy rows. No production
schema or data was modified.

Development-only SQL:
- `sql/staged_legacy_schema_reconciliation.sql` restores the expected
  columns/object table and replaces permissive policies. Unknown-owner rows
  are retained but isolated; it never invents a token or deletes a legacy
  row. Cleanup is disabled pending recovery.
- `sql/staged_room_authorization.sql` uses authenticated session identities
  (including anonymous Auth sessions), one-use invitations, owner-only
  administration, per-request revocation checks and per-object revisions.
- `tests/legacy_schema_reconciliation.sql` and `tests/room_authorization.sql`
  run on disposable PostgreSQL in CI, not on live data.

Release still requires verified owner recovery/export for existing rows,
migration rollout and rollback rehearsal, private media access instead of
public Storage URLs, client integration of the server-authorized room API,
and independent-browser tests against an isolated backend. Existing
client-side broadcast/presence must not be treated as authorization.
Do not apply production changes or promote the preview before these gates
and the user's test confirmation.

---

## Supabase Jobs

### 1) Apply migrations (in order)

1. `supabase/migrations/20260424_drawings_owner_rls_and_draft_cleanup.sql` (drawings + `owner_token`)
2. `supabase/migrations/20260425_canvas_objects_rls_by_drawing.sql` (RLS on `canvas_objects` by `drawing_id` + same `x-owner-token` as parent `drawings` row)
3. `supabase/migrations/20260426_canvas_objects_ensure_drawing_id.sql` (колонка `drawing_id`, если таблицу ещё создали вручную)

В `canvas_objects` поле `drawing_id` = `public.drawings.id` (из URL: `?id` / `?drawing`). Параметр `?room=` (коллаборация) **не** записывайте в `drawing_id`.

For **Realtime** on `canvas_objects`, if not already added:

`alter publication supabase_realtime add table public.canvas_objects;`

### 2) Deploy Edge Function

```bash
supabase functions deploy cleanup-drafts
```

Set secrets:

```bash
supabase secrets set CRON_SECRET=...
```

### 3) Schedule cleanup (every 5 minutes)

Call:

`POST /functions/v1/cleanup-drafts` with header `Authorization: Bearer <CRON_SECRET>`.

You can configure this from Supabase Scheduled Functions or any external cron.
