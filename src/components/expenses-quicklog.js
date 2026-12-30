import { suggestedItem } from "../calc/eventreview.js";
import { accountFor } from "../calc/accountlinks.js";
import { SPLIT_PURCHASE_KIND } from "../calc/purchasecheck.js";
// ---------------- Quick log: the one-tap "I just spent money" sheet. Split out of components/expenses.js (item 272). ----------------
import { state, genId } from "../state.js";
import { eventBudgetTransactions, budgetTransactions } from "../calc/eventsplits.js";
import { localDateStr, fmtCurrency0, fmtCurrency2, fmtDate } from "../lib/format.js";
import { focusOnOpen } from "../lib/formfocus.js";
import { eventBudget, eventItem, itemSpending, projectSpent, fileProject, sharedEventForTransaction, availableEventBudgets } from "../calc/projects.js";
import { tripOn, tripTakes, tripLeft, tripSpend, answerTrip } from "../calc/trips.js";
import { tripProtectedLineIds } from "./trips.js";
import { escapeAttr } from "../lib/html.js";
import { resolveSharedAmount, periodsOf, transactionsInMonth, selectedMonth, monthPhrase, refundableTransactions, isActiveOn } from "../calc/ledger.js";
import { currentScenario } from "../calc/engine.js";
import { setRowAccount } from "../calc/accounts.js";
import { propertyPaymentTarget, linkTransaction, propertyPaymentChoices } from "../calc/propertymoney.js";
import { recordPropertyPayment, propertyPaymentFieldsHtml } from "./propertymoney.js";
import { recentMerchants, merchantGroupKey } from "../calc/merchants.js";
import { applySuggestions } from "../calc/import-rules.js";
import { routedBudgetLine } from "../calc/simplifybudget.js";
import { iconSvg } from "../lib/caticons.js";
import { eventItemOptions } from "./eventitems.js";
import { QUICK_LOG_CHIP_COUNT, budgetLineChoiceLabel, budgetLineItems, loggableBudgetLineItems, quickLogChipOrder, transactionCategoryOptionsHtml } from "./expenses-lines.js";

// ---------------- Quick log: the one-tap "I just spent money" sheet ----------------
// The everyday path into state.transactions[], and the reason the budget lines above are worth
// keeping current: logging spend has to be faster than not logging it, or the actual-vs-planned
// picture quietly stops being true. So this is deliberately not the transaction row's full form
// (link / description / amount / date / account, five fields, all optional-looking) — it's
// amount, then which budget line, then Log. Everything else is either inferred (account comes
// from the budget line, date defaults to today) or genuinely optional and tucked away.
//
// Session-only, like every other overlay's state here: which line is picked and whether the date
// row has been expanded. The amount and note are read straight off the DOM at submit time rather
// than mirrored into here on every keystroke — re-rendering the sheet mid-typing would blow away
export var quickLog = null;
// without turning the sheet into a scrolling list of every budget line.

// Folded for matching: lower-cased and accent-stripped, so "cafe" finds "Café" and the search
// never depends on the user reproducing punctuation they can't see. Deliberately a plain
// substring test rather than fuzzy matching — this list is dozens of items, not thousands, so
// substring always finds it, and a fuzzy match that returns something unexpected on a
function foldForFilter(s){
  var v = String(s == null ? "" : s);
  if(v.normalize) v = v.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return v.toLowerCase();
}
// been logged against that line, its own history answers for it.

// Everything ever typed into a transaction's description, grouped by the line it was logged
// against. This is what makes the search survive the gap between how a budget is *named* and how
// spending is *remembered*: the line is called "Rideshare & Taxi", the thing in your head is
// "uber", and no amount of care naming budget lines closes that on its own. Once an Uber has
function loggedTermsByExpense(){
  var terms = {};
  (state.transactions || []).forEach(function(t){
    if(!t.linkedExpenseId || !t.what) return;
    var folded = foldForFilter(t.what);
    if(!terms[t.linkedExpenseId]) terms[t.linkedExpenseId] = [];
    if(terms[t.linkedExpenseId].indexOf(folded) === -1) terms[t.linkedExpenseId].push(folded);
  });
  return terms;
}
// descriptions to the haystack — see loggedTermsByExpense.

// Matched against the category and type as well as the name, because "what was it for" is often
// remembered as the bucket rather than the line: typing "sub" should surface every subscription,
// not just a line with "sub" in its name. `loggedTerms` (optional) adds that line's own logged
export function lineMatchesFilter(item, needle, loggedTerms){
  var q = foldForFilter(needle).trim();
  if(!q) return true;
  var hay = foldForFilter(item.what) + " " + foldForFilter(item.category || "") + " " + foldForFilter(item.classification || "");
  if(loggedTerms && loggedTerms[item.id]) hay += " " + loggedTerms[item.id].join(" ");
  return hay.indexOf(q) !== -1;
}
// the lines you log most often are by definition the ones you logged most recently.

export function openQuickLog(projectId, itemId, payment, receipt, draft){
  // MO-6: tripYes used to sit here as a "Yes is the default" that nothing ever read — the
  // submit stamped tripNo instead. The answer state is now quickLog.tripNo (the trip id the
  // user tapped "No, everyday" for), set by the trip question's No button.
  quickLog = { projectId: typeof projectId === "string" ? projectId : null, linkedId: null, dateOpen: false, showAllChips: false, chipFilter: "", sign: 1, refundOf: null, tripNo: null };
  if(!payment && !receipt && !projectId && !draft) quickLog.picks=repeatPurchases(localDateStr());
  if(payment) Object.assign(quickLog, { propertyMode:true, propertyId:payment.id, costId:payment.cost, accountId:payment.accountId, dateOpen:true, payment });
  if(receipt) Object.assign(quickLog, { receipt, date:receipt.details.date || localDateStr(), dateOpen:true });
  var event = eventBudget(state, quickLog.projectId);
  var item = eventItem(event, itemId);
  if(item){ quickLog.eventItemId = item.id; quickLog.accountId=item.paymentAccountId || ""; }
  if(item && event.kind === SPLIT_PURCHASE_KIND){
    quickLog.scheduledPurchase = true;
    quickLog.accountId = item.paymentAccountId;
    quickLog.dateOpen = true;
  }
  if(draft){
    const line=loggableBudgetLineItems().find(l=>l.id===draft.linkedId && isActiveOn(l,localDateStr()));
    quickLog.linkedId=line?.id || null;
    quickLog.accountId=state.accounts.find(a=>a.id===draft.accountId)?.id || "";
    quickLog.category=state.categories.includes(draft.category) ? draft.category : "";
  }
  renderQuickLogSheet();
  if(draft && document.getElementById("quickLogNote")){
    document.getElementById("quickLogNote").value=draft.note;
    document.getElementById("quickLogAmount").value=draft.amount;
    patchQuickLogSuggestion();
  }
  if(item?.store && !receipt) document.getElementById("quickLogNote").value=item.store;
  if(payment?.amount > 0) document.getElementById("quickLogAmount").value = payment.amount;
  if(receipt){
    document.getElementById("quickLogAmount").value = receipt.details.amount ?? "";
    document.getElementById("quickLogNote").value = receipt.details.merchant;
    patchQuickLogSuggestion();
  }
  if(item){
    var amount = Math.round(item.budget * 100) - (itemSpending(event, eventBudgetTransactions(state, event)).get(item.id) || 0);
    var input = document.getElementById("quickLogAmount");
    if(input && amount > 0){
      input.value = String(amount / 100);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      focusOnOpen(input, null, { select:true });
    }
  }
}

export function closeQuickLog(){
  quickLog = null;
  var root = document.getElementById("quickLogRoot");
  if(root) root.innerHTML = "";
}
// about what it was for.

// Picking a chip only ever changes which line is selected — the sheet is patched in place
// (see app.js) rather than re-rendered, so an amount already typed survives changing your mind
export function setQuickLogLink(id){
  if(!quickLog) return;
  quickLog.linkedId = id || null;
  // The refund-candidate list (see refundableTransactions) is scoped to whichever line is picked
  // — changing lines invalidates it, so a stale selection can't survive onto a different line's
  // history and silently misattribute the refund.
  quickLog.refundOf = null;
}
// protected line (rent, a property's costs) — calc/trips.js tripTakes.

// ---------------- On a trip's days: part of the trip? (November 2026) ----------------
// A spend dated inside a trip asks whether it's the trip's — "Yes" (the default) files it to the trip's line and counts
// it to the trip; "No" leaves the line as picked and remembers the answer. Not asked for a refund, a bill or a
export function quickLogTrip(dateStr){
  if(!quickLog || quickLog.sign < 0 || quickLog.propertyMode) return null;
  var trip = tripOn(dateStr || localDateStr(), state.trips);
  if(!trip || !trip.lineId || !budgetLineItems().some(function(l){ return l.id === trip.lineId; })) return null;
  var item = quickLog.linkedId && budgetLineItems().find(function(i){ return i.id === quickLog.linkedId; });
  if(item && item.id !== trip.lineId && !tripTakes(item, tripProtectedLineIds())) return null;
  return trip;
}

export function quickLogTripHtml(dateStr){
  if(!(state.trips || []).length && !(state.projects || []).length) return "";
  var suggested = quickLogTrip(dateStr);
  if(quickLog.projectId !== null || !suggested || quickLog.linkedId) return "";
  return '<div class="qlog-trip"><b>Part of ' + escapeAttr(suggested.name) + '?</b><div class="qlog-trip-acts">' +
    '<button type="button" class="btn btn-sm" data-event-answer="' + escapeAttr(suggested.id) + '">Yes, this event</button>' +
    // MO-6: the trip id rides on the No button so the submit can tell an explicit "No" from
    // never having been asked — only the former may stamp tripNo.
    '<button type="button" class="btn btn-sm" data-event-answer="" data-trip-no="' + escapeAttr(suggested.id) + '">No, everyday</button></div><small>' + escapeAttr(eventFundingHint(suggested.id,dateStr)) + '</small></div>';
}

function eventFundingHint(id,dateStr){
  var lineEvent = (state.trips || []).find(function(t){ return t.id === id; });
  var line = lineEvent && budgetLineItems().find(function(l){ return l.id === lineEvent.lineId; });
  var event = lineEvent || (state.projects || []).find(function(p){ return p.id === id; });
  var hint = "";
  if(event){
    var transactions = eventBudgetTransactions(state, event);
    var spent = lineEvent ? tripSpend(event,transactions) : projectSpent(event,transactions);
    var left = tripLeft(event, spent, dateStr || localDateStr());
    hint = (line ? 'Files to ' + line.what : 'Paid from savings') +
      (left.budget > 0 ? ' · ' + fmtCurrency0.format(Math.abs(left.left)) + (left.over ? ' over' : ' left of ' + fmtCurrency0.format(left.budget)) : '') +
      (left.perDay != null ? ' · ' + fmtCurrency0.format(left.perDay) + ' a day for ' + left.daysLeft + ' days' : '');
  }
  return hint;
}

export function setQuickLogShowAllChips(value){
  if(!quickLog) return;
  quickLog.showAllChips = !!value;
  renderQuickLogSheet();
}
// rewritten — the input itself sits outside it and is never touched.

// Patched in place rather than re-rendered, for the same reason picking a chip is: a re-render
// on every keystroke would rip the search field out from under the caret. Only the chip area is
export function setQuickLogChipFilter(value){
  if(!quickLog) return;
  quickLog.chipFilter = value || "";
  var area = document.querySelector("[data-qlog-chip-area]");
  if(area) area.outerHTML = quickLogChipsHtml();
}
// so the two can never disagree about what is being recorded.

// Spend or refund. This exists because a phone cannot type a minus sign: `inputmode="decimal"`
// gets the decimal keypad, which on both Android and iOS has no "-" key at all, and pasting one
// in fails for its own reasons (see parseAmountInput). A refund is an ordinary transaction with a
// negative amount — every sum downstream already reads `s + (Number(t.amount) || 0)` rather than
// clamping — so the only thing missing was a way to say so with a thumb.
//
// The toggle, not the field, owns the sign: the amount typed is always read as a magnitude and
// signed from here. Typing "-" on a keyboard that has one flips the toggle instead (see app.js),
export function setQuickLogSign(sign){
  if(!quickLog) return;
  delete quickLog.repeat;
  quickLog.sign = sign < 0 ? -1 : 1;
  // "Which purchase does this undo" only means anything in Refund mode — dropping back to Spend
  // and leaving a selection behind would tag an ordinary spend as refunding something.
  if(quickLog.sign > 0) quickLog.refundOf = null;
  if(quickLog.sign < 0 && quickLog.costId === "new") quickLog.costId = "";
  renderQuickLogSheet();
}
// typed survives the click.

// Which past purchase (if any) this refund is undoing — see refundableTransactions() and the
// `refundOf` field it feeds. A pointer only, never a commitment: tapping the same chip again
// clears it, same as changing your mind about the sign or the line, because a mis-tap has to be
// one tap to undo. Patched in place by app.js like every other chip here, so an amount already
export function setQuickLogRefundOf(id){
  if(!quickLog) return;
  quickLog.refundOf = (quickLog.refundOf && quickLog.refundOf === id) ? null : (id || null);
}

export function setQuickLogDateOpen(value){
  if(!quickLog) return;
  quickLog.dateOpen = !!value;
  renderQuickLogSheet();
}
// after — you find out you're at $120 of $200 *while* deciding, not on a report later.

// The reassurance line under the chips: what this line is budgeted at and how much of that has
// already gone this month. It's the whole reason to pick a line before logging rather than
export function quickLogContextText(item){
  if(quickLog?.propertyMode) return "Purchase and investment costs are tracked with the property.";
  if(quickLog && quickLog.projectId) return eventFundingHint(quickLog.projectId, quickLog.date);
  if(quickLog && quickLog.sign < 0){
    return item
      ? "Recorded as a refund — it comes back off what you've spent on this line."
      : "Recorded as a refund on a one-off — it comes back off the month's total.";
  }
  if(!item) return "One-off spend — not counted against any budget line.";
  var spent = transactionsInMonth(budgetTransactions(state), selectedMonth()).reduce(function(sum, t){ return t.linkedExpenseId === item.id ? sum + (Number(t.amount) || 0) : sum; }, 0);
  var planned = resolveSharedAmount(item, currentScenario());
  var monthlyPlanned = periodsOf(planned, item.freq).monthly;
  return fmtCurrency0.format(spent) + " of " + fmtCurrency0.format(monthlyPlanned) + " logged " + monthPhrase(selectedMonth());
}
// name it in a confirmation toast.

// Records the sheet's contents as a transaction. Mirrors logExpenseTransaction()'s contract —
// the planned budget line is never touched, and the description stays empty unless the user
// actually typed one (see transactionDisplayName). Returns the transaction so the caller can
export function quickLogPropertyTarget(){
  return quickLog?.propertyMode ? propertyPaymentTarget(state, quickLog.propertyId, quickLog.costId, false,
    quickLog.sign > 0 && !quickLog.payment) : null;
}

export function submitQuickLog(amount, note, dateStr, category, draft){
  if(!quickLog) return null;
  var item = quickLog.linkedId && budgetLineItems().find(function(i){ return i.id === quickLog.linkedId; });
  var t = {
    id: genId("t"),
    date: dateStr || quickLog.date || localDateStr(),
    // Magnitude from the field, sign from the toggle — see setQuickLogSign.
    amount: Math.abs(Number(amount) || 0) * (quickLog.sign < 0 ? -1 : 1),
    what: (note || "").trim(),
    linkedExpenseId: item ? item.id : null,
    account: item && item.account ? item.account : "",
    category: category || ""
  };
  if(quickLog.propertyMode){
    var target = quickLogPropertyTarget();
    if(quickLog.accountId) setRowAccount(t, "account", quickLog.accountId);
    if(target){
      if(quickLog.payment?.instalmentId) target.instalmentId = quickLog.payment.instalmentId;
      if(!draft) recordPropertyPayment(t, target);
      else if(target.cost !== "new") linkTransaction(state, t, target);
    }
  }
  // Which purchase this undoes, if the user picked one from quickLogRefundChipsHtml's list —
  // display/traceability only (see transactionSummaryText), never required, so guarded on Refund
  // mode rather than trusted to have been cleared by every path that could get here.
  // MO-23: a refund of a trip purchase carries the trip link too, so it nets against the trip
  // even though refunds never get the trip question (and land after the trip ends).
  if(quickLog.sign < 0 && quickLog.refundOf){
    t.refundOf = quickLog.refundOf;
    var refunded = state.transactions.find(function(x){ return x.id === quickLog.refundOf; });
    if(refunded && refunded.trip) t.trip = refunded.trip;
  }
  var trip = quickLogTrip(t.date);
  var sharedEvent = sharedEventForTransaction(state, t);
  var eventId = sharedEvent?.id || quickLog.projectId;
  // MO-6: only an explicit "No, everyday" tap stamps tripNo. When the question was never
  // shown (a line was picked) or never answered, both trip/tripNo stay unset so the purchase
  // surfaces in the trip's "purchases to confirm" list instead of being silently filed away.
  if(trip && !eventId && quickLog.tripNo === trip.id) answerTrip(t, trip, false);
  if(eventId && fileProject(state, t, eventId)){
    var original = sharedEvent && state.transactions.find(row => row.id === t.refundOf);
    var itemId = original?.eventItemId || quickLog.eventItemId;
    var plannedItem = eventItem(eventBudget(state, eventId), itemId);
    if(plannedItem){
      t.eventItemId = itemId;
      var paymentAccount = !sharedEvent && (state.accounts || []).find(row => row.id === (quickLog.scheduledPurchase ? quickLog.accountId : plannedItem.paymentAccountId));
      if(paymentAccount) setRowAccount(t, "account", paymentAccount.id);
    }
  }
  if(quickLog.accountId && !sharedEvent) setRowAccount(t, "account", quickLog.accountId);
  if(!draft) state.transactions.push(t);
  return t;
}
// eat. With no line chosen yet (a one-off), it falls back to whatever is most recent overall.

// Tap-to-fill chips for the places you have recently spent on this line.
//
// Two jobs, and the second is the one that matters. The obvious one is speed: "Doordash" is eight
// taps on a phone keyboard and this is one. The quieter one is *consistency* — typed by hand, the
// same merchant arrives as "Fern café", "Fern Cafe" and "fern cafe", and while merchantGroupKey()
// folds those back together, every spelling it has to fold is a guess it might get wrong. A chip
// reuses the exact string, so there is nothing to fold.
//
// Scoped to the chosen budget line, because the useful chips under "Eating Out" are the places you
function quickLogMerchantChipsHtml(item){
  const event=eventBudget(state,quickLog.projectId);
  const history=event ? state.transactions.filter(t=>(t.project||t.trip)===event.id && t.amount>0 &&
    (!quickLog.eventItemId || t.eventItemId===quickLog.eventItemId)) : state.transactions;
  const repeats=!item && !event && quickLog.sign>0 ? quickLog.picks || [] : [];
  var recents = recentMerchants(history, item ? item.id : null, 5)
    .filter(name=>!repeats.some(p=>p.name===name)).slice(0,3);
  if(!recents.length) return "";
  return '<div class="qlog-merchants" role="group" aria-label="Recent places">' +
    recents.map(function(name){
      return '<button type="button" class="qlog-merchant-chip" data-qlog-merchant="' + escapeAttr(name) + '" title="' + escapeAttr(name) + '">' + escapeAttr(name) + '</button>';
    }).join("") +
  '</div>';
}
// or a hand-adjusted figure is still a real refund against a real purchase.

// Refunding which purchase? Tap-to-fill chips over the recent positive-amount transactions on the
// chosen line, shown only once the sheet is in Refund mode and a line is picked — see
// refundableTransactions() for why a one-off gets no list at all. Exported (like
// budgetLineOptgroupsHtml) so render-smoke can pin it without a DOM.
//
// A tap prefills the amount with what was actually paid (app.js) rather than leaving it to be
// remembered, and tags the new transaction with `refundOf` so transactionSummaryText can show
// what it undoes later. That link is never required to match the typed amount — a partial refund
export function quickLogRefundChipsHtml(item){
  if(!quickLog || quickLog.sign >= 0 || !item) return "";
  var candidates = refundableTransactions(state.transactions, item.id, 5);
  if(!candidates.length) return "";
  return '<div class="qlog-section-label">Refunding which purchase?</div>' +
    '<div class="qlog-chips qlog-refund-chips" role="group" aria-label="Recent purchases on this line">' +
      candidates.map(function(t){
        var on = quickLog.refundOf === t.id;
        var label = (t.date ? fmtDate(t.date) : "—") + " · " + fmtCurrency2.format(Number(t.amount) || 0);
        return '<button type="button" class="qlog-chip qlog-refund-chip' + (on ? " is-selected" : "") + '" data-qlog-refund-of="' + escapeAttr(t.id) + '"' +
          ' aria-pressed="' + (on ? "true" : "false") + '">' + escapeAttr(label) + '</button>';
      }).join("") +
    '</div>';
}

function quickLogCategoryHtml(item){
  if(!state.categories.length || quickLog.propertyMode) return "";
  return '<div class="qlog-cat-row"><label class="qlog-cat-label" for="quickLogCategory">Category</label>' +
    '<select id="quickLogCategory" class="qlog-cat field-control" aria-label="Category (optional)">' +
      transactionCategoryOptionsHtml(quickLog.category, item?.category) +
    '</select></div>';
}

export function quickLogMerchantSuggestion(note, date){
  const name = String(note || "").trim();
  const key = merchantGroupKey(name);
  if(key.length < 3) return null;
  const lines = loggableBudgetLineItems();
  const byId = new Map(lines.map(line => [line.id,line]));
  const [row] = applySuggestions([{ date, description:name, direction:"debit" }], state.importRules, lines, { categories:state.categories });
  const rule = row.suggestion;
  if(rule.transferAccount) return null;
  const choice = (id, category) => {
    const line = byId.get(id);
    return { line:line && isActiveOn(line,date) ? line : null, category:state.categories.includes(category) ? category : "" };
  };
  if(rule.source === "rule") return choice(rule.linkedExpenseId,rule.category);

  const recent = state.transactions.filter(tx => !tx.splitGroup && tx.amount > 0 && tx.date <= date &&
    (merchantGroupKey(tx.what) === key || merchantGroupKey(tx.bankWhat) === key))
    .sort((a,b) => b.date.localeCompare(a.date)).slice(0,5);
  const matches = recent.map(tx => {
    const route = routedBudgetLine(tx.linkedExpenseId,lines,date);
    const id = route ? route.line?.id : tx.linkedExpenseId;
    return choice(id, tx.category || byId.get(tx.linkedExpenseId)?.category);
  });
  const first = matches[0];
  if(first) return matches.every(match => match.line === first.line && match.category === first.category) ? first : null;
  return choice(rule.linkedExpenseId, rule.category);
}

export function usualMerchantAccount(note,date=localDateStr()){
  const key=merchantGroupKey(note || "");
  if(key.length<3) return null;
  const recent=state.transactions.filter(t=>t.amount>0 && t.date && t.date<=date && !t.forProperty && !t.splitGroup &&
    merchantGroupKey(t.what || t.bankWhat || "")===key)
    .sort((a,b)=>b.date.localeCompare(a.date)).slice(0,4);
  if(recent.length<2) return null;
  const accounts=recent.map(t=>accountFor(t,"account",state));
  return accounts[0]?.id && accounts.every(a=>a===accounts[0]) ? accounts[0] : null;
}

// A shortcut is an explicit choice. Never carry over an amount or guess between
// different accounts, budget lines or events for the same place.
export function repeatPurchases(today,query=""){
  const fragment=merchantGroupKey(query);
  const groups=new Map();
  for(const tx of state.transactions){
    if(!(tx.amount>0) || !tx.date || tx.date>today || !tx.what) continue;
    const key=merchantGroupKey(tx.what);
    if(key.length<3 || (fragment && !key.includes(fragment))) continue;
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(tx);
  }
  const recent=Array.from(groups.values()).filter(rows=>rows.length>=2)
    .map(rows=>rows.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,4))
    .sort((a,b)=>b[0].date.localeCompare(a[0].date));
  const picks=[];
  for(const rows of recent.slice(0,12)){
    const tx=rows[0];
    const account=accountFor(tx,"account",state);
    const id=tx.project || tx.trip || "";
    if(!account || account.archived || rows.some(t=>t.forProperty || t.splitGroup || t.eventItemId ||
      t.linkedExpenseId!==tx.linkedExpenseId || t.category!==tx.category ||
      (t.project || t.trip || "")!==id || accountFor(t,"account",state)!==account)) continue;
    const event=id && eventBudget(state,id);
    if(id && (!event || !event.name || event.archived || event.splitWithFriends || event.kind===SPLIT_PURCHASE_KIND ||
      !event.to || event.to<today || event.from>today)) continue;
    const choice=id ? null : quickLogMerchantSuggestion(tx.what,today);
    if(!id && (!choice?.line || choice.line.id!==tx.linkedExpenseId)) continue;
    const category=id ? tx.category : choice.category || choice.line.category;
    if(category && !state.categories.includes(category)) continue;
    picks.push({name:tx.what.trim(),line:choice?.line?.id || "",project:id,account:account.id,
      accountName:account.name,destination:event?.name || choice.line.what,category:category || ""});
    if(picks.length===2) break;
  }
  return picks;
}

function repeatHtml(){
  const pick=quickLog.repeat;
  if(pick){
    const context=[pick.destination,pick.category!==pick.destination && pick.category,pick.accountName].filter(Boolean);
    return '<div class="qlog-picked"><strong>'+escapeAttr(pick.name)+'</strong><span>'+escapeAttr("Today · "+context.join(" · "))+
      '</span><button type="button" class="link-btn" data-qlog-edit>Change details</button></div>';
  }
  if(!quickLog.picks?.length || quickLog.linkedId || quickLog.projectId || quickLog.propertyMode ||
    quickLog.accountId || quickLog.category || quickLog.dateOpen || quickLog.sign<0) return "";
  return '<div class="qlog-repeat"><div class="qlog-section-label">Repeat a purchase</div>'+
    quickLog.picks.map((p,i)=>'<button type="button" data-qlog-repeat="'+i+'"><strong>'+escapeAttr(p.name)+
      '</strong><span>'+escapeAttr(p.destination+" · "+p.accountName)+'</span></button>').join("")+'</div>';
}

export function quickLogItemSuggestion(note){
  const event=eventBudget(state,quickLog.projectId);
  if(!event || quickLog.eventItemId || quickLog.sign<0 || quickLog.share) return null;
  return suggestedItem(state,event,{project:event.id,what:note,date:quickLog.date || localDateStr()})?.item;
}

export function merchantCompletions(note){
  if(!quickLog.picks || quickLog.projectId || quickLog.accountId || quickLog.linkedId ||
    quickLog.category || quickLog.propertyMode || quickLog.dateOpen || quickLog.parts ||
    quickLog.sign<0 || merchantGroupKey(note).length<3) return [];
  return repeatPurchases(localDateStr(),note).filter(p=>merchantGroupKey(p.name)!==merchantGroupKey(note));
}

export function patchQuickLogSuggestion(){
  const slot = document.getElementById("quickLogSuggestion");
  if(!slot) return;
  const note=document.getElementById("quickLogNote").value;
  const choice = quickLog.projectId ? null : quickLogMerchantSuggestion(note, quickLog.date || localDateStr());
  const suggested=quickLogItemSuggestion(note);
  const current = budgetLineItems().find(line => line.id === quickLog.linkedId);
  const account = usualMerchantAccount(note,quickLog.date || localDateStr());
  const accountLabel = !quickLog.accountId && account ? account.name : "";
  const label = [suggested?.name,choice?.line?.id !== current?.id ? choice?.line?.what : "",
    choice?.category !== (quickLog.category || current?.category) ? choice?.category : "",accountLabel].filter(Boolean).join(" · ");
  const matches=label ? [] : merchantCompletions(note);
  slot.innerHTML = label ? '<button type="button" class="qlog-chip" data-qlog-suggestion>Use ' + escapeAttr(label) + '</button>' :
    matches.map(p=>'<button type="button" class="qlog-chip" data-complete-merchant="'+escapeAttr(p.name)+'">'+
      escapeAttr([p.name,p.destination,p.accountName].join(" · "))+'</button>').join("");
}
// setQuickLogChipFilter).

// Shown only once there are more lines than fit under the chip cap — below that every line is
// already on screen and a search box would be a field to tab past for nothing. Rendered outside
// the chip area so filtering can rewrite the chips without touching the input (see
function quickLogSearchHtml(){
  // Backdating can bring archived lines back into the picker, so include them when deciding whether this sheet needs search.
  if(!(state.projects || []).length && !(state.trips || []).length && loggableBudgetLineItems().length <= QUICK_LOG_CHIP_COUNT) return "";
  return '<input type="search" id="quickLogSearch" class="qlog-search" value="' + escapeAttr(quickLog.chipFilter || "") + '"' +
    ' placeholder="Find a line or event…" aria-label="Search budget lines or events" autocomplete="off">';
}

function quickLogChipHtml(item){
  var selected = quickLog.linkedId === item.id;
  return '<button type="button" class="qlog-chip' + (selected ? " is-selected" : "") + '" data-qlog-chip="' + escapeAttr(item.id) + '"' +
    ' aria-pressed="' + (selected ? "true" : "false") + '">' + escapeAttr(budgetLineChoiceLabel(item)) + '</button>';
}
// for.

// The sign toggle sits under the amount rather than beside it: at 390px the amount field is the
// full width of the sheet, and two pills squeezed in next to it would shrink the one thing this
// sheet is built around. Two explicit words beat a "±" symbol here — "Refund" is what the user
// is looking for when a pair of shoes goes back, and a sign glyph is not something anyone scans
function quickLogAmountRowHtml(){
  var refund = quickLog.sign < 0;
  return '<div class="qlog-amount-row">' +
      '<span class="qlog-currency" aria-hidden="true">' + (refund ? "−$" : "$") + '</span>' +
      '<input type="number" step="0.01" inputmode="decimal" id="quickLogAmount" class="qlog-amount" placeholder="0.00" aria-label="Amount' + (refund ? " refunded" : " spent") + '">' +
    '</div>' + (quickLog.payment ? "" :
    '<div class="qlog-sign" role="group" aria-label="Spend or refund">' +
      [[1, "Spend"], [-1, "Refund"]].map(function(pair){
        var on = (refund ? -1 : 1) === pair[0];
        return '<button type="button" class="qlog-sign-option' + (on ? " is-selected" : "") + '"' +
          ' data-qlog-sign="' + pair[0] + '" aria-pressed="' + (on ? "true" : "false") + '">' + pair[1] + '</button>';
      }).join("") +
    '</div>');
}

function quickLogChipsHtml(){
  var today = quickLog.date || localDateStr();
  var ordered = quickLogChipOrder(today,quickLog.linkedId);
  var filter = (quickLog.chipFilter || "").trim();
  const limit=quickLog.sign>0 && !quickLog.receipt ? 4 : QUICK_LOG_CHIP_COUNT;
  var hasMore = ordered.length > limit;
  var events = availableEventBudgets(state, quickLog.projectId);
  var recent = new Map();
  (state.transactions || []).forEach(function(t){
    var id = t.project || t.trip;
    if(id && t.date > (recent.get(id) || "")) recent.set(id,t.date);
  });
  var eligible = events.filter(function(e){ return !e.to || e.to >= today || recent.has(e.id); })
    .sort(function(a,b){ return (recent.get(b.id) || "").localeCompare(recent.get(a.id) || ""); }).slice(0,2);
  var visible = events.filter(function(e){
    return e.id === quickLog.projectId || (filter ? e.name.toLowerCase().includes(filter.toLowerCase()) : quickLog.showAllChips || eligible.includes(e));
  });
  hasMore = hasMore || visible.length < events.length;
  var matched = 0;
  var shown;
  if(filter){
    // No cap while filtering: the whole point of typing is to cut the list down, and a "More…"
    // on top of a search result would be a second hurdle in front of the thing already found.
    // The current selection stays in the list even when it doesn't match, so narrowing the
    // search can never make what you already picked silently vanish off the sheet.
    var loggedTerms = loggedTermsByExpense();
    shown = ordered.filter(function(item){
      if(lineMatchesFilter(item, filter, loggedTerms)){ matched++; return true; }
      return item.id === quickLog.linkedId;
    });
  } else {
    shown = (quickLog.showAllChips || !hasMore) ? ordered : ordered.slice(0, limit);
    if(quickLog.linkedId && !shown.some(line=>line.id===quickLog.linkedId)){
      const picked=ordered.find(line=>line.id===quickLog.linkedId);
      if(picked) shown=[picked,...shown.slice(0,limit-1)];
    }
  }
  var chips = shown.map(quickLogChipHtml).join("");
  // "One-off" sits last, not first: it's the fallback for spend with no budget line, and putting
  // it under the thumb ahead of the real lines would make the easy path the one that doesn't
  // actually feed actual-vs-planned. It survives filtering — it's the answer to "nothing here
  // matches what I just bought", which is exactly when a search comes up empty.
  chips += visible.map(function(e){
    var on = quickLog.projectId === e.id;
    return '<button type="button" class="qlog-chip' + (on ? ' is-selected' : '') + '" data-event-chip="' + escapeAttr(e.id) + '" aria-pressed="' + on + '" aria-label="Event budget: ' + escapeAttr(e.name) + '">' + iconSvg("calendar",15) + ' ' + escapeAttr(e.name) + '</button>';
  }).join("");
  if(propertyPaymentChoices(state).length){
    chips += '<button type="button" class="qlog-chip' + (quickLog.propertyMode ? ' is-selected' : '') + '" data-qlog-property aria-pressed="' +
      !!quickLog.propertyMode + '">' + iconSvg("house",15) + ' A property</button>';
  }
  var oneOffSelected = !quickLog.linkedId && !quickLog.projectId && !quickLog.propertyMode;
  chips += '<button type="button" class="qlog-chip qlog-chip-oneoff' + (oneOffSelected ? " is-selected" : "") + '" data-qlog-chip=""' +
    ' aria-pressed="' + (oneOffSelected ? "true" : "false") + '">One-off</button>';
  if(!filter && hasMore && !quickLog.showAllChips){
    chips += '<button type="button" class="qlog-chip qlog-chip-more" data-qlog-more>More…</button>';
  }
  var note = (filter && !matched && !visible.length)
    ? '<p class="qlog-no-match">No budget line or event matches “' + escapeAttr(filter) + '” — log it as a one-off, or clear the search.</p>'
    : "";
  return '<div class="qlog-chip-area" data-qlog-chip-area>' + note + '<div class="qlog-chips">' + chips + '</div></div>';
}

function quickLogDateRowHtml(){
  var today = quickLog.receipt ? quickLog.date : quickLog.date || localDateStr();
  if(quickLog.dateOpen){
    return '<div class="qlog-date-row"><label class="qlog-date-label" for="quickLogDate">Date</label>' +
      '<input type="date" id="quickLogDate" class="qlog-date field-control" value="' + escapeAttr(today) + '" aria-label="Date to log this under"></div>';
  }
  // Collapsed by default and showing what it will use, so the overwhelmingly common case (I spent
  // this today) needs no interaction at all, while backdating is still one tap away.
  return '<div class="qlog-date-row"><button type="button" class="qlog-date-toggle" data-qlog-date-open>' +
    'Today · ' + escapeAttr(today) + ' <span class="qlog-date-change">Change</span></button></div>';
}

export function canSplitQuickLog(){
  return quickLog?.sign > 0 && !quickLog.propertyMode && !quickLog.projectId;
}

export function quickLogSplitLines(date){
  return loggableBudgetLineItems().filter(line => isActiveOn(line,date))
    .sort((a,b) => (a.what || "").localeCompare(b.what || ""));
}

export function quickLogSplitStatus(total, date){
  const lines = quickLogSplitLines(date);
  const parts = quickLog.parts;
  const validMoney = value => Number.isSafeInteger(Math.round(value * 100)) && Math.round(value * 100) / 100 === Number(value) && Number(value) > 0;
  const left = Math.round(Number(total) * 100) - parts.reduce((sum,part) => sum + Math.round(Number(part.amount) * 100),0);
  if(!validMoney(total)) return "Enter the purchase total.";
  if(parts.some(part => part.linkedExpenseId && !lines.some(line => line.id === part.linkedExpenseId))) return "Choose budget lines that are active on this date.";
  if(left) return fmtCurrency2.format(Math.abs(left) / 100) + (left > 0 ? " left to allocate" : " over the purchase total");
  if(parts.length < 2 || parts.some(part => !validMoney(part.amount))) return "Enter a positive amount with up to two decimals for each part.";
  return "";
}

function quickLogSplitHtml(){
  const lines = quickLogSplitLines(quickLog.date || localDateStr());
  const parts = quickLog.parts;
  const options = part => '<option value="">One-off</option>' + lines.map(line => '<option value="' + escapeAttr(line.id) + '"' +
    (line.id === part.linkedExpenseId ? ' selected' : '') + '>' + escapeAttr(line.what) + '</option>').join("") +
    (part.linkedExpenseId && !lines.some(line => line.id === part.linkedExpenseId) ? '<option value="' + escapeAttr(part.linkedExpenseId) + '" selected>Line unavailable on this date</option>' : '');
  const account = state.accounts.length ? '<label class="qlog-split-field">Paid from<select id="quickLogAccount" class="field-control"><option value="">Choose an account</option>' +
    state.accounts.map(row => '<option value="' + escapeAttr(row.id) + '"' + (row.id === quickLog.splitAccountId ? ' selected' : '') + '>' + escapeAttr(row.name) + '</option>').join("") + '</select></label>' : '';
  return '<div class="review-backdrop" data-qlog-backdrop><div class="review-panel qlog-panel" role="dialog" aria-modal="true" aria-label="Split purchase">' +
    '<div class="review-head"><h4>Split purchase</h4><button type="button" class="icon-btn" data-qlog-close aria-label="Close">✕</button></div>' +
    '<div class="qlog-split-fields"><label class="qlog-split-field">Purchase total ($)<input id="quickLogAmount" class="field-control" type="number" min="0.01" step="0.01" inputmode="decimal"></label>' +
    '<label class="qlog-split-field">Date<input type="date" id="quickLogDate" class="field-control" value="' + escapeAttr(quickLog.date || localDateStr()) + '"></label>' +
    '<label class="qlog-split-field">Merchant or note<input id="quickLogNote" class="field-control" type="text"></label>' + account + '</div>' +
    (quickLog.receipt ? '<p class="field-help">Receipt to attach · ' + escapeAttr(quickLog.receipt.ref.name) + '</p>' : '') +
    '<div class="qlog-allocations">' + parts.map((part,index) => {
      const n = index + 1;
      const line = lines.find(row => row.id === part.linkedExpenseId);
      return '<div class="qlog-allocation" role="group" aria-label="Part ' + n + '"><div class="qlog-split-fields">' +
        '<label class="qlog-split-field">Budget line<select class="field-control" aria-label="Part ' + n + ' budget line" data-qlog-part-line="' + index + '">' + options(part) + '</select></label>' +
        '<label class="qlog-split-field">Amount ($)<input class="field-control" aria-label="Part ' + n + ' amount" type="number" step="0.01" min="0.01" inputmode="decimal" data-qlog-part-amount="' + index + '" value="' + escapeAttr(part.amount) + '"></label></div>' +
        (state.categories.length ? '<label class="qlog-split-field">Category<select class="field-control" aria-label="Part ' + n + ' category" data-qlog-part-category="' + index + '">' + transactionCategoryOptionsHtml(part.category,line?.category) + '</select></label>' : '') +
        (parts.length > 2 ? '<button type="button" class="btn btn-sm btn-danger" data-qlog-part-remove="' + index + '" aria-label="Remove part ' + n + '">Remove</button>' : '') + '</div>';
    }).join("") + '</div>' +
    '<div class="qlog-split-actions"><button type="button" class="btn btn-sm" data-qlog-even>Split equally</button>'+
    '<button type="button" class="btn btn-sm btn-ghost" data-qlog-part-add>+ Add part</button><span id="quickLogSplitStatus" role="status"></span></div>' +
    '<button type="button" class="btn btn-primary qlog-submit" data-qlog-submit>Save split</button>' +
    '<button type="button" class="link-btn qlog-full" data-qlog-split-back>Back to log spend</button></div></div>';
}

export function renderQuickLogSheet(){
  var root = document.getElementById("quickLogRoot");
  if(!root) return;
  if(!quickLog){ root.innerHTML = ""; return; }
  if(quickLog.parts){ root.innerHTML = quickLogSplitHtml(); return; }
  if(!quickLog.receipt && !state.shared.length && !(state.projects || []).length && !(state.trips || []).length){
    // Nothing to log against yet — the sheet would be all "One-off", which teaches the wrong
    // model of what this page is for. Point at the budget instead.
    root.innerHTML = '<div class="review-backdrop" data-qlog-backdrop>' +
      '<div class="review-panel qlog-panel" role="dialog" aria-modal="true" aria-label="Log spend">' +
        '<div class="review-head"><h4>Log spend</h4><button type="button" class="icon-btn" data-qlog-close aria-label="Close">✕</button></div>' +
        '<p class="qlog-empty">Add a budget line above first — then logging what you actually spend against it is a couple of taps.</p>' +
        '<button type="button" class="btn btn-sm" data-qlog-close>Close</button>' +
      '</div></div>';
    return;
  }
  var item = quickLog.linkedId && budgetLineItems().find(function(i){ return i.id === quickLog.linkedId; });
  var event = eventBudget(state, quickLog.projectId);
  var canShare = event?.splitWithFriends === true && quickLog.sign > 0;
  var title = quickLog.sign < 0 ? "Log refund" : quickLog.payment || quickLog.scheduledPurchase ? "Log payment" : "Log spend";
  var creatingCost = quickLog.propertyMode && quickLog.costId === "new";
  var paymentFields = quickLog.propertyMode ? propertyPaymentFieldsHtml("quickLog", quickLog.propertyId, quickLog.costId, false, !!quickLog.payment, quickLog.sign > 0) +
    (creatingCost ? '<p class="field-help">The new cost and its payment will be saved together under Buying.</p>' : '') +
    (quickLog.payment?.instalmentId ? '<p class="field-help">Instalment due ' + escapeAttr(fmtDate(quickLog.payment.dueDate)) + '</p>' : '') : "";
  var paymentAccount = quickLog.propertyMode || quickLog.scheduledPurchase || state.accounts.length ? '<div class="property-payment-fields"><div><label for="quickLogAccount">Paid from</label><select id="quickLogAccount" class="field-control">' +
    '<option value="">' + (quickLog.propertyMode || quickLog.scheduledPurchase ? "Choose an account" : "Use linked account if available") + '</option>' + state.accounts.map(a => '<option value="' + escapeAttr(a.id) + '"' +
      (quickLog.accountId === a.id ? ' selected' : '') + '>' + escapeAttr(a.name) + '</option>').join("") + '</select></div></div>' : "";
  const noteLabel = creatingCost ? "Cost name" : "Merchant or note (optional)";
  root.innerHTML = '<div class="review-backdrop" data-qlog-backdrop>' +
    // The heading follows the toggle. It is the first thing read on the way back to the sheet and
    // the last thing read on the way out of it, and a sheet titled "Log spend" over a button that
    // says "Log refund" is exactly the kind of small disagreement that makes someone stop and
    // check whether the app understood them.
    '<div class="review-panel qlog-panel" role="dialog" aria-modal="true" aria-label="' + title + '">' +
      '<div class="review-head"><h4>' + title + '</h4>' +
      '<button type="button" class="icon-btn" data-qlog-close aria-label="Close">✕</button></div>' +
      (quickLog.receipt ? '<p class="field-help qlog-receipt">Receipt to attach · ' + escapeAttr(quickLog.receipt.ref.name) + '</p>' : '') +
      quickLogAmountRowHtml() + repeatHtml() +
      '<div class="qlog-editable"'+(quickLog.repeat?' hidden':'')+'>'+
      '<input type="text" id="quickLogNote" class="qlog-note field-control" placeholder="' + noteLabel + '" aria-label="' + noteLabel + '">' +
      (canSplitQuickLog() || (event && quickLog.sign>0 && !quickLog.scheduledPurchase) ? '<div id="quickLogSuggestion"></div>' : '') +
      (quickLog.payment ? "" : '<div class="qlog-section-label">Budget line or event</div>' +
      quickLogSearchHtml() +
      quickLogChipsHtml() +
      '<p class="qlog-context">' + escapeAttr(quickLogContextText(item)) + '</p>') +
      paymentFields +
      (event && event.items && event.items.length ? '<div class="qlog-item"><label>Item <span class="label-optional">(optional)</span><select id="quickLogItem" class="field-control">' + eventItemOptions(event, quickLog.eventItemId) + '</select></label><small id="quickLogItemHint" aria-live="polite"></small></div>' : '') +
      (canShare ? '<label class="qlog-share-toggle" data-level="advanced"><input type="checkbox" id="quickLogShare"' +
        (quickLog.share ? ' checked' : '') + '> Split with friends</label>' : '') +
      quickLogRefundChipsHtml(item) +
      (quickLog.payment ? "" : quickLogMerchantChipsHtml(item) + quickLogCategoryHtml(item)) +
      paymentAccount +
      quickLogDateRowHtml() + '</div>' +
      '<div id="quickLogTrip">' + quickLogTripHtml(quickLog.date) + '</div>' +
      '<button type="button" class="btn btn-primary qlog-submit' + (quickLog.sign < 0 ? " is-refund" : "") + '" data-qlog-submit>' +
        (canShare && quickLog.share ? "Continue to split" : quickLog.repeat ? "Save purchase" : title) + '</button>' +
      (canSplitQuickLog() ? '<button type="button" class="link-btn qlog-full" data-qlog-split>Split purchase</button>' : '') +
      // The follow-up review: the page had a second button for this beside + Log spend; it's the sheet's way further.
      '<button type="button" class="link-btn qlog-full" data-tx-add-full>' +
        ((quickLog.receipt || creatingCost) ? (canShare && quickLog.share ? 'Continue to split' : title) + ' and edit details →' : 'Every field →') + '</button>' +
    '</div></div>';
  focusOnOpen(root.querySelector("#quickLogAmount"), root.querySelector("[data-qlog-close]"), { preventScroll:true });
}
// "Show all" flips this for the rest of the session, same lifetime as the shares filter/sort.
