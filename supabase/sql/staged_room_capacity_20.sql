-- Apply only after testing, to the existing private-room schema.
create or replace function myboard_private.make_invite(p_room uuid,p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := myboard_private.require_actor(); owner uuid; secret text; invite uuid;
begin
  owner := myboard_private.lock_room(p_room);
  if actor<>owner then raise exception 'Owner required' using errcode='42501'; end if;
  if p_role is null or p_role not in ('viewer','editor') then raise exception 'Invalid role' using errcode='22023'; end if;
  if (select count(*) from myboard_private.invites i where i.room_id=p_room and i.revoked_at is null)>=19 then
    raise exception 'Room invitation limit reached' using errcode='22023';
  end if;
  secret := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  insert into myboard_private.invites(room_id,token_hash,role)
    values(p_room,sha256(convert_to(secret,'UTF8')),p_role) returning id into invite;
  return jsonb_build_object('inviteId',invite,'token',secret);
end $$;
