import { proposeHouseholdBudget } from "../calc/budgetfromhistory.js";
import { currentScenario } from "../calc/engine.js";
import { shortDate } from "../calc/propertymoney.js";
import { localDateStr } from "../lib/format.js";
import { fmtCurrency0, fmtCurrency2 } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { state } from "../state.js";

// ---------------- Budget → Build from what you've spent (v3.115.0) ----------------
// calc/budgetfromhistory.js proposes the lines; this lists them, ticked, to add in one go.
// Session-only: which proposals have been unticked.
export var historyBudgetUi = { off: {} };

var KIND = { steady: "repeats", category: "everyday spending", merchant: "adds up" };
export function budgetFromHistoryHtml(r){
  var reviews = r?.reviews || [];
  var reviewHtml = reviews.length ? '<details class="bh-reviews"><summary>Review purchases (' + reviews.length + ')</summary>' +
    '<p class="ledger-note">Check whether these purchases belong in your budget. Pip hasn’t estimated a recurring amount.</p>' +
    '<div class="bh-list">' + reviews.map(function(p){
      return '<div class="bh-row"><span class="bh-name">' + escapeAttr(p.what) + '<small>' + escapeAttr(p.reason) +
        ' · Last logged ' + escapeAttr(shortDate(p.last)) + '</small></span><span class="bh-amt">' +
        fmtCurrency2.format(p.total) + '<small>' + p.count + (p.count === 1 ? ' purchase' : ' purchases') + '</small></span></div>';
    }).join('') + '</div></details>' : '';
  if(!r || !r.proposals.length) return reviewHtml || '<p class="ledger-note section-empty" style="margin:0">Nothing to propose yet.</p>';
  var on = r.proposals.filter(function(p){ return !historyBudgetUi.off[p.key]; });
  var yearly = on.reduce(function(s, p){ return s + p.yearly; }, 0);
  return '<p class="ledger-note" style="margin:0 0 10px">' + r.proposals.length + ' line' + (r.proposals.length === 1 ? '' : 's') + ' suggested from logged spending. Variable estimates include months with purchases and full months covered by matching bank statements. Adding a line links the transactions shown.</p>' +
    '<div class="bh-list">' + r.proposals.map(function(p){
      return '<label class="bh-row"><input type="checkbox" data-bh-key="' + escapeAttr(p.key) + '"' + (historyBudgetUi.off[p.key] ? '' : ' checked') + '>' +
        '<span class="bh-name">' + escapeAttr(p.what) + '<small>' + KIND[p.kind] + ' · ' + p.count + ' transaction' + (p.count === 1 ? '' : 's') + (p.category && p.kind !== "category" ? ' · ' + escapeAttr(p.category) : '') + ' · ' + p.classification + (p.kind === 'steady' ? '' : ' · ' + (p.activeMonths < p.months ? p.activeMonths + ' months with purchases across ' + p.months + ' months' : p.months + ' months with spending')) + '</small></span>' +
        '<span class="bh-amt">' + fmtCurrency2.format(p.amount) + '<small>' + escapeAttr(p.freq.toLowerCase()) + '</small></span></label>';
    }).join('') + '</div>' +
    '<div class="bh-actions"><button type="button" class="btn btn-primary btn-sm" data-bh-apply' + (on.length ? '' : ' disabled') + '>Add ' + on.length + ' line' + (on.length === 1 ? '' : 's') + '</button>' +
    '<span class="ledger-note">' + fmtCurrency0.format(yearly) + ' a year</span></div>' + reviewHtml;
}

// v3.115.0: Budget → Build from what you've spent.
export function currentHistoryBudget(){ return proposeHouseholdBudget(state, currentScenario(), localDateStr()); }
export function renderBudgetFromHistory(){
  var el = document.getElementById("historyBudgetBody");
  if(!el) return;
  var r = currentHistoryBudget();
  el.innerHTML = budgetFromHistoryHtml(r);
  var cnt = document.getElementById("historyBudgetCount");
  if(cnt) cnt.textContent = r.proposals.length ? r.proposals.length + " to add" : r.reviews.length ? r.reviews.length + " to review" : "";
}
