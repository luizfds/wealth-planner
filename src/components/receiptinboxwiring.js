import { state, commit, genId, onPendingWork } from "../state.js";
import { attachReceipt, detachReceipt, receiptIsPdf, receiptRefsById } from "../calc/receipts.js";
import { findReceiptTargets, receiptFilingTargets, receiptHints, receiptTargetDescription } from "../calc/receiptinbox.js";
import { purchaseInvoiceMatchDetails, receiptPdfDetails } from "../calc/purchaseinvoice.js";
import { setPurchaseCostAmount } from "../calc/purchase.js";
import { confirmDialog } from "../lib/dialogs.js";
import { formatMoney } from "../lib/field.js";
import { escapeAttr } from "../lib/html.js";
import { localDateStr, parseAmountInput } from "../lib/format.js";
import { pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { getReceiptFile, saveReceiptFile } from "../lib/receipts.js";
import { receiptDocumentLines } from "../lib/receiptdocument.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { markField, readInput } from "../lib/validate.js";
import { budgetSplitUi, renderBudgetSplit } from "./budgetsplit.js";
import { openQuickLogSheet } from "./cashflowwiring.js";
import { budgetLineItems } from "./expenses-lines.js";
import { showExpensesSubpage, showPage } from "./nav.js";
import { receiptPurchaseCostHtml, receiptReviewHtml } from "./receipts.js";

let review;
let capturing = 0;
const rowFor = id => state.receiptInbox?.find(row => row.id === id);

function saveInboxChange(keys, reverse){
  let saved = true;
  commit(keys, { rollback(){
    saved = false;
    reverse();
  } });
  if(!saved) showToast("Couldn’t save the receipt change. Check this device’s storage or resolve the other tab’s changes, then try again.");
  return saved;
}

export async function captureReceipt(file, sharedId){
  const household = state;
  if(sharedId && receiptRefsById(household).has(sharedId)) return sharedId;
  capturing++;
  try{
    const ref = await saveReceiptFile(file, localDateStr(), sharedId);
    if(state !== household){
      showToast("The household changed while opening the file. Add it again to the current household.");
      return null;
    }
    if(sharedId && receiptRefsById(household).has(sharedId)) return sharedId;
    const inbox = household.receiptInbox;
    const row = { id:ref.id, name:ref.name, receipts:[ref], ...receiptHints() };
    inbox.unshift(row);
    return saveInboxChange(["receiptInbox"], () => inbox.splice(inbox.indexOf(row), 1)) ? ref.id : null;
  } catch(error){
    showToast(error?.reason || "Couldn’t save the file to attachment storage.");
    return null;
  } finally{
    capturing--;
  }
}

function inboxRow(id){
  return document.querySelector('[data-review-row="receipt-' + CSS.escape(id) + '"]');
}

function focusInbox(id){
  const row = id && inboxRow(id);
  const target = row?.querySelector("summary") || document.getElementById("receiptInboxAdd");
  if(target?.getClientRects().length) target.focus({ preventScroll:true });
}

export async function revealReceiptInbox(id, replace = false){
  if(!await showPage("expenses", { replace })) return;
  await showExpensesSubpage("budget", { replace:true });
  budgetSplitUi.inboxOpen = true;
  renderBudgetSplit();
  const row = inboxRow(id);
  if(row){
    const more = row.parentElement.closest("details");
    if(more) more.open = true;
    row.open = true;
  }
  const target = row || document.getElementById("receiptInboxAdd");
  target?.scrollIntoView({ block:"center" });
  focusInbox(id);
}

async function readMatchingDetails(form, button, ref, signal, current, onSuggestions){
  const empty = Array.from(form.querySelectorAll("[data-receipt-read-field]")).filter(field => !field.value.trim());
  const hints = form.querySelector(".receipt-review-hints");
  if(hints) hints.open = true;
  const status = form.querySelector("[data-receipt-read-status]");
  const pdf = receiptIsPdf(ref);
  status.textContent = "Reading the receipt on this device…";
  button.setAttribute("aria-disabled", "true");
  try{
    const file = await getReceiptFile(ref.id);
    if(!current()) return;
    if(!file?.blob){
      status.textContent = "The file is missing on this device. Recover it from Backup & sync or enter the details below.";
      return;
    }
    let scanned = false;
    const lines = await receiptDocumentLines(file.blob, { pdf, signal, onScan(page, pages){
      scanned = true;
      if(current()) status.textContent = pdf ? "Reading scanned page " + page + " of " + pages + " on this device…" : "Reading the photo on this device…";
    } });
    if(!current()) return;
    if(!lines.length){
      status.textContent = (scanned ? "No clear text found." : "No selectable text found.") + " You can enter the details below.";
      return;
    }
    const suggested = receiptPdfDetails(lines);
    const filled = empty.filter(field => suggested[field.dataset.receiptReadField] !== null && !field.value.trim());
    for(const field of filled){
      const key = field.dataset.receiptReadField;
      field.value = key === "amount" ? formatMoney(suggested[key]) : suggested[key];
      markField(field, {ok:true});
    }
    onSuggestions?.(suggested, !!filled.length);
    if(filled.length){
      status.textContent = "Review the suggested details and save them when ready.";
    }else{
      status.textContent = Object.values(suggested).some(value => value !== null)
        ? "Your existing details are unchanged. Clear a field to try reading it again."
        : "No clear matching details found. You can enter them below.";
    }
  }catch{
    if(current()) status.textContent = navigator.onLine
      ? "Couldn’t read this file. You can enter the details below."
      : "Couldn’t read this file while offline. Try again online or enter the details below.";
  }finally{
    button.removeAttribute("aria-disabled");
  }
}

function displayedHints(dialog){
  return receiptHints(dialog.querySelector("#receiptMerchant").value, dialog.querySelector("#receiptDate").value,
    parseAmountInput(dialog.querySelector("#receiptAmount").value));
}

function moveInboxReceipt(row, ref, owner){
  const inbox = state.receiptInbox, index = inbox.indexOf(row);
  const alreadyAttached = owner.receipts?.some(file => file.id === ref.id);
  attachReceipt(owner, ref);
  inbox.splice(index, 1);
  return () => {
    if(!alreadyAttached) detachReceipt(owner, ref.id);
    inbox.splice(Math.min(index, inbox.length), 0, row);
  };
}

function fileToTarget(row, target, household){
  const live = receiptFilingTargets(state, budgetLineItems()).find(candidate => candidate.row === target.row && candidate.key === target.key &&
    candidate.title === target.title && receiptTargetDescription(candidate) === receiptTargetDescription(target));
  if(!live || state !== household || rowFor(row.id) !== row){
    showToast("The receipt or its destination changed. Review the current records and try again.");
    return false;
  }
  const inbox = state.receiptInbox;
  const owner = target.row, previousId = owner.id, ref = row.receipts[0];
  if(target.key === "transactions" && !owner.id) owner.id = genId("tx");
  const restoreInbox = moveInboxReceipt(row, ref, owner);
  const keys = ["receiptInbox", target.key];
  if(!saveInboxChange(keys, () => {
    restoreInbox();
    if(!previousId) delete owner.id;
  })) return false;
  showUndoToast("Receipt filed to " + target.title, () => {
    if(state !== household || state.receiptInbox !== inbox || rowFor(row.id) ||
      !receiptFilingTargets(state, []).some(t => t.row === owner) || !owner.receipts?.some(file => file.id === ref.id)){
      showToast("The receipt or its destination changed.");
      return;
    }
    restoreInbox();
    saveInboxChange(keys, () => {
      inbox.splice(inbox.indexOf(row), 1);
      attachReceipt(owner, ref);
    });
  });
  return true;
}

function savePurchaseCost(row, ref, purchase, what, amount, kind, evidence){
  const household = state, costs = purchase.costs, inbox = state.receiptInbox;
  const cost = { id:genId("pc"), what, kind, paid:false, financed:false };
  setPurchaseCostAmount(cost, Math.round(amount * 100) / 100, {confirmed:true});
  const restoreReceipt = moveInboxReceipt(row, ref, cost);
  const invoiceMatch = purchaseInvoiceMatchDetails(cost, ref.id, evidence);
  if(invoiceMatch) cost.invoiceMatch = invoiceMatch;
  costs.push(cost);
  const keys = ["purchases", "receiptInbox"];
  if(!saveInboxChange(keys, () => {
    costs.splice(costs.indexOf(cost), 1);
    restoreReceipt();
  })) return false;
  const saved = JSON.stringify(cost);
  showUndoToast("Unpaid cost added to " + (purchase.what || "Buying"), () => {
    const index = costs.indexOf(cost);
    if(state !== household || state.receiptInbox !== inbox || rowFor(row.id) || !state.purchases.includes(purchase) ||
      purchase.costs !== costs || index < 0 || JSON.stringify(cost) !== saved ||
      state.transactions.some(tx => tx.forProperty === purchase.id && tx.forCost === cost.id)){
      showToast("The cost or its receipt changed. The current records were kept.");
      return;
    }
    costs.splice(index, 1);
    restoreReceipt();
    saveInboxChange(keys, () => {
      moveInboxReceipt(row, ref, cost);
      costs.splice(index, 0, cost);
    });
  });
  return true;
}

function openReview(id){
  const row = rowFor(id);
  if(!row || review) return;
  const household = state;
  const dialog = document.createElement("dialog");
  review = dialog;
  dialog.className = "app-dialog receipt-review";
  dialog.setAttribute("aria-labelledby", "receiptReviewTitle");
  const availablePurchases = () => (state.purchases || []).filter(purchase => purchase?.id);
  dialog.innerHTML = receiptReviewHtml(row, !!availablePurchases().length);
  const matchForm = dialog.querySelector("form");
  const search = dialog.querySelector("#receiptTargetSearch");
  const matches = dialog.querySelector("[data-receipt-matches]");
  const status = dialog.querySelector("[data-receipt-match-count]");
  const submit = dialog.querySelector("button[type=submit]");
  let options, selected, reading;
  function drawTargets(){
    options = findReceiptTargets(receiptFilingTargets(state, budgetLineItems()), row.receipts[0], displayedHints(dialog), search.value);
    if(!options.some(({target}) => target.row === selected?.row)) selected = null;
    matches.innerHTML = options.map(({target, suggested}, index) => '<button type="button" class="receipt-review-target" data-receipt-target="' +
      index + '" aria-pressed="' + (target.row === selected?.row) + '"><b>' + escapeAttr(target.title) +
      '</b><small>' + escapeAttr(receiptTargetDescription(target)) + (suggested ? ' · Possible match' : '') + '</small></button>').join("");
    status.textContent = options.length ? options.length + (search.value.trim() ? " found" : options.length === 1 ? " possible match" : " possible matches")
      : search.value.trim() ? "No records found. Try a shorter search." : "No match yet. Search for a record or keep this receipt for later.";
    submit.disabled = !selected;
  }
  drawTargets();
  const current = () => state === household && rowFor(id) === row;
  const close = () => requestCloseActiveOverlay();
  dialog.addEventListener("cancel", e => { e.preventDefault(); close(); });
  matchForm.addEventListener("input", drawTargets);
  async function read(form, button, onSuggestions){
    if(reading) return;
    const ref = row.receipts[0], controller = new AbortController(), signal = controller.signal;
    reading = controller;
    try{
      await readMatchingDetails(form, button, ref, signal,
        () => !signal.aborted && current() && dialog.open && !form.hidden && form.isConnected && row.receipts[0] === ref,
        onSuggestions);
    }finally{
      if(reading === controller) reading = null;
    }
  }
  function stopReading(){
    if(!reading) return;
    reading.abort();
    reading = null;
    dialog.querySelector("form:not([hidden]) [data-receipt-read-status]").textContent = "";
  }
  function openCostDraft(opener){
    const purchases = availablePurchases();
    if(!purchases.length){
      showToast("Add a property in Buying first.");
      return;
    }
    const ref = row.receipts[0], hints = displayedHints(dialog);
    const evidence = { supplier:hints.merchant, date:hints.date };
    stopReading();
    dialog.insertAdjacentHTML("beforeend", receiptPurchaseCostHtml(row, purchases, hints));
    const form = dialog.querySelector("[data-receipt-purchase-cost]");
    const property = form.querySelector("#receiptCostProperty");
    const name = form.querySelector("#receiptCostName");
    const total = form.querySelector("#receiptCostTotal");
    const status = form.querySelector("[data-receipt-cost-save-status]");
    const reader = form.querySelector("[data-receipt-read]");
    const readCost = () => read(form, reader, suggested => {
      evidence.supplier ||= suggested.merchant;
      evidence.date ||= suggested.date;
    });
    reader.addEventListener("click", readCost);
    matchForm.hidden = true;
    dialog.setAttribute("aria-labelledby", "receiptPurchaseCostTitle");
    property.focus();
    form.querySelector("[data-receipt-cost-back]").addEventListener("click", () => {
      stopReading();
      form.remove();
      matchForm.hidden = false;
      dialog.setAttribute("aria-labelledby", "receiptReviewTitle");
      opener.focus();
    });
    form.addEventListener("submit", e => {
      e.preventDefault();
      if(!current() || row.receipts[0] !== ref){
        status.textContent = "The invoice changed. Reopen it in Needs filing to review it again.";
        return;
      }
      const purchase = purchases.find(p => p.id === property.value && state.purchases.includes(p));
      const what = name.value.trim();
      const chosen = markField(property, purchase ? {ok:true} : {ok:false, message:"Choose a current property in Buying."});
      const named = markField(name, what ? {ok:true} : {ok:false, message:"Enter a name for this cost."});
      const amount = readInput(total, {min:0, max:Number.MAX_SAFE_INTEGER / 100, empty:"Enter the full invoice total.",
        range:"Enter zero or a positive invoice total."});
      if(!chosen || !named || !amount){ form.querySelector('[aria-invalid="true"]')?.focus(); return; }
      stopReading();
      const kind = form.querySelector("#receiptCostKind").value === "loan" ? "loan" : "purchase";
      if(savePurchaseCost(row, ref, purchase, what, amount.value, kind, evidence)) close();
      else status.textContent = "The cost couldn’t be saved. The invoice is still in Needs filing.";
    });
    if(!hints.merchant || hints.amount === null) readCost();
  }
  dialog.addEventListener("click", async e => {
    const button = e.target.closest("button");
    if(!button) return;
    if(button.hasAttribute("data-receipt-close")){ close(); return; }
    if(!current()) return;
    if(button.hasAttribute("data-receipt-target")){
      selected = options[Number(button.dataset.receiptTarget)]?.target;
      matches.querySelectorAll("button").forEach(el => el.setAttribute("aria-pressed", String(el === button)));
      submit.disabled = !selected;
    }else if(button.hasAttribute("data-receipt-read") && button.form === matchForm){
      await read(matchForm, button, (_suggested, filled) => { if(filled) drawTargets(); });
    }else if(button.hasAttribute("data-receipt-create-cost")){
      openCostDraft(button);
    }else if(button.hasAttribute("data-receipt-save-details")){
      const before = receiptHints(row.merchant, row.date, row.amount), next = displayedHints(dialog);
      if(dialog.querySelector("#receiptAmount").value.trim() && next.amount === null){
        showToast("Enter a total greater than zero or leave it blank.");
        return;
      }
      Object.assign(row, next);
      if(saveInboxChange(["receiptInbox"], () => Object.assign(row, before))){
        const readStatus = dialog.querySelector("[data-receipt-read-status]");
        if(readStatus?.textContent) readStatus.textContent = "Matching details saved.";
        showToast("Matching details saved");
      }
    }else if(button.hasAttribute("data-receipt-log")){
      const ref = row.receipts[0], details = displayedHints(dialog);
      button.disabled = true;
      if(!await close() || !current()) return;
      openQuickLogSheet(null, null, null, () => focusInbox(id), {
        ref, details,
        move(transaction){
          if(!current() || row.receipts[0] !== ref){
            showToast("This receipt is no longer in Needs filing. Reopen it to try again.");
            return null;
          }
          return moveInboxReceipt(row, ref, transaction);
        }
      });
    }else if(button.hasAttribute("data-receipt-discard")){
      const ok = await confirmDialog("Remove " + row.name + " from Needs filing?", { title:"Remove receipt", accept:"Remove receipt", danger:true });
      if(!ok || !dialog.open || !current()) return;
      const inbox = state.receiptInbox, index = inbox.indexOf(row);
      inbox.splice(index, 1);
      const restore = () => inbox.splice(Math.min(index, inbox.length), 0, row);
      if(!saveInboxChange(["receiptInbox"], restore)) return;
      close();
      showUndoToast("Receipt removed", () => {
        if(state !== household || state.receiptInbox !== inbox || receiptRefsById(state).has(id)) return;
        restore();
        saveInboxChange(["receiptInbox"], () => inbox.splice(inbox.indexOf(row), 1));
      });
    }
  });
  matchForm.addEventListener("submit", e => {
    e.preventDefault();
    if(selected && fileToTarget(row, selected, household)) close();
  });
  document.body.append(dialog);
  dialog.showModal();
  pushActiveOverlay(() => {
    stopReading();
    dialog.close();
    dialog.remove();
    review = null;
    focusInbox(id);
  });
  dialog.querySelector("[data-receipt-close]").focus();
}

export function wireReceiptInbox(){
  const picker = document.getElementById("receiptInboxFile");
  onPendingWork(() => !!review || capturing > 0);
  document.getElementById("budgetSplitBody").addEventListener("click", e => {
    const control = e.target.closest("[data-receipt-inbox-add], [data-receipt-inbox-review]");
    if(!control) return;
    if(control.hasAttribute("data-receipt-inbox-add")) picker.click();
    else openReview(control.dataset.receiptInboxReview);
  });
  picker.addEventListener("change", async () => {
    const files = Array.from(picker.files);
    picker.value = "";
    const household = state;
    const saved = [];
    for(const file of files){
      if(state !== household) break;
      const id = await captureReceipt(file);
      if(id) saved.push(id);
    }
    if(saved.length && state === household){
      if(!document.getElementById("expensesSub-budget").hidden && !document.getElementById("page-expenses").hidden) await revealReceiptInbox(saved[0], true);
      showToast(saved.length === 1 ? "Receipt saved to Needs filing" : saved.length + " receipts saved to Needs filing");
    }
  });
}
