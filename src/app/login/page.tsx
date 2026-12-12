"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  ACADEMIC_DOMAIN_PATTERNS,
  NOT_ACADEMIC_MESSAGE,
  SIGNUP_FAILED_MESSAGE,
  SUPPORT_EMAIL,
  classifySignupError,
  emailDomain,
  isAcademicEmail,
  loadAcademicPatterns,
  type SignupRejection,
} from "@/lib/auth/academicEmail";
import { safeNext } from "@/lib/auth/gate";
import {
  EMAIL_CODE_LENGTH,
  classifySendError,
  classifyVerifyError,
  clearPending,
  isCompleteCode,
  loadPending,
  normalizeCode,
  pendingAfterSend,
  problemMessage,
  savePending,
  secondsUntilResend,
  type PendingCode,
} from "@/lib/auth/emailCode";

/** Reads the ?error= that /auth/callback sets after a refused Google sign-up. */
function rejectionFromUrl(value: string | null): SignupRejection | null {
  return value === "not_academic" || value === "signup_failed" ? value : null;
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Only ever a path on this site -- an unchecked ?next= is an open redirect.
  const next = safeNext(searchParams.get("next"));
  const urlError = searchParams.get("error");
  // The waiting-for-a-code state survives the mail app and a reload (see
  // emailCode.ts). Read during the first render: this form only ever renders in
  // the browser (useSearchParams under <Suspense> skips server rendering on this
  // static page), and the window check keeps it safe if that ever changes.
  const [restored] = useState<PendingCode | null>(() =>
    typeof window === "undefined" ? null : loadPending(window.localStorage, Date.now())
  );
  const [email, setEmail] = useState(restored?.email ?? "");
  // Set once a code has been emailed: the page then shows the code field.
  const [pending, setPending] = useState<PendingCode | null>(restored);
  const [code, setCode] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [info, setInfo] = useState<string | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState<"email" | "google" | "verify" | "resend" | null>(null);
  const [error, setError] = useState<string | null>(
    urlError === "auth" ? "Sign-in didn't finish. Please try again." : null
  );
  const [rejection, setRejection] = useState<SignupRejection | null>(() => rejectionFromUrl(urlError));
  const [notAcademicHint, setNotAcademicHint] = useState(false);
  const [patterns, setPatterns] = useState<readonly string[]>(ACADEMIC_DOMAIN_PATTERNS);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) router.replace(next);
    });
  }, [router, next]);

  useEffect(() => {
    loadAcademicPatterns().then(setPatterns);
  }, []);

  function handleEmailBlur() {
    // Only once it's a whole address -- no warning halfway through typing one.
    setNotAcademicHint(emailDomain(email) !== null && !isAcademicEmail(email, patterns));
  }

  function callbackUrl() {
    const url = new URL("/auth/callback", window.location.origin);
    if (next !== "/") url.searchParams.set("next", next);
    return url.toString();
  }

  // Ticks the "Resend code in 42s" countdown.
  useEffect(() => {
    if (!pending) return;
    const tick = () => setResendIn(secondsUntilResend(pending, Date.now()));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [pending]);

  /** Sends (or re-sends) the code. Returns true if one is on its way. */
  async function sendCode(address: string): Promise<boolean> {
    const academic = isAcademicEmail(address, patterns);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: address,
      options: {
        // Only matters while an old link-style email template is still live
        // (the minutes between a deploy and pasting the new templates).
        emailRedirectTo: callbackUrl(),
        // A non-school address may still SIGN IN -- accounts from before the
        // university-email rule are grandfathered -- but may not create an account.
        // With no matching account, Supabase refuses: "Signups not allowed for otp".
        shouldCreateUser: academic,
      },
    });
    if (!error) {
      const fresh = pendingAfterSend(address, Date.now());
      savePending(window.localStorage, fresh);
      setPending(fresh);
      setCode("");
      return true;
    }
    const reason =
      !academic && (error.code === "otp_disabled" || error.message.includes("Signups not allowed"))
        ? "not_academic"
        : classifySignupError(error.message);
    if (reason) {
      setNotAcademicHint(false);
      setRejection(reason);
      return false;
    }
    const problem = classifySendError(error);
    if (problem.kind === "cooldown") {
      // A code went to this address moments ago and is still good: go (or stay)
      // on the code screen, with the countdown Supabase gave us.
      const now = Date.now();
      const waiting: PendingCode = {
        email: address,
        sentAt: pending?.email === address ? pending.sentAt : now,
        resendAt: now + problem.seconds * 1000,
      };
      savePending(window.localStorage, waiting);
      setPending(waiting);
    }
    setError(problemMessage(problem));
    return false;
  }

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setRejection(null);
    setLoading("email");
    await sendCode(email.trim());
    setLoading(null);
  }

  async function handleResend() {
    if (!pending || resendIn > 0) return;
    setError(null);
    setInfo(null);
    setLoading("resend");
    const sent = await sendCode(pending.email);
    setLoading(null);
    if (sent) setInfo(`New code sent to ${pending.email}. Use the code in the newest email.`);
  }

  async function verify(token: string) {
    if (!pending || loading !== null) return;
    setError(null);
    setInfo(null);
    setLoading("verify");
    const supabase = createClient();
    const { error } = await supabase.auth.verifyOtp({ email: pending.email, token, type: "email" });
    if (!error) {
      clearPending(window.localStorage);
      router.replace(next);
      return; // keep the button in its loading state while the page changes
    }
    setLoading(null);
    const problem = classifyVerifyError(error, pending.sentAt, Date.now());
    setError(problemMessage(problem));
    if (problem.kind === "expired") setCode("");
    codeInput.current?.focus();
  }

  function handleCodeChange(raw: string) {
    const cleaned = normalizeCode(raw);
    setCode(cleaned);
    setError(null);
    // Typed or pasted the last digit: check it straight away.
    if (isCompleteCode(cleaned) && cleaned !== code) void verify(cleaned);
  }

  function handleVerifySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isCompleteCode(code)) void verify(code);
    else setError(`Enter all ${EMAIL_CODE_LENGTH} digits from the email.`);
  }

  function changeEmail() {
    clearPending(window.localStorage);
    setPending(null);
    setCode("");
    setError(null);
    setInfo(null);
    setRejection(null);
  }

  async function handleGoogle() {
    setError(null);
    setLoading("google");
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callbackUrl() },
    });
    if (error) {
      setError("Couldn't open Google sign-in. Please try again.");
      setLoading(null);
    }
    // on success the browser navigates away to Google, so no further state change here
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12 sm:px-6">
      <div className="rounded-card border border-border bg-surface p-8">
        <h1 className="font-heading text-xl font-semibold text-ink">Sign in</h1>
        <p className="mt-1 text-sm text-muted">
          Sign in to start planning. New accounts need a university email address — with Google,
          pick your school account.
        </p>

        {pending ? (
          <form onSubmit={handleVerifySubmit} className="mt-6 space-y-3" noValidate>
            <p className="text-sm text-ink">
              We emailed an {EMAIL_CODE_LENGTH}-digit code to{" "}
              <span className="font-semibold break-all">{pending.email}</span>. Enter it here.
            </p>
            <p className="text-xs text-muted">
              Not there after a minute? Check Junk or Spam. You can switch to your mail app — this
              page will wait for you.
            </p>
            <label htmlFor="email-code" className="sr-only">
              {EMAIL_CODE_LENGTH}-digit code
            </label>
            <input
              id="email-code"
              ref={codeInput}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              autoFocus
              enterKeyHint="go"
              placeholder={"0".repeat(EMAIL_CODE_LENGTH)}
              value={code}
              onChange={(e) => handleCodeChange(e.target.value)}
              disabled={loading === "verify"}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
              className="min-h-12 w-full rounded-lg border border-border bg-surface px-3.5 py-2.5 text-center font-mono text-2xl tracking-[0.3em] text-ink tabular-nums placeholder:text-border focus:border-primary focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading !== null || code.length === 0}
              className="btn btn-primary btn-lg min-h-11 w-full"
            >
              {loading === "verify" ? "Checking…" : "Sign in"}
            </button>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleResend}
                disabled={loading !== null || resendIn > 0}
                className="btn btn-ghost btn-md min-h-11"
              >
                {loading === "resend"
                  ? "Sending…"
                  : resendIn > 0
                    ? `Send a new code in ${resendIn}s`
                    : "Send a new code"}
              </button>
              <button
                type="button"
                onClick={changeEmail}
                disabled={loading === "verify"}
                className="min-h-11 px-2 text-sm font-medium text-primary underline"
              >
                Use a different email
              </button>
            </div>
            {info && !error && (
              <p role="status" className="text-sm text-success">
                {info}
              </p>
            )}
          </form>
        ) : (
          <>
            <button
              type="button"
              onClick={handleGoogle}
              disabled={loading !== null}
              className="btn btn-secondary btn-lg mt-6 min-h-11 w-full"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
                <path
                  fill="#4285F4"
                  d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.9c1.7-1.56 2.7-3.86 2.7-6.62z"
                />
                <path
                  fill="#34A853"
                  d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.9-2.26c-.8.54-1.83.86-3.06.86-2.35 0-4.34-1.59-5.05-3.72H.96v2.33A9 9 0 0 0 9 18z"
                />
                <path
                  fill="#FBBC05"
                  d="M3.95 10.7A5.4 5.4 0 0 1 3.67 9c0-.59.1-1.17.28-1.7V4.97H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.03l2.99-2.33z"
                />
                <path
                  fill="#EA4335"
                  d="M9 3.58c1.32 0 2.51.46 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.97l2.99 2.33C4.66 5.17 6.65 3.58 9 3.58z"
                />
              </svg>
              Continue with Google
            </button>

            <div className="my-5 flex items-center gap-3 text-xs text-muted">
              <div className="h-px flex-1 bg-border" />
              or
              <div className="h-px flex-1 bg-border" />
            </div>

            <form onSubmit={handleSendCode} className="space-y-3">
              <input
                type="email"
                required
                autoComplete="email"
                inputMode="email"
                enterKeyHint="send"
                aria-label="University email"
                placeholder="you@school.edu"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setNotAcademicHint(false);
                  setRejection(null);
                  setError(null);
                }}
                onBlur={handleEmailBlur}
                className="min-h-11 w-full rounded-lg border border-border bg-surface px-3.5 py-2.5 text-base text-ink sm:text-sm placeholder:text-muted focus:border-primary focus:outline-none"
              />
              {notAcademicHint && !rejection && (
                <div className="rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs text-warning">
                  <p>{NOT_ACADEMIC_MESSAGE}</p>
                  <p className="mt-1 text-muted">
                    Already have an account with this address? Send the code anyway — existing
                    accounts still sign in.
                  </p>
                </div>
              )}
              <button type="submit" disabled={loading !== null} className="btn btn-primary btn-lg min-h-11 w-full">
                {loading === "email" ? "Sending…" : "Email me a sign-in code"}
              </button>
            </form>
          </>
        )}

        {rejection && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger"
          >
            <p>{rejection === "not_academic" ? NOT_ACADEMIC_MESSAGE : SIGNUP_FAILED_MESSAGE}</p>
            <p className="mt-2 text-ink">
              {rejection === "not_academic"
                ? "School not recognized? Email Parker at "
                : "Used your university email and still seeing this? Email Parker at "}
              <a
                href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Add my school to WhereNext")}`}
                className="font-medium text-primary underline"
              >
                {SUPPORT_EMAIL}
              </a>
              {rejection === "not_academic" ? " and your school's domain will be added." : "."}
            </p>
          </div>
        )}

        {error && (
          <p id="login-error" role="alert" className="mt-4 text-sm text-danger">
            {error}
          </p>
        )}

        <p className="mt-6 text-xs text-muted">
          No password needed — we&apos;ll email you a code. Your plans on this
          device carry over automatically once you&apos;re signed in.
        </p>
      </div>
    </div>
  );
}
