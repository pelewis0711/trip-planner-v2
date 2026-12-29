-- Shared plan details, and group invite links.
-- Run 20261228070000_shared_plan_contents.sql first, if it hasn't been run yet.
--
-- Run once in the Supabase dashboard's SQL Editor. Safe to run twice. Changes no
-- saved data: every plan, link, group and member stays as it is.
--
--   get_shared_plan      only the plan's owner and collaborators get the budget
--                        and the amounts paid; everyone else gets the rest
--   group_member_action  removing someone also ends the group's invite link
--
-- Don't re-run 0002, 0017 or 20261228070000 after this one: each would put an
-- older version back.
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
  cross join lateral (
    -- A budget goes out as null rather than missing: older copies of the app
    -- expect the field to be there.
    select case
      when jsonb_typeof(p.data) <> 'object' then '{}'::jsonb
      when p.data ? 'budget' then p.data || '{"budget": null}'::jsonb
      else p.data
    end as data
  ) no_budget
  cross join lateral (
    select case
      when jsonb_typeof(no_budget.data -> 'placements') = 'object' then
        jsonb_set(no_budget.data, '{placements}', (
          select coalesce(
            jsonb_object_agg(w.key, case when jsonb_typeof(w.value) = 'object' then w.value - 'actual' else w.value end),
            '{}'::jsonb)
          from jsonb_each(no_budget.data -> 'placements') w
        ))
      else no_budget.data
    end as data
  ) visitor
  cross join lateral jsonb_populate_record(null::public.plans, jsonb_build_object(
    'id', p.id,
    'user_id', case when auth.uid() is not null then p.user_id end,
    'name', p.name,
    'data', case
      when auth.uid() = p.user_id or auth.uid() = any(p.collaborator_ids) then p.data
      else visitor.data
    end,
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

-- As in 0017, plus one line under 'remove'. Both happen in the same transaction,
-- under the same lock on the group that joining by link takes.
create or replace function public.group_member_action(p_group uuid, p_user uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.groups where id = p_group for update;
  if not public.wn_group_member(p_group) then raise exception 'WN_GROUP_UNAVAILABLE'; end if;
  if p_action = 'leave' and p_user = auth.uid() then
    delete from public.group_members where group_id = p_group and user_id = auth.uid();
  elsif public.wn_group_admin(p_group) and p_action = 'remove' and p_user <> auth.uid() then
    delete from public.group_members where group_id = p_group and user_id = p_user;
    -- only if someone was really removed
    if found then
      update public.group_invites set revoked = true where group_id = p_group and not revoked;
    end if;
  elsif public.wn_group_admin(p_group) and p_action = 'promote' then
    update public.group_members set role = 'admin' where group_id = p_group and user_id = p_user;
  else
    raise exception 'WN_ADMIN_REQUIRED';
  end if;
end;
$$;

revoke execute on function public.group_member_action(uuid, uuid, text) from public, anon;
grant execute on function public.group_member_action(uuid, uuid, text) to authenticated;

commit;
