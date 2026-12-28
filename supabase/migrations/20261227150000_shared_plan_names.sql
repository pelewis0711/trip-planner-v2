-- Show profile names on shared plans.
-- Run once in the Supabase dashboard's SQL Editor. Safe to run twice. Changes
-- no saved data: no table, plan, comment or account is touched.
--
-- Shared plans show who made, edited or commented on them. That name now comes
-- from the person's profile, under the profile privacy rule that already
-- exists (wn_can_see_identity, 0013/0015). When the rule says no, the app shows
-- "a friend" instead.
--
-- Don't re-run 0009 after this one: it would put its older versions back.
begin;

-- The names the caller may see among p_ids. Anyone they may not see, or who has
-- no profile, is simply left out. So is a name with an @ in it.
create or replace function public.get_visible_names(p_ids uuid[])
returns table (id uuid, display_name text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.display_name
  from public.public_profiles p
  where p.id = any(p_ids[1:500])
    and p.display_name not like '%@%'
    and public.wn_can_see_identity(p.id);
$$;
revoke execute on function public.get_visible_names(uuid[]) from public, anon;
grant execute on function public.get_visible_names(uuid[]) to authenticated;

-- `profiles` mirrors the sign-in account: each person reads their own row.
drop policy if exists "Users can view own and shared-plan profiles" on public.profiles;
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

-- No longer used. Kept, returning nothing, because a copy of the app still open
-- from before this change calls it and handles an empty answer.
create or replace function public.get_shared_plan_owner_email(p_token text)
returns text
language sql
stable
security invoker
set search_path = public
as $$
  select null::text;
$$;
revoke execute on function public.get_shared_plan_owner_email(text) from public, anon;
grant execute on function public.get_shared_plan_owner_email(text) to authenticated;

commit;
