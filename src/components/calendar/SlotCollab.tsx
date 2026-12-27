"use client";

import Icon from "@/components/ui/Icon";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchProfileEmails } from "@/lib/supabase/profiles";
import {
  fetchVotes,
  setVote,
  removeVote,
  fetchComments,
  postComment,
  deleteComment,
  type VoteRow,
  type CommentRow,
} from "@/lib/supabase/collab";

const EMOJI = ["👍", "🔥", "🤔", "👎", "❤️"];

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const min = Math.round(ms / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

export default function SlotCollab({
  planId,
  slotId,
  userId,
}: {
  planId: string;
  slotId: string;
  userId: string;
}) {
  const [votes, setVotes] = useState<VoteRow[]>([]);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [emails, setEmails] = useState<Map<string, string>>(new Map());
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    Promise.all([fetchVotes(supabase, planId, slotId), fetchComments(supabase, planId, slotId)]).then(
      async ([v, c]) => {
        if (cancelled) return;
        setVotes(v);
        setComments(c);
        const ids = [...v.map((x) => x.user_id), ...c.map((x) => x.user_id)];
        setEmails(await fetchProfileEmails(supabase, ids));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [planId, slotId]);

  const myVote = votes.find((v) => v.user_id === userId)?.emoji ?? null;
  const counts = new Map<string, number>();
  votes.forEach((v) => counts.set(v.emoji, (counts.get(v.emoji) ?? 0) + 1));

  const handleVote = async (emoji: string) => {
    const supabase = createClient();
    if (myVote === emoji) {
      setVotes((v) => v.filter((x) => x.user_id !== userId));
      await removeVote(supabase, planId, slotId, userId);
    } else {
      setVotes((v) => [...v.filter((x) => x.user_id !== userId), { user_id: userId, emoji }]);
      await setVote(supabase, planId, slotId, userId, emoji);
    }
  };

  const handlePost = async () => {
    const body = draft.trim();
    if (!body) return;
    setPosting(true);
    const supabase = createClient();
    const saved = await postComment(supabase, planId, slotId, userId, body);
    setPosting(false);
    if (saved) {
      setComments((c) => [...c, saved]);
      setDraft("");
      if (!emails.has(userId)) {
        const e = await fetchProfileEmails(supabase, [userId]);
        setEmails((prev) => new Map([...prev, ...e]));
      }
    }
  };

  const handleDelete = async (id: string) => {
    setComments((c) => c.filter((x) => x.id !== id));
    await deleteComment(createClient(), id);
  };

  return (
    <div className="mt-6 border-t border-border pt-4">
      <h3 className="mb-2 text-sm font-semibold text-ink">Votes and comments</h3>

      <div className="flex flex-wrap gap-1.5">
        {EMOJI.map((e) => {
          const n = counts.get(e) ?? 0;
          const mine = myVote === e;
          return (
            <button
              key={e}
              type="button"
              onClick={() => handleVote(e)}
              aria-pressed={mine}
              aria-label={`Vote ${e}${n ? `, ${n} so far` : ""}`}
              className={`min-h-9 rounded-full border px-3 text-sm pointer-coarse:min-h-11 ${
                mine ? "border-primary bg-primary-soft" : "border-border bg-surface hover:border-primary/40"
              }`}
            >
              {e} {n > 0 && <span className="text-xs text-muted">{n}</span>}
            </button>
          );
        })}
      </div>

      <div className="mt-3 space-y-2">
        {comments.map((c) => (
          <div key={c.id} className="flex items-start justify-between gap-2 text-sm">
            <div>
              <span className="font-semibold text-ink">{emails.get(c.user_id) ?? "Someone"}</span>{" "}
              <span className="text-muted">{timeAgo(c.created_at)}</span>
              <div className="text-ink">{c.body}</div>
            </div>
            {c.user_id === userId && (
              <button
                type="button"
                onClick={() => handleDelete(c.id)}
                className="shrink-0 text-muted hover:text-danger"
                aria-label="Delete comment"
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="mt-2 flex items-center gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handlePost()}
          placeholder="Add a comment"
          aria-label="Add a comment"
          className="field field-sm min-w-0 flex-1"
        />
        <button type="button" onClick={handlePost} disabled={posting || !draft.trim()} className="btn btn-secondary btn-sm shrink-0">
          Post
        </button>
      </div>
    </div>
  );
}
