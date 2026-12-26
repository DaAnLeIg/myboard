# MyBoard — reliability update (stage 1)

Branch: `MyBoard`. Existing visual theme, toolbar, and three-layer board are retained. Changes target invitation routing, isolated board IDs, local recovery, sync acknowledgement safety, tombstones, paginated library retrieval and search, image MIME/transparency, draft retention, keyboard undo/redo, live catch-up, and PWA cache isolation. Save updates an existing work rather than creating a duplicate; new documents use a new room.

## Verification
```sh
npm ci
npm run typecheck
npm test
NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=test-placeholder npm run build
npx playwright install chromium
npm run test:e2e
```

The Supabase variables above are placeholders for local build/isolated tests, not production credentials. Keep production credentials in Vercel's environment configuration. The realtime tests are not a proof of server-side multi-user correctness.

## Before production
- Back up Supabase data; apply `supabase/migrations/20261226_preserve_drafts.sql` and redeploy the cleanup function. The migration clamps cleanup to 30 days even for older callers; repository changes alone do not update the deployed database.
- Test existing saved works, local recovery, images with transparency, actual reconnects, invitations from two or more real devices and the 10-participant case. The join catch-up is best-effort, and the client-side participant cap is not a server-side authorization guarantee.
- Existing legacy local records are preserved, not automatically assigned to a new board. Existing public image storage needs a separate authenticated access migration; client deletion no longer removes shared image assets.
- Switch the Vercel production branch only after preview checks; retain `main` for rollback.

## Remaining roadmap
The current changes are not completion of all 50 audit items. Remaining or partial work: authenticated roles/private storage/expiring invitations, real offline conflict resolution and server-enforced membership, complete local/offline asset recovery and backup, explicit Save As, fully collaborative undo/redo, stylus pressure/palm rejection, zoom/pan, shapes/lasso/duplicate/lock, multi-page and A3/A4 documents, PDF import and vector PDF/SVG export, editable portable format, folders, version history/trash, cross-device recovery, comments/presentation/QR, Hebrew locale, cloud integration/OCR. These require dedicated implementation and acceptance tests before release.
