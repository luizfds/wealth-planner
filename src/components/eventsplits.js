import { focusOnOpen } from "../lib/formfocus.js";
import { state, commit, genId } from "../state.js";
import { eventBudget } from "../calc/projects.js";
import { allocateShares, cents, ensureSharing, eventPersonInUse, saveSharedPurchase, HOUSEHOLD, householdShare, participants, recordRepayment, removeRepayment, sharedPurchaseFor, sharingFor, sharingSummary } from "../calc/eventsplits.js";
import { rowAccount, setRowAccount } from "../calc/accounts.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { fieldHtml } from "../lib/field.js";
import { iconSvg } from "../lib/caticons.js";
import { pushModalOverlay } from "../lib/overlaystack.js";
import { showToast } from "../lib/toast.js";

const text = escapeAttr;
const money = amount => (amount % 100 ? fmtCurrency2 : fmtCurrency0).format(amount / 100);
export function repaymentSummaryText(shared){
  return [shared?.collect ? money(shared.collect) + " to collect" : "", shared?.pay ? money(shared.pay) + " to pay" : ""]
    .filter(Boolean).join(" · ");
}
const option = (value, label) => ({ value, label });
const numberAttrs = { min: "0.01", step: "0.01", inputmode: "decimal" };
const names = new Intl.ListFormat("en-AU");
let dialog;

function eventButton(label, action, value, kind = ""){
  return '<button type="button" class="btn btn-sm ' + text(kind) + '" data-sharing-' + action + '="' + text(value) + '">' + text(label) + '</button>';
}
function personName(group, id){
  return participants(group).find(person => person.id === id)?.name || "Guest";
}
function paymentLabel(group, payment){
  return personName(group, payment.from) + " → " + personName(group, payment.to);
}
function repaymentsReceived(payments, person){
  return payments.reduce((sum, { eventRepayment, amount }) =>
    sum + (eventRepayment.from === person && eventRepayment.to === HOUSEHOLD ? cents(amount) : 0), 0);
}
function summary(group){
  return sharingSummary(group, state.transactions, state.transfers);
}

export function eventSharingSummaries(events){
  const byEvent = new Map((state.eventSharing || []).map(group => [group.id, group]));
  const totals = new Map();
  for(const event of events){
    if(event.splitWithFriends !== true) continue;
    const group = byEvent.get(event.id);
    if(group) totals.set(event.id, summary(group));
  }
  return totals;
}

export function eventSettlementQueueHtml(events, summaries){
  const outstanding = events.filter(event => summaries.get(event.id)?.due.length);
  if(!outstanding.length) return "";
  const totals = { collect:0, pay:0 };
  const rows = outstanding.map(event => {
    const { balance } = summaries.get(event.id);
    const shared = { collect:Math.max(0, balance), pay:Math.max(0, -balance) };
    totals.collect += shared.collect;
    totals.pay += shared.pay;
    const when = event.from ? fmtDate(event.from) + (event.to && event.to !== event.from ? " – " + fmtDate(event.to) : "") : "";
    const what = repaymentSummaryText(shared) || "Repayments between guests";
    return '<li data-settlement-event="' + text(event.id) + '"><span><b>' + text(event.name) + '</b><small>' +
      (when ? text(when) + ' · ' : '') + text(what) + '</small></span>' +
      '<button type="button" class="btn btn-sm" data-sharing-settle="' + text(event.id) + '" aria-label="' +
      text("Settle up for " + event.name) + '">Settle up</button></li>';
  });
  return '<section class="event-settle-card" id="eventSettlementQueue" aria-labelledby="eventSettlementTitle" data-level="advanced">' +
    '<div class="event-share-heading"><h3 id="eventSettlementTitle">To settle</h3><span class="ledger-note">' +
      outstanding.length + (outstanding.length === 1 ? ' event' : ' events') + '</span></div>' +
    '<dl class="event-settle-totals"><div class="collect"><dt>To collect</dt><dd>' + money(totals.collect) +
    '</dd></div><div class="pay"><dt>To pay</dt><dd>' + money(totals.pay) + '</dd></div></dl>' +
    '<ul class="event-share-list">' + rows.join("") + '</ul></section>';
}

export function eventSharingHtml(event, totals){
  if(event.splitWithFriends !== true) return "";
  const group = sharingFor(state, event.id);
  totals = totals || (group && summary(group));
  const balance = totals?.balance || 0;
  const status = balance ? (balance > 0 ? "You’re owed " : "You owe ") + money(Math.abs(balance)) : "You’re settled up";
  const rows = totals?.rows.map(({ record, title, amount, refunds }) =>
    '<li><span><b>' + text(title) + '</b><small>' + text(record.paidBy === HOUSEHOLD ? "You paid" : personName(group, record.paidBy) + " paid") +
    (refunds.length ? ' · linked refund' : '') + '</small></span><span class="event-share-row-amount"><b>' + money(cents(amount)) +
    '</b><small>Your share ' + money(householdShare(amount, record.shares)) + '</small></span>' +
    eventButton("Edit", "edit", record.id, "btn-ghost") + '</li>').join("");
  return '<section class="event-sharing" data-share-event="' + text(event.id) + '" aria-label="Split with friends for ' + text(event.name) + '" data-level="advanced">' +
    '<div class="event-share-heading"><h4>' + iconSvg("calendar", 16) + ' Split with friends</h4>' +
    eventButton(group?.people.length ? "Manage people" : "+ Add people", "people", event.id, "btn-ghost") + '</div>' +
    (group?.people.length ? '<p class="ledger-note">' + text(names.format(participants(group).map(person => person.name))) + '</p>' : '') +
    (totals?.rows.length || totals?.payments.length
      ? '<div class="event-share-balance"><b>' + text(status) + '</b>' + eventButton("Settle up", "settle", event.id, "btn-primary") + '</div>' +
        '<p class="ledger-note">Group total ' + money(totals.total) + ' · Your share ' + money(totals.share) +
        ' · You paid ' + money(totals.paid) + (totals.cash !== totals.paid ? ' · Out of pocket now ' + money(totals.cash) : '') + '</p>'
      : '') +
    (rows ? '<ul class="event-share-list">' + rows + '</ul>' : '') +
    '<div class="trip-actions">' + eventButton("+ Split a purchase", "add", event.id) + '</div></section>';
}

function openSheet(title, event, opener = document.activeElement){
  if(dialog?.open) return null;
  const fromQueue = opener?.closest("#eventSettlementQueue");
  const sheet = document.createElement("dialog");
  sheet.className = "app-dialog event-share-dialog";
  sheet.setAttribute("aria-labelledby", "eventShareTitle");
  sheet.innerHTML = '<header class="event-share-heading"><div><p class="ledger-note">' + text(event.name) +
    '</p><h2 id="eventShareTitle">' + text(title) + '</h2></div><button type="button" class="icon-btn" aria-label="Close" data-share-close>×</button></header><div data-share-body></div>';
  document.body.append(sheet);
  let finish;
  const closed = new Promise(resolve => { finish = resolve; });
  const close = pushModalOverlay(() => {
    dialog = null;
    sheet.close();
    sheet.remove();
    if(opener?.isConnected) opener.focus();
    else if(fromQueue){
      const queue = document.getElementById("eventSettlementQueue");
      const same = queue?.querySelector('[data-sharing-settle="' + CSS.escape(event.id) + '"]');
      const next = same || queue?.querySelector("[data-sharing-settle]") || document.querySelector('#tripsBody [data-project-edit="new"], #tripsBody [data-project-cancel]');
      next?.focus({ preventScroll:true });
    }
    finish();
  });
  sheet.addEventListener("cancel", e => { e.preventDefault(); close(); });
  sheet.addEventListener("click", e => { if(e.target.closest("[data-share-close]")) close(); });
  sheet.addEventListener("keydown", e => e.stopPropagation());
  sheet.showModal();
  dialog = sheet;
  const body = sheet.querySelector("[data-share-body]");
  const copiedState = state;
  return { sheet, body, close, closed, valid: () => state === copiedState && eventBudget(state, event.id)?.splitWithFriends === true };
}

function guestField(id){
  return fieldHtml({ id, label: "Name", placeholder: "Name of the person", attrs: { maxlength: 40 } });
}
const cleanGuestName = value => value.trim().replace(/\s+/g, " ");
const guestNameKey = value => cleanGuestName(value).toLowerCase();
const newGuest = name => ({ id: genId("guest"), name });
function validateGuestName(group, value, personId = ""){
  const name = cleanGuestName(value);
  if(!name || name.length > 40) return { error: "Enter a name up to 40 characters." };
  if(participants(group).some(person => person.id !== personId && guestNameKey(person.name) === guestNameKey(name))){
    return { error: "That name is already in this event." };
  }
  return { name };
}
function addGuest(eventId, value){
  const result = validateGuestName(sharingFor(state, eventId), value);
  if(result.error) return result;
  const person = newGuest(result.name);
  ensureSharing(state, eventId).people.push(person);
  commit(["eventSharing"]);
  return person;
}
function error(body, message){
  body.querySelector("[data-share-error]").textContent = message;
}
const errorHtml = '<p class="field-error" data-share-error role="alert"></p>';

function peopleRowHtml(group, person){
  if(person.id === HOUSEHOLD) return "<li>You</li>";
  const id = text(person.id);
  const inUse = eventPersonInUse(group, state.transfers, person.id);
  return '<li><span><b>' + text(person.name) + '</b>' + (inUse ? '<small>Used in a split or repayment</small>' : '') + '</span>' +
    '<div class="event-share-person-actions"><button type="button" class="btn btn-sm" data-rename-person="' + id +
    '" aria-label="' + text("Rename " + person.name) + '">Rename</button>' +
    (inUse ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-remove-person="' + id +
      '" aria-label="' + text("Remove " + person.name) + '">Remove</button>') + '</div></li>';
}

function peopleForCopy(sourceId, targetId){
  if(!sourceId || sourceId === targetId || !eventBudget(state, sourceId)) return [];
  const taken = new Set(participants(sharingFor(state, targetId)).map(person => guestNameKey(person.name)));
  const seen = new Set();
  const choices = [];
  for(const person of sharingFor(state, sourceId)?.people || []){
    const name = cleanGuestName(person.name);
    const key = guestNameKey(name);
    if(!name || name.length > 40 || seen.has(key)) continue;
    seen.add(key);
    choices.push({ id:person.id, name, alreadyHere:taken.has(key) });
  }
  return choices;
}

function wireCopyPeople(ui, event, paintRoster){
  const dates = entry => entry.from || entry.month || "";
  const sources = (state.projects || []).concat(state.trips || [])
    .filter(entry => entry.id !== event.id && sharingFor(state, entry.id)?.people.length)
    .sort((a, b) => dates(b).localeCompare(dates(a)) || a.name.localeCompare(b.name));
  if(!sources.length) return () => {};
  const picker = ui.body.querySelector("[data-copy-people]");
  picker.innerHTML = '<summary>Copy people from another event</summary><form>' +
    fieldHtml({ id:"copyPeopleEvent", label:"From event", type:"select", options:[option("", "Choose an event")].concat(sources.map(source =>
      option(source.id, source.name + (source.from ? " · " + fmtDate(source.from, {year:true}) : "")))) }) +
    '<fieldset class="event-share-members" hidden><legend>People to copy</legend><div data-copy-choices></div></fieldset>' +
    '<p class="ledger-note" data-copy-empty hidden>No names available to copy from this event.</p>' + errorHtml +
    '<div class="app-dialog-actions"><button type="submit" class="btn btn-sm btn-primary" disabled>Copy selected people</button></div></form>';
  picker.hidden = false;
  const form = picker.querySelector("form");
  const source = picker.querySelector("select");
  const fieldset = picker.querySelector("fieldset");
  const list = picker.querySelector("[data-copy-choices]");
  const empty = picker.querySelector("[data-copy-empty]");
  const submit = picker.querySelector('button[type="submit"]');
  const selected = () => new Set([...list.querySelectorAll("input:checked:not(:disabled)")].map(input => input.value));
  function refresh(keepSelection = true){
    const checked = keepSelection ? selected() : new Set();
    const people = peopleForCopy(source.value, event.id);
    fieldset.hidden = !people.length;
    empty.hidden = !source.value || !!people.length;
    list.innerHTML = people.map(person => '<label class="event-share-person"><input type="checkbox" value="' + text(person.id) + '"' +
      (person.alreadyHere ? " disabled" : checked.has(person.id) ? " checked" : "") + '> <span>' + text(person.name) +
      (person.alreadyHere ? ' · Already on this event' : '') + '</span></label>').join("");
    submit.disabled = !list.querySelector("input:checked:not(:disabled)");
  }
  form.addEventListener("change", e => {
    error(form, "");
    if(e.target === source) refresh(false);
    else submit.disabled = !list.querySelector("input:checked:not(:disabled)");
  });
  form.addEventListener("submit", e => {
    e.preventDefault();
    if(!ui.valid()) return error(form, "Reopen the event to continue.");
    const checked = selected();
    const names = peopleForCopy(source.value, event.id)
      .filter(person => checked.has(person.id) && !person.alreadyHere).map(person => person.name);
    if(!names.length){
      refresh();
      return error(form, "Choose people who aren’t already on this event.");
    }
    ensureSharing(state, event.id).people.push(...names.map(newGuest));
    commit(["eventSharing"]);
    paintRoster();
    source.value = "";
    refresh(false);
    error(form, "");
    picker.open = false;
    picker.querySelector("summary").focus();
    showToast(names.length + (names.length === 1 ? " person added to " : " people added to ") + event.name);
  });
  return refresh;
}

function openPeople(event){
  const ui = openSheet("People", event);
  if(!ui) return;
  ui.body.innerHTML = '<ul class="event-share-list" data-share-people></ul><details class="event-share-copy" data-copy-people hidden></details>' +
    '<form data-manage-person>' + guestField("eventGuestName") +
    '<p class="ledger-note" data-people-help>Just a name. You choose who’s included for each purchase.</p>' + errorHtml +
    '<div class="app-dialog-actions"><button type="button" class="btn btn-ghost" data-share-close>Done</button>' +
    '<button type="button" class="btn btn-ghost" data-cancel-person hidden>Cancel rename</button>' +
    '<button type="submit" class="btn btn-primary">+ Add person</button></div></form>';
  const list = ui.body.querySelector("[data-share-people]");
  const form = ui.body.querySelector("[data-manage-person]");
  const input = form.querySelector("#eventGuestName");
  const help = form.querySelector("[data-people-help]");
  const submit = form.querySelector('button[type="submit"]');
  const cancel = form.querySelector("[data-cancel-person]");
  const group = () => sharingFor(state, event.id);
  function paintRoster(){
    const current = group();
    list.innerHTML = participants(current).map(person => peopleRowHtml(current, person)).join("");
  }
  const refreshCopy = wireCopyPeople(ui, event, paintRoster);
  const paint = () => { paintRoster(); refreshCopy(); };
  let editing = "";
  function setEditor(person = null){
    editing = person?.id || "";
    input.value = person?.name || "";
    submit.textContent = editing ? "Save name" : "+ Add person";
    help.textContent = editing ? "This name appears on the person’s splits and repayments." : "Just a name. You choose who’s included for each purchase.";
    cancel.hidden = !editing;
    error(form, "");
  }
  function focusPerson(id){
    (list.querySelector('[data-rename-person="' + CSS.escape(id) + '"]') || list.querySelector("[data-rename-person]") || input).focus();
  }
  paint();
  focusOnOpen(input, ui.body.querySelector("[data-share-close]"), { preventScroll:true });
  input.addEventListener("input", () => error(form, ""));
  cancel.addEventListener("click", () => {
    const id = editing;
    setEditor();
    focusPerson(id);
  });
  list.addEventListener("click", e => {
    const button = e.target.closest("[data-rename-person], [data-remove-person]");
    if(!button) return;
    if(!ui.valid()) return error(form, "Reopen the event to continue.");
    const current = group();
    const person = current?.people.find(row => row.id === (button.dataset.renamePerson || button.dataset.removePerson));
    if(!person) return;
    if(button.hasAttribute("data-rename-person")){
      setEditor(person);
      focusOnOpen(input, cancel, { select:true });
      return;
    }
    if(eventPersonInUse(current, state.transfers, person.id)) return error(form, "This person has a split or repayment on the event.");
    current.people = current.people.filter(row => row !== person);
    if(editing === person.id) setEditor();
    commit(["eventSharing"]);
    paint();
    if(editing) input.focus();
    else focusPerson(person.id);
    showToast(person.name + " removed from " + event.name);
  });
  form.addEventListener("submit", e => {
    e.preventDefault();
    if(!ui.valid()) return error(form, "Reopen the event to continue.");
    if(editing){
      const current = group();
      const person = current?.people.find(row => row.id === editing);
      if(!person) return error(form, "This person is no longer in the event.");
      const result = validateGuestName(current, input.value, person.id);
      if(result.error) return error(form, result.error);
      if(person.name !== result.name){
        person.name = result.name;
        commit(["eventSharing"]);
        showToast("Name updated to " + person.name);
      }
      setEditor();
      paint();
      focusPerson(person.id);
      return;
    }
    const person = addGuest(event.id, input.value);
    if(person.error) return error(form, person.error);
    setEditor(); paint(); input.focus();
    showToast(person.name + " added to " + event.name);
  });
}

function eligibleTransaction(event, tx){
  return tx.id && cents(tx.amount) > 0 && !tx.forProperty && !tx.splitGroup &&
    (!(tx.project || tx.trip) || (tx.project || tx.trip) === event.id);
}
function txLabel(tx){
  return transactionDisplayName(tx, state.shared) + " · " + money(cents(tx.amount)) + " · " + fmtDate(tx.date);
}

// Quick Log passes an unsaved draft. Closing this sheet returns to the original editor
// with all fields still in place. The bank row and its split are saved in one commit.
export function openEventSplit(eventId, config = {}){
  const event = eventBudget(state, eventId);
  if(event?.splitWithFriends !== true) return;
  const group = sharingFor(state, event.id);
  const record = group?.purchases.find(purchase => purchase.id === config.recordId ||
    (config.transactionId && purchase.transactionId === config.transactionId));
  const fixed = config.draft || (config.transactionId || record?.transactionId ? state.transactions.find(tx => tx.id === (config.transactionId || record.transactionId)) : null);
  if((config.transactionId || record?.transactionId) && !fixed){ showToast("That purchase is no longer available."); return; }
  const ui = openSheet(record ? "Edit shared purchase" : "Split a purchase", event);
  if(!ui) return;

  const candidates = state.transactions.filter(tx => eligibleTransaction(event, tx) && !sharedPurchaseFor(state, tx))
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))).slice(0, 100);
  const manual = record && !record.transactionId;
  const chosen = new Set(record ? record.shares.map(part => part.person) : participants(group).map(person => person.id));
  const customValues = new Map(record?.shares.map(part => [part.person, part.cents / 100]) || []);
  const form = document.createElement("form");
  form.innerHTML =
    (fixed ? '<p class="event-share-balance"><b>' + text(fixed.what ? fixed.what + " · " + money(cents(fixed.amount)) : txLabel(fixed)) + '</b><span>You paid</span></p>' :
      fieldHtml({ id:"sharePaidBy", label:"Who paid?", type:"select", value: record?.paidBy || HOUSEHOLD, options:participants(group).map(person => option(person.id, person.name)) })) +
    '<div data-share-bank>' + fieldHtml({ id:"shareBankTx", label:"Transaction", type:"select", options:[option("", "Choose a transaction")].concat(candidates.map(tx => option(tx.id, txLabel(tx)))) }) + '</div>' +
    '<div data-share-manual>' + fieldHtml({ id:"shareWhat", label:"Purchase", value:record?.what, attrs:{ maxlength:70 } }) +
      '<div class="fgrid">' + fieldHtml({ id:"shareTotal", label:"Total", type:"number", value:record?.amount, attrs:numberAttrs }) +
      fieldHtml({ id:"shareDate", label:"Date", type:"date", value:record?.date || localDateStr() }) + '</div></div>' +
    '<fieldset class="event-share-members"><legend>Who was it for?</legend><div data-share-members></div></fieldset>' +
    '<details><summary>+ Add person</summary>' + guestField("shareGuestName") +
      '<button type="button" class="btn btn-sm" data-share-new-guest>Add to this event</button></details>' +
    fieldHtml({ id:"shareMethod", label:"How to split", type:"select", value:record?.method || "equal", options:[option("equal", "Equally"), option("custom", "Custom amounts")] }) +
    '<div data-share-custom class="fgrid"></div><p class="ledger-note" data-share-preview aria-live="polite"></p>' + errorHtml +
    '<div class="app-dialog-actions">' +
    (record ? eventButton("Remove split", "remove", record.id, "btn-danger") : '') +
    '<button type="button" class="btn btn-ghost" data-share-close>' + (config.draft ? 'Back to Log spend' : 'Cancel') + '</button>' +
    '<button type="submit" class="btn btn-primary">Save split</button></div>';
  ui.body.append(form);
  const get = id => form.querySelector("#" + id);
  const method = get("shareMethod");
  const payer = get("sharePaidBy");
  const current = () => {
    const paidBy = fixed ? HOUSEHOLD : payer.value;
    const bank = fixed || state.transactions.find(tx => tx.id === get("shareBankTx").value);
    const tx = paidBy === HOUSEHOLD ? bank : null;
    return { paidBy, tx, amount: cents(tx ? tx.amount : paidBy === HOUSEHOLD ? 0 : get("shareTotal").value), people: participants(sharingFor(state, eventId)) };
  };
  if(manual) payer.value = record.paidBy;
  function weights(){
    return [...chosen].map(person => ({ person, cents: method.value === "equal" ? 1 : cents(customValues.get(person)) }));
  }
  function preview(){
    const now = current();
    const shares = method.value === "equal" ? allocateShares(now.amount, weights()) : weights();
    form.querySelector("[data-share-preview]").textContent = now.amount && shares.length
      ? shares.map(part => personName(sharingFor(state, eventId), part.person) + " " + money(part.cents)).join(" · ") : "";
  }
  function fields(){
    const now = current();
    form.querySelector("[data-share-bank]").hidden = !!fixed || !!record || now.paidBy !== HOUSEHOLD;
    form.querySelector("[data-share-manual]").hidden = now.paidBy === HOUSEHOLD;
    const custom = form.querySelector("[data-share-custom]");
    custom.hidden = method.value !== "custom";
    if(!custom.hidden){
      const equal = allocateShares(now.amount, [...chosen].map(person => ({ person, cents: 1 })));
      equal.forEach(part => { if(!customValues.has(part.person)) customValues.set(part.person, part.cents / 100); });
      custom.innerHTML = now.people.filter(person => chosen.has(person.id)).map((person, index) =>
        fieldHtml({ id:"shareCustom-" + index, label:person.name + " ($)", type:"number", value:customValues.get(person.id), attrs:{ ...numberAttrs, min:"0", "data-share-part":person.id } })).join("");
    }
    preview();
  }
  function members(){
    form.querySelector("[data-share-members]").innerHTML = current().people.map(person =>
      '<label class="event-share-person"><input type="checkbox" value="' + text(person.id) + '" data-share-member' +
      (chosen.has(person.id) ? ' checked' : '') + '>' + text(person.name) + '</label>').join("");
  }
  members(); fields();
  if(payer && record && manual) payer.disabled = true;
  form.addEventListener("change", e => {
    if(e.target.hasAttribute("data-share-member")){
      if(e.target.checked) chosen.add(e.target.value); else chosen.delete(e.target.value);
    }
    if(e.target.matches("[data-share-member], #sharePaidBy, #shareMethod, #shareBankTx")) fields();
  });
  form.addEventListener("input", e => {
    if(e.target.hasAttribute("data-share-part")) customValues.set(e.target.dataset.sharePart, e.target.value);
    error(form, ""); preview();
  });
  form.addEventListener("click", e => {
    if(e.target.closest("[data-share-new-guest]")){
      if(!ui.valid()) return error(form, "Reopen the event to continue.");
      const input = get("shareGuestName");
      const person = addGuest(eventId, input.value);
      if(person.error) return error(form, person.error);
      if(payer){ const opt = document.createElement("option"); opt.value = person.id; opt.textContent = person.name; payer.append(opt); }
      chosen.add(person.id); input.value = ""; members(); fields();
      form.querySelector('[data-share-member][value="' + CSS.escape(person.id) + '"]').focus();
      return;
    }
    if(!e.target.closest("[data-sharing-remove]") || !ui.valid()) return;
    const saved = sharingFor(state, eventId);
    if(state.transfers.some(row => row.eventRepayment?.eventId === eventId)){
      return error(form, "Resolve the recorded repayments in Settle up before removing this split.");
    }
    saved.purchases = saved.purchases.filter(row => row.id !== record.id);
    commit(["eventSharing"]); ui.close();
    showToast("Split removed");
  });
  form.addEventListener("submit", e => {
    e.preventDefault();
    if(!ui.valid()) return error(form, "Reopen the event to continue.");
    const now = current();
    if(record && !sharingFor(state, eventId)?.purchases.includes(record)) return error(form, "Reopen this split to continue.");
    if(now.paidBy === HOUSEHOLD && !now.tx) return error(form, "Choose a transaction.");
    if(now.tx && (!eligibleTransaction(eventBudget(state, eventId), now.tx) ||
        (!config.draft && !state.transactions.includes(now.tx)) || (sharedPurchaseFor(state, now.tx) && sharedPurchaseFor(state, now.tx) !== record))){
      return error(form, "That purchase is already split or no longer available.");
    }
    const amount = now.amount, shares = weights();
    const what = get("shareWhat").value.trim(), date = get("shareDate").value;
    if(!Number.isSafeInteger(amount) || amount <= 0) return error(form, "Enter a positive amount.");
    if(!now.tx && (!what || !date)) return error(form, "Enter a purchase name and date.");
    if(!shares.length) return error(form, "Choose who the purchase was for.");
    if(method.value === "custom" && (shares.some(part => part.cents < 0) || shares.reduce((sum, part) => sum + part.cents, 0) !== amount)){
      return error(form, "Custom amounts must add up to " + money(amount) + ".");
    }
    const next = { id: record?.id || genId("split"), paidBy: now.paidBy, shares: shares.filter(part => part.cents > 0), method: method.value,
      ...(now.tx ? { transactionId: now.tx.id } : { what, date, amount: amount / 100 }) };
    const restoreReceipt = config.moveReceipt?.(now.tx);
    if(config.moveReceipt && !restoreReceipt) return;
    const { keys, undoDraft } = saveSharedPurchase(state, eventId, next, record, now.tx, config.draft);
    if(!keys.length){
      restoreReceipt?.();
      return error(form, "This transaction is linked to another event or property.");
    }
    let saved = true;
    if(restoreReceipt){
      commit([...keys, "receiptInbox"], { rollback(){
        saved = false;
        undoDraft();
        restoreReceipt();
      } });
    }else commit(keys);
    if(!saved) return error(form, "Couldn’t save the split. The receipt is still in Needs filing.");
    ui.close();
    if(config.afterSave) ui.closed.then(config.afterSave);
    showToast(restoreReceipt ? "Purchase logged and split. Receipt attached." : config.draft ? "Purchase logged and split" : "Split saved");
  });
}

function bankSources(event, payment){
  if(payment.from !== HOUSEHOLD && payment.to !== HOUSEHOLD) return [];
  const incoming = payment.to === HOUSEHOLD;
  const result = state.transactions.filter(tx => tx.id && !tx.forProperty && !tx.splitGroup && !tx.refundOf &&
    !tx.receipts?.length && !sharedPurchaseFor(state, tx) &&
    (!(tx.project || tx.trip) || (tx.project || tx.trip) === event.id) &&
    (incoming ? tx.amount < 0 : tx.amount > 0)).map(row => ({ key: "transactions", row }));
  if(incoming) result.push(...state.incomeLog.filter(tx => tx.amount > 0).map(row => ({ key: "incomeLog", row })));
  return result.filter(({ row }) => cents(Math.abs(row.amount)) <= payment.amount)
    .sort((a, b) => String(b.row.date || "").localeCompare(String(a.row.date || ""))).slice(0, 100);
}

function settlementRowHtml(group, payment, index, payments){
  const label = text(paymentLabel(group, payment));
  const amount = money(payment.amount);
  const record = eventButton("Record repayment", "record", index);
  if(payment.to !== HOUSEHOLD){
    return '<li><span><b>' + label + '</b><small>Still to pay</small></span><b>' + amount + '</b>' + record + '</li>';
  }
  const paid = repaymentsReceived(payments, payment.from);
  const panelId = "eventReminder-" + index;
  return '<li><span><b>' + label + '</b><small>' + (paid ? money(paid) + " received" : "No payments yet") + '</small></span>' +
    '<span class="event-share-row-amount"><b>' + amount + '</b><small>Still to pay</small></span>' +
    '<div class="event-share-due-actions"><button type="button" class="btn btn-sm event-share-remind" data-sharing-remind="' + text(payment.from) +
    '" aria-expanded="false" aria-controls="' + panelId + '" aria-label="' + text("Preview reminder for " + personName(group, payment.from)) +
    '">Preview reminder</button>' + record + '</div>' +
    '<div id="' + panelId + '" class="event-share-reminder" hidden></div></li>';
}

function settlementBreakdownHtml(group, totals){
  if(!totals.rows.length && !totals.payments.length) return "";
  const people = participants(group).map(person => {
    const { paid, share, sent, received } = totals.activity.get(person.id);
    const net = paid - share + sent - received;
    return '<li><span><b>' + text(person.name) + '</b><small>' +
      'Paid ' + money(paid) + ' · Share ' + money(share) + ' · Sent ' + money(sent) + ' · Received ' + money(received) +
      '</small></span><b>' + (net > 0 ? 'To collect ' + money(net) : net < 0 ? 'To pay ' + money(-net) : 'Settled') + '</b></li>';
  });
  const purchases = totals.rows.map(({ record, title, date, amount, refunds }) => {
    const net = refunds.reduce((sum, tx) => sum + cents(tx.amount), cents(amount));
    return '<li><span><b>' + text(title) + '</b><small>' + text(fmtDate(date)) + ' · ' + text(personName(group, record.paidBy)) +
      ' paid' + (refunds.length ? ' · after refunds' : '') + '</small></span><b>' + money(net) + '</b>' +
      (record.transactionId ? '<button type="button" class="btn btn-sm btn-ghost" data-breakdown-transaction="' + text(record.transactionId) + '">View transaction</button>' : '') +
      '</li>';
  });
  return '<details data-settlement-breakdown><summary>How these balances were worked out</summary><ul class="event-share-list">' +
    people.join("") + '</ul>' + (purchases.length ? '<h4>Shared purchases</h4><ul class="event-share-list">' +
    purchases.join("") + '</ul>' : '') + '</details>';
}

function openSettlement(event, opener){
  const ui = openSheet("Settle up", event, opener);
  if(!ui) return;
  const group = () => sharingFor(state, event.id);
  let active = null, sources = [];
  function paint(){
    const totals = summary(group());
    const breakdownOpen = ui.body.querySelector("[data-settlement-breakdown]")?.open;
    ui.body.innerHTML = '<h3>Who pays whom</h3>'  +
      (totals.due.length ? '<ul class="event-share-list">' + totals.due.map((payment, index) =>
        settlementRowHtml(group(), payment, index, totals.payments)).join("") + '</ul>' : '<p class="ledger-note">Everyone has settled up.</p>') +
      settlementBreakdownHtml(group(), totals) + '<div data-share-record></div>' +
      (totals.payments.length ? '<h3>Recorded repayments</h3><ul class="event-share-list">' + totals.payments.map(row => '<li><span><b>' +
        text(paymentLabel(group(), row.eventRepayment)) + '</b><small>' + text(fmtDate(row.date)) + (row.eventRepayment.original ? ' · Bank transaction linked' : '') +
        '</small></span><b>' + money(cents(row.amount)) + '</b>' + eventButton(row.eventRepayment.original ? "Unlink" : "Remove", "repayment-remove", row.id, "btn-danger") + '</li>').join("") + '</ul>' : '') +
      '<div class="app-dialog-actions">' + eventButton("Copy group summary", "copy", event.id) +
      '<button type="button" class="btn btn-primary" data-share-close>Done</button></div><div data-share-copy-text hidden></div>';
    if(breakdownOpen && ui.body.querySelector("[data-settlement-breakdown]")) ui.body.querySelector("[data-settlement-breakdown]").open = true;
  }
  function closeReminder(restoreFocus = false){
    const button = ui.body.querySelector('[data-sharing-remind][aria-expanded="true"]');
    if(!button) return;
    const panel = document.getElementById(button.getAttribute("aria-controls"));
    button.setAttribute("aria-expanded", "false");
    panel.hidden = true;
    panel.replaceChildren();
    if(restoreFocus) button.focus();
  }
  function previewReminder(button){
    const wasOpen = button.getAttribute("aria-expanded") === "true";
    closeReminder(wasOpen);
    if(wasOpen) return;
    const totals = summary(group());
    const person = button.dataset.sharingRemind;
    const payment = totals.due.find(row => row.from === person && row.to === HOUSEHOLD);
    if(!payment) return;
    const name = personName(group(), person);
    const paid = repaymentsReceived(totals.payments, person);
    const due = money(payment.amount);
    const message = paid
      ? "Hey " + name + ", thanks for sending " + money(paid) + " for " + event.name + ". There’s " + due + " left to settle."
      : "Hey " + name + ", there’s " + due + " to settle with me for " + event.name + ". Could you send it when you get a chance? Thanks!";
    const panel = document.getElementById(button.getAttribute("aria-controls"));
    panel.innerHTML = fieldHtml({ id:"eventReminderMessage", label:"Message to copy", type:"textarea", value:message, attrs:{ rows:"4" } }) +
      '<div class="app-dialog-actions"><button class="btn btn-sm" type="button" data-reminder-close>Close preview</button>' +
      '<button class="btn btn-sm btn-primary" type="button" data-reminder-copy>Copy reminder</button></div>' +
      '<p class="ledger-note" data-reminder-status role="status"></p>';
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const field = panel.querySelector("textarea");
    const status = panel.querySelector("[data-reminder-status]");
    field.addEventListener("input", () => { status.textContent = ""; });
    panel.querySelector("[data-reminder-close]").addEventListener("click", () => closeReminder(true));
    panel.querySelector("[data-reminder-copy]").addEventListener("click", async () => {
      if(!ui.valid()) return;
      const draft = field.value;
      if(!draft.trim()){
        status.textContent = "Enter a message to copy.";
        field.focus();
        return;
      }
      try {
        await navigator.clipboard.writeText(draft);
      } catch {
        if(!field.isConnected || field.value !== draft || !ui.valid()) return;
        field.focus();
        field.select();
        status.textContent = "Text selected. Use your device’s Copy command.";
        return;
      }
      if(field.isConnected && field.value === draft && ui.valid()) status.textContent = "Copied to clipboard.";
    });
    focusOnOpen(field, panel.querySelector("[data-reminder-close]"), { preventScroll:true });
  }
  function record(activePayment){
    closeReminder();
    active = activePayment;
    sources = bankSources(event, active);
    const household = active.from === HOUSEHOLD || active.to === HOUSEHOLD;
    const accountOptions = [option("", "Event only")].concat(state.accounts.map(account => option(account.name, account.name)));
    const box = ui.body.querySelector("[data-share-record]");
    box.innerHTML = '<form class="event-share-record"><h3>Record repayment</h3><p class="ledger-note">' +
      text(paymentLabel(group(), active)) + ' · ' + money(active.amount) + ' outstanding</p>' +
      (sources.length ? fieldHtml({ id:"repaySource", label:"Match a transaction", type:"select",
        options:[option("", "Record manually")].concat(sources.map(({ key, row }, index) => option(String(index), txLabel(row) + (key === "incomeLog" ? " · Money in" : "")))) }) : "") +
      '<div data-share-repay-fields><div class="fgrid">' + fieldHtml({ id:"repayAmount", label:"Amount", type:"number", value:active.amount / 100, attrs:{ ...numberAttrs, max:String(active.amount / 100) } }) +
      fieldHtml({ id:"repayDate", label:"Date", type:"date", value:localDateStr() }) + '</div>' +
      (household ? fieldHtml({ id:"repayAccount", label:"Account", type:"select", options:accountOptions,
        help:"Choose an account to include this payment in your balance." }) : "") + '</div>' + errorHtml +
      '<div class="app-dialog-actions"><button type="submit" class="btn btn-primary">Save repayment</button></div></form>';
    const heading = box.querySelector("h3");
    heading.tabIndex = -1;
    focusOnOpen(box.querySelector("#repaySource, #repayAmount"), heading);
  }
  paint();
  ui.body.addEventListener("change", e => {
    if(e.target.id === "repaySource") ui.body.querySelector("[data-share-repay-fields]").hidden = e.target.value !== "";
  });
  ui.body.addEventListener("click", e => {
    if(!ui.valid()) return;
    const button = e.target.closest("button");
    if(!button) return;
    if(button.hasAttribute("data-breakdown-transaction")){
      ui.close();
      ui.closed.then(async () => {
        const { openDetail } = await import("./searchwiring.js");
        openDetail("transaction", button.dataset.breakdownTransaction);
      });
      return;
    }
    if(button.hasAttribute("data-sharing-remind")) return previewReminder(button);
    if(button.hasAttribute("data-sharing-record")){
      const row = summary(group()).due[Number(button.dataset.sharingRecord)];
      if(row) record(row);
    }
    if(button.hasAttribute("data-sharing-repayment-remove")){
      const transfer = state.transfers.find(row => row.id === button.dataset.sharingRepaymentRemove && row.eventRepayment?.eventId === event.id);
      if(!transfer) return;
      const hadMatch = !!transfer.eventRepayment.original;
      commit(removeRepayment(state, transfer));
      active = null; paint();
      ui.body.querySelector("[data-sharing-copy]").focus();
      showToast(hadMatch ? "Bank transaction restored" : "Repayment removed");
    }
    if(button.hasAttribute("data-sharing-copy")){
      const totals = summary(group());
      const message = event.name + " · Settle up\n" + (totals.due.length ? totals.due.map(payment =>
        (payment.from === HOUSEHOLD ? "I pay " + personName(group(), payment.to) : personName(group(), payment.from) +
          " pays " + (payment.to === HOUSEHOLD ? "me" : personName(group(), payment.to))) + " " + money(payment.amount)).join("\n") : "Everyone has settled up.");
      const fallback = () => {
        if(!ui.sheet.open) return;
        const box = ui.body.querySelector("[data-share-copy-text]");
        box.hidden = false; box.innerHTML = fieldHtml({ id:"repaymentMessage", label:"Group summary", type:"textarea", value:message, readonly:true });
        const field = box.querySelector("textarea"); field.focus(); field.select();
      };
      if(navigator.clipboard?.writeText) navigator.clipboard.writeText(message).then(() => showToast("Group summary copied"), fallback);
      else fallback();
    }
  });
  ui.body.addEventListener("submit", e => {
    e.preventDefault();
    const form = e.target;
    if(!active || !ui.valid()) return error(form, "Reopen the event to continue.");
    const pick = form.querySelector("#repaySource")?.value;
    const source = pick ? sources[Number(pick)] : null;
    const date = form.querySelector("#repayDate").value;
    if(!source && !date) return error(form, "Enter a date.");
    const amount = form.querySelector("#repayAmount").value;
    const account = source ? rowAccount(source.row) : form.querySelector("#repayAccount")?.value;
    const transfer = recordRepayment(state, event.id, { ...active, amount, date, account }, genId("repay"), source);
    if(!transfer) return error(form, "Choose a valid repayment within the amount still owed.");
    if(account) setRowAccount(transfer, active.from === HOUSEHOLD ? "from" : "to", account);
    commit(source ? ["transfers", source.key] : ["transfers"]);
    active = null; paint();
    ui.body.querySelector("[data-sharing-copy]").focus();
    showToast(source ? "Repayment linked to the bank transaction" : "Repayment saved");
  });
}

export function wireEventSharing(){
  document.addEventListener("click", e => {
    const button = e.target.closest("[data-sharing-add], [data-sharing-people], [data-sharing-edit], [data-sharing-settle], [data-sharing-tx]");
    if(!button) return;
    const { sharingAdd, sharingPeople, sharingEdit, sharingSettle, sharingTx } = button.dataset;
    const tx = sharingTx && state.transactions.find(row => row.id === sharingTx);
    const id = sharingAdd || sharingPeople || sharingSettle || button.closest("[data-share-event]")?.dataset.shareEvent ||
      (tx && (tx.project || tx.trip));
    const event = eventBudget(state, id);
    if(event?.splitWithFriends !== true) return;
    if(sharingPeople) return openPeople(event);
    if(sharingSettle) return openSettlement(event, button);
    openEventSplit(id, { recordId:sharingEdit, transactionId:sharingTx });
  });
}
