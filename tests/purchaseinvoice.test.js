import { test } from "node:test";
import assert from "node:assert/strict";
import { purchaseInvoiceDetails } from "../src/calc/purchaseinvoice.js";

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
