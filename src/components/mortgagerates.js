import { compareMortgageOffer, mortgageBreakEvenRate, mortgageRateBenchmark, mortgageRateInput } from "../calc/mortgagerates.js";
import { todayTaxFy } from "../calc/tax.js";
import { commit } from "../state.js";
import { fieldHtml } from "../lib/field.js";
import { fmtCurrency0, fmtCurrency2, fmtDate } from "../lib/format.js";
import { escapeAttr as esc } from "../lib/html.js";
import { keepUi } from "../lib/keepui.js";
import { showToast } from "../lib/toast.js";
import { rateEffectLine } from "./goaleffects.js";

const money = value => fmtCurrency0.format(Math.abs(value));
const cost = value => value < -0.005 ? "−" + money(value) : money(value);
const rateText = value => value.toFixed(2) + "%";
const monthText = n => n + (n === 1 ? " month" : " months");
const periodLabel = n => n % 12 === 0 ? (n / 12) + "-year" : n + "-month";
const fields = ["refiRate", "refiCosts", "cashback", "refiOffsetPct", "refiAnnualFees"];
const drafts = new WeakMap();
let pickedLoan = "";
let activeLoan = null;

function mortgageRows(data){
  return data.targets.flatMap(target => {
    const input = mortgageRateInput(target, data.today);
    if(!input) return [];
    const tax = annualInterest => data.taxDelta(todayTaxFy(data.today), new Map([[target, annualInterest]]));
    const benchmark = mortgageRateBenchmark(input, tax);
    const name = target.property.what + (target.loan.what ? " · " + target.loan.what : "");
    return [{ target, input, benchmark, name, tax }];
  });
}

const taxBasis = (row, result) => row.target.property.kind === "IP" ? result.afterTax ? " after tax" : " before tax" : "";

export function mortgageRateSuggestion(data, decisions){
  const rows = mortgageRows(data).filter(row => row.benchmark?.end.net >= 1)
    .sort((a, b) => b.benchmark.end.interestSaved - a.benchmark.end.interestSaved);
  for(const row of rows){
    const id = "mortgage-rate:" + row.target.id + ":" + row.input.rate;
    if(decisions[id]) continue;
    const { benchmark } = row;
    return { id, title: "Ask about a lower mortgage rate",
      detail: row.name + " could save about " + money(benchmark.end.net) + taxBasis(row, benchmark) + " over " +
        monthText(benchmark.months) + " at " + rateText(benchmark.rate) + " with the same offset and fees.",
      go: "assets/Offsets", mortgageLoan: row.target.id };
  }
  return null;
}

function benchmarkHtml(row, today){
  const { input, benchmark } = row;
  let copy;
  if(input.rate == null) copy = "Add the current rate on the property’s loan to compare.";
  else if(input.months < 1) copy = input.term > 0 || input.io ? "The loan is scheduled to end within a month." : "Add the loan’s remaining term to compare.";
  else if(input.fixedUntil) copy = "Fixed until " + fmtDate(input.fixedUntil, { year: true }) + ". Ask your lender for a break fee before comparing a switch.";
  else if(benchmark && benchmark.end.net >= 1) copy = "At " + rateText(benchmark.rate) + " you could save " + money(benchmark.end.net) + taxBasis(row, benchmark) +
    " over " + monthText(benchmark.months) + " with the same offset and no new fees.";
  else if(benchmark?.afterTax && benchmark.end.taxChange > 0) copy = "At " + rateText(benchmark.rate) + " interest would fall by " +
    money(benchmark.end.interestSaved) + " over " + monthText(benchmark.months) + ", but the estimated tax change would absorb the savings.";
  else copy = "A small rate cut makes little difference with your current offset.";
  const effect = benchmark && benchmark.end.net >= 1 ? rateEffectLine(benchmark.end.net / benchmark.months, today) : "";
  return '<div class="mortgage-benchmark"><dl><div><dt>Current rate</dt><dd>' + (input.rate == null ? "Add a rate" : rateText(input.rate)) + '</dd></div>' +
    '<div><dt>Loan balance</dt><dd>' + money(input.balance) + '</dd></div>' +
    '<div><dt>Offset balance</dt><dd>' + money(input.offset) + '</dd></div>' +
    '<div><dt>Offset benefit</dt><dd>' + (Number((input.coverage * 100).toFixed(2)) + "%") + '</dd></div></dl><p>' + esc(copy) + '</p>' + (effect ? '<p class="mortgage-goal-effect">' + esc(effect) + '.</p>' : '') + '</div>';
}

function offerTerms(values, loan){
  if(values.refiRate === "" || values.refiRate == null || values.refiCosts === "" || values.refiCosts == null) return null;
  return { rate: Number(values.refiRate), costs: Number(values.refiCosts), cashback: Number(values.cashback || 0),
    annualFees: Number(values.refiAnnualFees || 0), coverage: values.refiOffsetPct === "" || values.refiOffsetPct == null ?
      loan.coverage : Number(values.refiOffsetPct) / 100 };
}

function offerResult(row, offer, today){
  const result = compareMortgageOffer(row.input, offer, row.tax);
  if(!result) return "";
  const { first, end, months, breakEven, firstMonths, netUpfront, paymentChange } = result;
  const basis = taxBasis(row, result);
  const target = mortgageBreakEvenRate(row.input, offer);
  const headline = breakEven === null ? "Doesn’t break even in " + monthText(months) :
    breakEven === 0 ? "Covers costs upfront" : "Breaks even in " + monthText(breakEven);
  const finding = target == null ? "Even 0% would leave a shortfall after " + monthText(firstMonths) + " with these fees and offset terms." :
    "To cover costs within " + monthText(firstMonths) + " before tax, look for " + rateText(target) + " or lower.";
  const metric = (label, value) => '<div><dt>' + esc(label) + '</dt><dd>' + value + '</dd></div>';
  return '<div id="mortgageOfferResult" class="planning-result mortgage-result' + (end.net < -0.005 ? " is-bad" : "") + '" tabindex="-1">' +
    '<h3>' + esc(headline) + '</h3><dl>' +
      metric(periodLabel(firstMonths) + " net savings" + basis, cost(first.net)) +
      (months > firstMonths ? metric(periodLabel(months) + " net savings" + basis, cost(end.net)) : "") +
      metric("Interest saved in " + monthText(firstMonths), cost(first.interestSaved)) +
      metric(netUpfront >= 0 ? "Upfront cost after cashback" : "Upfront cashback after costs", money(netUpfront)) +
      metric(paymentChange <= 0 ? "First scheduled payment lower by" : "First scheduled payment higher by", fmtCurrency2.format(Math.abs(paymentChange))) +
    '</dl><p>' + esc(finding) + '</p>' +
    (row.target.property.kind === "IP" && !result.afterTax ? '<p>For an after-tax estimate, check the loan’s deductible share in Offset terms and the property’s ownership.</p>' : "") +
    (end.net > 0 && rateEffectLine(end.net / months, today) ? '<p class="mortgage-goal-effect">' + esc(rateEffectLine(end.net / months, today)) + '.</p>' : '') +
    (offer.coverage < row.input.coverage && row.input.offset > 0 ? '<p>This offer shelters less of your offset cash. The estimate assumes the cash earns no interest elsewhere.</p>' : "") + '</div>';
}

function reviewHtml(data){
  const rows = mortgageRows(data);
  const row = rows.find(row => row.target.id === pickedLoan) || rows[0];
  activeLoan = row?.target.loan || null;
  if(!row) return "";
  const { target, input } = row;
  const draft = drafts.get(target.loan);
  const saved = target.loan.strategy || {};
  const values = draft || { ...saved, refiCosts: saved.refiCosts ?? (saved.refiRate != null ? 0 : "") };
  const selector = rows.length > 1 ? fieldHtml({ id: "mortgageLoan", label: "Loan", type: "select", value: target.id,
    attrs: { "data-mortgage-select": "" }, options: rows.map(r => ({ value: r.target.id, label: r.name })) }) :
    '<p class="mortgage-loan-name">' + esc(row.name) + '</p>';
  const number = (name, label, unit, attrs, help) => fieldHtml({ id: "mortgage-" + name, label, type: "number", box: true,
    unit: unit === "$" ? "" : unit, prefix: unit === "$" ? unit : "", value: values[name] ?? (name === "refiOffsetPct" ? Number((input.coverage * 100).toFixed(2)) : ""),
    required: name === "refiRate" || name === "refiCosts", help,
    attrs: { name, step: "0.01", inputmode: "decimal", ...attrs } });
  const offer = offerTerms(values, input);
  const viewResult = offer ? offerResult(row, offer, data.today) : "";
  const offerForm = input.rate == null || input.months < 1 ? "" : '<div class="mortgage-offer"><h3>Compare a lender offer</h3>' +
    '<form data-mortgage-offer><div class="mortgage-fields">' +
    number("refiRate", "Offered rate", "%", { min: 0, max: 100 }) +
    number("refiCosts", "Upfront fees", "$", { min: 0, placeholder: "0" }, input.fixedUntil ? "Include the lender’s quoted break fee." : "Include discharge and setup costs. Enter 0 if none.") +
    number("cashback", "Cashback", "$", { min: 0, placeholder: "0" }) +
    number("refiOffsetPct", "New offset benefit", "%", { min: 0, max: 100 }, "Use 0% for a loan without an offset.") +
    number("refiAnnualFees", "Extra annual fees", "$", { placeholder: "0", inputmode: "text" }, "New fees minus current fees. Use a minus sign if fees drop.") +
    '</div><button type="submit" class="btn btn-primary">Compare offer</button></form>' +
    (viewResult && !draft ? viewResult : "") + '</div>';
  return '<section class="planning-panel mortgage-review" aria-labelledby="mortgageRateTitle">' +
    '<h2 class="section-title" id="mortgageRateTitle" tabindex="-1">Mortgage rate review</h2>' + selector +
    benchmarkHtml(row, data.today) + offerForm + '<details class="mortgage-assumptions"><summary>How this is estimated</summary>' +
    '<p>The model holds rates and offset balances at today’s or quoted figures. It keeps your repayment type and remaining term where recorded, and uses scheduled monthly payments. Upfront fees and cashback are applied at the start. Annual fees are spread across the year.</p>' +
    '<p>Investment estimates use today’s income and tax rules for interest. Any tax treatment of fees or cashback is excluded.</p></details></section>';
}

export function renderMortgageRateReview(data){
  const root = document.getElementById("mortgageRateReview");
  if(root) keepUi(() => { root.innerHTML = reviewHtml(data); });
}

export function wireMortgageRateReview(getModel){
  const root = document.getElementById("mortgageRateReview");
  if(!root) return;
  document.addEventListener("click", event => {
    const link = event.target.closest("[data-mortgage-loan]");
    if(!link || pickedLoan === link.dataset.mortgageLoan) return;
    pickedLoan = link.dataset.mortgageLoan;
    if(root.firstElementChild) renderMortgageRateReview(getModel());
  }, true);
  root.addEventListener("change", event => {
    if(event.target.matches("[data-mortgage-select]")){
      pickedLoan = event.target.value;
      renderMortgageRateReview(getModel());
    }
  });
  root.addEventListener("input", event => {
    const form = event.target.closest("[data-mortgage-offer]");
    if(!form) return;
    if(activeLoan) drafts.set(activeLoan, Object.fromEntries(new FormData(form)));
    root.querySelector("#mortgageOfferResult")?.setAttribute("hidden", "");
  });
  root.addEventListener("submit", event => {
    const form = event.target;
    if(!form.matches("[data-mortgage-offer]")) return;
    event.preventDefault();
    const loan = activeLoan;
    if(!loan || !form.reportValidity()) return;
    const previous = loan.strategy;
    const values = new FormData(form);
    const next = { ...previous };
    for(const field of fields){
      const value = values.get(field);
      if(value === "") delete next[field];
      else next[field] = Number(value);
    }
    loan.strategy = next;
    const draft = drafts.get(loan);
    drafts.delete(loan);
    commit(["properties"], { rollback: () => {
      loan.strategy = previous;
      if(draft) drafts.set(loan, draft);
    } });
    if(loan.strategy !== next) showToast("Couldn’t save this offer. Try again.");
    else root.querySelector("#mortgageOfferResult")?.focus();
  });
}
