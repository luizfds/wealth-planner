import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { costCheckIn, saveCostAnswer } from "../src/calc/costcheckin.js";
import { lineKind } from "../src/calc/bills.js";
import { trimReport } from "../src/calc/trim.js";

test("Pip asks one question and remembers Later for a week", () => {
  const lines = [{ id: "a" }, { id: "b" }, { id: "ended", endDate: "2026-10-31" }];
  const reviews = [{ id: "ended" }, { id: "a" }, { id: "b" }];
  assert.equal(costCheckIn(lines, reviews, "2026-12-09").id, "a");
  saveCostAnswer(lines[0], { kind: "later" }, "2026-12-09");
  assert.equal(costCheckIn(lines, reviews, "2026-12-15").id, "b");
  assert.equal(costCheckIn(lines, reviews, "2026-12-16").id, "a");
});

test("an answer changes how Pip treats a cost and can be corrected or forgotten", () => {
  const line = { id: "drop-in", amount: 20, freq: "Weekly" };
  const transactions = ["2026-08-11", "2026-09-19", "2026-10-24"].map(date =>
    ({ date, amount: 10, linkedExpenseId: line.id }));
  const today = "2026-12-09";
  const report = () => trimReport({ state: { shared: [line], transactions }, today });
  assert.equal(report().checkIns[0].id, line.id);
  assert.equal(saveCostAnswer(line, { kind: "visit", amount: "-5" }, today), null);
  const undo = saveCostAnswer(line, { kind: "visit", amount: "12.25" }, today);
  assert.equal(lineKind(line, transactions), "spending");
  assert.equal(line.amount, 20);
  assert.equal(line.pipCost.amount, 12.25);
  line.billKind = "bill";
  assert.equal(lineKind(line, transactions), "bill");
  delete line.billKind;
  assert.equal(report().checkIns.length, 0);
  assert.equal(costCheckIn([line, { id: "next" }], [{ id: "next" }], today), null);
  saveCostAnswer(line, { kind: "regular" }, today);
  assert.equal(lineKind(line, transactions), "bill");
  saveCostAnswer(line, { kind: "reset" }, today);
  assert.equal(line.pipCost, undefined);
  undo();
  assert.equal(report().checkIns[0].id, line.id);
});
