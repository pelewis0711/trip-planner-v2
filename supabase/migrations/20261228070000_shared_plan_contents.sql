-- Tidy what a shared plan includes.
-- Release the app version that comes with this file first, then run this once in
-- the Supabase dashboard's SQL Editor. Safe to run twice. Changes no saved data:
-- every plan, link and collaborator stays as it is.
--
-- get_shared_plan() is what the shared-plan page calls. It now fills in only
-- what that page and Compare show: the plan, whose it is, and when it was last
-- edited (and by whom, under the same profile privacy rule as
-- get_visible_names). Signed-out visitors aren't shown names, so whose it is and
-- who edited it are filled in for signed-in viewers only. The columns are the same as before, so any version of the
-- app can read the reply; the others are empty, and so is any column added to
-- plans later until it's added to the list below. is_edit_link() tells the page
-- whether to offer "Edit together".
--
-- Don't re-run 0002 after this one: it would put its older version back.
begin;

create or replace function public.get_shared_plan(p_token text)
returns setof plans
language sql
security definer
set search_path = public
stable
as $$
  select r.*
  from public.plans p
  cross join lateral jsonb_populate_record(null::public.plans, jsonb_build_object(
    'id', p.id,
    'user_id', case when auth.uid() is not null then p.user_id end,
    'name', p.name,
    'data', p.data,
    'collaborator_ids', '[]'::jsonb,
    'last_edited_by', case
      when auth.uid() is not null
        and (p.last_edited_by = p.user_id or public.wn_can_see_identity(p.last_edited_by))
      then p.last_edited_by end,
    'last_edited_at', p.last_edited_at
  )) r
  where p.share_view_token = p_token or p.share_collab_token = p_token
  limit 1;
$$;

revoke execute on function public.get_shared_plan(text) from public;
grant execute on function public.get_shared_plan(text) to anon, authenticated;

-- Whether this link lets people join the plan. Signed-out visitors may ask too:
-- the page offers them "Sign in to edit together".
create or replace function public.is_edit_link(p_token text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.plans where share_collab_token = p_token);
$$;

revoke execute on function public.is_edit_link(text) from public;
grant execute on function public.is_edit_link(text) to anon, authenticated;

commit;
