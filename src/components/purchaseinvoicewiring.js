import { state, commit } from "../state.js";
import { receiptIsPdf } from "../calc/receipts.js";
import { purchaseInvoiceDetails, purchaseInvoiceMatchDetails, receiptPdfDetails } from "../calc/purchaseinvoice.js";
import { purchasePaymentTotal, setPurchaseCostAmount } from "../calc/purchase.js";
import { confirmPurchaseBillInvoice, purchaseBillCostRecord } from "../calc/propertymoney.js";
import { confirmDialog } from "../lib/dialogs.js";
import { fmtDate, localDateStr } from "../lib/format.js";
import { getReceiptFile } from "../lib/receipts.js";
import { receiptDocumentLines } from "../lib/receiptdocument.js";
import { showToast } from "../lib/toast.js";
import { purchasePaymentAmountText } from "./propertymoney.js";
import { receiptHolder } from "./receipts.js";

let pending;

function setReading(button, name, message){
  if(!button) return;
  button.textContent = message ? "Cancel reading" : "Read details";
  button.setAttribute("aria-label", (message ? "Cancel reading " : "Read details for ") + name);
  button.parentElement.querySelector(".rc-invoice-status").textContent = message;
}

function restoreFields(record, fields){
  for(const [key, value] of Object.entries(fields)){
    if(value === undefined) delete record[key];
    else record[key] = value;
  }
}

export async function reviewPurchaseInvoice(button){
  const owner = button.dataset.rcOwner, receiptId = button.dataset.purchaseInvoiceRead;
  if(pending?.owner === owner && pending.receiptId === receiptId && pending.scanning){
    pending.controller.abort();
    return;
  }
  const cost = receiptHolder(owner, false);
  const ref = cost?.receipts?.find(file => file.id === receiptId);
  const purchaseId = button.closest("[data-purchase]")?.dataset.purchase;
  const propertyId = button.closest("[data-property-id]")?.dataset.propertyId;
  const property = propertyId && state.properties.find(row => row.id === propertyId && row.purchaseBills?.includes(cost));
  if(!ref || !(purchaseId || property) || !button.getClientRects().length) return;

  pending?.controller.abort();
  const request = { owner, receiptId, controller:new AbortController(), scanning:true };
  pending = request;
  const household = state, signal = request.controller.signal;
  const currentButton = () => document.querySelector('[data-purchase-invoice-read="' + CSS.escape(receiptId) +
    '"][data-rc-owner="' + CSS.escape(owner) + '"]');
  const current = () => !signal.aborted && pending === request && state === household &&
    receiptHolder(owner, false) === cost && cost.receipts?.includes(ref) && !!currentButton()?.getClientRects().length;

  const fields = property ? ["amount", "invoicePending", "dueDate", "costRecord"] : ["amount", "tbc", "auto", "invoiceMatch"];
  const before = Object.fromEntries(fields.map(key => [key, cost[key]]));
  const linked = property && purchaseBillCostRecord(property, cost);
  const linkedField = cost.costRecord?.type === "loan" ? "borrowingCosts" : "amount";
  const linkedBefore = linked?.[linkedField];
  const paymentTotal = () => purchasePaymentTotal(state.transactions, purchaseId || property.id, cost.id, localDateStr());
  const paid = paymentTotal();
  const unchanged = () => Object.entries(before).every(([key, value]) => cost[key] === value) && paymentTotal() === paid &&
    (!property || (purchaseBillCostRecord(property, cost) === linked && linked?.[linkedField] === linkedBefore));

  let shown = button, progress = "Reading the invoice on this device…";
  setReading(shown, ref.name, progress);
  const observer = new MutationObserver(() => {
    if(!current()){ request.controller.abort(); return; }
    const replacement = currentButton();
    if(replacement !== shown){
      shown = replacement;
      setReading(shown, ref.name, progress);
    }
  });
  observer.observe(document.body, { subtree:true, childList:true, attributes:true, attributeFilter:["hidden", "open", "data-current-page"] });
  try{
    const stored = await getReceiptFile(receiptId);
    if(!current()) return;
    if(!stored?.blob){
      showToast("This invoice file is missing on this device. Recover it from Backup & sync to read it.");
      return;
    }
    const pdf = receiptIsPdf(ref);
    const lines = await receiptDocumentLines(stored.blob, { pdf, signal, onScan(page, pages){
      progress = pdf ? "Reading scanned page " + page + " of " + pages + " on this device…" : "Reading the photo on this device…";
      if(current()) setReading(currentButton(), ref.name, progress);
    } });
    if(!current()) return;
    const { amount, dueDate } = purchaseInvoiceDetails(lines);
    const date = property ? dueDate : null;
    if(amount === null && date === null){
      showToast((property ? "No clear invoice total or due date found." : "No clear invoice total found.") + " You can enter the details by hand.");
      return;
    }
    const useAmount = amount !== null && (amount !== before.amount || before.invoicePending || before.tbc || before.auto);
    const useDate = date !== null && date !== before.dueDate;
    let invoiceMatch;
    if(!property && amount !== null){
      const source = receiptPdfDetails(lines);
      const previous = before.invoiceMatch?.receiptId === ref.id ? before.invoiceMatch : {};
      invoiceMatch = purchaseInvoiceMatchDetails(cost, ref.id, {
        supplier:source.merchant || previous.supplier, date:source.date || previous.date
      });
    }
    const useMatch = invoiceMatch && JSON.stringify(invoiceMatch) !== JSON.stringify(before.invoiceMatch);
    if(!useAmount && !useDate && !useMatch){
      showToast("The details found in this invoice already match the cost.");
      return;
    }
    const details = [];
    if(useAmount || useMatch){
      details.push("Full invoice total: " + purchasePaymentAmountText(amount));
      if(paid > 0){
        details.push("Linked payments: " + purchasePaymentAmountText(paid));
        details.push("Remaining after payments: " + purchasePaymentAmountText(Math.max(0, Math.round((amount - paid) * 100)) / 100));
      }
    }
    if(useDate) details.push("Due date: " + fmtDate(date, {year:true}));
    if(useMatch && invoiceMatch.supplier) details.push("Supplier: " + invoiceMatch.supplier);
    if(useMatch && invoiceMatch.date) details.push("Invoice date: " + fmtDate(invoiceMatch.date, {year:true}));
    request.scanning = false;
    observer.disconnect();
    setReading(currentButton(), ref.name, "");
    if(!unchanged()){ showToast("The cost changed. Read the invoice again to review the latest details."); return; }
    if(!await confirmDialog("Check the details for " + (cost.what || "this cost") + " from " + ref.name + ".", {
      title:"Review invoice details", accept:"Use invoice details", details
    })) return;
    if(!current() || !unchanged()){
      showToast("The cost changed. Read the invoice again to review the latest details.");
      return;
    }
    if(property && useAmount && !confirmPurchaseBillInvoice(property, cost, amount)){
      showToast("Review the linked borrowing costs before saving the invoice total.");
      return;
    }
    if(!property && useAmount) setPurchaseCostAmount(cost, amount, {confirmed:true});
    if(useMatch) cost.invoiceMatch = invoiceMatch;
    if(useDate) cost.dueDate = date;
    let saved = true;
    commit([property ? "properties" : "purchases"], { rollback(){
      saved = false;
      restoreFields(cost, before);
      if(linked) restoreFields(linked, { [linkedField]:linkedBefore });
    } });
    showToast(saved ? "Invoice details saved" : "Couldn’t save the invoice details. Review the cost and try again.");
  }catch{
    if(current()) showToast("Couldn’t read this invoice. You can enter the details by hand.");
  }finally{
    observer.disconnect();
    if(!pending || pending === request || pending.owner !== owner || pending.receiptId !== receiptId){
      setReading(currentButton(), ref.name, "");
    }
    if(pending === request) pending = null;
  }
}
