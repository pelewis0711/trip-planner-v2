-- Two people editing one plan: save only if nobody else has saved since.
-- Run once in the Supabase dashboard's SQL Editor. Safe to run more than once.
--
-- update_plan_data() (0011) replaces the whole plan no matter what is there, so
-- a browser holding an older copy could erase someone else's newer trips. The
-- app now reads the plan, merges, then saves through this function, which does
-- nothing if the plan changed in between. The app then reads and merges again.
--
-- Adds one function. No table, row, policy or existing function changes:
-- update_plan_data() stays for browsers still running an older copy of the app.
--
-- Returns the saved plan, or no rows if the plan changed since p_seen (the
-- updated_at value the caller read). Same permission check as update_plan_data.

create or replace function public.save_plan_if_unchanged(p_id text, p_name text, p_data jsonb, p_seen timestamptz)
returns setof plans
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in first to edit this plan';
  end if;

  if not exists (
    select 1 from plans
    where id = p_id
      and (user_id = uid or uid = any(collaborator_ids))
  ) then
    raise exception 'Only the plan owner or a collaborator can edit this plan';
  end if;

  -- One statement, so two saves at the same moment can't both match: the second
  -- waits for the first, then sees its new updated_at.
  return query
  update plans
  set name = p_name,
      data = p_data,
      -- always moves forward, so an old value can never match again
      updated_at = greatest(now(), updated_at + interval '1 microsecond'),
      last_edited_by = uid,
      last_edited_at = now()
  where id = p_id
    and (user_id = uid or uid = any(collaborator_ids))
    and updated_at = p_seen
  returning *;
end;
$$;

revoke execute on function public.save_plan_if_unchanged(text, text, jsonb, timestamptz) from public, anon;
grant execute on function public.save_plan_if_unchanged(text, text, jsonb, timestamptz) to authenticated;
