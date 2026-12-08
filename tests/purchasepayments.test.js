import test from "node:test";
import assert from "node:assert/strict";
import {
  paymentDate, normalisePurchaseInstalments, usesLinkedDeposit, purchasePaymentTotal,
  depositBalance, nextDepositPayment, syncDepositAsset, syncLinkedPurchaseDeposits
} from "../src/calc/purchasepayments.js";

const today = "2026-12-08";
const purchase = { id:"home", what:"Example home", depositTarget:500 };
const payment = { forProperty:purchase.id, forCost:"deposit", date:today };

test("deposit balances distinguish manual amounts from linked payments and refunds", () => {
  const rows = [
    { ...payment, amount:120.25 },
    { ...payment, amount:80.50, date:"2026-12-07" },
    { ...payment, amount:-20.25 },
    { ...payment, amount:200, date:"2026-12-09" },
    { ...payment, amount:300, forCost:"stamp duty" },
    { ...payment, amount:400, forProperty:"other" }
  ];
  assert.equal(purchasePaymentTotal(rows, purchase.id, "deposit", today), 180.50);
  assert.equal(purchasePaymentTotal([{ ...payment, amount:-50 }], purchase.id, "deposit", today), 0);
  assert.equal(usesLinkedDeposit(purchase), true);
  assert.deepEqual(depositBalance(purchase, rows, today),
    { manual:0, linked:180.50, useLinked:true, paid:180.50, target:500, remaining:319.50 });
  const legacy = { ...purchase, deposit:250 };
  assert.equal(usesLinkedDeposit(legacy), false);
  const manual = depositBalance(legacy, rows, today);
  assert.deepEqual(manual, { manual:250, linked:180.50, useLinked:false, paid:250, target:500, remaining:250 });
  assert.equal(nextDepositPayment(manual), 250);
  assert.equal(depositBalance({ ...legacy, depositFromTransactions:true }, rows, today).paid, 180.50);
  assert.equal(depositBalance({ ...purchase, depositTarget:100 }, rows, today).remaining, 0);
  assert.equal(nextDepositPayment(depositBalance({ ...purchase, depositTarget:100 }, rows, today)), null);
  assert.equal(nextDepositPayment(depositBalance({ id:"home" }, [], today)), 0);
});

test("instalments require real calendar dates, positive amounts and unique IDs", () => {
  assert.equal(paymentDate("2028-02-29"), "2028-02-29");
  assert.equal(paymentDate("2026-02-29"), "");
  assert.deepEqual(normalisePurchaseInstalments([
    { id:"later", dueDate:"2026-12-30", amount:"100.126" },
    { id:"first", dueDate:"2026-12-08", amount:200 },
    { id:"first", dueDate:"2026-12-09", amount:300 },
    { id:"invalid", dueDate:"2026-11-31", amount:400 },
    { id:"nonpositive", dueDate:"2026-12-10", amount:-1 }
  ]), [
    { id:"first", dueDate:"2026-12-08", amount:200 },
    { id:"later", dueDate:"2026-12-30", amount:100.13 }
  ]);
});

test("linked deposit assets are created, updated and removed while manual assets stay put", () => {
  const linked = { ...purchase };
  const manual = { id:"manual", what:"Another home", deposit:90 };
  const st = { purchases:[linked, manual], transactions:[{ ...payment, amount:75.50 }] };
  let count = 0;
  const genId = prefix => prefix + (++count);
  assert.equal(syncDepositAsset(st, manual, genId, today), true);
  assert.equal(syncLinkedPurchaseDeposits(st, genId, today), true);
  assert.deepEqual(st.assets.map(a=>[a.id,a.depositFor,a.amount]), [["dep1","manual",90],["dep2","home",75.50]]);
  assert.equal(syncLinkedPurchaseDeposits(st, genId, today), false);
  st.transactions.push({ ...payment, amount:24.50 });
  assert.equal(syncLinkedPurchaseDeposits(st, genId, today), true);
  assert.equal(linked.depositAssetId, "dep2");
  assert.equal(st.assets[1].amount, 100);
  st.transactions = [];
  assert.equal(syncLinkedPurchaseDeposits(st, genId, today), true);
  assert.equal(linked.depositAssetId, undefined);
  assert.deepEqual(st.assets.map(a=>a.id), ["dep1"]);
});
