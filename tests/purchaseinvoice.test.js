import { test } from "node:test";
import assert from "node:assert/strict";
import { purchaseInvoiceDetails, receiptPdfDetails } from "../src/calc/purchaseinvoice.js";

function lines(rows){
  return rows.map((row, i) => ({
    page:1, y:760 - i * 18,
    cells:(Array.isArray(row) ? row : [row]).map((s, j) => ({ x:40 + j * 120, s }))
  }));
}

test("an invoice suggests its full total and Australian due date, separately from payments and GST", () => {
  assert.deepEqual(purchaseInvoiceDetails(lines([
    ["Invoice date:", "03/11/2026", "Due date:", "12/11/2026"],
    "Subtotal $1,090.91", "GST $109.09", "Total (including GST) A$1,200.00",
    "Deposit paid $250.00", "Amount due $950.00"
  ])), { amount:1200, dueDate:"2026-11-12" });
});

test("values below their labels can be matched by column", () => {
  assert.deepEqual(purchaseInvoiceDetails(lines([
    ["Invoice date", "Payment due date"], ["1 Nov 2026", "21st November 2026"],
    ["Invoice total", "Balance due"], ["1,200.50 AUD", "$950.50"]
  ])), { amount:1200.5, dueDate:"2026-11-21" });
});

test("only unambiguous values are suggested, with zero allowed when explicitly labelled", () => {
  assert.deepEqual(purchaseInvoiceDetails(lines([
    "Total $1,100", "Invoice total $1,200", "Pay by 2026-11-30", "Due date 2026-11-30"
  ])), { amount:null, dueDate:"2026-11-30" });
  assert.deepEqual(purchaseInvoiceDetails(lines([
    "Invoice total $0.00", "Due date 12/11/2026", "Due date 13/11/2026"
  ])), { amount:0, dueDate:null });
});

test("a balance due, invoice date, payment terms, foreign-currency amount, or invalid date is insufficient", () => {
  assert.deepEqual(purchaseInvoiceDetails(lines([
    "Balance due $950.00", "Total due $950.00", "Invoice date 03/11/2026", "Payment due within 14 days",
    "Invoice total USD 350.00", "Grand total $950.00 NZD", "Due date 31/11/2026"
  ])), { amount:null, dueDate:null });
  assert.deepEqual(purchaseInvoiceDetails([]), { amount:null, dueDate:null });
});

test("receipt details use the merchant, purchase date and full total from separate columns", () => {
  assert.deepEqual(receiptPdfDetails(lines([
    ["Supplier", "Receipt date", "Due date"], ["Example Table", "2 Nov 2026", "21 Nov 2026"],
    "Subtotal $43.64", ["Receipt total", "$48.00 AUD"], "Deposit paid $10", "Amount due $38"
  ])), { merchant:"Example Table", date:"2026-11-02", amount:48 });
  assert.deepEqual(receiptPdfDetails(lines([
    ["Sold by: Example Stationery", "Date: 01/11/2026"], "Invoice total $1,250.50"
  ])), { merchant:"Example Stationery", date:"2026-11-01", amount:1250.5 });
});

test("an aligned business and ABN identify the merchant in a receipt header", () => {
  assert.deepEqual(receiptPdfDetails(lines([
    "Example Lunch Bar", "ABN 00 000 000 001", "Tax invoice", "Transaction date 2nd November 2026", "Total $26.00"
  ])), { merchant:"Example Lunch Bar", date:"2026-11-02", amount:26 });
  assert.equal(receiptPdfDetails(lines(["Bill to:", "Example Customer", "ABN 00 000 000 001"])).merchant, null);
});

test("unclear receipt fields stay blank without taking the due date, balance or a card total", () => {
  assert.deepEqual(receiptPdfDetails(lines([
    "Merchant ID: EX123", "Merchant copy", "Bill to: Alex", "Date due 12 Nov 2026",
    "Amount paid $100.00", "Balance due $350.00", "Total $0.00"
  ])), { merchant:null, date:null, amount:null });
  assert.deepEqual(receiptPdfDetails(lines([
    "Merchant: Example One", "Vendor: Example Two", "Purchase date: 1 Nov 2026", "Invoice date: 2 Nov 2026",
    "Total $23", "Receipt total $25"
  ])), { merchant:null, date:null, amount:null });
  assert.deepEqual(receiptPdfDetails(lines([
    ["Total", "$48.00", "USD"], ["Invoice total $48.00", "NZD"], "Receipt date 31/11/2026"
  ])), { merchant:null, date:null, amount:null });
  assert.equal(receiptPdfDetails(lines(["Currency: USD", "Total $48.00"])).amount, null);
  assert.deepEqual(receiptPdfDetails([]), { merchant:null, date:null, amount:null });
});
