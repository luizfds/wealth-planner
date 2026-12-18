import { state, stateVersion } from "../state.js";
import { daysUntil, lastTransactionDateFor, transactionsInMonth, sumField } from "../calc/ledger.js";
import { staleAssets } from "../calc/engine.js";
import { fmtCurrency0, fmtCurrency2, localDateStr, fmtDate } from "./format.js";
import { MARKET_CURRENCY } from "../constants.js";
import { getTaxPeople, computePersonTax } from "../calc/tax.js";
import { lodgementStatus, taxYearRecord } from "../calc/taxyear.js";
import { fyLabel } from "../calc/property.js";
import { dataHealthChecks } from "../calc/health.js";
import { sortedRateHistory, calcRepaymentMonthly, homeMortgageBudgetRows } from "../calc/property.js";
import { shiftMonth, monthLabel, reviewMonth } from "../calc/monthreview.js";
import { toReview } from "../calc/reviewqueue.js";
import { accountBalance } from "../calc/accounts.js";
import { daysBetween } from "./calendar.js";
import { cardPaymentsForMonth, upcomingBills, billLineStatus, billsToConfirm, billOccurrenceKey } from "../calc/bills.js";
import { storageUsedChars, storageLevel, storageLineText } from "./storageuse.js";
import { weekRecap, showWeekRecap } from "../calc/weekrecap.js";
import { dueAutoPays, autoPayLineIds } from "../calc/autopay.js";
import { householdSubscriptions, cancelReminders } from "../calc/subscriptions.js";
import { cashRateMove } from "../calc/cashrate.js";
import { reviewYear, yearHasData } from "../calc/yearreview.js";
import { planProgress } from "../calc/planprogress.js";
import { proposeHouseholdBudget } from "../calc/budgetfromhistory.js";
import { currentScenario } from "../calc/engine.js";
import { shouldShowSetup } from "./setup.js";
import { tripStatus, tripPending } from "../calc/trips.js";
import { propertyPurchaseBills, purchaseBillBalance, purchaseFromTransactions } from "../calc/propertymoney.js";
import { canCarryPurchaseBill, purchaseDuePayments, purchaseFigures } from "../calc/purchase.js";

// ---------------- Notifications: a small, backend-shaped layer over locally-computed alerts ----------------
// This app has no backend (see CLAUDE.md) — every notification here is derived live from
// state you already have, the moment the app is open, the same "nudge, not a push" limitation
// documented on the Dashboard's stale-assets banner. What matters for reuse: getLocalNotifications()
// returns the exact shape a future `GET /api/notifications` endpoint would return — an array of
// {id, type, severity, title, detail, date, page}. If a backend ever gets added, the UI layer
// (app.js) and the read-state store below don't change at all — only getNotifications() gains a
// second source to merge in, exactly like getLocalNotifications() is merged in today. A
// notification's `id` must stay stable for as long as the underlying issue is unresolved (so
// dismissing it sticks) and change once the issue meaningfully changes (a new instance becomes
// due, a new month starts) — see each generator below for its own id scheme.

var READ_KEY = "wealthPlanner.notifications.read";
// How many days out counts as "due soon" — matches the Dashboard's own Upcoming Bills panel
// (the bills list's due-soon threshold), so a bill doesn't earn a
// different urgency label in two different places.
var DUE_SOON_DAYS = 7;

function todayStr(){ return localDateStr(); }

// ---------------- Read-state store ----------------
// Generic on purpose — keyed only by a notification's id, so it doesn't care whether that
// notification was computed locally or (someday) fetched from a server.
// The key is scoped to the household: one browser-wide key leaked read state across
// households (mark a bill read in one, and the same id was read in the other). The scope is
// the people, accounts and scenarios that identify a household — not the ledger, so a new
// transaction doesn't orphan every read. A household that was never scoped keeps its old key
// behind; its reads show unread once rather than being carried into another household.
// Household scope for the read key, hashed locally. Do NOT route this through
// the shared contentHash() (calc/syncfile.js): it also hashes the whole household
// state for folder sync and the Pip ledger fingerprint, and CodeQL traces that
// shared function into this localStorage write, flagging it as clear-text storage
// of sensitive information (js/clear-text-storage-of-sensitive-data, PR #648).
// What is actually stored here is only notification ids (e.g. "acctstale:<id>"),
// never a passcode — the passcode record lives under its own key in safekeeping.js.
// A small local FNV-1a over just the identifying names keeps the per-household
// scope without that link.
function scopeHash(text){
  var h = 0x811c9dc5;
  for(var i = 0; i < text.length; i++){ h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}
function readKey(){
  var who = [];
  try{ who = (getTaxPeople() || []).slice().sort(); }catch(e){}
  var accts = (state.accounts || []).map(function(a){ return a.name; }).filter(Boolean).sort();
  var scens = (state.scenarios || []).slice().sort();
  return READ_KEY + "." + scopeHash(JSON.stringify({ people: who, accounts: accts, scenarios: scens }));
}
function loadReadIds(){
  try{
    var raw = localStorage.getItem(readKey());
    var parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  }catch(e){
    return [];
  }
}
function saveReadIds(ids){
  // False positive. Only notification ids are stored here (e.g. "acctstale:<account id>", "txreview:3") — never a passcode, password or credential. The passcode record lives under its own key in safekeeping.js, and this household's data is stored in this browser without encryption by design (see the Safekeeping panel). Same alert pre-exists on main (#166).
  // The codeql directive below must stand alone on its own line: rationale appended to it makes the analyzer ignore it.
  // codeql[js/clear-text-storage-of-sensitive-data]
  try{ localStorage.setItem(readKey(), JSON.stringify(ids)); }catch(e){}
}
export function isNotificationRead(id){
  return loadReadIds().indexOf(id) !== -1;
}
export function markNotificationRead(id){
  var ids = loadReadIds();
  if(ids.indexOf(id) === -1){
    ids.push(id);
    // Unbounded growth isn't a real risk here — ids recycle (a bill's id changes with its due
    // date, a month's budget id rolls over) rather than accumulating forever — but a generous cap
    // keeps a pathological case (years of daily use, never clearing localStorage) from growing
    // this unboundedly.
    if(ids.length > 500) ids = ids.slice(ids.length - 500);
    saveReadIds(ids);
  }
}
export function markAllNotificationsRead(notifications){
  var ids = loadReadIds();
  notifications.forEach(function(n){ if(ids.indexOf(n.id) === -1) ids.push(n.id); });
  saveReadIds(ids);
}

// ---------------- Local notification sources ----------------
// Bills and payment confirmations use the same dates and amounts as the calendar.
// How far ahead a bill is said, by how often it comes: a week for one that comes monthly or more often, two weeks for a
// quarterly or yearly one — the big, easy-to-forget bills (council rates, insurance) need the notice most.
export function billLeadDays(freq){
  return /week|fortnight|month/i.test(String(freq || "")) ? DUE_SOON_DAYS : 14;
}
// The bills an investment property's own cost lines make (council rates, strata, landlord insurance) — paid by you,
// so said like the household's. One its property manager pays comes in with their statement and isn't (calc/bills.js).
function propertyBillLines(){
  var out = [];
  (state.properties || []).forEach(function(p){
    if(!p || p.kind !== "IP") return;
    (p.expenses || []).forEach(function(x){ if(x && x.id && Number(x.amount) > 0) out.push(Object.assign({}, x, { propertyName: p.what || "Property" })); });
  });
  return out;
}
function billLines(){
  // Computed mortgage repayments are bills too (T-4): they surface in Needs you and the bell
  // like any other bill, just never overdue and never offered to confirm.
  return state.shared.concat(state.home?.[currentScenario()] || [], propertyBillLines(), homeMortgageBudgetRows(state, currentScenario()));
}
function dueBillPairs(lines, today){
  var byId = new Map(lines.map(item => [item.id, item]));
  var seen = new Set();
  return upcomingBills(lines, state.transactions, today, 14, state).filter(b => {
    var item = byId.get(b.id);
    // A per-line reminder covers a bill due within its lead, or overdue by at most a week —
    // the window it had before T-3 widened upcomingBills to 62 days back. An older
    // occurrence must not get one: the reminder also strikes it from Catch up
    // (reviewDueNotifications), and the bulk review is the only place several due payments
    // are confirmed together (journeys billconfirmation, bills). Older occurrences stay in
    // the batch — and stay visible in the bell through it, in Needs you and on the badge
    // through the widened window.
    if(!item || b.card || b.days > billLeadDays(item.freq) || b.days < -DUE_SOON_DAYS || seen.has(b.id)) return false;
    // The oldest pending occurrence gets the line's reminder. Its date is the action's target.
    seen.add(b.id);
    return true;
  }).map(b => ({ ...b, item: byId.get(b.id) }));
}
function dueBillNotifications(pairs){
  return pairs.map(b => {
    var item = b.item;
    return {
      id: "duebill:" + billOccurrenceKey(b), type: "duebill", severity: b.overdue ? "bad" : "warn",
      title: item.what + (item.propertyName ? " — " + item.propertyName : ""),
      detail: "Due " + fmtDate(b.due) + " · " + fmtCurrency0.format(b.amount) + (item.freq ? " · " + String(item.freq).toLowerCase() : "") +
        (b.paidAmount ? " remaining after a part-payment" : b.overdue ? " — this payment still isn't logged" : ""),
      date: b.due, page: "expenses", sub: "bills",
      ...(b.days <= 3 ? { action: "billpaid", line: b.id, due: b.due, amount: b.amount } : {})
    };
  });
}
export function purchaseBillReminders(st, today){
  function reminder(property, bill, balance, action){
    const payment = balance.schedule ? purchaseDuePayments({ ...balance, dueDate:bill.dueDate, tbc:balance.pending })[0] : null;
    const date = payment?.dueDate ?? bill.dueDate;
    const days = daysUntil(date, today);
    if(!balance.open || !Number.isFinite(days) || days > DUE_SOON_DAYS) return [];
    const when = days === 0 ? "Due today" : days === 1 ? "Due tomorrow" :
      (days < 0 ? "Overdue since " : "Due ") + fmtDate(date);
    const remaining = payment?.remaining ?? balance.remaining;
    const amount = (Number.isInteger(remaining) ? fmtCurrency0 : fmtCurrency2).format(remaining);
    return [{
      id: action + ":" + JSON.stringify([property.id, bill.id, date, balance.pending].concat(payment?.instalmentId || [])),
      type: "purchasebill", severity: days < 0 ? "bad" : "warn",
      title: (bill.what || "Purchase bill") + " · " + (property.what || "Property"),
      detail: when + " · " + (balance.pending ? "Invoice total pending" : amount + " remaining" + (payment?.instalmentId ? " on this instalment" : "")),
      date, page: "properties", action, actionLabel: balance.pending ? "Confirm invoice" : "Log payment",
      propertyId: property.id, billId: bill.id, invoicePending: balance.pending, instalmentId:payment?.instalmentId
    }];
  }
  const existing = (st.properties || []).flatMap(property => {
    if(!property?.id || property.soldDate) return [];
    return propertyPurchaseBills(property).flatMap(bill => reminder(property, bill, purchaseBillBalance(st, property, bill, today), "purchasebill"));
  });
  const buying = (st.purchases || []).flatMap(purchase => {
    if(!purchase?.id) return [];
    const { costs } = purchaseFigures(purchaseFromTransactions(st, purchase, today).purchase, today, null);
    return costs.filter(cost => cost.id && canCarryPurchaseBill(cost)).flatMap(cost =>
      reminder(purchase, cost, { ...cost, open:true, pending:cost.tbc }, "buyingcost"));
  });
  return existing.concat(buying);
}
function reviewDueNotifications(lines, pairs, today){
  var pending = billsToConfirm(lines, state.transactions, today, state);
  var represented = new Set(pairs.map(billOccurrenceKey));
  var namedLines = new Set(pairs.concat(pending).map(b => b.id));
  // An answer about the first dated occurrence also resolves its generic first-payment prompt.
  Object.keys(state.dismissedBillOccurrences || {}).forEach(key => namedLines.add(key.slice(0, -11)));
  var managed = autoPayLineIds(state);
  var fresh = state.shared.filter(item => !item.irregular && !item.computed && !managed[item.id] && !namedLines.has(item.id) &&
    billLineStatus(item, state.transactions, today) === "bill" && !lastTransactionDateFor(state.transactions, item.id));
  return confirmNotification(pending.filter(b => !represented.has(billOccurrenceKey(b))), today).concat(freshEntryNotification(fresh));
}
// Only dates without their own reminder are grouped. The same keys scope the bulk sheet.
function confirmNotification(due, today){
  if(!due.length) return [];
  var entries = due.map(billOccurrenceKey);
  return [{
    id: "review:" + entries.slice().sort().join(","),
    type: "review",
    severity: "warn",
    subject: due.length === 1 ? due[0].what : "Bill payments",
    count: due.length,
    title: due.length === 1 ? "1 bill to confirm: " + due[0].what : due.length + " bills to confirm",
    detail: (due.length === 1 ? "It fell due with nothing logged" : due.slice(0, 3).map(function(item){ return item.what; }).join(", ") +
      (due.length > 3 ? " and " + (due.length - 3) + " more" : "") + " fell due with nothing logged") + " — confirm what was paid.",
    date: today, page: "expenses", sub: "spending", action: "catchup", entries: entries
  }];
}
function freshEntryNotification(due){
  if(!due.length) return [];
  if(due.length === 1){
    return [{
      id: "review:" + due[0].id,
      type: "review",
      severity: "warn",
      title: due[0].what + " needs a fresh entry",
      detail: "Nothing logged against this budget line yet — log its first payment on Money → Transactions.",
      date: todayStr(),
      page: "expenses", sub: "spending"
    }];
  }
  var names = due.slice(0, 3).map(function(item){ return item.what; }).join(", ");
  var extraCount = due.length - 3;
  return [{
    id: "review:" + due.map(function(item){ return item.id; }).sort().join(","),
    type: "review",
    severity: "warn",
    title: due.length + " budget lines need a fresh entry",
    detail: names + (extraCount > 0 ? " and " + extraCount + " more" : "") + " — nothing logged yet; log each one's first payment on Money → Transactions.",
    date: todayStr(),
    page: "expenses", sub: "spending"
  }];
}
// Shared "<name> (never logged)" / "<name> (Nd ago)" comma-joined formatting — used by both this
// file's own stale-asset notification below and the Dashboard's separate inline banner
// (dashboard.js's renderStaleAssetsBanner), so the two surfaces can never drift out of sync on
// how a stale asset's age gets worded, even though each wraps it in its own surrounding sentence.
export function staleAssetNamesList(stale, max){
  var shown = max && stale.length > max ? stale.slice(0, max) : stale;
  var text = shown.map(function(s){ return (s.label || s.what) + (s.days == null ? " (never logged)" : " (" + s.days + "d ago)"); }).join(", ");
  return shown.length < stale.length ? text + " and " + (stale.length - shown.length) + " more" : text;
}
// Assets not logged in 30+ days — assets have no stable id (see assets.js), so identity for a
// single item falls back to its name (acceptable: the cost of a false "unread" after a rename is
// just seeing the reminder once more, not losing anything). Grouped into one notification once
// there's more than one, same shape as reviewDueNotifications() above. A fixed 30-day cliff does
// put a "natural cap" on how large this can get (it can't grow unboundedly the way an ungrouped
// reviewDue once did) — but that only bounds it, it doesn't stop it being repetitive: a household
// tracking two Super accounts, a car, and a couple of cash accounts can easily have 4-5 go stale
// at once (e.g. after a long trip), and the Dashboard's own stale-assets banner already collapses
// that exact set into one line — this keeps the bell panel consistent with it instead of listing
// the same items as several visually-identical separate notifications.
function staleAssetNotifications(){
  var stale = staleAssets();
  if(!stale.length) return [];
  if(stale.length === 1){
    var only = stale[0];
    return [{
      id: "stale:" + only.what,
      type: "stale-asset",
      severity: "info",
      title: only.what + " hasn't been logged recently",
      detail: only.days == null ? "Never logged a value" : ("Last logged " + only.days + " days ago"),
      date: todayStr(),
      page: "assets"
    }];
  }
  var extraCount = stale.length - 3;
  return [{
    id: "stale:" + stale.map(function(s){ return s.what; }).sort().join(","),
    type: "stale-asset",
    severity: "info",
    title: stale.length + " assets haven't been logged recently",
    detail: staleAssetNamesList(stale.slice(0, 3)) + (extraCount > 0 ? " and " + extraCount + " more" : "") + " — log a fresh value in Accounts → Investments.",
    date: todayStr(),
    page: "assets"
  }];
}
// Shares/crypto prices going stale, and (when the portfolio actually holds anything priced in
// USD) the USD → AUD conversion rate going stale or never having been set — both refreshed by
// the same "Paste prices from Google Sheets" action on the Shares tab, so they're folded into one
// notification rather than two competing ones. 7 days matches assets.js's own STALE_PRICE_DAYS
// (the threshold behind each row's stale-price dot), duplicated here as a plain number rather
// than imported for the same reason reviewDueNotifications() duplicates isOverdue() as a plain
// predicate: this file only depends on the pure calc/lib layer, not a UI component.
//
// The id is scoped to today's date rather than to the underlying issue (unlike every other
// source here) — this one's meant to actually come back daily as a nudge to check in, not stay
// dismissed for a week just because you cleared it once while nothing had changed yet.
var STALE_PRICE_DAYS = 7;
function sharePricesNotifications(){
  var shares = state.assets.filter(function(a){ return a.category === "Shares"; });
  if(!shares.length) return [];
  var staleCount = shares.filter(function(a){
    return !a.priceUpdated || daysUntil(a.priceUpdated) <= -STALE_PRICE_DAYS;
  }).length;
  var hasUsd = shares.some(function(a){ return (MARKET_CURRENCY[a.market] || "AUD") !== "AUD"; });
  var fx = state.fx || {};
  var fxStale = hasUsd && (!fx.usdAud || !fx.usdAudUpdated || daysUntil(fx.usdAudUpdated) <= -STALE_PRICE_DAYS);
  if(!staleCount && !fxStale) return [];
  var parts = [];
  if(staleCount) parts.push(staleCount + " price" + (staleCount === 1 ? "" : "s") + " 7+ days old");
  if(fxStale) parts.push(fx.usdAud ? "USD → AUD rate 7+ days old" : "no USD → AUD rate set");
  return [{
    id: "shareprices:" + todayStr(),
    type: "share-prices",
    severity: "info",
    title: "Share prices could use a refresh",
    detail: parts.join(" · ") + " — paste an update from the Shares tab.",
    date: todayStr(),
    page: "assets", sub: "Shares"
  }];
}
// This month's spend vs. plan, overall — one notification per calendar month (id rolls over at
// the month boundary), so dismissing August's doesn't silently dismiss September's too. Same
// rounded-to-cents math as renderActualVsPlannedPanel() in expenses.js, for the same reason (an
// unrounded delta can sit a hair under the threshold from float error alone).
function budgetNotifications(){
  var month = todayStr().slice(0, 7);
  var monthTxns = transactionsInMonth(state.transactions, month);
  var plannedTotal = Math.round(sumField(state.shared, "monthly") * 100) / 100;
  var actualTotal = Math.round(monthTxns.reduce(function(s, t){ return s + (Number(t.amount) || 0); }, 0) * 100) / 100;
  var delta = actualTotal - plannedTotal;
  if(delta <= 0.5) return [];
  return [{
    id: "budget:" + month,
    type: "budget",
    severity: "bad",
    title: "Over budget this month",
    detail: fmtCurrency0.format(actualTotal) + " spent against " + fmtCurrency0.format(plannedTotal) + " planned so far",
    date: todayStr(),
    page: "expenses"
  }];
}

// "Have they actually started using the app" — same check app.js's own hasRealUserData() makes
// before warning about an Import overwriting things, duplicated here (rather than imported) for
// the same reason reviewDueNotifications() duplicates isOverdue(): this file only depends on the
// pure calc/lib layer, not app.js. A brand-new install with nothing entered yet has nothing worth
// backing up, so it shouldn't nag about it.
function hasRealUserData(){
  return !!(state.income.length || state.shared.length || state.assets.length ||
    state.properties.length || state.transactions.length || state.debts.length);
}
// This is a browser-only, no-backend app (see CLAUDE.md) — Export/Share (lib/backup.js) are the
// only way this data survives clearing site data or losing the device, and nothing else reminds
// anyone to actually do it. state.lastBackupDate is stamped by doExport()/doShare() specifically,
// not by the per-section CSV/template exports (those are partial, not a real recovery path).
//
// id is the last-backup date itself (or "never") rather than today's date — unlike
// sharePricesNotifications' deliberately-daily id, this one should stay dismissed for the full
// BACKUP_REMINDER_DAYS window once cleared, not resurface every morning; it only comes back once
// the underlying fact (how stale the backup is) has actually changed.
var BACKUP_REMINDER_DAYS = 30;
function backupReminderNotification(){
  if(!hasRealUserData()) return [];
  var last = state.lastBackupDate;
  var daysSince = last ? -daysUntil(last) : null; // daysUntil is negative for a past date
  if(last && daysSince < BACKUP_REMINDER_DAYS) return [];
  return [{
    id: "backup:" + (last || "never"),
    type: "backup",
    severity: "info",
    title: last ? "Time for a fresh backup" : "You haven't backed up yet",
    detail: (last ? "Last backup was " + daysSince + " days ago" : "Everything's stored only in this browser") + " — Export backup saves a copy.",
    date: todayStr(),
    page: "dashboard", action: "backup"
  }];
}

// ---------------- Storage filling up (v3.138.0) ----------------
function storageNotification(){
  var used = typeof localStorage === "undefined" ? null : storageUsedChars(localStorage);
  var l = storageLevel(used);
  if(!l.level) return [];
  return [{
    id: "storage:" + (l.level === "warn" ? 85 : 70),
    type: "data", severity: l.level,
    title: "This browser's storage is " + Math.round(l.pct * 100) + "% full",
    detail: storageLineText(used) + " Export a backup now — once it's full, changes stop being saved.",
    date: todayStr(), page: "accounts", sub: "preferences"
  }];
}

// ---------------- Monthly review (v3.54.0) ----------------
// Until last month has been marked reviewed. #305: one item for the bell and Home's To do — the bell used
// to carry it for the first ten days of the month and Home for all of it, in different words.
function monthReviewNotification(){
  if(!hasRealUserData()) return [];
  var today = todayStr();
  var last = reviewMonth(today);
  if(state.monthReviews && state.monthReviews[last] && state.monthReviews[last].done) return [];
  return [{ id: "review:" + last, type: "review", severity: "warn", title: "Review " + monthLabel(last),
    detail: "Money in, card statements, checks and the month against the plan — Today → Monthly review.", date: today, page: "dashboard", sub: "review" }];
}

// ---------------- A trip's purchases to confirm (November 2026) ----------------
// While a trip is on, and for a week after it ends, the purchases on its days that haven't been answered — part of
// the trip or not — are one To do opening Money → Trips. Bills, rent and property costs aren't asked about.
function tripNotifications(){
  var today = todayStr();
  var lines = [], protectedIds = {};
  (state.shared || []).forEach(function(l){ if(l) lines.push(l); });
  Object.keys(state.home || {}).forEach(function(k){ (state.home[k] || []).forEach(function(r){ if(r){ lines.push(r); if(r.id) protectedIds[r.id] = true; } }); });
  (state.properties || []).forEach(function(p){ (p.expenses || []).forEach(function(e){ if(e){ lines.push(e); if(e.id) protectedIds[e.id] = true; } }); });
  var weekAgo = new Date(today + "T00:00:00"); weekAgo.setDate(weekAgo.getDate() - 7);
  var since = localDateStr(weekAgo);
  var out = [];
  (state.trips || []).forEach(function(t){
    var st = tripStatus(t, today);
    if(!(st === "away" || (st === "past" && (t.to || t.from) >= since))) return;
    var n = tripPending(t, state.transactions, lines, protectedIds).length;
    if(!n) return;
    out.push({ id: "trip:" + t.id + ":" + n, type: "trip", severity: "warn",
      title: n + " purchase" + (n === 1 ? "" : "s") + " on " + t.name + "'s days to confirm",
      detail: "Part of the trip or not — each is asked once. Money → Trips.", date: today, page: "expenses", sub: "trips" });
  });
  return out;
}

// ---------------- Budget lines your spending suggests ----------------
// "Your first month" asks for them while the household is new. After that (lib/setup.js settledHousehold) new
// suggestions — a new merchant, a habit that's grown — are a To do opening Budget, where they're kept, changed or
// skipped. Never both: while the first month shows, it asks. Read is dismissed until the suggestions change.
function budgetSuggestionNotification(){
  if(!hasRealUserData() || !(state.transactions || []).length) return [];
  var today = todayStr();
  var b = null;
  try { b = proposeHouseholdBudget(state, currentScenario(), today); } catch(e){ return []; }
  if(!b || (!b.proposals.length && !b.reviews.length)) return [];
  if(shouldShowSetup(state, { budget: b, today: today })) return [];
  var n = b.proposals.length;
  var key = b.proposals.concat(b.reviews).map(function(p){ return p.key; }).sort().join("|");
  var hash = 0; for(var i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return [{ id: "budgetsuggest:" + n + ":" + (hash >>> 0).toString(36), type: "budgetsuggest", severity: "info",
    title: n ? n + " budget line" + (n === 1 ? "" : "s") + " suggested from your spending" : "Review purchases for your budget",
    detail: "Open Money → Budget → Build from what you’ve spent to see the evidence.", date: today, page: "expenses", sub: "budget" }];
}

// ---------------- The year in review is ready (#396) ----------------
// For the first three months after a household year ends (financial or calendar, state.yearBasis), when something
// was logged in it: one To do opening Reports → Year in review. Read is dismissed, like the rest.
function yearReviewNotification(){
  if(!hasRealUserData()) return [];
  var today = todayStr();
  var y = reviewYear(today, state.yearBasis, null);
  var until = y.calendar ? (Number(y.w.label) + 1) + "-03-31" : (y.fy + 1) + "-09-30";
  if(today > until || !yearHasData(y)) return [];
  return [{ id: "yearreview:" + y.w.label, type: "yearreview", severity: "info", title: "Your " + y.w.label + " in review is ready",
    detail: "Where the money went, net worth, money leaks, the emergency fund and goals — Reports → Year in review.", date: today, page: "reports", sub: "review" }];
}

// ---------------- Next year's plan, each month (#400) ----------------
// Only with the household's plan check-in on (off by default), and only when a planned goal is behind or its balance
// is missing or out of date — on track stays quiet. One item a month, opening the month review's plan step.
function planProgressNotification(){
  if(state.planCheckIn !== true) return [];
  var today = todayStr();
  var p;
  try { p = planProgress(today); } catch(e){ return []; }
  if(!p.attention) return [];
  var bits = [];
  if(p.behind) bits.push(p.behind + " behind");
  if(p.noData) bits.push(p.noData + " that can't be measured yet");
  if(p.stale) bits.push(p.stale + " with a balance out of date");
  return [{ id: "planprogress:" + today.slice(0, 7), type: "planprogress", severity: p.behind ? "warn" : "info",
    title: p.behind ? (p.behind === 1 ? "A planned goal is behind" : p.behind + " planned goals are behind") : "Next year's plan needs a look",
    detail: "Of next year's plan: " + bits.join(", ") + " — Today → Monthly review shows each goal and what would catch it up.", date: today, page: "dashboard", sub: "review", action: "planstep" }];
}

// ---------------- Your week (v3.166.0, item 196) ----------------
// From Monday, until the week's card is dismissed (on any device — state.weekRecaps syncs).
function weekRecapNotification(){
  var today = todayStr();
  if(!showWeekRecap(state, today)) return [];
  var w = weekRecap(state.transactions, today);
  var vs = w.usual == null || Math.abs(w.vsUsual) < 1 ? "" : " — " + fmtCurrency0.format(Math.abs(w.vsUsual)) + (w.vsUsual > 0 ? " more" : " less") + " than usual";
  return [{ id: "week:" + w.start, type: "week", severity: "info", title: "Your week: " + fmtCurrency0.format(w.spent) + " spent" + vs,
    detail: "The biggest three, bills this week and anything to review — on Today.", date: today, page: "dashboard", sub: "overview" }];
}

// ---------------- Loan rate changes (v3.53.0) ----------------
// A recorded rate change in the last 60 days: one notification each, with the new repayment, so
// the budget's loan line can be checked against it.
// Item 249: the RBA moved the cash rate and the household hasn't said what it means for its loans yet.
function cashRateNotifications(){
  var move = cashRateMove(state);
  if(!move) return [];
  var pctOf = function(n){ return String(Number((Number(n) || 0).toFixed(2))) + "%"; };
  var hasLoans = (state.properties || []).some(function(p){ return (p.loans || []).length; });
  // #305: the To do is where the move is answered — following it opens the dialog (components/cashrate.js).
  return [{ id: "cashrate:" + move.effective, type: "loan", severity: move.change > 0 ? "warn" : "info",
    title: "The RBA " + (move.change > 0 ? "raised" : "cut") + " the cash rate " + pctOf(Math.abs(move.change)) + " to " + pctOf(move.rate),
    detail: "From " + fmtDate(move.effective) + "." + (hasLoans ? " Variable loans usually follow within a few weeks — record it on yours, or set it aside." : ""),
    date: move.effective, page: "properties", action: "cashrate" }];
}
function rateChangeNotifications(){
  var today = todayStr();
  var since = new Date(Date.parse(today) - 60 * 86400000).toISOString().slice(0, 10);
  var out = [];
  (state.properties || []).forEach(function(p){
    (p.loans || []).forEach(function(l){
      var hist = sortedRateHistory(l);
      if(hist.length < 2) return;
      var cur = hist[hist.length - 1], prev = hist[hist.length - 2];
      if(!cur.date || cur.date < since || cur.date > today) return;
      var repay = l.repaymentType === "IO"
        ? Math.max(0, (Number(l.balance) || 0) - (Number(l.offsetBalance) || 0)) * cur.rate / 1200
        : calcRepaymentMonthly(l.balance, cur.rate, l.termYears, l.repaymentType);
      out.push({
        id: "rate:" + (l.id || l.what) + ":" + cur.date, type: "loan", severity: Number(cur.rate) > Number(prev.rate) ? "warn" : "info",
        title: (l.what || "A loan") + ": rate " + prev.rate + "% → " + cur.rate + "%",
        detail: "From " + fmtDate(cur.date) + ". Repayment about " + fmtCurrency0.format(repay) + " a month" + (l.repaymentMode === "manual" ? " — yours is typed in, so update it if the lender changed it" : "") + ".",
        date: cur.date, page: "properties"
      });
    });
  });
  return out;
}

// ---------------- Card repayments (v3.89.0) ----------------
// A few days before a card's repayment (its day read from the repayments logged as transfers), the
// amount the closed statement cycle charged; after the day with nothing logged, a nudge to log it.
// Pure apart from its arguments: accounts, transactions, transfers, today.
export function cardPaymentReminders(accounts, transactions, transfers, today, monthReviews){
  var out = [];
  var ym = String(today).slice(0, 7);
  var months = [shiftMonth(ym, -1), ym, shiftMonth(ym, 1)];
  months.forEach(function(m){
    cardPaymentsForMonth(accounts, transactions, transfers, m, today, null, monthReviews).forEach(function(p){
      if(p.paid || !(p.amount > 0)) return;
      var days = Math.round((Date.parse(p.date) - Date.parse(today)) / 86400000);
      if(days >= 0 && days <= 5) out.push({
        id: "cardpay:" + p.card + ":" + p.date, type: "bill", severity: days <= 1 ? "warn" : "info",
        title: p.card + " payment " + (days === 0 ? "due today" : days === 1 ? "due tomorrow" : "due in " + days + " days") + (p.confirmed ? " — " : " — about ") + fmtCurrency0.format(p.amount),
        detail: p.confirmed ? "From the imported statement." + (p.from ? " Pay from " + p.from + "." : " Confirm its funding account.") : "What was charged " + fmtDate(p.cycle.start) + " to " + fmtDate(p.cycle.end) + "." + (p.autoPayFrom ? " It comes out of " + p.autoPayFrom + " by direct debit." : " Log the repayment as a transfer to the card once it's paid."),
        date: p.date, page: "expenses", sub: "bills"
      });
      else if(days < 0 && days >= -7) out.push({
        id: "cardpay:" + p.card + ":" + p.date + ":late", type: "bill", severity: "warn",
        title: p.card + " payment not logged — due " + fmtDate(p.date, { year: true }),
        detail: (p.confirmed ? "" : "About ") + fmtCurrency0.format(p.amount) + ". If it's been paid, log it as a transfer to the card (or import the statement); if not, it's overdue.",
        date: p.date, page: "expenses", sub: "bills"
      });
    });
  });
  return out;
}
// ---------------- Automatic payments (v3.196.0, item 231) ----------------
// On the day (and until answered, for a month): did it go through? Answered on Home.
export function autoPayReminders(st, today){
  return dueAutoPays(st, today).map(function(p){
    return { id: "autopay:" + p.id + ":" + p.date, type: "bill", severity: p.days < -3 ? "warn" : "info",
      subject: p.what, amount: p.amount,
      title: p.what + " — " + fmtCurrency2.format(p.amount) + (p.days === 0 ? " today" : " on " + fmtDate(p.date)) + ": did it go through?",
      detail: "Automatic, " + p.from + " → " + p.to + ". Confirm the amount that went through.",
      date: p.date, page: "dashboard", sub: "overview", action: "autopay", line: p.id, due: p.date };
  });
}
function autoPayNotifications(){
  if(!(state.autoPayments || []).length) return [];
  return autoPayReminders(state, todayStr());
}
function cardPaymentNotifications(){
  if(!(state.accounts || []).some(function(a){ return a.type === "credit"; })) return [];
  return cardPaymentReminders(state.accounts, state.transactions, state.transfers, todayStr(), state.monthReviews);
}

// ---------------- Data health (v3.48.0) ----------------
// One notification for everything Accounts → Checks says needs fixing (the "to look at" items stay
// on that tab). Its id carries which checks are failing, so fixing one and breaking another is a
// new, unread notification rather than one already dismissed.
function dataHealthNotification(){
  if(!hasRealUserData()) return [];
  var fix = dataHealthChecks().filter(function(c){ return c.severity !== "info"; });
  if(!fix.length) return [];
  return [{
    id: "health:" + fix.map(function(c){ return c.id; }).sort().join(","),
    type: "data", severity: fix.some(function(c){ return c.severity === "bad"; }) ? "warn" : "info",
    title: fix.length === 1 ? fix[0].title : fix.length + " things in your data to fix",
    detail: fix.length === 1 ? fix[0].detail : fix.slice(0, 2).map(function(c){ return c.title; }).join("; ") + (fix.length > 2 ? "; and more" : "") + ". Today → Monthly review lists them.",
    date: todayStr(), page: "accounts", sub: "checks"
  }];
}

// ---------------- Tax calendar (v3.34.0) ----------------
// Three dates a household's tax year turns on, each a reminder only while it can still be acted on:
//   May–June: concessional super room left before 30 June — a contribution after then counts
//     toward next year's cap, not this one.
//   July: the year just ended, with no worksheet started.
//   October: the 31 October deadline, while the year isn't marked lodged.
// Pure apart from `today`, so the calendar is testable: opts = { people: [{name, capRoom}],
// worksheetStarted, lodged }.
export function taxCalendarReminders(today, opts){
  opts = opts || {};
  var out = [];
  var m = Number(String(today).slice(5, 7));
  var st = lodgementStatus(today);
  if(m === 5 || m === 6){
    var fyEnding = st.fy + 1;
    (opts.people || []).forEach(function(p){
      if(!(p.capRoom >= 1000)) return;
      out.push({
        id: "cap:" + fyEnding + ":" + p.name, type: "tax", severity: "info",
        title: p.name + ": " + fmtCurrency0.format(p.capRoom) + " of super cap left this year",
        detail: "Concessional contributions (salary sacrifice, or a personal one you claim) count toward " + fyLabel(fyEnding) + "'s cap only if they reach the fund by 30 June.",
        date: today, page: "tax"
      });
    });
  }
  if(m === 7 && !opts.worksheetStarted){
    out.push({
      id: "tyopen:" + st.fy, type: "tax", severity: "info",
      title: fyLabel(st.fy) + " is over — start the tax worksheet",
      detail: "Income statements are usually ready in myGov by mid-July. Tax → Documents lists the papers to gather.",
      date: today, page: "tax", sub: "returns", fy: st.fy
    });
  }
  // #305: the return is a To do for the whole season (1 July to 31 October), as Home's list had it, and louder
  // as October runs out. In July, "start the worksheet" above speaks for it until there is one.
  if(st.inSeason && !opts.lodged && !(m === 7 && !opts.worksheetStarted)){
    var lastWeek = st.daysLeft <= 7;
    out.push({
      id: "tydue:" + st.fy + ":" + (lastWeek ? "week" : m === 10 ? "month" : "season"), type: "tax", severity: lastWeek ? "bad" : m === 10 ? "warn" : "info",
      title: "Lodge " + fyLabel(st.fy) + " — " + (st.daysLeft === 0 ? "due today" : st.daysLeft + " day" + (st.daysLeft === 1 ? "" : "s") + " to 31 October"),
      detail: "Lodging through a registered tax agent? They have later dates — mark the year lodged on the worksheet and this goes away.",
      date: today, page: "tax", sub: "returns", fy: st.fy
    });
  }
  return out;
}
function taxCalendarNotifications(){
  var people = getTaxPeople();
  if(!people.length) return [];
  var today = todayStr();
  var st = lodgementStatus(today);
  var rec = taxYearRecord(st.fy, false);
  var m = Number(today.slice(5, 7));
  return taxCalendarReminders(today, {
    // Only worked out in May and June — computePersonTax per person is not free, and it's the
    // only month pair that reads it.
    people: (m === 5 || m === 6) ? people.map(function(name){
      var r = computePersonTax(name);
      return { name: name, capRoom: Math.max(0, (r.capAvailable || 0) - (r.totalConcessional || 0)) };
    }) : [],
    worksheetStarted: !!(rec && Object.keys(rec.people || {}).some(function(k){
      var py = rec.people[k]; return py && (py.incomeStatements || []).length;
    })),
    lodged: !!(rec && people.every(function(p){ return rec.lodged && rec.lodged[p]; }))
  });
}

// ---------------- Pay that's about to stop (v3.148.0) ----------------
// From 45 days before a pay row's end date (an allowance, a contract), what take-home drops by — the
// after-tax row the plan keeps for it (calc/engine.js syntheticEndingFor). Pure apart from state.
export function endingPayNotifications(today){
  today = today || localDateStr();
  return (state.income || []).filter(function(i){ return i.syntheticEndingFor; }).map(function(i){
    var src = (state.income || []).find(function(r){ return r.id === i.syntheticEndingFor; });
    var ends = src && src.endDate;
    if(!ends || ends < today) return null;
    var days = daysUntil(ends, today);
    if(days > 45) return null;
    return { id: "payends:" + i.syntheticEndingFor + ":" + ends, type: "income", severity: days <= 14 ? "warn" : "info",
      title: (src.what || "Part of " + (i.person || "the") + " pay") + " ends " + fmtDate(ends),
      detail: "Take-home drops by about " + fmtCurrency0.format(Math.abs(Number(i.amount) || 0)) + " a month after tax from then — the cash-flow forecast already counts it. If it's being extended, change its end date in Money → Budget → Money in.",
      date: ends, page: "expenses", sub: "income" };
  }).filter(Boolean);
}

// ---------------- Cancel-by reminders (v3.179.0, item 205) ----------------
// A week before a subscription's cancel-by date, while it's still charging.
export function cancelByNotifications(today){
  today = today || localDateStr();
  var list = householdSubscriptions(state, today);
  return cancelReminders(list, today, 7).map(function(s){
    var days = daysUntil(s.cancelBy, today);
    return { id: "cancelby:" + s.key + ":" + s.cancelBy, type: "bill", severity: days <= 1 ? "warn" : "info",
      title: "Cancel " + (s.name || s.label) + (days < 0 ? " — it was due " : " by ") + fmtDate(s.cancelBy),
      detail: "It charges " + fmtCurrency0.format(s.amount) + " " + String(s.freq).toLowerCase() + (s.next ? ", next on " + fmtDate(s.next) : "") + " — about " + fmtCurrency0.format(s.yearly) + " a year. Once it stops charging it drops off; or clear the date under Money → Bills.",
      date: s.cancelBy, page: "expenses", sub: "bills" };
  });
}

// The one local source today — a future remote source (fetched notifications from a backend)
// would be added here as a sibling function and merged into getNotifications() below, unchanged
// everywhere else.
// ---------------- The to-dos only Home's list had (#305) ----------------
// One list now feeds the bell and Home's To do (lib/attention.js), so these four are made here like the rest.
function txReviewNotification(){
  var waiting = toReview(state.transactions).length;
  if(!waiting) return [];
  return [{ id: "txreview:" + waiting, type: "txreview", severity: "info", count: waiting, title: waiting + " new transaction" + (waiting === 1 ? "" : "s") + " to review",
    detail: "Open the Budget inbox to check where the imported transactions were filed.", date: todayStr(), page: "expenses", sub: "budget", action: "txreview" }];
}
function staleAccountNotifications(){
  var today = todayStr();
  var stale = (state.accounts || []).filter(function(a){
    var b = accountBalance(a);
    return b.balance != null && b.date && Math.round((Date.parse(today) - Date.parse(b.date)) / 86400000) > 35;
  });
  if(!stale.length) return [];
  return [{ id: "acctstale:" + stale.map(function(a){ return a.id || a.name; }).sort().join(","), type: "account", severity: "warn",
    title: "Update " + (stale.length === 1 ? stale[0].name + "'s balance" : stale.length + " account balances"),
    detail: "The last balance recorded is more than five weeks old.", date: today, page: "accounts" }];
}
function propertyDateNotifications(){
  var today = todayStr(), out = [];
  (state.properties || []).forEach(function(p){
    if(p.nextRentReview){
      var dr = Math.round((Date.parse(p.nextRentReview) - Date.parse(today)) / 86400000);
      if(dr <= 30) out.push({ id: "rentreview:" + p.id + ":" + p.nextRentReview, type: "property", severity: dr < 0 ? "bad" : "warn",
        title: (p.what || "Property") + ": rent review " + (dr < 0 ? "was due " + fmtDate(p.nextRentReview) : dr === 0 ? "today" : "in " + dr + " days"),
        detail: "Record the new rent on the property's Rent tab, or move the review date.", date: p.nextRentReview, page: "properties" });
    }
    (p.loans || []).forEach(function(l){
      if(!l.fixedUntil || l.endedOn) return;
      var df = Math.round((Date.parse(l.fixedUntil) - Date.parse(today)) / 86400000);
      if(df >= 0 && df <= 90) out.push({ id: "fixedend:" + (l.id || l.what) + ":" + l.fixedUntil, type: "loan", severity: "warn",
        title: (l.what || "A loan") + ": fixed rate ends in " + df + " days", detail: "On " + fmtDate(l.fixedUntil) + " it moves to the lender's variable rate unless you fix again.",
        date: l.fixedUntil, page: "properties" });
    });
  });
  return out;
}

// v3.298: kept while the household is unchanged (state.js stateVersion: every save and replacement), on the same day, for
// at most half a minute. They read nothing else that changes — the saved size changes only on a save. A page change
// redrew its line and the bell from scratch: about 110ms a change on a household with years of spending.
var localMemo = null;
var MEMO_MS = 30000;
export function getLocalNotifications(){
  var day = todayStr(), now = Date.now();
  if(localMemo && localMemo.version === stateVersion && localMemo.day === day && now - localMemo.at < MEMO_MS && localMemo.state === state) return localMemo.list.slice();
  var list = computeLocalNotifications();
  localMemo = { version: stateVersion, day: day, at: now, state: state, list: list };
  return list.slice();
}
function computeLocalNotifications(){
  var today = todayStr();
  var lines = billLines();
  var pairs = dueBillPairs(lines, today);
  return [].concat(
    txReviewNotification(),
    dueBillNotifications(pairs),
    purchaseBillReminders(state, today),
    shortfallReminders(state,today),
    reviewDueNotifications(lines, pairs, today),
    staleAssetNotifications(),
    sharePricesNotifications(),
    backupReminderNotification(),
    budgetNotifications(),
    taxCalendarNotifications(),
    rateChangeNotifications(),
    cashRateNotifications(),
    cardPaymentNotifications(),
    autoPayNotifications(),
    endingPayNotifications(),
    cancelByNotifications(),
    staleAccountNotifications(),
    propertyDateNotifications(),
    monthReviewNotification(),
    budgetSuggestionNotification(),
    tripNotifications(),
    yearReviewNotification(),
    planProgressNotification(),
    weekRecapNotification(),
    dataHealthNotification(),
    storageNotification()
  );
}

export function shortfallReminders(st,today){
  const plan = st.shortfallPlan;
  if(plan?.status !== "saved" || daysBetween(plan.due,today) > DUE_SOON_DAYS) return [];
  const target = (st.accounts || []).find(account => account.id === plan.targetId);
  const current = plan.due <= today;
  return [{ id:"shortfall:" + plan.targetId + ":" + plan.due + ":" + (current ? "due" : "upcoming"),
    type:"shortfall", severity:"warn", title:target ? "Review transfer to " + target.name : "Review your transfer reminder",
    detail:"Check the latest forecast on Today. Your saved deadline is " + fmtDate(plan.due) + ".",
    date:plan.due, page:"dashboard", sub:"overview", action:"cashshortfall" }];
}

// Public entry point the UI calls: every notification, each carrying its own `read` flag, sorted
// unread-first then soonest/most-relevant date first.
export function getNotifications(){
  var readIds = loadReadIds();
  return getLocalNotifications()
    .map(function(n){ return Object.assign({}, n, { read: readIds.indexOf(n.id) !== -1 }); })
    .sort(function(a, b){
      if(a.read !== b.read) return a.read ? 1 : -1;
      return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0);
    });
}
export function unreadNotificationCount(){
  return getNotifications().filter(function(n){ return !n.read; }).length;
}
