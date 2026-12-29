// Phase 6: term-based smart defaults for onboarding's dates-confirmation
// step, used whenever the chosen host university isn't in the seed database
// (src/data/universitySemesters.ts) -- or wasn't matched yet because the
// user skipped that field. Every date produced here is still fully editable
// (see src/components/SemesterDatesForm.tsx), this just gives a reasonable
// starting point instead of a blank form.
import { MONTH_ABBR, type CustomBreak, type SemesterConfig } from "./semester";

export type Term = "fall" | "spring" | "winter";

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** The year of the `term` a student most likely means on `today`: the one that's
 * coming, or the one that's on while it's in its first two months or so -- "fall"
 * is 2026 in July and in October 2026, but 2027 in November. */
function nextYearFor(term: Term, today: Date): number {
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  if (term === "fall") return m <= 10 ? y : y + 1;
  if (term === "winter") return m === 1 ? y : y + 1; // over by February
  // spring runs Jan-May of a year; once March passes, the next
  // instance is next year's
  return m <= 3 ? y : y + 1;
}

/** Typical late-Jan-late-May spring / late-Aug-mid-Dec fall / short January
 * winter window, for the nearest upcoming instance of that term. A
 * post-finals break (last ~9 days before `end`) is always included, since
 * every plan gets one regardless of source. */
export function smartDefaultSemester(term: Term, today: Date = new Date()): SemesterConfig {
  return usualDates(term, nextYearFor(term, today));
}

function usualDates(term: Term, y: number): SemesterConfig {
  let start: string;
  let end: string;
  if (term === "fall") {
    start = iso(y, 8, 25);
    end = iso(y, 12, 12);
  } else if (term === "spring") {
    start = iso(y, 1, 24);
    end = iso(y, 5, 24);
  } else {
    start = iso(y, 1, 8);
    end = iso(y, 1, 31);
  }

  const breaks: CustomBreak[] = [postFinalsBreak(end)];
  return { start, end, breaks };
}

/** Whether these are dates the app filled in, with nothing of the student's. */
export function isUsualDates(s: SemesterConfig): boolean {
  const same = JSON.stringify([s.start, s.end, s.breaks.map((b) => [b.label, b.start, b.end, b.kind])]);
  return (["fall", "spring", "winter"] as Term[]).some((t) => {
    const u = usualDates(t, Number(s.start.split("-")[0]));
    return same === JSON.stringify([u.start, u.end, u.breaks.map((b) => [b.label, b.start, b.end, b.kind])]);
  });
}

/** "Aug 25 to Dec 12, 2027" */
export function describeDates({ start, end }: SemesterConfig): string {
  const day = (d: string) => `${MONTH_ABBR[Number(d.split("-")[1]) - 1]} ${Number(d.split("-")[2])}`;
  return `${day(start)} to ${day(end)}, ${end.split("-")[0]}`;
}

/** Computed, not researched: the last ~9 days before a program's official
 * end date, matching the AAU Spring 2027 calendar's own POST-FINALS window
 * shape (May 15-24). Known simplification -- see CLAUDE.md. */
export function postFinalsBreak(end: string, days = 9): CustomBreak {
  const [y, m, d] = end.split("-").map(Number);
  const endDate = new Date(y, m - 1, d);
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - days);
  return {
    id: "post",
    label: "POST-FINALS",
    start: iso(startDate.getFullYear(), startDate.getMonth() + 1, startDate.getDate()),
    end,
    kind: "post",
  };
}
