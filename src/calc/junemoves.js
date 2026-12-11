import { state } from "../state.js";
import { MONTH_NAMES } from "../constants.js";
import { getTaxPeople, computePersonTax, personCapitalGains, personFundStatements, lotsAverageCost, deductionRows, rowDeductionAnnual, todayTaxFy } from "./tax.js";
import { superTopUp } from "./supertopup.js";
import { toAudAmount } from "./engine.js";
import { ipProperties, propertyOwnershipPct, loanDeductibleInterestMonthly, loanPaidOut, fyWindow } from "./property.js";
import { claimItems } from "./claims.js";

// ---------------- Before 30 June: the moves that save tax (v3.51.0) ----------------
//
// Four things a household can still do before the financial year ends, each worked out from
// what the app already knows, per person, with what it's worth this year:
//
//   super    — concessional cap room, and what a deductible personal contribution saves (supertopup.js)
//   losses   — holdings sitting at a loss while the year already has capital gains: selling
//              realises the loss against them. Worked out by re-running the year's capital gains
//              with the loss added, so the discount and any carried-forward losses are respected.
//   prepay   — deductible costs billed less often than monthly: paying the next one before 30 June
//              brings its deduction into this year (the 12-month prepayment rule)
//   interest — prepaying up to 12 months of investment-loan interest: the same rule, for each owner's
//              share. A timing benefit unless next year's rate will be lower, and it says so.
//
// Nothing here is advice to act; every item says what it costs and what it's worth. `today` sets
// the year and the days left.
var MEDICARE = 0.02;
function round(n){ return Math.round(n); }

// Months between bills, by how often the line is paid — the prepay move pays the next bill.
var PREPAY_STEP_MONTHS = { "Quarterly": 3, "Half-yearly": 6, "Yearly": 12 };
// The next bill after today, on the 1st of its due month (the app keeps a month, not a day):
// step the due month forward by the billing interval until it's past today. Null when the
// line has no due month or its frequency doesn't bill in whole months.
export function nextBillDate(item, today){
  var due = Number(item && item.dueMonth) || 0;
  var step = PREPAY_STEP_MONTHS[item && item.freq];
  if(!due || due < 1 || due > 12 || !step) return null;
  var t = String(today);
  var ym = Number(t.slice(0, 4)) * 12 + (due - 1);
  for(;;){
    var yy = Math.floor(ym / 12), mm = ym % 12 + 1;
    var date = yy + "-" + String(mm).padStart(2, "0") + "-01";
    if(date > t) return date;
    ym += step;
  }
}
function nextBillLabel(iso){
  return MONTH_NAMES[Number(String(iso).slice(5, 7)) - 1] + " " + String(iso).slice(0, 4);
}

export function juneMoves(person, today, items){
  items = items || claimItems();
  var fy = todayTaxFy(today);
  var w = fyWindow(fy);
  var r = computePersonTax(person, { fy: fy });
  var rate = (r.marginalRate || 0) + MEDICARE;
  var people = getTaxPeople();
  var moves = [];

  var top = superTopUp(r, 1e12, fy);
  if(top.room >= 500) moves.push({ kind: "super", title: "Super: " + "$" + top.room.toLocaleString("en-AU") + " of cap room left",
    amount: top.room, saves: top.netGain,
    detail: "A deductible personal contribution of the full room gets about $" + top.taxSaved.toLocaleString("en-AU") + " back at tax time, less $" +
      (top.contributionsTax + top.div293).toLocaleString("en-AU") + " contributions tax in the fund. It has to reach the fund by 30 June (most funds want a few days), with a notice of intent sent before you lodge — and it stays in super until preservation age." });

  var gains = personCapitalGains(person, { from: w.start, to: w.end, funds: personFundStatements(person, w) });
  if(gains.assessable > 0){
    var losers = [];
    (state.assets || []).forEach(function(a){
      if(a.category !== "Shares" || !(Number(a.quantity) > 0)) return;
      if(a.person ? a.person !== person : people.length > 1) return;
      var avg = lotsAverageCost(a) || Number(a.avgCost) || 0;
      if(!(avg > 0)) return;
      var cost = toAudAmount(a, avg * Number(a.quantity));
      var value = toAudAmount(a, (Number(a.price) || 0) * Number(a.quantity));
      if(cost - value >= 50) losers.push({ what: a.what || a.symbol, loss: cost - value });
    });
    if(losers.length){
      var totalLoss = losers.reduce(function(s, x){ return s + x.loss; }, 0);
      var settings = state.tax.settings && state.tax.settings[person];
      var prior = Math.max(0, Number(settings && settings.capitalLossCarriedForward) || 0);
      var after = personCapitalGains(person, { from: w.start, to: w.end, funds: personFundStatements(person, w), priorLosses: prior + totalLoss });
      var saved = (gains.assessable - after.assessable) * rate;
      if(saved >= 20) moves.push({ kind: "losses", title: "Losses: " + losers.length + " holding" + (losers.length === 1 ? "" : "s") + " below cost, against $" + round(gains.assessable).toLocaleString("en-AU") + " of gains this year",
        amount: round(totalLoss), saves: round(saved),
        detail: losers.sort(function(a, b){ return b.loss - a.loss; }).slice(0, 4).map(function(x){ return x.what + " ($" + round(x.loss).toLocaleString("en-AU") + " down)"; }).join(", ") +
          ". Selling realises the loss against this year's gains, worth about $" + round(saved).toLocaleString("en-AU") + " in tax. Only if you'd sell anyway: buying the same thing straight back to keep the position can be treated as a wash sale and the loss denied." });
    }
  }

  deductionRows(items, person).forEach(function(i){
    if(["Weekly", "Fortnightly", "Monthly"].indexOf(i.freq) !== -1) return;
    // The move pays the NEXT bill, not the year: one period's amount, and only when that bill
    // falls after this financial year ends. A bill already due this year is this year's
    // deduction whether it's paid in June or on its due date, so paying it early moves
    // nothing; a bill whose next occurrence is next year is the one prepaying brings forward.
    // (The old code did this backwards: it offered every line due July–December and skipped
    // every line due January–June, although in May/June the January–June bills are the ones
    // whose next occurrence is next year.) A line with no due month can't be dated, so it's
    // offered as before — the filter can't tell when its next bill falls.
    var next = nextBillDate(i, today);
    if(next && next <= w.end) return;
    if(rowDeductionAnnual(i, w) <= 0) return;   // ended, or starts after this year: no bill coming
    var pct = i.deductiblePct == null ? 100 : Math.max(0, Math.min(100, Number(i.deductiblePct) || 0));
    var onePeriod = Math.round((Number(i.amount) || 0) * (pct / 100) * 100) / 100;
    if(onePeriod < 100) return;
    // The $1,000 standard deduction (from 2026–27) already covers the first $1,000 of work
    // claims: only the part of the bill above what's left of it saves tax this year, and a
    // bill it absorbs entirely isn't a move at all.
    var effective = Math.max(0, onePeriod - (r.standardDeduction || 0));
    if(effective <= 0) return;
    var saves = Math.round(effective * rate);
    var absorbed = Math.round((onePeriod - effective) * 100) / 100;
    moves.push({ kind: "prepay", title: "Prepay: " + (i.what || "a deductible line"), amount: round(onePeriod), saves: saves,
      detail: "Paying the next one" + (next ? " (due " + nextBillLabel(next) + ")" : "") + " before 30 June brings its $" + round(onePeriod).toLocaleString("en-AU") + " deduction into this year" +
        (absorbed > 0 ? " — but the $1,000 standard deduction already covers $" + round(absorbed).toLocaleString("en-AU") + " of your work claims, so only $" + round(effective).toLocaleString("en-AU") + " of it saves tax" : "") +
        ", about $" + saves.toLocaleString("en-AU") +
        " sooner — it covers up to twelve months ahead. The saving is timing, not extra, unless your rate next year is lower." });
  });

  ipProperties().forEach(function(p){
    var pct = propertyOwnershipPct(p, person, people);
    if(!pct) return;
    var yearly = (p.loans || []).reduce(function(s, l){ return s + (loanPaidOut(l, w.end) ? 0 : loanDeductibleInterestMonthly(l) * 12); }, 0) * pct / 100;
    if(yearly < 500) return;
    moves.push({ kind: "interest", title: "Prepay interest: " + (p.what || "investment loan") + " (your " + pct + "%)", amount: round(yearly), saves: round(yearly * rate),
      detail: "Paying up to twelve months of interest in advance before 30 June brings about $" + round(yearly).toLocaleString("en-AU") + " of deductions into this year for your share. Lenders usually only allow it on a fixed-rate loan, it takes the cash now, and the saving is timing — worth it mainly when this year's income (a bonus, a sale) is unusually high." });
  });

  var daysLeft = Math.max(0, Math.round((Date.parse(w.end) - Date.parse(today)) / 86400000));
  return { fy: fy, daysLeft: daysLeft, marginal: rate, moves: moves.sort(function(a, b){
    // Real savings before timing ones, then the bigger first: prepaying moves a deduction, it
    // doesn't make one, so it never outranks a move that actually lowers the tax.
    var timing = function(m){ return m.kind === "prepay" || m.kind === "interest" ? 1 : 0; };
    return timing(a) - timing(b) || (b.saves || 0) - (a.saves || 0);
  }) };
}

// May and June: the window the panel opens itself in.
export function inJuneWindow(today){
  var m = Number(String(today).slice(5, 7));
  return m === 5 || m === 6;
}
