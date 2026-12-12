// ===========================================================================
// Email sign-in by typed code (replaces the magic link).
//
// Why a code and not a link: university mail scanners open every link in an
// email seconds after it arrives. A magic link is single-use, so the scanner
// used it up and the student's own click failed ("Email link is invalid or has
// expired"). A code typed into this site can't be used up by a scanner -- as
// long as the email contains NO sign-in link at all (the templates must carry
// {{ .Token }} only; see CLAUDE.md).
//
// Everything here is pure so it can be unit-tested: code clean-up, turning
// Supabase's errors into plain English, and the "waiting for a code" state
// that survives a trip to the mail app and a page reload.
// ===========================================================================

/** Matches Supabase → Authentication → Sign In / Providers → Email → "Email OTP
 * Length" (checked by Parker: 8, Dec 12 2026). Change both together. */
export const EMAIL_CODE_LENGTH = 8;

/** Supabase's "Email OTP Expiration" (default 3600 s). Only used to choose
 * between "wrong code" and "expired code" -- Supabase answers both with the same
 * error, so the page decides by how old the newest code is. */
export const CODE_LIFETIME_MS = 60 * 60 * 1000;

/** Supabase's per-address cooldown between emails ("Minimum interval between
 * emails being sent", default 60 s). If Supabase reports a different number,
 * that number wins. */
export const RESEND_COOLDOWN_SECONDS = 60;

/** Keeps digits only, up to the code length. So a pasted "1234 5678",
 * "1234-5678" or "Your code is 12345678" all become "12345678". */
export function normalizeCode(raw: string, length: number = EMAIL_CODE_LENGTH): string {
  return raw.replace(/\D/g, "").slice(0, length);
}

export function isCompleteCode(code: string, length: number = EMAIL_CODE_LENGTH): boolean {
  return code.length === length && /^\d+$/.test(code);
}

// ---------------------------------------------------------------------------
// Supabase errors → plain English. Raw Supabase strings are never shown.
// ---------------------------------------------------------------------------

export type CodeProblem =
  | { kind: "cooldown"; seconds: number }
  | { kind: "hourly_limit" }
  | { kind: "too_many_tries" }
  | { kind: "wrong_code" }
  | { kind: "expired" }
  | { kind: "network" }
  | { kind: "send_failed" }
  | { kind: "unknown" };

/** The fields of a Supabase AuthError this needs (kept loose so tests can pass
 * plain objects). */
export interface AuthErrorLike {
  code?: string | null;
  status?: number | null;
  message?: string | null;
  name?: string | null;
}

/** "For security purposes, you can only request this after 24 seconds." */
const COOLDOWN_SECONDS = /after (\d+) seconds?/i;

/** A problem while SENDING a code. Both the per-address cooldown and the
 * project-wide hourly cap come back as `over_email_send_rate_limit`; only the
 * message tells them apart. */
export function classifySendError(error: AuthErrorLike): CodeProblem {
  const message = error.message ?? "";
  if (isNetworkError(error)) return { kind: "network" };
  const cooldown = message.match(COOLDOWN_SECONDS);
  if (cooldown) return { kind: "cooldown", seconds: Math.max(1, Number(cooldown[1])) };
  if (error.code === "over_email_send_rate_limit" || /email rate limit/i.test(message)) {
    return { kind: "hourly_limit" };
  }
  if (error.code === "over_request_rate_limit" || error.status === 429) return { kind: "too_many_tries" };
  if ((error.status ?? 0) >= 500 || error.code === "unexpected_failure") return { kind: "send_failed" };
  return { kind: "unknown" };
}

/** A problem while CHECKING a code. Supabase answers a mistyped code and an
 * expired one identically (`otp_expired`, "Token has expired or is invalid"),
 * so `sentAt` -- when the newest code was sent from this browser -- decides. */
export function classifyVerifyError(
  error: AuthErrorLike,
  sentAt: number | null,
  now: number,
  lifetimeMs: number = CODE_LIFETIME_MS
): CodeProblem {
  if (isNetworkError(error)) return { kind: "network" };
  if (error.code === "over_request_rate_limit" || error.status === 429) return { kind: "too_many_tries" };
  const message = error.message ?? "";
  if (
    error.code === "otp_expired" ||
    error.status === 403 ||
    /expired|invalid|not found/i.test(message)
  ) {
    if (sentAt !== null && now - sentAt >= lifetimeMs) return { kind: "expired" };
    return { kind: "wrong_code" };
  }
  return { kind: "unknown" };
}

function isNetworkError(error: AuthErrorLike): boolean {
  return (
    error.name === "AuthRetryableFetchError" ||
    error.status === 0 ||
    /failed to fetch|network|load failed/i.test(error.message ?? "")
  );
}

export function problemMessage(problem: CodeProblem): string {
  switch (problem.kind) {
    case "cooldown":
      return `We just sent you a code. You can ask for a new one in ${problem.seconds} second${problem.seconds === 1 ? "" : "s"}.`;
    case "hourly_limit":
      return "Lots of people are signing in right now, so we've hit our email limit for the hour. Please try again in a little while, or use Continue with Google.";
    case "too_many_tries":
      return "Too many tries in a row. Wait a minute, then try again.";
    case "wrong_code":
      return "That code didn't work. Check you typed all the digits from the newest email we sent.";
    case "expired":
      return "That code has expired. Tap “Send a new code” and use the one in the new email.";
    case "network":
      return "Couldn't reach WhereNext. Check your internet connection and try again.";
    case "send_failed":
      return "We couldn't send the email just now. Please try again in a minute, or use Continue with Google.";
    case "unknown":
      return "Something went wrong. Please try again, or use Continue with Google.";
  }
}

// ---------------------------------------------------------------------------
// The "waiting for a code" state, kept in localStorage so switching to the
// mail app -- which on a phone can unload this tab -- or reloading the page
// lands back on the code field, with the resend countdown intact.
// ---------------------------------------------------------------------------

export const PENDING_KEY = "wherenext.emailCode.pending";

export interface PendingCode {
  email: string;
  /** When the newest code was sent (ms since epoch). */
  sentAt: number;
  /** No new code can be requested before this time (ms since epoch). */
  resendAt: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function savePending(storage: StorageLike, pending: PendingCode): void {
  try {
    storage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    // Private mode / storage full: the page still works, it just won't survive a reload.
  }
}

/** The saved state, or null if there is none, it's malformed, or its code has
 * expired (an expired wait is cleared, so the person starts fresh). */
export function loadPending(
  storage: StorageLike,
  now: number,
  lifetimeMs: number = CODE_LIFETIME_MS
): PendingCode | null {
  let raw: string | null;
  try {
    raw = storage.getItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    clearPending(storage);
    return null;
  }
  if (!isPendingCode(value) || now - value.sentAt >= lifetimeMs || value.sentAt > now + 60_000) {
    clearPending(storage);
    return null;
  }
  return value;
}

export function clearPending(storage: StorageLike): void {
  try {
    storage.removeItem(PENDING_KEY);
  } catch {
    // nothing to do
  }
}

function isPendingCode(value: unknown): value is PendingCode {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.email === "string" &&
    v.email.includes("@") &&
    typeof v.sentAt === "number" &&
    Number.isFinite(v.sentAt) &&
    typeof v.resendAt === "number" &&
    Number.isFinite(v.resendAt)
  );
}

/** A new pending state for a code sent at `now`. */
export function pendingAfterSend(
  email: string,
  now: number,
  cooldownSeconds: number = RESEND_COOLDOWN_SECONDS
): PendingCode {
  return { email, sentAt: now, resendAt: now + cooldownSeconds * 1000 };
}

/** Whole seconds until "Resend code" is allowed again (0 = allowed now). */
export function secondsUntilResend(pending: Pick<PendingCode, "resendAt"> | null, now: number): number {
  if (!pending) return 0;
  return Math.max(0, Math.ceil((pending.resendAt - now) / 1000));
}
