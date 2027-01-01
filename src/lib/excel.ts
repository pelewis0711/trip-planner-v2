// Direct port of v1's Excel export (reference-v1-app.html:1787-1960), using the
// `xlsx` package (installed from SheetJS's own CDN — the npm-registry release is
// frozen on an old, unpatched build) instead of a CDN <script> loaded at runtime.
import { searchCity } from "@/lib/calc/searchCity";
import type { CellObject } from "xlsx";
import type { Plan } from "@/lib/store/plan";
import { usePlanStore } from "@/lib/store/plan";
import type { Slot } from "@/data/slots";
import { getSlotsForPlan, describeTerm } from "@/lib/calc/semester";
import { makeCtx } from "@/lib/calc/context";
import {
  actualEntered,
  blendedSlot,
  blendedTotals,
  grandTotals,
  slotCosts,
  travelersFor,
  type SlotCosts,
} from "@/lib/calc/costs";
import { liveSlotCosts, liveAdjustedGrandTotals } from "@/lib/calc/livePricing";
import type { LivePrice } from "@/lib/store/livePrices";
import { hotelKey, type LiveHotelPrice } from "@/lib/store/liveHotelPrices";
import { daysOf, foodTiers, lodgingTiers } from "@/lib/calc/cost";
import { SCHENGEN, schengenDays } from "@/lib/calc/schengen";
import { resolveHome } from "@/lib/resolveHome";
import { convert, formatMoney, SYMBOLS, RATES_AS_OF } from "@/lib/calc/currency";
import { slotWarnings } from "@/lib/calc/warnings";
import { pickedActivities } from "@/lib/calc/activities";
import { iso, nice, stopDates, legDateFor, slotYear, crossesNewYear } from "@/lib/calc/dates";
import { BAGS } from "@/lib/calc/pricing";
import {
  airbnbUrl,
  bookingComUrl,
  getYourGuideUrl,
  googleFlightsUrl,
  hostelworldUrl,
  mapsBestDishUrl,
  STATIC_LINKS,
} from "@/lib/calc/booking";

type Row = (string | number | CellObject)[];

const MONTH_NAMES = [
  "", "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const XL = (label: string, url: string): CellObject => ({
  v: label,
  t: "s",
  l: { Target: url, Tooltip: url },
});

export function buildXlsxSheets(
  plan: Plan,
  livePrices: Record<string, LivePrice> = {},
  liveHotelPrices: Record<string, LiveHotelPrice> = {}
) {
  const ctx = makeCtx(plan.home, plan.bag);
  const slots = getSlotsForPlan(plan);
  const ordered = slots.filter((s) => plan.placements[s.id]?.stops.length);

  // Slot.s/.e are [month, day] with no year, so each slot's year comes from
  // slotYear: a fall semester can run into January of the next one.
  const semYear = plan.semester ? Number(plan.semester.start.slice(0, 4)) : 2027;
  const semStartMonth = plan.semester ? Number(plan.semester.start.slice(5, 7)) : 1;
  const semEndYear = plan.semester ? Number(plan.semester.end.slice(0, 4)) : 2027;
  const semEndMonth = plan.semester ? Number(plan.semester.end.slice(5, 7)) : 5;
  const yearLabel = semEndYear > semYear ? `${semYear}–${semEndYear}` : String(semYear);
  const yearOf = (s: Slot) => slotYear(s, plan.semester);

  const useLive = !!plan.useLivePrices;
  const defaultTravelers = plan.defaultTravelers ?? 1;
  const travelersOf = (s: Slot) => travelersFor(plan.placements[s.id], defaultTravelers);
  const costsFor = (s: Slot): SlotCosts & { liveLegIndexes: Set<number> } =>
    useLive
      ? liveSlotCosts(s.id, s, plan.placements[s.id].stops, ctx, plan.semester, livePrices, travelersOf(s))
      : { ...slotCosts(s.id, plan.placements[s.id].stops, ctx, travelersOf(s)), liveLegIndexes: new Set<number>() };

  const routeOf = (s: Slot) =>
    plan.placements[s.id].stops.map((st) => ctx.tripOf(st.tripId)?.n ?? "?").join(" → ");
  const nightsOf = (s: Slot) =>
    plan.placements[s.id].stops.reduce((n, st) => n + (st.nights || 0), 0);
  const flagsOf = (s: Slot) => {
    const stops = plan.placements[s.id]?.stops ?? [];
    const legs = slotCosts(s.id, stops, ctx, travelersOf(s)).legs;
    return slotWarnings(s, stops, legs, ctx.tripOf, yearOf(s))
      .map((w) => (w.lv === "red" ? "⚠ " : "◔ ") + w.msg)
      .join("  |  ");
  };
  const g = useLive
    ? liveAdjustedGrandTotals(plan.placements, ctx, slots, plan.semester, livePrices, defaultTravelers)
    : grandTotals(plan.placements, ctx, defaultTravelers);
  const nightsAll = ordered.reduce((n, s) => n + nightsOf(s), 0);
  const today = new Date().toLocaleDateString();

  /* ---- Sheet 1: Budget ---- */
  const bt = blendedTotals(plan.placements, ctx, defaultTravelers);
  const homeC = resolveHome(plan.home)?.country || plan.home;
  const schD = schengenDays(plan.placements, plan.home, ctx.tripOf);
  // Phase 9: a global profile setting (Settings), not per-plan -- Schengen/
  // Eurail rows only make sense for someone actually studying in Europe.
  const studyingInEurope = usePlanStore.getState().defaultStudyingInEurope;
  const currency = usePlanStore.getState().defaultCurrency;
  const term = describeTerm(plan.semester);
  // Display-only: every number below is computed in USD by the calc engine
  // (untouched) and converted just for this cell, same as everywhere else
  // in the app -- see src/lib/calc/currency.ts.
  const XM = (n: number): CellObject => ({
    v: Math.round(convert(n, currency)),
    t: "n",
    z: `"${SYMBOLS[currency]}"#,##0`,
  });

  const bud: Row[] = [
    [`STUDY ABROAD BUDGET — ${plan.name || "Plan"}`],
    ["Home base", plan.home],
    ["Semester", term ? `${term.season} ${term.year} (${plan.semester!.start} to ${plan.semester!.end})` : "Not set yet"],
    [
      "Currency",
      currency === "USD"
        ? "USD, per person (group totals shown alongside where travelers > 1)"
        : `${currency}, per person, converted from USD at an approximate rate (as of ${RATES_AS_OF}) — not live FX`,
    ],
    ["Exported", today],
    [
      "Flight pricing includes",
      `${BAGS[plan.bag][0]}, seasonal peak multipliers, and secondary-airport transfers where relevant`,
    ],
    [
      "Live prices",
      useLive
        ? "ON — Travel/Slot total columns use a live fare where one was found (see Live? column); estimate otherwise"
        : "OFF — all numbers below are algorithmic estimates, no live fares",
    ],
    [],
    ["Slot", "Dates", "Route", "Nights", "Travelers", "Travel", "Lodging", "Lodging (group)", "Food", "Activities", "Slot total", "Slot total (group)", "Actual (booked)", "Variance", "Live?", "Flags"],
  ];
  ordered.forEach((s) => {
    const c = costsFor(s);
    const travelers = travelersOf(s);
    const booked = actualEntered(plan.placements[s.id]);
    const bl = blendedSlot(s.id, plan.placements[s.id], ctx, travelers);
    const liveNote = c.liveLegIndexes.size
      ? `live (${c.liveLegIndexes.size}/${c.legs.filter((l) => l.mode === "flight").length} flight legs)`
      : "";
    bud.push([
      s.label, s.date, routeOf(s), nightsOf(s), travelers,
      XM(c.travel), XM(c.lodg), XM(c.lodg * travelers), XM(c.food), XM(c.act), XM(c.total), XM(c.total * travelers),
      booked ? XM(bl) : "", booked ? XM(bl - c.total) : "", liveNote, flagsOf(s),
    ]);
  });
  const buf = g.total * 0.12;
  bud.push(
    [],
    ["TOTALS", "", "", nightsAll, "", XM(g.travel), XM(g.lodg), XM(g.lodgGroup), XM(g.food), XM(g.act), XM(g.total), XM(g.totalGroup), bt.booked ? XM(bt.blend) : "", bt.booked ? XM(bt.blend - bt.est) : ""],
    [],
    ["Trips subtotal (estimates, per person)", "", "", "", "", "", "", "", "", "", XM(g.total)],
    ["Trips subtotal (estimates, group)", "", "", "", "", "", "", "", "", "", XM(g.totalGroup)],
    ["Projected spend (booked actuals where entered, per person)", "", "", "", "", "", "", "", "", "", XM(bt.blend)],
    ["+12% contingency buffer", "", "", "", "", "", "", "", "", "", XM(buf)],
    ...(studyingInEurope ? [["Rail pass (optional, not included)"] as Row] : []),
    ["ESTIMATED GRAND TOTAL (projection + buffer, per person)", "", "", "", "", "", "", "", "", "", XM(bt.blend + buf)],
    []
  );
  if (plan.budget) {
    bud.push(
      ["Travel budget cap (per person)", "", "", "", "", "", "", "", "", "", XM(plan.budget)],
      ["Remaining vs budget (projection, per person)", "", "", "", "", "", "", "", "", "", XM(plan.budget - bt.blend)]
    );
  }
  bud.push(
    ["Cost per night away (per person)", "", "", "", "", "", "", "", "", "", nightsAll ? XM(g.total / nightsAll) : "—"],
    ...(studyingInEurope
      ? [
          [
            `🛂 Schengen days used (${SCHENGEN.has(homeC) ? `outside ${homeC}` : "in the Schengen area"})`,
            "", "", "", "", "", "", "", "", "",
            `${schD} of 90 per 180${schD > 90 ? " — OVER THE LEGAL LIMIT" : schD > 80 ? " — cutting it close" : ""}`,
          ] as Row,
        ]
      : []),
    [`Note: excludes normal weekday living costs in ${plan.home}.`]
  );
  if (!ordered.length) bud.push([], ["(No trips scheduled in this plan yet — fill the calendar and re-export.)"]);

  /* ---- Sheet 2: Travel Plan (detailed) ---- */
  const tp: Row[] = [
    [`DETAILED TRAVEL PLAN — ${plan.name || "Plan"}`],
    [
      useLive
        ? `Costs use live fares where found (marked LIVE below), estimated otherwise. USD per person. Routes auto-computed ${plan.home} → stops → ${plan.home}.`
        : `All costs estimated, USD per person. Routes auto-computed ${plan.home} → stops → ${plan.home}.`,
    ],
    [],
  ];
  ordered.forEach((s) => {
    const stops = plan.placements[s.id].stops;
    const c = costsFor(s);
    const travelers = travelersOf(s);
    const stopSd = stopDates(s, stops, yearOf(s));
    const multi = stops.length > 1;
    tp.push([`■ ${s.label} — ${s.date}${s.note ? `  (${s.note})` : ""}`]);
    tp.push(["Route", [plan.home, ...stops.map((st) => ctx.tripOf(st.tripId)?.n ?? "?"), plan.home].join(" → ")]);
    if (travelers > 1) tp.push(["Travelers", `${travelers} (lodging split, food/activities/travel per person)`]);
    const fl = flagsOf(s);
    if (fl) tp.push(["⚠ Check", fl]);
    tp.push(["Booking tip", timingTipFor(s)]);
    tp.push(["", "Travel legs:", "From", "To", "Mode", "~km", "Est. cost", "Pricing notes"]);
    c.legs.forEach((l, i) =>
      tp.push([
        "", "", l.from, l.to, l.mode, l.km || "", XM(l.cost),
        c.liveLegIndexes.has(i) ? `LIVE${l.note ? " · " + l.note : ""}` : l.note || "",
      ])
    );
    stops.forEach((st, si) => {
      const t = ctx.tripOf(st.tripId);
      if (!t) return;
      tp.push(["", `${multi ? `Stop ${si + 1}: ` : ""}${t.n}, ${t.c} — ${st.nights === 0 ? "day trip" : `${st.nights} night${st.nights > 1 ? "s" : ""}`}`]);
      if (st.nights > 0) {
        const lt = lodgingTiers(t.ci, travelers)[st.l];
        const perPerson = lt[1] * st.nights;
        const isLiveTier = st.l === 2 || st.l === 3;
        const sdi = stopSd[si];
        const liveHit = isLiveTier && sdi
          ? liveHotelPrices[hotelKey(t.n, iso(sdi.in), iso(sdi.out), travelers, st.l === 2 ? "private" : "boutique")]
          : undefined;
        const liveNote = liveHit && liveHit.price !== null ? `LIVE: ${formatMoney(liveHit.price, currency)}` : isLiveTier ? "estimate (live price not checked yet)" : "estimate (no free live-price API for this tier)";
        tp.push([
          "", "", `Lodging (per person)`, `${lt[0]} × ${st.nights}n`, XM(perPerson),
          travelers > 1 ? `${formatMoney(perPerson * travelers, currency)} for ${travelers} — ${liveNote}` : liveNote,
        ]);
      }
      const ft = foodTiers(t.ci)[st.fd];
      const dys = daysOf(st.nights);
      tp.push(["", "", "Food", `${ft[0]} × ${dys}d`, XM(ft[1] * dys)]);
      // Bucket list -- reference price only, already covered by the Food
      // tier row above; not summed into SLOT TOTAL (see costs.ts slotCosts).
      t.f.forEach(([name, price], i) => { if (st.sig[i]) tp.push(["", "", "Bucket list (ref, not counted)", name, XM(price)]); });
      pickedActivities(t, st.act).forEach(({ name, price, listed }) => {
        tp.push(["", "", "Activity", listed ? name : `${name} (no longer listed)`, price ? XM(price) : listed ? "free" : "not counted"]);
      });
    });
    tp.push([
      "", "SLOT TOTAL (per person)", "", "", "", "", XM(c.total),
      travelers > 1 ? `${formatMoney(c.total * travelers, currency)} for ${travelers} total` : "",
    ]);
    tp.push([]);
  });
  if (!ordered.length) tp.push(["(No trips scheduled yet.)"]);

  /* ---- Sheet 3: Calendar (month grid) ---- */

  const cal: Row[] = [
    [`SEMESTER CALENDAR — ${yearLabel} (${plan.name || "Plan"})`],
    ["Trips appear on every day they cover."],
    [],
  ];
  const daySlot = (d: Date): string | null => {
    for (const s of slots) {
      const sd = new Date(yearOf(s), s.s[0] - 1, s.s[1]);
      const ed = new Date(yearOf(s) + (crossesNewYear(s) ? 1 : 0), s.e[0] - 1, s.e[1]);
      if (d >= sd && d <= ed && plan.placements[s.id]?.stops.length) return routeOf(s);
    }
    return null;
  };
  // Months counted from year 0, so the range carries on past December.
  for (let i = semYear * 12 + semStartMonth - 1; i <= semEndYear * 12 + semEndMonth - 1; i++) {
    const y = Math.floor(i / 12);
    const m = (i % 12) + 1;
    cal.push([`${MONTH_NAMES[m]} ${y}`]);
    cal.push(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    const dim = new Date(y, m, 0).getDate();
    let week: string[] = ["", "", "", "", "", "", ""];
    for (let d = 1; d <= dim; d++) {
      const dt = new Date(y, m - 1, d);
      const dow = (dt.getDay() + 6) % 7;
      const r = daySlot(dt);
      week[dow] = r ? `${d} · ${r}` : String(d);
      if (dow === 6 || d === dim) {
        cal.push(week);
        week = ["", "", "", "", "", "", ""];
      }
    }
    cal.push([]);
  }

  /* ---- Sheet 4: Calendar (weekend/slot list) ---- */
  const wk: Row[] = [
    [`SLOT-BY-SLOT CALENDAR — ${plan.name || "Plan"}`],
    [],
    ["Slot", `Dates (${yearLabel})`, "Type", "Note", "Route", "Places", "Nights", "Travelers", "Cost (per person)", "Cost (group)", "Warnings"],
  ];
  slots.forEach((s) => {
    const filled = plan.placements[s.id]?.stops.length;
    const c = filled ? costsFor(s) : null;
    const travelers = filled ? travelersOf(s) : 1;
    wk.push([
      s.label, s.date, s.kind, s.note || "",
      filled ? routeOf(s) : "— free —",
      filled ? plan.placements[s.id].stops.length : "",
      filled ? nightsOf(s) : "",
      filled ? travelers : "",
      filled && c ? XM(c.total) : "",
      filled && c && travelers > 1 ? XM(c.total * travelers) : "",
      filled ? flagsOf(s) : "",
    ]);
  });

  /* ---- Sheet 5: Booking links ---- */
  const lk: Row[] = [
    [`BOOKING LINKS — ${plan.name || "Plan"}`],
    ["Blue cells are clickable hyperlinks. Search links open pre-filled for the right city/route."],
    [],
  ];
  const legsWithDates = (s: Slot) => {
    const stops = plan.placements[s.id].stops;
    const legs = slotCosts(s.id, stops, ctx, travelersOf(s)).legs;
    const sd = stopDates(s, stops, yearOf(s));
    return legs.map((l, i) => ({ ...l, d: legDateFor(sd, stops.length, legs.length, i) }));
  };

  lk.push(["✈️ FLIGHTS"]);
  lk.push(["Slot", "Leg", "Date", "Pricing notes", "Link"]);
  let anyFlight = false;
  ordered.forEach((s) => {
    legsWithDates(s)
      .filter((l) => l.mode === "flight")
      .forEach((l) => {
        anyFlight = true;
        lk.push([s.label, `${l.from} → ${l.to}`, l.d ? nice(l.d) : "", l.note || "", XL("Google Flights", googleFlightsUrl(l.from, l.to, l.d))]);
      });
  });
  if (anyFlight) {
    lk.push(["(all flights)", "fare alerts & budget carriers", "", "", XL("Skyscanner", STATIC_LINKS.skyscanner), XL("Kiwi", STATIC_LINKS.kiwi), XL("Ryanair", STATIC_LINKS.ryanair), XL("Wizz Air", STATIC_LINKS.wizzair)]);
  } else {
    lk.push(["(no flight legs in this plan)"]);
  }

  lk.push([], ["🚆 TRAINS & BUSES"], ["Slot", "Leg", "~km", "Search 1", "Search 2", "Search 3"]);
  let anyRail = false;
  ordered.forEach((s) => {
    slotCosts(s.id, plan.placements[s.id].stops, ctx, travelersOf(s)).legs
      .filter((l) => l.mode === "train/bus")
      .forEach((l) => {
        anyRail = true;
        lk.push([s.label, `${l.from} → ${l.to}`, l.km || "", XL("Omio", STATIC_LINKS.omio), XL("Trainline", STATIC_LINKS.trainline), XL("FlixBus", STATIC_LINKS.flixbus)]);
      });
  });
  if (!anyRail) lk.push(["(no rail/bus legs in this plan)"]);

  lk.push([], ["🛏️ LODGING (estimate) — links open with your dates + travelers pre-filled"], ["Slot", "City", "Check-in", "Check-out", "Nights", "Travelers", "Tier chosen", "Search 1", "Search 2", "Search 3"]);
  let anyStay = false;
  ordered.forEach((s) => {
    const sd = stopDates(s, plan.placements[s.id].stops, yearOf(s));
    const travelers = travelersOf(s);
    plan.placements[s.id].stops.forEach((st, i) => {
      if (st.nights < 1) return;
      const t = ctx.tripOf(st.tripId);
      if (!t) return;
      anyStay = true;
      const ci = iso(sd[i].in);
      const co = iso(sd[i].out);
      lk.push([
        s.label, t.n, ci, co, st.nights, travelers, lodgingTiers(t.ci, travelers)[st.l][0],
        XL("Hostelworld", hostelworldUrl(t.n, ci, co, travelers)),
        XL("Booking.com", bookingComUrl(t.n, ci, co, travelers)),
        XL("Airbnb", airbnbUrl(t.n, ci, co, travelers)),
      ]);
    });
  });
  if (!anyStay) lk.push(["(no overnight stays in this plan)"]);

  lk.push([], ["🎟️ ACTIVITIES — selected items link to a pre-filled search; city rows cover everything else"], ["Slot", "City", "Activity", "Est. price", "Link"]);
  ordered.forEach((s) => {
    plan.placements[s.id].stops.forEach((st) => {
      const t = ctx.tripOf(st.tripId);
      if (!t) return;
      lk.push([s.label, t.n, `(all ${t.n} activities & tickets)`, "", XL("GetYourGuide", getYourGuideUrl(t.n))]);
      pickedActivities(t, st.act).forEach(({ name, price, listed }) => {
        if (listed) lk.push([s.label, t.n, name, price ? XM(price) : "free", XL("Find tickets", getYourGuideUrl(`${name} ${searchCity(t.n)}`))]);
      });
    });
  });

  lk.push([], ["🍽️ BUCKET LIST — where to find each dish (Google Maps search)"], ["Slot", "City", "Dish", "Ref. price (covered by food tier)", "Link"]);
  let anyFood = false;
  ordered.forEach((s) => {
    plan.placements[s.id].stops.forEach((st) => {
      const t = ctx.tripOf(st.tripId);
      if (!t) return;
      t.f.forEach(([name, price], i) => {
        if (st.sig[i]) {
          anyFood = true;
          lk.push([s.label, t.n, name, XM(price), XL("Find on Maps", mapsBestDishUrl(name, t.n))]);
        }
      });
    });
  });
  if (!anyFood) lk.push(["(no bucket-list dishes selected)"]);

  lk.push(
    [], ["⏰ WHEN TO BOOK — cheat sheet"],
    ["Flights", "4–8 weeks out; holiday weekends (St Pat's, spring break) 2–3 months. Fly Tue/Wed. Set fare alerts."],
    ["Trains/buses", "Short hops: anytime. High-speed (AVE, Frecce, TGV) cheapest when booking opens ~2–3 months out."],
    ["Stays", "3–6 weeks ahead; event weekends 2–3 months. Use free-cancellation rates and rebook if prices drop."],
    ["Activities", "Timed-entry icons (Alhambra, Sagrada Família, Vatican, Last Supper, Anne Frank) sell out — 3–8 weeks ahead."]
  );

  return { bud, tp, cal, wk, lk };
}

// v1's timingTip (reference-v1-app.html:1582-1588) — kept local since booking.ts's
// version takes a Slot and this needs no extra deps.
function timingTipFor(s: Slot): string {
  if (s.id === "sSP")
    return "🍀 St. Patrick's Day spikes Dublin prices hard — book flights AND hostels 2–3 months out (by mid-December). Dublin dorms hit €60+ and sell out first.";
  if (s.kind === "break")
    return "Spring break is peak season. Lock your outbound + return flights and the first/last-city beds 2–3 months ahead. Spain's high-speed AVE trains are cheapest the day the timetable opens (~2 months prior) — buy early.";
  if (s.kind === "post")
    return "Late-May post-finals trends warm and pricey for islands. Book Greek/beach flights and any ferries 6–8 weeks out; Santorini & Mykonos stays sell out first.";
  if (s.kind === "special")
    return "Midweek trip — Tuesday/Wednesday flights are usually the cheapest of the week. Aim to book ~4–6 weeks ahead.";
  return "Weekend citybreak: budget flights are usually cheapest ~4–6 weeks out and climb steeply in the final 2 weeks. Midweek or early-Saturday departures save the most.";
}

export async function exportPlanXlsx(
  plan: Plan,
  livePrices: Record<string, LivePrice> = {},
  liveHotelPrices: Record<string, LiveHotelPrice> = {}
) {
  const XLSX = await import("xlsx");
  const sheets = buildXlsxSheets(plan, livePrices, liveHotelPrices);
  const wb = XLSX.utils.book_new();
  const add = (aoa: Row[], name: string, cols: number[]) => {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = cols.map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  add(sheets.bud, "Budget", [26, 20, 44, 8, 10, 10, 10, 14, 10, 12, 12, 16, 13, 10, 20, 60]);
  add(sheets.tp, "Travel Plan", [14, 34, 16, 30, 12, 8, 10, 34]);
  add(sheets.cal, "Calendar (Months)", [22, 22, 22, 22, 22, 22, 22]);
  add(sheets.wk, "Calendar (Weekends)", [16, 22, 9, 26, 44, 7, 7, 10, 12, 12, 55]);
  add(sheets.lk, "Booking Links", [16, 26, 13, 13, 10, 10, 20, 16, 14, 14]);
  XLSX.writeFile(wb, `${(plan.name || "plan").replace(/[^\w-]+/g, "_")}_Travel_Plan.xlsx`);
}
