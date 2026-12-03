import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { findReceiptTargets, receiptFilingTargets, receiptHints } from "../src/calc/receiptinbox.js";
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
