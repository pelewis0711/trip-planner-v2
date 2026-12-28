-- Tidy what a shared plan includes.
-- Run this once in the Supabase dashboard's SQL Editor, right after releasing the
-- app version that comes with it. Safe to run twice. Changes no saved data:
-- every plan, link and collaborator stays as it is.
--
-- Three functions for the shared-plan page:
--   get_shared_plan              the plan to show, in the same columns as before
--   get_shared_plan_editor_name  who edited it last, when the profile privacy
--                                rule lets the viewer see that name
--   is_edit_link                 whether to offer "Edit together"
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
        and p.last_edited_by in (p.user_id, auth.uid())
      then p.last_edited_by end,
    'last_edited_at', p.last_edited_at
  )) r
  where p.share_view_token = p_token or p.share_collab_token = p_token
  limit 1;
$$;

revoke execute on function public.get_shared_plan(text) from public;
grant execute on function public.get_shared_plan(text) to anon, authenticated;

create or replace function public.get_shared_plan_editor_name(p_token text)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select v.display_name
  from public.plans p
  cross join lateral public.get_visible_names(array[p.last_edited_by]) v
  where auth.uid() is not null
    and (p.share_view_token = p_token or p.share_collab_token = p_token)
  limit 1;
$$;

revoke execute on function public.get_shared_plan_editor_name(text) from public, anon;
grant execute on function public.get_shared_plan_editor_name(text) to authenticated;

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
