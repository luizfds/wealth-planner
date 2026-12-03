import { state, commit, genId, onPendingWork } from "../state.js";
import { attachReceipt, detachReceipt, receiptIsPdf, receiptRefsById } from "../calc/receipts.js";
import { findReceiptTargets, receiptFilingTargets, receiptHints, receiptTargetDescription } from "../calc/receiptinbox.js";
import { receiptPdfDetails } from "../calc/purchaseinvoice.js";
import { confirmDialog } from "../lib/dialogs.js";
import { formatMoney } from "../lib/field.js";
import { escapeAttr } from "../lib/html.js";
import { localDateStr, parseAmountInput } from "../lib/format.js";
import { pushActiveOverlay, requestCloseActiveOverlay } from "../lib/overlaystack.js";
import { getReceiptFile, saveReceiptFile } from "../lib/receipts.js";
import { receiptDocumentLines } from "../lib/receiptdocument.js";
import { showToast, showUndoToast } from "../lib/toast.js";
import { budgetSplitUi, renderBudgetSplit } from "./budgetsplit.js";
import { openQuickLogSheet } from "./cashflowwiring.js";
import { budgetLineItems } from "./expenses.js";
import { showExpensesSubpage, showPage } from "./nav.js";
import { receiptReviewHtml } from "./receipts.js";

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

async function readMatchingDetails(dialog, button, ref, signal, current, drawTargets){
  const fields = {
    merchant:dialog.querySelector("#receiptMerchant"),
    date:dialog.querySelector("#receiptDate"),
    amount:dialog.querySelector("#receiptAmount")
  };
  const empty = Object.entries(fields).filter(([, field]) => !field.value.trim());
  dialog.querySelector(".receipt-review-hints").open = true;
  const status = dialog.querySelector("[data-receipt-read-status]");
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
    const filled = empty.filter(([key, field]) => suggested[key] !== null && !field.value.trim());
    for(const [key, field] of filled) field.value = key === "amount" ? formatMoney(suggested[key]) : suggested[key];
    if(filled.length){
      status.textContent = "Review the suggested details and save them when ready.";
      drawTargets();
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

function fileToTarget(row, target, household){
  const live = receiptFilingTargets(state, budgetLineItems()).find(candidate => candidate.row === target.row && candidate.key === target.key &&
    candidate.title === target.title && receiptTargetDescription(candidate) === receiptTargetDescription(target));
  if(!live || state !== household || rowFor(row.id) !== row){
    showToast("The receipt or its destination changed. Review the current records and try again.");
    return false;
  }
  const inbox = state.receiptInbox;
  const index = inbox.indexOf(row), owner = target.row, previousId = owner.id;
  const ref = row.receipts[0], alreadyAttached = owner.receipts?.some(file => file.id === ref.id);
  if(target.key === "transactions" && !owner.id) owner.id = genId("tx");
  attachReceipt(owner, ref);
  inbox.splice(index, 1);
  const keys = ["receiptInbox", target.key];
  function restoreInbox(){
    if(!alreadyAttached) detachReceipt(owner, ref.id);
    inbox.splice(Math.min(index, inbox.length), 0, row);
  }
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

function openReview(id){
  const row = rowFor(id);
  if(!row || review) return;
  const household = state;
  const dialog = document.createElement("dialog");
  review = dialog;
  dialog.className = "app-dialog receipt-review";
  dialog.setAttribute("aria-labelledby", "receiptReviewTitle");
  dialog.innerHTML = receiptReviewHtml(row);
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
  dialog.addEventListener("input", drawTargets);
  dialog.addEventListener("click", async e => {
    const button = e.target.closest("button");
    if(!button) return;
    if(button.hasAttribute("data-receipt-close")){ close(); return; }
    if(!current()) return;
    if(button.hasAttribute("data-receipt-target")){
      selected = options[Number(button.dataset.receiptTarget)]?.target;
      matches.querySelectorAll("button").forEach(el => el.setAttribute("aria-pressed", String(el === button)));
      submit.disabled = !selected;
    }else if(button.hasAttribute("data-receipt-read") && !reading){
      const ref = row.receipts[0];
      reading = new AbortController();
      const signal = reading.signal;
      try{
        await readMatchingDetails(dialog, button, ref, signal,
          () => !signal.aborted && current() && dialog.open && row.receipts[0] === ref, drawTargets);
      }finally{
        reading = null;
      }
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
          const inbox = household.receiptInbox, index = inbox.indexOf(row);
          attachReceipt(transaction, ref);
          inbox.splice(index, 1);
          return () => {
            detachReceipt(transaction, ref.id);
            inbox.splice(index, 0, row);
          };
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
  dialog.querySelector("form").addEventListener("submit", e => {
    e.preventDefault();
    if(selected && fileToTarget(row, selected, household)) close();
  });
  document.body.append(dialog);
  dialog.showModal();
  pushActiveOverlay(() => {
    reading?.abort();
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
