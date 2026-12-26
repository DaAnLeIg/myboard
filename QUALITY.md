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

## Stage 2 — editor and recovery
- Save a copy creates a distinct saved row, room and object IDs, while leaving the current work open.
- Editable project files (`.myboard` version 1) embed original loaded images, preserve layer objects and create a separate local draft on import. Limits: 30 MB, 5,000 objects, 8,192 px per axis, 16 MP canvas. Unsupported custom objects, external image URLs and unsafe nested types are rejected; a failed export does not silently omit images.
- PDF import renders up to 8 pages / 20 MB sequentially into an isolated local draft; pages become background images for annotation, not editable PDF text. PDF.js worker and fonts are served locally after `prebuild` / `predev`.
- A4/A3 multipage PDF export uses 10 mm margins; it is raster and splits at page boundaries, so large objects may cross pages. Original continuous-format export remains.
- Straight line, rectangle, circle and arrow tools produce native editable Fabric paths (drag between endpoints); circle uses endpoints as diameter. Freehand recognition, general lasso and object manipulation are not claimed.
- More-menu redo, local draft list and invitation QR are available. Hebrew translations and new RTL text direction are included. Original toolbar and theme are retained; added commands are in the existing menu.
- Logical document width survives screen resizing; CSS scales all three layers together. Initial width of new boards is device-dependent; a shared new empty room has not yet been standardized across devices. High-DPI export composites the full logical canvas rather than clipping it.
- Save As, drawing imports, QR and PDF need browser acceptance tests; automated isolated tests are included. Actual Supabase data, multi-device sync, physical styluses, and Vercel production switch still require account/project access. New commands fall back to English outside Russian/Hebrew.
- Remaining: authenticated invitations and roles, server-side room cap, clean offline reconciliation, cross-device identity, cloud backups/folders/trash/history, collaborative undo and redo, pressure/palm and pinch/pan, freehand shape recognition, lasso/duplicate/lock, separate page editor, true vector PDF/SVG, comments, presenter mode, external cloud integration and OCR.
