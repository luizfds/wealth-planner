// ---------------- "Why this number?" provenance (V4 slice 2, docs/design/v4-vision.md Move 1) ----------------
//
// Every headline figure explains itself: the figure, what it's as-of, the rows it is made of
// (each tagged logged / imported / estimated / calculated — only where that is true), where
// else the figure is used, and a question to hand Pip. These builders are pure and take the
// SAME computed objects the surfaces render (0011 — one place for each sum): the net-worth
// list and headline total, the year reconciliation, the needs-target result, and the verdict
// with the inputs it was decided from. A builder returns null when the figure doesn't exist
// yet, so an empty household is never offered $0 provenance theatre.
//
// Model: { key, title, value, display, asOf, rows, usedIn, pipQuestion, note }
//   rows: [{ label, note?, value, display, source, total? }] — money rows sum to the headline
//         where the headline is a sum; share/forecast rows say how they relate instead.
//   usedIn: [{ label, go }] — go is a route the sheet navigates to ("reports/review",
//         "expenses/bills", …), the same strings data-go carries elsewhere.
import { fmtCurrency0, fmtCurrency2, fmtDate, fmtPercent1 } from "../lib/format.js";

function r2(n){ return Math.round((Number(n) || 0) * 100) / 100 || 0; }
function money(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(Math.round(Number(n) || 0))); }
function money2(n){ return (n < 0 ? "−" : "") + fmtCurrency2.format(Math.abs(Number(n) || 0)); }
function signed2(n){ return (n < 0 ? "−" : n > 0 ? "+" : "") + fmtCurrency2.format(Math.abs(Number(n) || 0)); }

// Net worth: the Accounts list's groups (Cash · Investments · Super · Property · Other
// things · Debts) under the headline totalNetWorthValue() shows on Today and Accounts.
// Property is its full value with loans in Debts; offsets count as cash — the list's own
// rules, said on the rows. recordedDates: the last recorded date of each balance/value
// behind the groups, so freshness is the oldest of them, never an invented "updated …".
var NW_SOURCE = { cash: "logged", invest: "estimated", super: "logged", property: "estimated", other: "estimated", debts: "logged" };
var NW_NOTE = {
  cash: "Recorded balances, plus what's been logged since; offsets count here",
  invest: "Units × the last price recorded",
  super: "Balances as last recorded",
  property: "Value before loans — the loans are in Debts",
  other: "Values as entered or worked out (a car's depreciation)",
  debts: "Cards, personal loans and property loans, as last recorded"
};
export function netWorthProvenance(inp){
  inp = inp || {};
  var list = inp.list, total = r2(inp.total);
  if(!list || !list.groups || !list.groups.length) return null;
  var rows = list.groups.map(function(g){
    return { label: g.label, note: NW_NOTE[g.key] || "", value: r2(g.total), display: signed2(g.total),
      source: NW_SOURCE[g.key] || "calculated" };
  });
  // The list's total is the headline by construction; if they ever part by more than a
  // cent, the difference is a row of its own rather than a silent fudge.
  var diff = r2(total - list.total);
  if(Math.abs(diff) > 0.005) rows.push({ label: "Difference to the headline", value: diff, display: signed2(diff),
    source: "calculated", note: "Counted in the headline, not in the groups above" });
  rows.push({ label: "Net worth", value: total, display: money2(total), source: "calculated", total: true });
  var dates = (inp.recordedDates || []).filter(Boolean).sort();
  var asOf = "As of today · each balance and value as last recorded" +
    (dates.length ? (dates[0] === inp.today ? " (all recorded today)" : " (oldest " + fmtDate(dates[0], { year: true }) + ")") : "");
  return { key: "networth", title: "Net worth", value: total, display: money(total), asOf: asOf, rows: rows,
    usedIn: [{ label: "Today", go: "dashboard" }, { label: "Accounts", go: "networth" },
      { label: "Reports", go: "reports/review" }, { label: "Plan", go: "plan/projections" }],
    pipQuestion: "Why is our net worth " + money(total) + "?",
    note: "Estimates for values due a fresh recording aren't included — Accounts shows that figure separately." +
      (inp.modeName ? " You're viewing " + inp.modeName + " (what-if): today's recorded net worth is the same there — a scenario changes the future, not what you own today." : "") };
}

// Kept: the Year in review reconciliation (calc/reconcile.js) — money in, less spending by
// class, less loan interest and fees that aren't in Spending. Interest is split the way
// reconcileYear splits it: what the bank charged (from imported statements), what was
// modelled where no statement was imported, and fees charged. Money in and spending are
// logged records; nothing here claims "imported" for them, because the rows carry no such
// flag. Returns null when nothing was logged in the window at all.
export function keptProvenance(inp){
  inp = inp || {};
  var w = inp.window, r = inp.reconcile;
  if(!w || !r || (!r.moneyIn && !r.spending.total && !r.interest.total)) return null;
  var rows = [{ label: "Money in", note: "Pay, rent and the rest, as it landed", value: r2(r.moneyIn),
    display: signed2(r.moneyIn), source: "logged" }];
  [["Essentials", r.spending.needs], ["Lifestyle", r.spending.wants], ["Other spending", r.spending.other]]
    .forEach(function(x){
      if(x[1]) rows.push({ label: x[0], note: "", value: r2(-x[1]), display: signed2(-x[1]), source: "logged" });
    });
  if(r.interest.charged) rows.push({ label: "Loan interest charged", note: "As the bank charged it, from imported statements",
    value: r2(-r.interest.charged), display: signed2(-r.interest.charged), source: "imported" });
  if(r.interest.modelled) rows.push({ label: "Loan interest worked out", note: "Modelled from the loans where no statement was imported",
    value: r2(-r.interest.modelled), display: signed2(-r.interest.modelled), source: "estimated" });
  if(r.interest.fees) rows.push({ label: "Loan fees charged", note: "", value: r2(-r.interest.fees),
    display: signed2(-r.interest.fees), source: "imported" });
  rows.push({ label: "Kept", note: "", value: r2(r.kept), display: money2(r.kept), source: "calculated", total: true });
  var missing = [];
  if(r.missing && r.missing.months && r.missing.months.length)
    missing.push("nothing logged in " + r.missing.months.map(function(m){ return m.label; }).join(", "));
  if(r.missing && r.missing.balances && r.missing.balances.length)
    missing.push("some balances weren't recorded near the start or end of the year");
  return { key: "kept", title: "Kept in " + w.label, value: r2(r.kept), display: money(r.kept),
    asOf: (inp.modeName ? "Your household as it was — kept is history, so " + inp.modeName + " doesn't change it · " : "") +
      w.label + " · " + fmtDate(w.start, { year: true }) + " – " + fmtDate(w.end, { year: true }) +
      (missing.length ? " · incomplete: " + missing.join("; ") : ""),
    rows: rows,
    usedIn: [{ label: "Reports", go: "reports/review" }, { label: "Tax", go: "tax" },
      { label: "Money", go: "expenses/spending" }],
    pipQuestion: "Why did we keep " + money(r.kept) + " in " + w.label + "?",
    note: (r.interest.repaymentsAsSpending
      ? "Loan repayments are logged as spending here, so their interest is already in Spending and isn't taken off again. "
      : "") +
      "Moving money between your own accounts changes none of these totals. Super paid before tax, and values moving, aren't money in or out." };
}

// Essentials share: the needs-target result (calc/needstarget.js) over a normal month's
// plan (scenarioBudgetComposition). Both inputs are worked out from the plan and after-tax
// income — not logged actuals — so they are tagged calculated, and the as-of says so.
// Null when there is no share to explain (nothing marked Essential, or no take-home).
export function essentialsProvenance(inp){
  inp = inp || {};
  var r = inp.result;
  if(!r || r.share == null) return null;
  var rows = [
    { label: "Essentials", note: "A normal month's plan, loan repayments included", value: r2(r.needs),
      display: money(r.needs) + "/mo", source: "calculated" },
    { label: "Take-home", note: "Regular pay after tax; annual income left out", value: r2(r.income),
      display: money(r.income) + "/mo", source: "calculated" },
    { label: "Essentials share", note: "Essentials ÷ take-home", value: r.share,
      display: fmtPercent1.format(r.share), source: "calculated", total: true },
    { label: "Your target", note: "The household setting, in Settings → Preferences", value: r.target / 100,
      display: (Math.round(r.target * 10) / 10) + "%", source: "calculated" }
  ];
  if(inp.baselineResult && inp.baselineResult.share != null)
    rows.push({ label: "Essentials share in " + (inp.baselineName || "your household"), value: inp.baselineResult.share,
      display: fmtPercent1.format(inp.baselineResult.share), source: "calculated",
      note: "The household as it is, for comparison" });
  if(r.state === "met") rows.push({ label: "Take-home it would take", value: r2(r.required),
    display: money(r.required) + "/mo", source: "calculated", note: "Already there — no more take-home needed" });
  else if(r.more > 0) rows.push({ label: "Take-home it would take", value: r2(r.required),
    display: money(r.required) + "/mo", source: "calculated",
    note: money(r.more) + "/mo more than today (" + fmtPercent1.format(r.increase) + " above today's take-home)" });
  return { key: "essentials", title: "Essentials share" + (inp.scenarioName ? " in " + inp.scenarioName : ""),
    value: r.share, display: fmtPercent1.format(r.share),
    asOf: (inp.scenarioName ? "A normal month in " + inp.scenarioName + " (what-if) · not a record of what was spent"
      : "A normal month as planned today · not a record of what was spent"), rows: rows,
    usedIn: [{ label: "Settings", go: "settings/preferences" }, { label: "Money", go: "expenses/budget" },
      { label: "Plan", go: "plan/scenarios" }],
    pipQuestion: "Why are Essentials " + fmtPercent1.format(r.share) + " of our take-home?",
    note: "A target share of a normal month's take-home, not a spending recommendation. This is take-home, after tax — a pay rise before tax would have to be larger." };
}

// Today's verdict: the verdict and the inputs it was decided from (home.js gathers them,
// calc/todayverdict.js decides). Overdue shows each bill; a forecast verdict shows the
// account, its low point, the buffer where that's the story, payday and the next bill.
// Thin-data verdicts (empty household, no pay, no account) and the "payday is coming but
// no pay seen landing" line have no figure to explain — null, so no why is offered.
export function verdictProvenance(inp){
  inp = inp || {};
  var verdict = inp.verdict, v = inp.inputs || {};
  if(!verdict || !v.today) return null;
  var usedIn = [{ label: "Today", go: "dashboard" }, { label: "Bills", go: "expenses/bills" },
    { label: "Accounts", go: "accounts" }];
  var asOf = "As of today, " + fmtDate(v.today, { year: true });
  if(v.overdue && v.overdue.count > 0){
    var bills = (v.overdue.bills || []).slice().sort(function(a, b){ return a.due.localeCompare(b.due); });
    var rows = bills.map(function(b){
      return { label: b.what, note: "Due " + fmtDate(b.due, { year: true }) + " · " + b.daysLate +
          " day" + (b.daysLate === 1 ? "" : "s") + " late",
        value: r2(b.amount), display: money2(b.amount), source: "calculated" };
    });
    rows.push({ label: "Overdue total", value: r2(v.overdue.total), display: money2(v.overdue.total),
      source: "calculated", total: true });
    return { key: "verdict", title: "Overdue bills", value: r2(v.overdue.total), display: money(v.overdue.total),
      asOf: asOf + " · unpaid past their due dates", rows: rows, usedIn: usedIn,
      pipQuestion: "Why are " + money(v.overdue.total) + " of bills overdue?",
      note: "Worked out from your budget lines and what's been logged as paid. Logging a bill as paid takes it off this list." };
  }
  if(v.urgent && v.urgent.title){
    return { key: "verdict", title: "Needs you first", value: null, display: verdict.headline.replace(/\.$/, ""),
      asOf: asOf, usedIn: usedIn,
      rows: [{ label: v.urgent.title, note: v.urgent.detail || "", value: null,
        display: v.urgent.date ? fmtDate(v.urgent.date, { year: true }) : "", source: "calculated", total: true }],
      pipQuestion: "What needs sorting first today?",
      note: "It's at the top of Needs you on Today." };
  }
  var f = v.forecast;
  if(!f || v.empty || !v.hasIncome) return null;
  // Payday scheduled but the forecast can't see pay landing: the verdict claims no cover,
  // so there is no low point behind it to show.
  if(v.nextPay && !(f.lowestBeforePay && f.lowestBeforePay.balance >= 0) &&
     !f.negativeDate && !(f.below && f.below.date)) return null;
  var frows = [];
  // The verdict's own order (calc/todayverdict.js): below $0 before payday, then under
  // the buffer within 30 days, then fine until payday. Mirror it, or the sheet would
  // explain a different verdict from the one on Today.
  var daysTo = function(iso){ return Math.round((Date.parse(iso) - Date.parse(v.today)) / 86400000); };
  var fine = !!(v.nextPay && f.lowestBeforePay && f.lowestBeforePay.balance >= 0 &&
    !(f.negativeDate && f.negativeDate < v.nextPay.date) &&
    !(f.below && daysTo(f.below.date) <= 30));
  if(fine){
    frows.push({ label: "Lowest projected balance before payday", note: f.account + ", on " + fmtDate(f.lowestBeforePay.date, { year: true }),
      value: r2(f.lowestBeforePay.balance), display: money(f.lowestBeforePay.balance), source: "estimated", total: true });
  } else {
    frows.push({ label: "Lowest projected balance", note: f.account + ", on " + fmtDate(f.lowest.date, { year: true }),
      value: r2(f.lowest.balance), display: money(f.lowest.balance), source: "estimated", total: true });
    if(f.buffer) frows.push({ label: "Buffer you set", note: f.account, value: r2(f.buffer),
      display: money(f.buffer), source: "calculated" });
    if(f.negativeDate) frows.push({ label: "First day below $0", value: null,
      display: fmtDate(f.negativeDate, { year: true }), source: "estimated" });
  }
  if(v.nextBill) frows.push({ label: "Next bill", note: v.nextBill.what + ", due " + fmtDate(v.nextBill.date, { year: true }),
    value: r2(v.nextBill.amount), display: money(v.nextBill.amount), source: "calculated" });
  if(v.nextPay) frows.push({ label: "Payday", note: v.nextPay.what, value: null,
    display: fmtDate(v.nextPay.date, { year: true }), source: "calculated" });
  return { key: "verdict", title: fine ? "Fine until payday" : "Cash forecast",
    value: fine ? v.nextPay.date : r2(f.lowest.balance),
    display: fine ? fmtDate(v.nextPay.date, { year: true }) : money(f.lowest.balance),
    asOf: asOf + " · " + f.account + " forecast day by day for 90 days", rows: frows, usedIn: usedIn,
    pipQuestion: fine ? "Why are we fine until payday on " + fmtDate(v.nextPay.date) + "?"
      : "Why does " + f.account + " dip to " + money(f.lowest.balance) + "?",
    note: "Projected from the recorded balance, scheduled bills and pay, and commitments — a forecast, not a record. Logging pay or a bill moves it." };
}

// Today's verdict in scenario mode (V4 slice 4): the what-if's month and cash low
// point, baseline beside each — from the same delta objects Today and the delta
// cards render (calc/scenariomode.js), so the sheet can't part from the verdict.
export function scenarioVerdictProvenance(inp){
  inp = inp || {};
  var d = inp.deltas, verdict = inp.verdict;
  if(!d || !verdict) return null;
  var rows = [
    { label: "Money plan a month in " + d.baseline, value: r2(d.month.planBase), display: money(d.month.planBase) + "/mo", source: "calculated" },
    { label: "Money plan a month in " + d.scenario, value: r2(d.month.planScen), display: money(d.month.planScen) + "/mo", source: "calculated" },
    { label: "A month leaves in " + d.scenario, value: r2(d.month.leavesScen), display: money(d.month.leavesScen) + "/mo",
      source: "calculated", total: true, note: "After tax, a normal month — " + money(d.month.leavesBase) + "/mo in " + d.baseline },
    { label: "Cash lowest in " + d.baseline, value: r2(d.plan.cashLowestBase), display: money(d.plan.cashLowestBase), source: "estimated" },
    { label: "Cash lowest in " + d.scenario, value: r2(d.plan.cashLowestScen), display: money(d.plan.cashLowestScen), source: "estimated",
      note: d.plan.cashLowestScen < 0 ? "Cash runs out on the projection" : "Still fine on the projection" }
  ];
  if(d.essentials.shareBase != null && d.essentials.shareScen != null)
    rows.push({ label: "Essentials share", value: d.essentials.shareScen,
      display: fmtPercent1.format(d.essentials.shareBase) + " → " + fmtPercent1.format(d.essentials.shareScen),
      source: "calculated", note: d.baseline + " → " + d.scenario + ", of take-home" });
  return { key: "verdict", title: "Today in " + d.scenario, value: r2(d.month.leavesScen),
    display: money(d.month.leavesScen) + "/mo",
    asOf: "Viewing " + d.scenario + " (what-if) · " + d.baseline + " is still your household",
    rows: rows,
    usedIn: [{ label: "Today", go: "dashboard" }, { label: "Money", go: "expenses/budget" },
      { label: "Plan", go: "plan/scenarios" }],
    pipQuestion: "What would a month look like in " + d.scenario + "?",
    note: "Worked out from the same figures as the delta cards on Money and Plan. Exit scenario mode for the household's own verdict." };
}

// Borrowing power (V4 slice 5): the calculator's own inputs and result — the same
// object components/calculators.js renders, seeds and all (0011) — with the stressed
// rate shown as rate + the lenders' buffer, and the living-cost floor beside the
// figure typed. Null when the card has no figure to explain (nothing typed or seeded).
export function borrowingPowerProvenance(inp){
  inp = inp || {};
  var q = inp.q, lv = inp.living, b = inp.result;
  if(!q || !lv || !b || q.income == null) return null;
  var seeds = inp.seeds || {};
  var sourceNote = function(path){
    var s = seeds[path];
    if(!s) return "";
    var changed = String(q[path.split(".")[1]]) !== String(s.value);
    return (changed ? "Changed from " : "") + s.source + (s.detail ? " · " + s.detail : "");
  };
  var pct = function(n){ return (Math.round((Number(n) || 0) * 100) / 100) + "%"; };
  var rows = [
    { label: "Take-home a month", note: sourceNote("bp.income"), value: r2(q.income),
      display: money2(q.income) + "/mo", source: "calculated" },
    { label: "Living costs a month", note: sourceNote("bp.living"), value: r2(lv.declared),
      display: money2(lv.declared) + "/mo", source: "calculated" },
    { label: "Lenders' living-cost floor", value: r2(lv.floor), display: money2(lv.floor) + "/mo",
      source: "estimated",
      note: "For " + (Number(q.adults) >= 2 ? "two adults" : "one adult") +
        (Number(q.dependants) > 0 ? " and " + q.dependants + " dependant" + (Number(q.dependants) === 1 ? "" : "s") : "") +
        " on this income — an estimate, not their tables" },
    { label: "Living costs counted", value: r2(lv.used), display: money2(lv.used) + "/mo",
      source: "calculated", note: lv.source === "floor" ? "The floor, because it's higher" : "Yours, because they're above the floor" },
    { label: "Other repayments a month", note: sourceNote("bp.other"), value: r2(q.other),
      display: money2(q.other) + "/mo", source: "calculated" },
    { label: "Spare a month", value: r2(b.spare), display: money2(b.spare) + "/mo",
      source: "calculated", note: "Take-home, less living costs counted, less other repayments" },
    { label: "Interest rate", note: sourceNote("bp.rate"), value: Number(q.rate) || 0,
      display: pct(q.rate), source: "calculated" },
    { label: "Lender buffer", value: r2(b.assessedRate - (Number(q.rate) || 0)),
      display: pct(b.assessedRate - (Number(q.rate) || 0)), source: "estimated",
      note: "Lender standard — assessed above the rate you'd pay" },
    { label: "Assessed rate", value: r2(b.assessedRate), display: pct(b.assessedRate),
      source: "calculated", note: "Rate plus buffer, over " + (Number(q.term) || 30) + " years" },
    { label: "What a lender might lend", value: r2(b.maxLoan), display: money(b.maxLoan),
      source: "calculated", total: true,
      note: "The loan whose repayments at the assessed rate take exactly the spare a month, rounded down to the nearest $1,000" }
  ];
  return { key: "borrowing", title: "What a lender might lend", value: r2(b.maxLoan),
    display: money(b.maxLoan),
    asOf: inp.modeName ? "Seeded from " + inp.modeName + " (what-if) · edits on the card are yours"
      : "Seeded from your household · edits on the card are yours",
    rows: rows,
    usedIn: [{ label: "Calculators", go: "calc" }, { label: "Money", go: "expenses/budget" },
      { label: "Plan", go: "plan/scenarios" }],
    pipQuestion: "Why might a lender lend us " + money(b.maxLoan) + "?",
    note: "Lenders differ — a broker can tell you what yours would do. Take rent out of living costs if buying would end it." };
}
