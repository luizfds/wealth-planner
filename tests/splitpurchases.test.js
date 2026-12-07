import test from "node:test";
import assert from "node:assert/strict";
import { splitPurchases } from "../src/calc/splitpurchases.js";

test("compatible allocations represent the whole charge and roll up receipts once", () => {
  const foodReceipt = { id: "receipt", name: "Receipt.pdf" };
  const toyReceipt = { id: "other", name: "Invoice.pdf" };
  const food = { splitGroup: "shop", date: "2026-09-01", account: "Card", accountId: "card",
    amount: "20.11", what: "Pet food", bankWhat: " EXAMPLE PETS ", receipts: [foodReceipt] };
  const toy = { ...food, amount: 5.29, what: "Pet toy", splitWhat: "Example Pets", receipts: [foodReceipt, toyReceipt] };
  const rows = [food, { amount: 100 }, toy];
  const before = structuredClone(rows);
  assert.deepEqual([...splitPurchases(rows)], [["shop", {
    id: "shop", parts: [{ tx: food, index: 0 }, { tx: toy, index: 2 }], account: "Card",
    date: "2026-09-01", amount: 25.40, what: "Example Pets", bankWhat: "EXAMPLE PETS", receipts: [foodReceipt, toyReceipt]
  }]]);
  assert.deepEqual(rows, before);
});

test("refund allocations keep the negative sign and can resolve an account by ID", () => {
  const refund = { splitGroup: "refund", date: "2026-09-01", amount: -4.52, accountId: "card", account: "Old name" };
  const parts = [refund, { ...refund, amount: -2.01, account: "New name" }];
  assert.equal(splitPurchases(parts, tx => tx.accountId).get("refund").amount, -6.53);
});

test("incompatible allocations stay as separate transactions", () => {
  const first = { splitGroup: "shop", date: "2026-09-01", amount: 20, account: "Card", accountId: "card", bankWhat: "Example Pets" };
  assert.equal(splitPurchases([first]).size, 0);
  for(const conflict of [
    { date: "2026-09-02" }, { amount: -5 }, { amount: 0 }, { amount: "invalid" },
    { account: "Savings" }, { accountId: "other" }, { bankWhat: "Example Cafe" }
  ]){
    assert.equal(splitPurchases([first, { ...first, ...conflict }]).size, 0, JSON.stringify(conflict));
  }
});
