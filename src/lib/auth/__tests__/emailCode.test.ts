import { describe, expect, it } from "vitest";
import {
  CODE_LIFETIME_MS,
  EMAIL_CODE_LENGTH,
  PENDING_KEY,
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
  type CodeProblem,
} from "../emailCode";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const NOW = 1_800_000_000_000;

describe("code length", () => {
  it("matches the Email OTP Length set in Supabase (8)", () => {
    expect(EMAIL_CODE_LENGTH).toBe(8);
  });
});

describe("normalizeCode", () => {
  it.each([
    ["12345678", "12345678"],
    ["1234 5678", "12345678"],
    ["1234-5678", "12345678"],
    [" 12345678\n", "12345678"],
    ["Your code is 12345678", "12345678"],
    ["123456789", "12345678"],
    ["abc", ""],
    ["１２３", ""], // full-width digits aren't what Supabase sends
  ])("%j → %j", (input, expected) => {
    expect(normalizeCode(input)).toBe(expected);
  });

  it("keeps a partial code as typed", () => {
    expect(normalizeCode("123")).toBe("123");
  });
});

describe("isCompleteCode", () => {
  it("needs exactly the configured number of digits", () => {
    expect(isCompleteCode("12345678")).toBe(true);
    expect(isCompleteCode("1234567")).toBe(false);
    expect(isCompleteCode("123456789")).toBe(false);
    expect(isCompleteCode("1234567a")).toBe(false);
  });
});

describe("classifySendError", () => {
  it("reads the per-address cooldown and its seconds", () => {
    expect(
      classifySendError({
        code: "over_email_send_rate_limit",
        status: 429,
        message: "For security purposes, you can only request this after 24 seconds.",
      })
    ).toEqual({ kind: "cooldown", seconds: 24 });
  });

  it("tells the project-wide hourly cap apart from the cooldown (same error code)", () => {
    expect(
      classifySendError({ code: "over_email_send_rate_limit", status: 429, message: "email rate limit exceeded" })
    ).toEqual({ kind: "hourly_limit" });
  });

  it("treats a general request limit as too many tries", () => {
    expect(classifySendError({ code: "over_request_rate_limit", status: 429, message: "Request rate limit reached" }))
      .toEqual({ kind: "too_many_tries" });
  });

  it("treats a mail-server failure as send_failed (the '{}' seen on Dec 12)", () => {
    expect(classifySendError({ code: "unexpected_failure", status: 500, message: "{}" })).toEqual({
      kind: "send_failed",
    });
  });

  it("spots a dropped connection", () => {
    expect(classifySendError({ name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" })).toEqual({
      kind: "network",
    });
  });

  it("falls back to unknown", () => {
    expect(classifySendError({ status: 400, message: "something new" })).toEqual({ kind: "unknown" });
  });
});

describe("classifyVerifyError", () => {
  const otpExpired = { code: "otp_expired", status: 403, message: "Token has expired or is invalid" };

  it("calls a recent code that fails 'wrong'", () => {
    expect(classifyVerifyError(otpExpired, NOW - 5 * 60_000, NOW)).toEqual({ kind: "wrong_code" });
  });

  it("calls a code older than its lifetime 'expired'", () => {
    expect(classifyVerifyError(otpExpired, NOW - CODE_LIFETIME_MS, NOW)).toEqual({ kind: "expired" });
  });

  it("says 'wrong' when it doesn't know when the code was sent", () => {
    expect(classifyVerifyError(otpExpired, null, NOW)).toEqual({ kind: "wrong_code" });
  });

  it("handles too many guesses and network errors", () => {
    expect(classifyVerifyError({ code: "over_request_rate_limit", status: 429 }, NOW, NOW)).toEqual({
      kind: "too_many_tries",
    });
    expect(classifyVerifyError({ status: 0, message: "Load failed" }, NOW, NOW)).toEqual({ kind: "network" });
  });
});

describe("problemMessage", () => {
  const all: CodeProblem[] = [
    { kind: "cooldown", seconds: 1 },
    { kind: "cooldown", seconds: 42 },
    { kind: "hourly_limit" },
    { kind: "too_many_tries" },
    { kind: "wrong_code" },
    { kind: "expired" },
    { kind: "network" },
    { kind: "send_failed" },
    { kind: "unknown" },
  ];

  it.each(all)("has plain-English copy for %j, never a raw Supabase string", (problem) => {
    const text = problemMessage(problem);
    expect(text.length).toBeGreaterThan(20);
    expect(text).not.toMatch(/otp|token|rate limit|429|\{\}/i);
  });

  it("shows the countdown, singular and plural", () => {
    expect(problemMessage({ kind: "cooldown", seconds: 1 })).toContain("1 second.");
    expect(problemMessage({ kind: "cooldown", seconds: 42 })).toContain("42 seconds.");
  });
});

describe("pending code state", () => {
  it("round-trips through storage", () => {
    const storage = memoryStorage();
    const pending = pendingAfterSend("a@illinois.edu", NOW);
    savePending(storage, pending);
    expect(loadPending(storage, NOW + 10_000)).toEqual(pending);
  });

  it("sets the resend time from the cooldown", () => {
    expect(pendingAfterSend("a@illinois.edu", NOW, 60).resendAt).toBe(NOW + 60_000);
  });

  it("drops (and clears) a wait whose code has expired", () => {
    const storage = memoryStorage();
    savePending(storage, pendingAfterSend("a@illinois.edu", NOW));
    expect(loadPending(storage, NOW + CODE_LIFETIME_MS)).toBeNull();
    expect(storage.data.has(PENDING_KEY)).toBe(false);
  });

  it.each([
    ["not json", "{"],
    ["wrong shape", JSON.stringify({ email: "a@illinois.edu" })],
    ["no @", JSON.stringify({ email: "nope", sentAt: NOW, resendAt: NOW })],
    ["from the future", JSON.stringify({ email: "a@illinois.edu", sentAt: NOW + 3_600_000, resendAt: NOW })],
  ])("ignores and clears a malformed value (%s)", (_label, raw) => {
    const storage = memoryStorage({ [PENDING_KEY]: raw });
    expect(loadPending(storage, NOW)).toBeNull();
    expect(storage.data.has(PENDING_KEY)).toBe(false);
  });

  it("clearPending removes it", () => {
    const storage = memoryStorage();
    savePending(storage, pendingAfterSend("a@illinois.edu", NOW));
    clearPending(storage);
    expect(loadPending(storage, NOW)).toBeNull();
  });

  it("survives storage that throws (private browsing)", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(() => savePending(broken, pendingAfterSend("a@illinois.edu", NOW))).not.toThrow();
    expect(loadPending(broken, NOW)).toBeNull();
    expect(() => clearPending(broken)).not.toThrow();
  });
});

describe("secondsUntilResend", () => {
  it("counts down in whole seconds and stops at 0", () => {
    const pending = { resendAt: NOW + 60_000 };
    expect(secondsUntilResend(pending, NOW)).toBe(60);
    expect(secondsUntilResend(pending, NOW + 59_001)).toBe(1);
    expect(secondsUntilResend(pending, NOW + 60_000)).toBe(0);
    expect(secondsUntilResend(pending, NOW + 90_000)).toBe(0);
    expect(secondsUntilResend(null, NOW)).toBe(0);
  });
});
