"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/store/auth";
import { createClient } from "@/lib/supabase/client";
import { groupRpc } from "@/lib/supabase/groups";
import { listFriendships } from "@/lib/supabase/friends";
import type { Connection } from "@/lib/social/friends";
import { VOTE_WINDOWS, type Group, type VoteWindow } from "@/lib/social/groups";
import { useGroupData, groupsChanged } from "@/components/groups/useGroupData";
import CreateWeekend from "@/components/groups/CreateWeekend";
import Avatar from "@/components/social/Avatar";
import Icon from "@/components/ui/Icon";
import Menu from "@/components/ui/Menu";
import PageHeader from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/components/ui/PageSkeleton";
import { cardClass, inputClass } from "@/components/social/controls";
export default function GroupPage() {
  const { id } = useParams<{ id: string }>();
  const account = useAuthStore((s) => s.user?.id);
  return <GroupScreen key={`${id}:${account}`} id={id} />;
}
function GroupScreen({ id }: { id: string }) {
  const {
    data: group,
    error,
    loaded,
    refresh,
  } = useGroupData<Group>("get_group", { p_group: id });
  const userId = useAuthStore((s) => s.user?.id);
  const router = useRouter();
  const [friends, setFriends] = useState<Connection[]>([]);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState("");
  const [notice, setNotice] = useState("");
  const [weekend, setWeekend] = useState(false);
  useEffect(() => {
    let live = true;
    listFriendships(createClient())
      .then((rows) => {
        if (live)
          setFriends(rows.filter((r) => r.friendship_status === "friends"));
      })
      .catch(() => {
        if (live) setFailure("Could not load friends. Refresh to try again.");
      });
    return () => {
      live = false;
    };
  }, []);
  async function action(name: string, args: Record<string, unknown>) {
    setBusy(true);
    setFailure("");
    try {
      await groupRpc(createClient(), name, args);
      refresh();
      groupsChanged();
      return true;
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Could not save.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function link(reset: boolean) {
    setBusy(true);
    setNotice("");
    try {
      const token = await groupRpc<string>(
        createClient(),
        "group_invite_link",
        { p_group: id, p_reset: reset },
      );
      setInvite(`${window.location.origin}/groups/join/${token}`);
    } catch (e) {
      setFailure(
        e instanceof Error ? e.message : "Could not create invitation.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!loaded)
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-6">
        <ListSkeleton />
      </div>
    );
  if (!group)
    return (
      <div className="p-6">
        <Link href="/groups" className="link">Groups</Link>
        <p role="alert">{error || "This group isn't available."}</p>
      </div>
    );
  const admin =
    group.members.find((m) => m.user_id === userId)?.role === "admin";
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-6">
      <PageHeader title={group.name} back={<Link href="/groups" className="link">Groups</Link>} />
      {failure && (
        <p role="alert" className="text-danger">
          {failure}
        </p>
      )}
      <section className={`${cardClass} space-y-3`}>
        <h2 className="font-heading text-lg font-semibold">Chats</h2>
        {group.chats.map((c) => (
          <Link
            key={c.id}
            href={`/messages/${c.id}`}
            className="flex min-h-11 items-center border-b border-border font-medium last:border-b-0 hover:text-primary hover:underline"
          >
            {c.title}
          </Link>
        ))}
        <button
          className="btn btn-secondary btn-md"
          onClick={() => setWeekend((v) => !v)}
        >
          Plan a weekend
        </button>
      </section>
      {weekend && (
        <CreateWeekend groupId={id} onCancel={() => setWeekend(false)} />
      )}
      <section className={cardClass}>
        <h2 className="font-heading text-lg font-semibold">
          Members <span className="font-sans text-sm font-normal text-muted">{group.members.length} of 10</span>
        </h2>
        {group.members.map((m) => (
          <div
            key={m.user_id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5"
          >
            <Avatar
              path={m.profile?.avatar_path}
              name={m.profile?.display_name ?? "Private profile"}
              size={40}
            />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {m.profile?.display_name ?? "Private profile"}
                {m.user_id === userId ? " (you)" : ""}
              </p>
              {m.role === "admin" && <p className="text-xs text-muted">Admin</p>}
            </div>
            {admin && m.user_id !== userId && (
              <Menu
                label={`Options for ${m.profile?.display_name ?? "this person"}`}
                className="btn btn-quiet btn-icon"
                items={[
                  ...(m.role === "admin"
                    ? []
                    : [
                        {
                          label: "Make admin",
                          disabled: busy,
                          onSelect: () =>
                            void action("group_member_action", { p_group: id, p_user: m.user_id, p_action: "promote" }),
                        },
                      ]),
                  {
                    label: "Remove from group",
                    danger: true,
                    disabled: busy,
                    onSelect: () => {
                      if (window.confirm("Remove this person from the group and its chats?"))
                        void action("group_member_action", { p_group: id, p_user: m.user_id, p_action: "remove" }).then(
                          // the link on screen may have just been turned off
                          (removed) => removed && setInvite(""),
                        );
                    },
                  },
                ]}
              >
                <Icon name="more" />
              </Menu>
            )}
          </div>
        ))}
      </section>
      <section className={cardClass}>
        <h2 className="font-heading text-lg font-semibold">Add friends</h2>
        {friends
          .filter((f) => !group.members.some((m) => m.user_id === f.id))
          .map((f) => (
            <div
              key={f.id}
              className="flex min-h-11 items-center justify-between gap-2 py-1"
            >
              <span>{f.profile?.display_name ?? "Friend"}</span>
              <button
                disabled={busy || group.members.length >= 10}
                className="btn btn-secondary btn-md"
                onClick={() =>
                  void action("add_group_friend", { p_group: id, p_user: f.id })
                }
              >
                Add
              </button>
            </div>
          ))}
        <Link href="/people" className="btn btn-ghost btn-md -ml-4">
          Find people
        </Link>
      </section>
      <section className={`${cardClass} space-y-3`}>
        <h2 className="font-heading text-lg font-semibold">Invite link</h2>
        <p className="text-sm text-muted">
          Works for seven days. Resetting it turns off the old link.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy}
            className="btn btn-secondary btn-md"
            onClick={() => void link(false)}
          >
            Get link
          </button>
          <button
            disabled={busy}
            className="btn btn-ghost btn-md"
            onClick={() => {
              if (window.confirm("Turn off the old invite link and make a new one?"))
                void link(true);
            }}
          >
            Reset link
          </button>
        </div>
        {invite && (
          <>
            <input
              className={inputClass}
              readOnly
              value={invite}
              aria-label="Group invitation link"
              onFocus={(e) => e.target.select()}
            />
            <button
              className="btn btn-secondary btn-md"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(invite);
                  setNotice("Link copied.");
                } catch {
                  setNotice("Couldn't copy. Select the link and copy it yourself.");
                }
              }}
            >
              Copy link
            </button>
          </>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
      </section>
      {admin && (
        <GroupPreferences
          key={`${group.name}:${group.vote_window}`}
          group={group}
          busy={busy}
          save={(name, window) =>
            action("update_group", {
              p_group: id,
              p_name: name,
              p_window: window,
            })
          }
        />
      )}
      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy}
          className="btn btn-quiet btn-md"
          onClick={() =>
            void action("mute_group", { p_group: id, p_muted: !group.muted })
          }
        >
          {group.muted ? "Unmute group" : "Mute group"}
        </button>
        <button
          disabled={busy}
          className="btn btn-danger btn-md"
          onClick={async () => {
            if (
              window.confirm("Leave this group and all of its chats? If you're the only admin, the longest-standing member becomes admin.") &&
              (await action("group_member_action", {
                p_group: id,
                p_user: userId,
                p_action: "leave",
              }))
            )
              router.push("/groups");
          }}
        >
          Leave group
        </button>
      </div>
    </div>
  );
}
function GroupPreferences({
  group,
  busy,
  save,
}: {
  group: Group;
  busy: boolean;
  save: (name: string, window: VoteWindow) => Promise<boolean>;
}) {
  const [name, setName] = useState(group.name),
    [window, setWindow] = useState(group.vote_window);
  const [saved, setSaved] = useState(false);
  return (
    <form
      className={`${cardClass} space-y-3`}
      onSubmit={async (e) => {
        e.preventDefault();
        setSaved(await save(name, window));
      }}
    >
      <label className="block text-sm">
        Group name
        <input
          required
          maxLength={100}
          className={inputClass}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
          }}
        />
      </label>
      <label className="block text-sm">
        Voting time for suggested changes
        <select
          className={inputClass}
          value={window}
          onChange={(e) => setWindow(e.target.value as VoteWindow)}
        >
          {VOTE_WINDOWS.map((v) => (
            <option key={v} value={v}>
              {v === "3d" ? "3 days" : `${v.slice(0, -1)} hours`}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted">
        Applies to new suggestions only.
      </p>
      <button
        disabled={busy || !name.trim()}
        className="btn btn-secondary btn-md"
      >
        Save
      </button>
      {saved && <p role="status">Saved.</p>}
    </form>
  );
}
