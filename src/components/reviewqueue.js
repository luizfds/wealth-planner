import { state } from "../state.js";
import { overlaps, canAllocate, suggestedItem } from "../calc/eventreview.js";
import { eventBudget } from "../calc/projects.js";
import { instalmentChoices } from "../calc/bills.js";
import { removableDuplicate, toReview, ruleOfferFor, merchantEvidence } from "../calc/reviewqueue.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { monthLabel } from "../calc/monthreview.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { categoryIconHtml } from "../lib/caticons.js";
import { budgetLineOptgroupsHtml, sortedCategories, transactionCategory, budgetLineItems } from "./expenses-lines.js";

// ---------------- The review queue (v3.163.0, item 193) — calc/reviewqueue.js decides ----------------
// One row at a time, oldest first. Keep it (→, or swipe right) or change where it goes (←, or swipe
// left); after a change, "Always do this for <shop>?" can teach the import a rule. Session-only UI
// state lives here; app.js wires the clicks, keys and swipes.
export var txReview = { open: false, range: null, mode: "card", choice: null, kept: 0, fromToday:false };

export function reviewCount(range){ return toReview(state.transactions, range).length; }

export function transactionReviewTitle(n){ return n + " new transaction" + (n === 1 ? "" : "s") + " to review"; }

function whereItGoes(t, linesById){
  const line = t.linkedExpenseId && linesById.get(t.linkedExpenseId);
  if(line) return { label: "Budget line", text: line.what + (line.category ? " · " + line.category : ""), filed: true };
  const cat = (t.category || "").trim();
  return cat ? { label: "Category only", text: cat, filed: true } : { label: "Filing", text: "No category", filed: false };
}

function reviewAmount(t){
  const amount = Number(t.amount) || 0;
  return (amount < 0 ? "+" : "") + fmtCurrency2.format(Math.abs(amount));
}

export function filedImports(queue){
  const lines=new Map(budgetLineItems().map(line=>[line.id,line]));
  return queue.filter(row=>whereItGoes(row,lines).filed);
}

export function txReviewHtml(){
  var queue = toReview(state.transactions, txReview.range);
  var head = function(sub){
    var month = txReview.range ? ' · ' + escapeAttr(monthLabel(txReview.range.start.slice(0, 7))) : '';
    return '<div class="review-head"><h2 id="txrTitle">' + (txReview.fromToday ? "Review imports" : "Review new transactions") + month + (sub ? ' <span class="txr-left">' + sub + '</span>' : '') + '</h2>' +
      '<button type="button" class="icon-btn" data-txr-close aria-label="Close">✕</button></div>';
  };
  if(!queue.length){
    return '<div class="review-backdrop" data-txr-backdrop><div class="review-panel txr-panel" role="dialog" aria-modal="true" aria-labelledby="txrTitle">' + head("") +
      '<p class="txr-done">All reviewed' + (txReview.kept ? ' — ' + txReview.kept + ' looked at this time' : '') + '.</p>' +
      '<div class="txr-actions"><button type="button" class="btn btn-primary" data-txr-close>Done</button></div></div></div>';
  }
  const linesById = new Map(budgetLineItems().map(line => [line.id, line]));
  var t = queue[0];
  var name = transactionDisplayName(t, state.shared) || t.what || "Transaction";
  var where = whereItGoes(t, linesById);
  var card = '<div class="txr-card" data-txr-card>' +
    '<div class="txr-top">' + categoryIconHtml(transactionCategory(t)) +
      '<div class="txr-name"><b>' + escapeAttr(name) + '</b>' + (t.what && t.what.trim() !== name ? '<small>' + escapeAttr(t.what) + '</small>' : '') + '</div>' +
      '<b class="txr-amt' + (Number(t.amount) < 0 ? ' in' : '') + '">' + reviewAmount(t) + '</b></div>' +
    '<p class="txr-meta">' + escapeAttr(fmtDate(t.date)) + (t.account ? ' · ' + escapeAttr(t.account) : '') + '</p>' +
    '<p class="txr-where' + (where.filed ? '' : ' unfiled') + '"><span>' + (txReview.fromToday ? where.label : 'Counts against') + '</span> ' + escapeAttr(where.text) + '</p></div>';
  const {history,eligible,avg,unusual,duplicate}=merchantEvidence(state.transactions,t);
  const event=(t.project || t.trip) && eventBudget(state,t.project || t.trip);
  const matches=event?overlaps(state,event,t):[];
  const hint=event && suggestedItem(state,event,t);
  const evidence=matches.reduce((sum,r)=>sum+Math.round(r.amount*100),0);
  if(txReview.mode==="card"){
    if(unusual || duplicate || matches.length) card+='<p class="work-note">'+
      (unusual?'More than twice the previous average. ':'')+(duplicate?'Same merchant, date, account and amount. Check for a duplicate. ':'')+
      (matches.length?'Possible overlap · '+matches.map(r=>escapeAttr(event.items.find(i=>i.id===r.eventItemId)?.name || "Payment")+' '+reviewAmount(r)).join(" + ")+
      (evidence<=Math.round(t.amount*100)?' · '+fmtCurrency2.format((Math.round(t.amount*100)-evidence)/100)+' left':' · check amounts'):'')+'</p>';
    const kept=removableDuplicate(state.transactions,t);
    if(kept) card+='<details class="work-fold"><summary>Review duplicate</summary><p class="work-note">Keep the other '+reviewAmount(kept)+
      ' filed under '+escapeAttr(whereItGoes(kept,linesById).text)+'. Only remove this import if there was one payment.</p>'+
      '<button type="button" class="btn btn-danger" data-drop-copy="'+escapeAttr(kept.id)+'">Remove this import</button></details>';
    const dues=instalmentChoices(linesById.get(t.linkedExpenseId),state.transactions,t,state);
    if(dues.length) card+='<details class="work-fold"><summary>Match a partial bill payment</summary>'+
      '<p class="work-note">Choose the due date. The payment stays on its original bank date.</p>'+
      dues.map(b=>'<button type="button" class="btn work-link" data-instalment="'+escapeAttr(b.date)+'">Due '+fmtDate(b.date,{year:true})+
        ' · '+fmtCurrency2.format(b.remaining-t.amount)+' left after</button>').join("")+'</details>';
    if(event?.items?.length && !event.archived && canAllocate(state,t)) card+='<button type="button" class="btn btn-sm" data-txr-event>Review payment'+
      (hint?' · '+escapeAttr(hint.item.name):'')+'</button>';
    if(history.length) card+='<details class="work-fold"><summary>Merchant history · '+history.length+'</summary>'+
      (avg?'<p>Earlier average · '+fmtCurrency2.format(avg)+'</p>':'')+history.slice(0,8).map(r=>'<p class="work-note">'+fmtDate(r.date)+
      ' · '+reviewAmount(r)+' · '+escapeAttr(r.account || "")+' · '+escapeAttr(whereItGoes(r,linesById).text)+'</p>').join("")+'</details>';
  }
  var body;
  if(txReview.mode === "change"){
    body = card + '<div class="txr-change">' +
      '<label class="fr-field"><span>A budget line</span><select class="field-control" data-txr-line><option value="">— None —</option>' + budgetLineOptgroupsHtml(t.linkedExpenseId) + '</select></label>' +
      '<label class="fr-field"><span>Or just a category</span><select class="field-control" data-txr-cat><option value="">— None —</option>' +
        sortedCategories().map(function(c){ return '<option' + (!t.linkedExpenseId && c === t.category ? " selected" : "") + '>' + escapeAttr(c) + '</option>'; }).join("") + '</select></label></div>' +
      '<div class="txr-actions"><button type="button" class="btn btn-ghost" data-txr-back>Back</button><button type="button" class="btn btn-primary" data-txr-save>Save</button></div>';
  } else if(txReview.mode === "rule" && txReview.choice){
    var shop = name;
    var to = txReview.choice.linkedExpenseId ? (linesById.get(txReview.choice.linkedExpenseId)?.what || "that line") : txReview.choice.category;
    body = '<p class="txr-ask">Always file <b>' + escapeAttr(shop) + '</b> under <b>' + escapeAttr(to || "that") + '</b>?</p>' +
      '<p class="ledger-note" style="margin:0">Next statement it files itself, and applies the rule to eligible purchases waiting here. Linked and split purchases stay for review.</p>' +
      (eligible.length?'<details class="work-fold"><summary>Also correct earlier imports · '+eligible.length+'</summary>'+
        eligible.map(r=>'<label class="work-row"><input type="checkbox" data-correct-old="'+escapeAttr(r.id)+'">'+fmtDate(r.date,{year:true})+' · '+reviewAmount(r)+' · '+escapeAttr(where.text)+'</label>').join("")+'</details>':'')+
      '<div class="txr-actions"><button type="button" class="btn" data-txr-rule="once">' + (eligible.length?"Apply to selected":"Just this once") + '</button><button type="button" class="btn btn-primary" data-txr-rule="always">Always</button></div>';
  } else {
    const remaining = queue.length - 1;
    const filed=remaining ? filedImports(queue) : [];
    const bulk = txReview.fromToday && remaining > 0;
    const filings = bulk ? queue.slice(1).map(row => ({ row, where: whereItGoes(row, linesById) })) : [];
    const withoutCategory = (where.filed ? 0 : 1) + filings.filter(item => !item.where.filed).length;
    const others = bulk ? '<ul class="txr-other" aria-label="Other transactions and filing" tabindex="0">' +
      filings.map(({ row, where: filing }) => '<li><span>' + escapeAttr(transactionDisplayName(row, state.shared) || row.what || "Transaction") +
        '<small>' + escapeAttr(fmtDate(row.date)) + ' · ' + escapeAttr(filing.text) + '</small></span><b>' + reviewAmount(row) + '</b></li>').join("") +
      '</ul>' : '';
    const bulkNote = bulk && withoutCategory ? '<p class="txr-bulk-note" id="txrBulkNote">' + withoutCategory +
      (withoutCategory === 1 ? ' transaction' : ' transactions') + ' will stay uncategorised.</p>' : '';
    const keepFiled=filed.length && filed.length<queue.length ?
      '<button type="button" class="btn txr-bulk" data-keep-filed>Keep '+filed.length+' filed · review '+(queue.length-filed.length)+' uncategorised</button>' : "";
    body = card + others + '<div class="txr-actions txr-main">' +
      '<button type="button" class="btn" data-txr-change><span aria-hidden="true">← </span>Change</button>' +
      '<button type="button" class="btn btn-primary" data-txr-keep>Keep<span aria-hidden="true"> →</span></button></div>' +
      keepFiled + (bulk ? bulkNote + '<button type="button" class="btn txr-bulk" data-txr-keepall' + (bulkNote ? ' aria-describedby="txrBulkNote"' : '') + '>Keep all ' + queue.length + ' as shown</button>'
        : '<p class="txr-hint">Swipe right to keep, left to change' + (remaining > 0 ? ' · <button type="button" class="link-btn" data-txr-keepall>Keep all ' + queue.length + '</button>' : '') + '</p>');
  }
  return '<div class="review-backdrop" data-txr-backdrop><div class="review-panel txr-panel" role="dialog" aria-modal="true" aria-labelledby="txrTitle">' +
    head(queue.length + " to go") + body + '</div></div>';
}

// The review entry point on Transactions.
export function reviewBannerHtml(){
  var n = reviewCount();
  if(!n) return "";
  return '<div class="txr-banner"><span><b>' + n + '</b> new transaction' + (n === 1 ? "" : "s") + ' to review</span>' +
    '<button type="button" class="btn btn-sm" data-txr-open>Review</button></div>';
}
export { ruleOfferFor };

export function renderTxReviewBanner(){ var b = document.getElementById("txReviewBanner"); if(b) b.innerHTML = reviewBannerHtml(); }
