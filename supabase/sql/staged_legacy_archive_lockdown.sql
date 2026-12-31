-- RELEASE GATE: do not execute until the secured web release is verified,
-- the owner has confirmed legacy data recovery, and legacy public URLs can be retired.
-- RLS guard preserves original rows and policies; admins retain access.
BEGIN;
CREATE POLICY mb_legacy_drawings_archive_guard ON public.drawings
 AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY mb_legacy_documents_archive_guard ON public.canvas_documents
 AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY mb_legacy_images_archive_guard ON storage.objects
 AS RESTRICTIVE FOR ALL TO anon, authenticated
 USING (bucket_id <> 'images') WITH CHECK (bucket_id <> 'images');
COMMIT;
-- Storage dashboard: make legacy bucket "images" private only AFTER verification
-- (public bucket URLs bypass RLS reads). Do not delete any objects.
-- Emergency rollback must restore only verified prior settings:
-- DROP POLICY mb_legacy_drawings_archive_guard ON public.drawings;
-- DROP POLICY mb_legacy_documents_archive_guard ON public.canvas_documents;
-- DROP POLICY mb_legacy_images_archive_guard ON storage.objects;
-- If required, restore previous bucket visibility via Storage dashboard.
