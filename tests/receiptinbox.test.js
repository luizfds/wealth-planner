import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { findReceiptTargets, matchBankReceipts, receiptFilingTargets, receiptHints } from "../src/calc/receiptinbox.js";
import { receiptIds } from "../src/calc/receipts.js";
import { mergeStates } from "../src/calc/syncmerge.js";
import { householdSummary, summaryIsEmpty } from "../src/calc/restore.js";

test("receipt suggestions use the live ledger and leave unrelated payments for manual search", () => {
  const ref = { name:"Fern Cafe.png" };
  const st = { transactions:[], purchases:[{ what:"5 Example Road", costs:[{ what:"Conveyancing", amount:1200 }] }] };
  const find = (hints, query = "") => findReceiptTargets(receiptFilingTargets(st, []), ref, hints, query);
  const hints = receiptHints("", "2026-11-03", 44);
  assert.deepEqual(find(hints), []);
  st.transactions.push({ what:"FERN CAFE", amount:44, date:"2026-11-04" },
    { what:"Fern Cafe", amount:25, date:"2026-10-02" }, { what:"Refund Fern Cafe", amount:-44, date:"2026-11-04" });
  assert.equal(find(hints)[0].target.row, st.transactions[0]);
  assert.equal(find(hints)[0].suggested, true);
  assert.equal(find(hints).some(({target}) => target.amount === -44), false);
  assert.equal(find(hints, "refund fern")[0].target.row, st.transactions[2]);
  assert.equal(find(hints, "refund fern")[0].suggested, false);
  assert.equal(find(hints, "conveyancing example")[0].target.key, "purchases");
  assert.equal(find(hints, "1200")[0].target.title, "Conveyancing");
});

test("an unfiled receipt stays in backup references and filing merges with another device’s intake", () => {
  const pending = id => ({ id, receipts:[{ id, name:id + ".pdf" }] });
  const tx = { id:"payment", amount:44 };
  const base = { transactions:[tx], receiptInbox:[pending("one")] };
  const ours = { transactions:[{ ...tx, receipts:base.receiptInbox[0].receipts }], receiptInbox:[] };
  const theirs = { transactions:[tx], receiptInbox:[...base.receiptInbox, pending("two")] };
  const result = mergeStates(base, ours, theirs);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.merged.receiptInbox.map(row => row.id), ["two"]);
  assert.deepEqual(receiptIds(result.merged).sort(), ["one", "two"]);
  assert.equal(summaryIsEmpty(householdSummary({ receiptInbox:theirs.receiptInbox })), false);
});

test("bank statements suggest each debit's plausible receipts and keep ambiguous choices", () => {
  const receipt = (id, name, date, amount, added = date) => ({ id, name, date, amount, receipts:[{ id, name, added }] });
  const lunch = receipt("lunch", "Creekside Bistro receipt.pdf", "2026-11-02", 48);
  const another = receipt("another", "IMG_3041.jpg", "2026-11-01", 48);
  const otherVisit = receipt("other", "Creekside Bistro.jpg", "2026-11-02", 27);
  const late = receipt("late", "Creekside Bistro receipt.pdf", "2026-10-20", 48);
  const byName = receipt("capture", "Creekside Bistro.pdf", "", null, "2026-11-02");
  const tooLittle = receipt("blank", "IMG_9999.jpg", "", null, "2026-11-02");
  const debit = { direction:"debit", date:"2026-11-02", description:"SQ * CREEKSIDE BISTRO", amount:48 };
  const next = { ...debit, date:"2026-11-04", amount:27 };
  const credit = { ...debit, direction:"credit" };
  const matches = matchBankReceipts([debit, next, credit], [another, lunch, otherVisit, late, byName, tooLittle]);
  assert.deepEqual(matches.get(debit), [lunch, another, byName]);
  assert.deepEqual(matches.get(next), [otherVisit, byName]);
  assert.equal(matches.has(credit), false);
  assert.deepEqual(matchBankReceipts([debit], []), new Map());
});
