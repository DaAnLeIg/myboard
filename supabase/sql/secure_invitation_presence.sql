CREATE OR REPLACE FUNCTION myboard_private.read_room(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid := myboard_private.require_actor(); owner uuid; role text; invitation uuid;
begin
  owner := myboard_private.lock_room(p_room);
  role := myboard_private.role_for(p_room,actor,owner);
  if role <> 'owner' then
    select i.id into invitation from myboard_private.invites i where i.room_id=p_room and i.guest_id=actor and i.revoked_at is null;
  end if;
  return jsonb_build_object('role',role,'inviteId',invitation,'objects',coalesce(
    (select jsonb_agg(jsonb_build_object('id',o.object_id,'layer',o.layer,'payload',o.payload,'revision',o.revision,'deleted',o.deleted) order by o.object_id)
       from myboard_private.objects o where o.room_id=p_room),'[]'::jsonb));
end $function$
;