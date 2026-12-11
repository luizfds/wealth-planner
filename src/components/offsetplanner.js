import { mortgageRateSuggestion, renderMortgageRateReview, wireMortgageRateReview } from "./mortgagerates.js";
import { activePaydayAllocation } from "../calc/payday.js";
import { pendingShortfallAmount } from "../calc/cashshortfall.js";
import { accountForecast, supportsDailyForecast } from "../calc/dailyforecast.js";
import { daysBetween } from "../lib/calendar.js";
import { matchOffsetTransfers, checkPendingOffset } from "../calc/offsetfollowthrough.js";
import { savedCashStressRisks } from "../calc/cashstress.js";
import { openSavedCashWhatIf } from "./cashstress.js";
import { state, updateOffsetPlanning } from "../state.js";
import { compareOffsets, billIncreases, priceOffsetAllocations, transferTiming } from "../calc/offsetplanner.js";
import { computePersonTax, getTaxPeople, taxTablesFor } from "../calc/tax.js";
import { loanBalance, loanRateOn, propertyOwnershipTotal } from "../calc/property.js";
import { purchaseFigures } from "../calc/purchase.js";
import { liquidityForecast } from "../calc/liquidity.js";
import { monthlyCashFlowForecast } from "../calc/cashflow.js";
import { addDays } from "../calc/weekrecap.js";
import { rolledBalance } from "../calc/accounts.js";
import { liquidityInputs } from "./dashboard.js";
import { budgetLineItems, transactionAccount } from "./expenses-lines.js";
import { escapeAttr } from "../lib/html.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { showToast } from "../lib/toast.js";
import { showDashboardSubpage } from "./nav.js";

const ui = { source: "", amount: "", start: "", days: 365, review: "" };
const esc = escapeAttr;
const money = n => fmtCurrency0.format(n);
const settings = () => state.offsetPlanning || { accounts: {}, loans: {}, decisions: {} };

export function offsetPlanningModel(today){
  const config = settings();
  const purchases = state.purchases || [];
  const loans = state.properties.flatMap(property => (property.loans || []).map(loan => ({ property, loan, start: loan.settlementDate })));
  for(const property of purchases.filter(p => p.settlementDate >= today)){
    loans.push({ property, start: property.settlementDate, planned: true, loan: {
      id: "planned:" + property.id, balance: purchaseFigures(property, today).borrowed, rate: property.rate
    } });
  }
  const targets = loans.filter(({ loan, start }) => loan.id && loanBalance(loan, start > today ? start : today) > 0)
    .map(({ property, loan, start, planned }) => {
      const terms = config.loans[loan.id];
      const linked = state.accounts.find(a => a.type === "offset" && a.link === "offset:" + loan.id);
      const offsetRecorded = linked || Number(loan.offsetBalance) > 0 || loan.offsetHistory?.length;
      const fraction = (terms?.offset ?? (offsetRecorded ? 100 : 0)) / 100;
      return { id: loan.id, linked, name: property.what + " · " + (linked?.name || loan.what || "offset"),
        property, loan, fraction, start, planned, deductible: property.kind === "IP" ? (terms ? terms.deductible : loan.investPct === "" ? null : loan.investPct) : 0 };
    });
  const sources = state.assets.filter(a => a.category === "Cash" && a.id && (!a.currency || a.currency === "AUD"))
    .filter(a => !purchases.some(p => p.depositAssetId === a.id))
    .map(asset => {
      const linked = state.accounts.find(a => a.link === "asset:" + asset.id);
      const balance = linked ? rolledBalance(linked, { today, accountOf: transactionAccount }).balance : Number(asset.amount);
      const rateKnown = asset.interestRate != null && asset.interestRate !== "";
      return { id: asset.id, linked, name: linked?.name || asset.what || "Cash", balance, holder: asset.person,
        rateKnown, cost: amount => amount * Number(asset.interestRate || 0) / 100, eligible: config.accounts[asset.id] === true };
    });
  const offsetSources = [];
  for(const target of targets.filter(t => !t.planned)){
    const offsetAccount = target.linked;
    const recorded = offsetAccount ? rolledBalance(offsetAccount, { today, accountOf: transactionAccount }).balance : target.loan.offsetBalance;
    const offset = Math.max(0, Number(recorded) || 0);
    target.currentOffset = offset;
    const borrowed = target.property.kind === "IP" && target.property.purchaseDate && target.loan.settlementDate > target.property.purchaseDate;
    offsetSources.push({ ...target, balance: target.currentOffset, rateKnown: target.fraction > 0, eligible: !borrowed && config.accounts[target.id] === true,
      cost: (amount, day, restored = 0) => {
        const offsetBefore = offset + restored;
        const balance = loanBalance(target.loan, day);
        return (Math.min(balance, offsetBefore * target.fraction) - Math.min(balance, Math.max(0, offsetBefore - amount) * target.fraction))
          * loanRateOn(target.loan, day) / 100;
      } });
  }
  const lines = budgetLineItems();
  const forecast = monthlyCashFlowForecast(12);
  const inputs = liquidityInputs(forecast.months, 0);
  const fullBudgetInputs = forecast.fullBudgetMonths ? { ...inputs, months:forecast.fullBudgetMonths } : null;
  const fullBudgetLiquidity = fullBudgetInputs ? liquidityForecast(fullBudgetInputs) : null;
  const liquidity = liquidityForecast(inputs);
  const people = getTaxPeople();
  const baseline = new Map();
  function taxDelta(fy, deltas){
    const planningRental = Object.create(null), planningInterest = Object.create(null);
    for(const [row, delta] of deltas){
      if(!delta || row.deductible === 0) continue;
      if(!people.length || taxTablesFor(fy).assumed) return null;
      if(row.property){
        const ownership = row.property.ownership;
        if(row.deductible == null || Math.abs((propertyOwnershipTotal(row.property) ?? 0) - 100) > 0.01 ||
          Object.entries(ownership || {}).some(([p, share]) => Number(share) < 0 || (!people.includes(p) && Number(share) !== 0))) return null;
        for(const p of people) planningRental[p] = (planningRental[p] || 0) + delta * Number(ownership[p] || 0) * row.deductible / 10000;
      } else {
        const owners = row.holder ? people.filter(p => p === row.holder) : people.length === 1 ? people : [];
        if(!owners.length) return null;
        for(const p of owners) planningInterest[p] = (planningInterest[p] || 0) + delta / owners.length;
      }
    }
    if(!Object.keys(planningInterest).length && !Object.keys(planningRental).length) return 0;
    if(!baseline.has(fy)) baseline.set(fy, people.reduce((sum, p) => sum + computePersonTax(p, { fy, deductibleItems: lines }).totalTax, 0));
    return people.reduce((sum, p) => sum + computePersonTax(p, { fy, deductibleItems: lines, planningRental, planningInterest }).totalTax, 0) - baseline.get(fy);
  }
  return { targets, sources: sources.concat(offsetSources.filter(source => source.balance > 0)), offsetSources, liquidity, fullBudgetLiquidity, inputs, fullBudgetInputs, lines, taxDelta, today };
}

export function offsetComparison(data, source, amount, start, days){
  if(!source?.rateKnown || start < data.today || days < 1 || days > 365 || !Number.isInteger(days)) return [];
  const targets = data.targets.filter(t => t.fraction > 0).map(target => ({
    ...target, loan:{ ...target.loan, offsetBalance:target.currentOffset ?? target.loan.offsetBalance }
  }));
  return compareOffsets({ source, targets, amount, start,
    end: addDays(start, days), taxDelta: data.taxDelta });
}

export function minimumCash(data, fullBudget = false){
  const f = fullBudget ? data.fullBudgetLiquidity || data.liquidity : data.liquidity;
  if(f.startCash == null || !f.lowest) return null;
  return Math.min(f.lowest.balance, f.available);
}

export function sourceTiming(data, source, amount, start = data.today){
  const account = source?.linked;
  if(!supportsDailyForecast(account) || data.liquidity.missing.length || data.liquidity.events.some(e => e.unclassified || e.toConfirm)) return null;
  if(!data.accountForecasts) data.accountForecasts = new Map();
  if(!data.accountForecasts.has(account.id)){
    data.accountForecasts.set(account.id, accountForecast(state, account, data.today, 90, { items:data.lines, accountOf:transactionAccount }));
  }
  const forecast = data.accountForecasts.get(account.id);
  const pending = pendingShortfallAmount(state,account.id);
  const f = forecast && pending ? { ...forecast, points:forecast.points.map(point => ({ ...point,balance:point.balance-pending })) } : forecast;
  const minimum = minimumCash(data, true);
  const room = minimum == null ? null : Math.max(0, minimum - (data.liquidity.reserveTarget || 0));
  if(start === data.today) return transferTiming(f, amount, room, source.balance-pending);
  if(!f || start < data.today || start > f.points.at(-1).date) return null;
  return transferTiming({ ...f, points:f.points.filter(point => point.date >= start) }, amount, room);
}

export function earmarked(source){
  return (state.savingsGoals || []).some(goal => (goal.accounts || []).includes(source.linked?.name || source.name));
}

const preciseMoney = value => Number.isInteger(value) ? money(value) : fmtCurrency2.format(value);

function waitingDetail(data, source, timing, amount, days, start = data.today){
  if(amount <= timing.room) return "";
  if(!timing.first) return " The full amount does not fit within the forecast.";
  const wait = Math.min(days, daysBetween(timing.first, start));
  let detail = " The full " + preciseMoney(amount) + " first fits on " + fmtDate(timing.first) + ".";
  if(wait <= 0 || timing.room <= 0) return detail;
  const best = offsetComparison(data, source, timing.room, start, wait).best;
  if(best) detail += " Waiting " + wait + " days to move the available " + preciseMoney(timing.room) +
    " would forgo about " + fmtCurrency2.format(best.net) + " in after-tax savings.";
  return detail;
}

function timingHtml(data, source, amount, days, timing, start){
  if(!source) return "";
  if(earmarked(source)) return '<p class="planning-note">This account is earmarked for a savings goal.</p>';
  if(!timing) return '<p class="planning-note">A linked account and a complete cash forecast are needed to verify this transfer date.</p>';
  const when = start === data.today ? "today" : "on " + fmtDate(start);
  const move = Math.min(amount, timing.room);
  const detail = "Moving " + preciseMoney(move) + " leaves a projected low of " + preciseMoney(timing.low.balance - move) +
    " on " + fmtDate(timing.low.date) + (timing.debit ? " after payments including " + timing.debit : "") +
    ". The account buffer is " + preciseMoney(timing.buffer) + ".";
  return '<div class="planning-result" aria-label="Transfer timing"><strong>Room to move ' + esc(when) + ': ' + preciseMoney(timing.room) +
    '</strong><p>' + esc(detail) + '</p><p>' + esc(waitingDetail(data, source, timing, amount, days, start).trim()) +
    '</p><small>Based on 90 days of account balances and your full-budget household reserve.</small>' +
    (amount > timing.room ? '<div class="planning-actions">' +
      (timing.room > 0 ? '<button type="button" class="btn btn-sm" data-offset-amount="' + timing.room +
        '">Compare ' + preciseMoney(timing.room) + ' ' + esc(when) + '</button>' : '') +
      (timing.first ? '<button type="button" class="btn btn-sm btn-ghost" data-offset-date="' + esc(timing.first) +
        '">Compare from ' + esc(fmtDate(timing.first)) + '</button>' : '') + '</div>' : '') + '</div>';
}

function proposals(today){
  const data = offsetPlanningModel(today);
  return proposalsFrom(data, today);
}

function proposalsFrom(data, today){
  const f = data.liquidity;
  const suggestions = billIncreases(data.lines, state.transactions, today).map(({ id, title, detail }) => ({
    id, title, detail: money(detail.previous.amount) + " on " + fmtDate(detail.previous.date) + " → " +
      money(detail.latest.amount) + " on " + fmtDate(detail.latest.date) + ". About " + money(detail.annual) + " more a year.",
    go: "expenses/bills"
  }));
  const risks = savedCashStressRisks(data.inputs, state.cashWhatIfs || [], f);
  suggestions.unshift(...risks.map(({ row, month, reserve, baselineBalance }) => {
    const monthKey = month.year + "-" + String(month.month).padStart(2, "0");
    const label = fmtDate(monthKey + "-01", { year: true }).replace(/^1 /, "");
    const gap = month.balance < 0 ? money(-month.balance) + " short of covering expenses" :
      money(reserve - month.balance) + " below your cash reserve";
    return { id: "saved-what-if:" + row.id + ":" + monthKey, title: row.name + " could strain cash",
      detail: "If this saved what-if happens, cash could be " + gap + " by the end of " + label +
        ". Projected cash is " + money(baselineBalance - month.balance) + " lower than the current plan that month.",
      go: "plan/scenarios", whatIfId: row.id };
  }));
  const threshold = f.reserveTarget || 0;
  const breach = f.startCash != null && f.startCash < threshold ?
    { balance: f.startCash, items: [], current: true, year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) } :
    f.months?.find(m => m.balance < threshold);
  if(f.startCash != null && breach){
    const month = String(breach.year) + "-" + String(breach.month).padStart(2, "0");
    const causes = breach.items.filter(i => i.side === "expense" || i.amount < 0).map(i => i.what);
    suggestions.unshift({ id: "cash:" + month, title: breach.balance < 0 ? "Cash shortfall ahead" : "Cash reserve could run low",
      detail: (breach.balance < 0 ? money(-breach.balance) + " short of covering expenses" : money(threshold - breach.balance) + " below your reserve") +
        (breach.current ? " today" : " by the end of " + fmtDate(month + "-01", { year: true }).replace(/^1 /, "")) +
        (causes.length ? ". Includes " + causes.slice(0, 3).join(", ") : ". Based on forecast income and expenses."),
      go: "plan/scenarios" });
  }
  const minimum = minimumCash(data, true);
  if(minimum != null && threshold > 0 && !f.missing.length && !f.events.some(e => e.toConfirm || e.unclassified) &&
    state.income.length && data.lines.length){
    const spare = Math.floor(minimum - threshold);
    const pendingSources = new Set(Object.values(settings().decisions)
      .filter(decision => decision?.status === "confirmed" && !decision.doneOn && decision.plan)
      .map(decision => decision.plan.source));
    const paydayAccount = activePaydayAllocation(state.paydayPlan, today) ? state.paydayPlan.accountId : null;
    const candidates = spare > 0 ? data.sources.filter(s =>
      s.linked?.id !== paydayAccount && s.eligible && !pendingSources.has(s.id) && !earmarked(s) && s.rateKnown && s.balance >= 1).flatMap(source => {
      const request = Math.min(spare, Math.floor(source.balance));
      const timing = sourceTiming(data, source, request);
      if(!timing || (!timing.first && timing.room < 1)) return [];
      const now = Math.min(request, Math.floor(timing.room));
      const start = now >= 1 ? today : timing.first;
      const amount = now >= 1 ? now : request;
      const best = offsetComparison(data, source, amount, start, 365).best;
      return best ? [{ source, best, amount, request, timing, start }] : [];
    }) : [];
    const pick = candidates.sort((a, b) => b.best.net - a.best.net)[0];
    if(pick){
      const { source, best, amount, request, timing, start } = pick;
      suggestions.unshift({ id: "offset:" + source.id + ":" + best.allocations.map(a => a.target.id).join(","),
        title: start === today ? "Put spare cash to work in an offset" : "An offset transfer could fit on " + fmtDate(start), detail: allocationText(best) + " could save " + money(best.net) +
          " after tax over 12 months versus keeping it in " + source.name + ". " + (timing.debit && request > timing.room ? timing.debit + " affects the balance on " + fmtDate(timing.low.date) + "." : "") + waitingDetail(data, source, timing, request, 365),
        go: "assets/Offsets", plan: { source: source.id, sourceName: source.name, amount, start, days: 365,
          allocations: best.allocations.map(({ target, amount: value }) => ({ id: target.id, name: target.name, start: target.start || "", amount: value })), net: best.net } });
    }
  }
  const rateReview = mortgageRateSuggestion(data, settings().decisions);
  if(rateReview) suggestions.push(rateReview);
  return suggestions;
}

function allocationText(row){
  return row.allocations.map(({ target, amount }) => money(amount) + " to " + target.name +
    (target.planned ? " from settlement" : "")).join(" + ");
}

function options(rows, picked){
  return rows.map(row => '<option value="' + esc(row.id) + '"' + (row.id === picked ? ' selected' : '') + '>' + esc(row.name) + '</option>').join("");
}

function plannerSource(data, id){
  return data.sources.find(s => s.id === id) || (ui.review && id ? null : data.sources.find(s => s.balance > 0));
}

export function renderOffsetPlanner(){
  const root = document.getElementById("offsetPlanner");
  if(!root) return;
  const today = localDateStr(), data = offsetPlanningModel(today);
  renderMortgageRateReview(data);
  const saved = Object.values(settings().decisions).slice().reverse().find(decision => decision.status === "confirmed" && decision.plan)?.plan;
  const source = plannerSource(data, ui.source || saved?.source);
  const start = ui.start || (saved?.start >= today ? saved.start : today);
  const days = ui.source ? ui.days : (saved?.days || ui.days);
  const amount = Number(ui.amount || saved?.amount || Math.min(10000, Math.max(0, source?.balance || 0)));
  const termsOpen = root.querySelector("details")?.open;
  const rows = offsetComparison(data, source, amount, start, days);
  const timing = amount > 0 ? sourceTiming(data, source, amount, start) : null;
  const minimum = minimumCash(data);
  const fullBudgetMinimum = data.fullBudgetLiquidity ? minimumCash(data, true) : null;
  root.innerHTML = '<section class="planning-panel" aria-labelledby="offsetPlannerTitle">' +
    '<h2 class="section-title" id="offsetPlannerTitle" tabindex="-1">Where should spare cash go?</h2>' +
    '<p class="planning-note">Compare your offsets against keeping the cash where it is.</p>' +
    '<form class="planning-fields" data-offset-form>' +
    '<label class="field">Cash from<select name="source" class="field-control"><option value="">Choose cash</option>' + options(data.sources, source?.id) + '</select></label>' +
    '<label class="field">Amount ($)<input class="field-control" name="amount" type="number" min="0.01" step="0.01" value="' + esc(amount) + '" required></label>' +
    '<label class="field">Start date<input class="field-control" name="start" type="date" min="' + today + '" value="' + esc(start) + '" required></label>' +
    '<label class="field">Days<input class="field-control" name="days" type="number" min="1" max="365" step="1" value="' + esc(days) + '" required></label>' +
    '<button class="btn" type="submit">Compare</button></form>' +
    (amount > 0 && (start === today || ui.review) ? timingHtml(data, source, amount, days, timing, start) : "") +
    (source && !source.rateKnown ? '<p class="planning-note">Enter the source account’s interest rate or offset terms to compare it. Use 0% for an account that earns no interest.</p>' : '') +
    (source && amount > source.balance ? '<p class="planning-note">Choose an amount within the source account’s ' + money(source.balance) + ' balance.</p>' : '') +
    (rows.best ? '<div class="planning-result"><strong>' + esc(allocationText(rows.best)) + '</strong><p>' + money(rows.best.net) +
      ' estimated after-tax savings over ' + days + ' days.</p>' +
      (timing && amount > timing.room ? '<small>The transfer exceeds the projected room on this date. Compare a smaller amount or a later date.</small>' :
        '<button type="button" class="btn btn-sm" data-save-offset>Save scenario</button>') + '</div>' : '') +
    (rows.length > 1 && rows.complete && !rows.best ? '<p class="planning-note">Keeping the cash where it is has the highest estimated after-tax value.</p>' : '') +
    (rows.length > 1 && !rows.complete ? '<p class="planning-note">To rank after-tax savings, check deductible shares, property ownership, the savings account holder and supported tax years.</p>' : '') +
    (rows.length > 1 ? '<div class="planning-table" role="region" aria-label="Offset comparison" tabindex="0"><table><thead><tr><th scope="col">Allocation</th><th scope="col">Interest avoided</th><th scope="col">Interest forgone</th><th scope="col">Tax change</th><th scope="col">Net savings</th></tr></thead><tbody>' +
      rows.map(row => '<tr><th scope="row">' + esc(allocationText(row) || "Keep cash where it is") + '</th><td data-label="Interest avoided">' + money(row.avoided) +
        '</td><td data-label="Interest forgone">' + money(row.forgone) + '</td><td data-label="Tax change">' + (row.tax == null ? "—" : money(row.tax)) + '</td><td data-label="Net savings">' +
        (row.net == null ? "—" : money(row.net)) + '</td></tr>').join("") + '</tbody></table></div>' : '') +
    (minimum != null && fullBudgetMinimum != null ? '<div class="planning-result" aria-label="Cash available after commitments">' +
      '<strong>Lowest cash available over 12 months</strong><dl><div><dt>Expected spending</dt><dd>' + money(minimum) +
      '</dd></div><div><dt>Full budget</dt><dd>' + money(fullBudgetMinimum) + '</dd></div></dl>' +
      '<p>Both include settlement commitments and accessible offset cash. Automatic suggestions use the full budget.</p></div>' :
      minimum != null ? '<p class="planning-note">Lowest cash available after settlement commitments across the current 12-month forecast ' + money(minimum) + '. Offset cash stays accessible in this estimate.</p>' : '') +
    '<details' + (termsOpen ? ' open' : '') + '><summary>Offset terms and eligible cash</summary>' +
    '<p class="planning-note">Estimates hold today’s balances constant and use recorded rate changes. Enter the offset percentage agreed with your lender and the deductible share of each investment loan. Confirm cash is yours and free of other commitments before including it in suggestions.</p>' +
    data.targets.map(target => '<form class="planning-fields" data-offset-terms="' + esc(target.id) + '"><strong>' + esc(target.name + (target.planned ? " (planned)" : "")) + '</strong>' +
      '<label class="field">Offset benefit (%)<input class="field-control" name="offset" type="number" min="0" max="100" step="0.01" value="' + esc(target.fraction * 100) + '" required></label>' +
      (target.property.kind === "IP" ? '<label class="field">Deductible share (%)<input class="field-control" name="deductible" type="number" min="0" max="100" step="0.01" value="' + esc(target.deductible ?? "") + '"></label>' : '') +
      '<button class="btn btn-sm" type="submit">Save terms</button></form>').join("") +
    data.sources.map(s => '<label class="planning-eligible"><input type="checkbox" data-offset-eligible="' + esc(s.id) + '"' +
      (settings().accounts[s.id] ? ' checked' : '') + '> Include ' + esc(s.name) + ' in automatic suggestions</label>').join("") +
    '</details></section>';
}

function pendingOffsetReason(check, date){
  if(check.reason === "buffer"){
    const { room, low, debit, first, limit } = check.timing;
    const cause = limit === "reserve" ? " Your household’s full-budget reserve limits the transfer." :
      limit === "balance" ? " The current source balance limits the transfer." :
      " The account reaches its low on " + fmtDate(low.date) + (debit ? " after payments including " + debit : "") + ".";
    return "The " + preciseMoney(check.amount) + " saved transfer exceeds the " + preciseMoney(room) + " available " +
      (date === "today" ? date : "on " + date) + "." + cause +
      (first ? " The full amount first fits on " + fmtDate(first) + "." : "");
  }
  return {
    source:"The saved source account is unavailable.",
    target:"An offset in this plan is unavailable or has no offset benefit.",
    earmarked:"The source account is now earmarked for a savings goal.",
    balance:"The recorded source balance is lower than the saved transfer.",
    forecast:"Check the linked account, balances and upcoming payments to verify the transfer date.",
    capacity:"At least one offset has less room than the amount allocated to it.",
    estimate:"Check your interest rates, offset terms and tax details to update the savings estimate.",
    savings:"At current rates and balances, keeping the cash where it is has at least as much after-tax value."
  }[check.reason];
}

function offsetFollowupHtml(id, decision, data, transfers, today){
  const plan = decision.plan;
  const done = decision.doneOn;
  const source = data.sources.find(row => row.id === plan.source) || data.offsetSources.find(row => row.id === plan.source);
  const legs = (plan.allocations || []).map(allocation => ({
    ...allocation, target: data.targets.find(target => target.id === allocation.id)
  }));
  const available = legs.length > 0 && legs.every(leg => leg.target && !leg.target.planned && (!leg.target.start || leg.target.start <= today));
  const pending = !done && !transfers?.length ? checkPendingOffset({
    source, legs, days:plan.days, start:plan.start, today, taxDelta:data.taxDelta, earmarked:source && earmarked(source),
    timingFor:(amount, date) => sourceTiming(data, source, amount, date)
  }) : null;
  const canPrice = done && source?.rateKnown && plan.days >= 1 && plan.days <= 365 && available;
  let price = pending?.price;
  if(canPrice){
    const allocations = legs.map(leg => {
      const recorded = leg.target.currentOffset;
      const held = Math.min(leg.amount, recorded);
      return { amount: held, target: { ...leg.target, loan: { ...leg.target.loan, offsetBalance: recorded - held } } };
    });
    const retained = allocations.reduce((sum, leg) => sum + leg.amount, 0);
    const sourceAtBalance = { ...source, cost: (value, day) => source.cost(value, day, retained) };
    price = priceOffsetAllocations({ source: sourceAtBalance, allocations, start: today, end: addDays(today, plan.days),
      taxDelta: data.taxDelta, countFullAllocation: true });
  }
  const scheduled = pending?.scheduled;
  const scheduledLabel = scheduled > today ? fmtDate(scheduled, { year:true }) : "today";
  const status = done ? "Marked done on " + fmtDate(done, { year: true }) : transfers?.length ? "Possible transfer match" :
    pending.reason ? "Transfer needs review" : scheduled > today ? "Scheduled for " + scheduledLabel : "Awaiting transfer";
  const warning = pending?.reason ? pendingOffsetReason(pending, scheduledLabel) : "";
  const showOriginal = Number.isFinite(plan.net) && plan.net !== price?.net;
  const transferDate = transfers?.map(transfer => transfer.date).sort().at(-1);
  const allocation = legs.map(leg => money(leg.amount) + " to " + (leg.target?.name || leg.name || "saved offset")).join(" + ");
  const html = '<article class="planning-suggestion"><h3>Offset transfer follow-up</h3><p><strong>' + esc(status) + '</strong></p>' +
    '<p>' + esc(allocation + " from " + (source?.name || plan.sourceName || "saved source account")) + '.</p>' +
    (warning ? '<p>' + esc(warning) + '</p>' : '') +
    (!done && transferDate ? '<p>Matching amount and accounts found in transfers through ' + esc(fmtDate(transferDate, { year: true })) + '.</p>' : '') +
    (showOriginal ? '<p>Original estimate <strong>' + preciseMoney(plan.net) + '</strong> after tax over ' + esc(plan.days) + ' days.</p>' : '') +
    (price?.net != null ? '<p>' + (showOriginal ? 'Updated estimate ' : 'Estimated savings ') + '<strong>' + preciseMoney(price.net) + '</strong> after tax over ' + esc(plan.days) + ' days' +
      (done ? '. Assumes up to the transferred amount remains in the offset, based on its recorded balance.' : ' from ' + esc(scheduledLabel) + '.') + '</p>' :
      (done ? '<p>Updated savings are unavailable until the balances, offset terms and tax details can be compared.</p>' : '')) +
    '<div class="planning-actions">' +
    (pending ? '<button type="button" class="btn btn-sm" data-go="assets/Offsets" data-go-record="offsetPlannerTitle" data-offset-revisit="' +
      esc(id) + '">Review transfer</button>' : '') +
    (done || available ? '<button type="button" class="btn btn-sm btn-ghost" data-offset-done="' + esc(id) + '"' +
      (!done && transfers?.length ? ' data-offset-match' : '') + '>' +
      (done ? "Mark as pending" : transfers?.length ? "Confirm transfer" : "Mark as done") + '</button>' : '') + '</div></article>';
  return { html, needsReview:Boolean(warning) };
}

export function renderPlanningSuggestions(){
  const home = document.getElementById("planningToday"), insights = document.getElementById("planningInsights");
  if(!home || !insights) return;
  const today = localDateStr();
  const decisions = settings().decisions;
  const data = offsetPlanningModel(today);
  const suggestions = proposalsFrom(data, today).filter(s => !decisions[s.id]);
  const offsetPlans = Object.entries(decisions).filter(([, d]) => d?.status === "confirmed" && d.plan);
  const matches = matchOffsetTransfers(state, offsetPlans.map(([id, decision]) => [id, decision.plan]), today);
  const offsetCards = offsetPlans.map(([id, decision]) => offsetFollowupHtml(id, decision, data, matches.get(id), today));
  const todayOffset = offsetCards.findLast(card => card.needsReview) || offsetCards.at(-1);
  const render = (items, detailed) => items.map(s => '<article class="planning-suggestion"><h3>' + esc(s.title) + '</h3><p>' +
    esc(s.detail) + '</p><div class="planning-actions"><button class="btn btn-sm btn-ghost" data-go="' + esc(s.go) + '"' +
    (s.plan ? ' data-offset-review="' + esc(s.id) + '"' : '') +
    (s.mortgageLoan ? ' data-mortgage-loan="' + esc(s.mortgageLoan) + '" data-go-record="mortgageRateTitle"' : '') +
    (s.whatIfId ? ' data-review-saved-cash-what-if="' + esc(s.whatIfId) + '" data-go-record="cashStressTitle"' : '') +
    '>' + (s.whatIfId ? "Review what-if" : s.plan ? "Review or adjust" : s.mortgageLoan ? "Review mortgage rate" : "Review details") + '</button>' +
    (detailed ? (s.mortgageLoan ? "" : '<button class="btn btn-sm" data-planning-confirm="' + esc(s.id) + '">Confirm</button>') +
      '<button class="btn btn-sm btn-ghost" data-planning-dismiss="' + esc(s.id) + '">Dismiss</button>' : '') + '</div></article>').join("");
  const followups = Object.values(decisions).filter(d => d?.status === "confirmed" && !d.plan);
  const goals = (state.savingsGoals || []).filter(goal => goal.contributionFollowup);
  const pendingGoals = goals.filter(goal => !goal.contributionFollowup.doneOn).length;
  const goalLink = goals.length ? '<article class="planning-suggestion"><h3>Goal contribution follow-ups</h3><p>' +
    (pendingGoals ? pendingGoals + (pendingGoals === 1 ? ' contribution to review.' : ' contributions to review.') : 'All saved contributions marked done.') +
    '</p><button type="button" class="btn btn-sm btn-ghost" data-go="plan/goals" data-go-record="goalContributions">Review goal contributions</button></article>' : "";
  home.innerHTML = suggestions.length || offsetCards.length || goalLink ? '<section class="planning-panel" data-home-card="planning"><h2 class="section-title">Planning suggestions</h2>' +
    render(suggestions.slice(0, 3), false) + (todayOffset?.html || "") + goalLink + '<button class="btn btn-sm btn-ghost" data-dashboard-sub="insights">Manage suggestions</button></section>' : "";
  insights.innerHTML = '<section class="planning-panel"><h2 class="section-title">Planning suggestions</h2><p class="planning-note">Checked ' +
    esc(fmtDate(today, { year: true })) + ' using your recorded balances, bills and plans.</p>' +
    (suggestions.length ? render(suggestions, true) : '<p>No new suggestions right now.</p>') +
    (offsetCards.length ? '<h3>Offset follow-ups</h3>' + offsetCards.map(card => card.html).join("") : "") +
    (followups.length ? '<h3>Saved follow-ups</h3><ul>' + followups.map(d => '<li><strong>' + esc(d.title) + '</strong> ' + esc(d.detail) + '</li>').join("") + '</ul>' : '') +
    '</section>';
}

export function wireOffsetPlanner(){
  wireMortgageRateReview(() => offsetPlanningModel(localDateStr()));
  document.getElementById("offsetPlanner")?.addEventListener("submit", event => {
    const form = event.target;
    if(!form.matches("[data-offset-form], [data-offset-terms]")) return;
    event.preventDefault();
    const data = new FormData(form);
    if(form.matches("[data-offset-form]")){
      Object.assign(ui, { source: String(data.get("source")), amount: String(data.get("amount")),
        start: String(data.get("start")), days: Number(data.get("days")) });
      renderOffsetPlanner();
    } else {
      const deductible = data.get("deductible");
      updateOffsetPlanning({ loans: { ...settings().loans, [form.dataset.offsetTerms]: {
        offset: Number(data.get("offset")), deductible: deductible == null || deductible === "" ? null : Number(deductible)
      } } });
    }
  });
  document.getElementById("offsetPlanner")?.addEventListener("click", event => {
    const adjust = event.target.closest("[data-offset-amount], [data-offset-date]");
    if(adjust){
      const form = document.querySelector("[data-offset-form]");
      if(adjust.dataset.offsetAmount) form.elements.amount.value = adjust.dataset.offsetAmount;
      if(adjust.dataset.offsetDate) form.elements.start.value = adjust.dataset.offsetDate;
      form.requestSubmit();
      return;
    }
    if(!event.target.closest("[data-save-offset]")) return;
    const today = localDateStr(), data = offsetPlanningModel(today);
    const prior = Object.values(settings().decisions).slice().reverse().find(decision => decision.status === "confirmed" && decision.plan)?.plan;
    const source = plannerSource(data, ui.source || prior?.source);
    const amount = Number(ui.amount || prior?.amount || Math.min(10000, Math.max(0, source?.balance || 0)));
    const start = ui.start || (prior?.start >= today ? prior.start : today);
    const days = ui.source ? ui.days : (prior?.days || ui.days);
    const best = offsetComparison(data, source, amount, start, days).best;
    const timing = sourceTiming(data, source, amount, start);
    if(!best || (timing && amount > timing.room)){ renderOffsetPlanner(); return; }
    const detail = allocationText(best) + " could save " + money(best.net) + " after tax over " + days + " days.";
    if(!event.target.closest(".planning-result")?.textContent.includes(money(best.net))){
      renderOffsetPlanner();
      showToast("The figures changed. Review the updated comparison.");
      return;
    }
    const plan = { source: source.id, sourceName: source.name, amount, start, days, net: best.net, savedOn: today,
      allocations: best.allocations.map(({ target, amount: value }) => ({ id: target.id, name: target.name, start: target.start || "", amount: value })) };
    const id = ui.review || "scenario:" + source.id + ":" + start;
    if(ui.review && settings().decisions[id]?.doneOn){
      ui.review = "";
      renderOffsetPlanner();
      showToast("This transfer has already been marked done.");
      return;
    }
    ui.review = "";
    updateOffsetPlanning({ decisions: { ...settings().decisions, [id]: { status: "confirmed", title: "Offset scenario", detail, plan } } });
    showToast("Offset scenario saved");
  });
  document.getElementById("offsetPlanner")?.addEventListener("change", event => {
    const input = event.target.closest("[data-offset-eligible]");
    if(input) updateOffsetPlanning({ accounts: { ...settings().accounts, [input.dataset.offsetEligible]: input.checked } });
  });
}

export function wirePlanningSuggestions(){
  function handle(event){
    // "Manage suggestions" opens the full list in Insights. It used to be a dead button: the
    // only listener for [data-dashboard-sub] lives on .today-more, which does not contain
    // #planningToday, so this panel's copy never reached it.
    const sub = event.target.closest("[data-dashboard-sub]");
    if(sub){ showDashboardSubpage(sub.getAttribute("data-dashboard-sub")); return; }
    const revisit = event.target.closest("[data-offset-revisit]");
    if(revisit){
      const id = revisit.dataset.offsetRevisit;
      const decision = settings().decisions[id];
      if(decision?.status !== "confirmed" || !decision.plan || decision.doneOn){
        event.stopPropagation();
        renderPlanningSuggestions();
        return;
      }
      const { source, amount, start, days, allocations } = decision.plan;
      const today = localDateStr();
      const scheduled = [start, today, ...(allocations || []).map(leg => leg.start)].filter(Boolean).sort().at(-1);
      Object.assign(ui, { source, amount, start:scheduled, days, review:id });
      return;
    }
    const done = event.target.closest("[data-offset-done]");
    if(done){
      const id = done.dataset.offsetDone;
      const decisions = settings().decisions;
      const decision = decisions[id];
      if(decision?.status === "confirmed" && decision.plan){
        const today = localDateStr();
        const transfer = matchOffsetTransfers(state, Object.entries(decisions).filter(([, d]) => d?.status === "confirmed" && d.plan)
          .map(([key, d]) => [key, d.plan]), today).get(id);
        if(done.hasAttribute("data-offset-match") && !transfer){
          renderPlanningSuggestions();
          showToast("The matching transfer changed. Review the updated follow-up.");
          return;
        }
        const doneOn = transfer?.map(row => row.date).sort().at(-1) || today;
        const next = { ...decision, doneOn: decision.doneOn ? null : doneOn };
        updateOffsetPlanning({ decisions: { ...decisions, [id]: next } });
      }
      return;
    }
    const review = event.target.closest("[data-review-saved-cash-what-if]");
    if(review){
      if(!openSavedCashWhatIf(review.dataset.reviewSavedCashWhatIf)){
        event.stopPropagation();
        renderPlanningSuggestions();
        showToast("This what-if is no longer available.");
      }
      return;
    }
    const button = event.target.closest("[data-planning-confirm], [data-planning-dismiss], [data-offset-review]");
    if(!button) return;
    const id = button.dataset.planningConfirm || button.dataset.planningDismiss || button.dataset.offsetReview;
    const suggestion = proposals(localDateStr()).find(s => s.id === id);
    if(!suggestion || settings().decisions[id]){
      renderPlanningSuggestions();
      showToast("This suggestion has changed. Review the latest figures.");
      return;
    }
    if(button.dataset.offsetReview){
      if(suggestion.plan) Object.assign(ui, suggestion.plan, { review: id });
      return;
    }
    const displayed = button.closest("article")?.querySelector("p")?.textContent;
    if(button.dataset.planningConfirm && displayed !== suggestion.detail){
      renderPlanningSuggestions();
      showToast("The figures changed. Review the updated suggestion.");
      return;
    }
    const decision = button.dataset.planningDismiss ? { status: "dismissed" } : {
      status: "confirmed", title: suggestion.title, detail: suggestion.detail, ...(suggestion.plan ? { plan: { ...suggestion.plan, savedOn: localDateStr() } } : {})
    };
    updateOffsetPlanning({ decisions: { ...settings().decisions, [id]: decision } });
  }
  document.getElementById("planningToday")?.addEventListener("click", handle);
  document.getElementById("planningInsights")?.addEventListener("click", handle);
}
