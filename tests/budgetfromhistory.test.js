import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { proposeBudget, applyBudgetProposals } from "../src/calc/budgetfromhistory.js";
import { budgetFromHistoryHtml } from "../src/components/budgethistory.js";

// v3.115.0: a budget from what was spent. Invented merchants and amounts.
function tx(){
  const out = []; let n = 0;
  for (const m of ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09"]) {
    out.push({ id: "t" + (++n), date: m + "-06", what: "STREAMBOX 4029", amount: 18.99, account: "Card" });
    out.push({ id: "t" + (++n), date: m + "-10", what: "SQ *FERN CAFE 0099", amount: 20 + n, account: "Card", category: "Eating out" });
    out.push({ id: "t" + (++n), date: m + "-21", what: "HARBOUR NOODLES 77", amount: 18 + (n * 7) % 23, account: "Card", category: "Eating out" });
    out.push({ id: "t" + (++n), date: m + "-14", what: "WOOLWORTHS 1234", amount: 150 + n, account: "Everyday" });
    out.push({ id: "t" + (++n), date: m + "-15", what: "ACME HARDWARE 55", amount: 40 + n * 3, account: "Everyday" });
  }
  out.push({ id: "t99", date: "2026-07-02", what: "ODD THING 1", amount: 12, account: "Card" });
  out.push({ id: "t100", date: "2026-07-03", what: "Already planned", amount: 60, linkedExpenseId: "power" });
  return out;
}
const lines = [{ id: "power", what: "Power", category: "Utilities" }];

test("steady payees get their own line; everyday spending one per category; the rest left out", () => {
  const r = proposeBudget(tx(), lines, "2026-10-01");
  assert.equal(r.ready, true);
  const by = Object.fromEntries(r.proposals.map(p => [p.what, p]));
  assert.equal(by["Streambox"].kind, "steady");
  assert.deepEqual([by["Streambox"].amount, by["Streambox"].freq], [18.99, "Monthly"]);
  assert.equal(by["Eating out"].kind, "category", "two cafés become one Eating out line");
  assert.equal(by["Eating out"].count, 10);
  assert.equal(by["Groceries"].classification, "Needs", "a known supermarket, filed by its category");
  assert.equal(by["Acme Hardware"].kind, "merchant", "uncategorised but adds up");
  assert.ok(!by["Odd Thing"], "a small one-off");
  assert.equal(r.leftover.count, 1);
  assert.ok(!r.proposals.some(p => p.txIds.includes("t100")), "spending already on a line is left alone");
});

test("not before three months, and a category already budgeted is skipped", () => {
  assert.equal(proposeBudget(tx().filter(t => t.date >= "2026-08"), lines, "2026-10-01").ready, false);
  const r = proposeBudget(tx(), lines.concat([{ id: "eat", what: "Dining", category: "Eating out" }]), "2026-10-01");
  assert.ok(!r.proposals.some(p => p.what === "Eating out"));
});

test("applying adds the lines and links their transactions", () => {
  const st = { shared: [], transactions: tx() };
  const r = proposeBudget(st.transactions, [], "2026-10-01");
  const made = applyBudgetProposals(st, r.proposals, (() => { let i = 0; return () => "L" + (++i); })());
  assert.equal(st.shared.length, made.length);
  const sb = made.find(l => l.what === "Streambox");
  assert.equal(st.transactions.filter(t => t.linkedExpenseId === sb.id).length, 5);
  assert.match(budgetFromHistoryHtml(r), /Add \d+ lines/);
  assert.match(budgetFromHistoryHtml({ ready: false, proposals: [] }), /section-empty/);
});

test("sparse purchases stay review-only even with unrelated banking history", () => {
  const purchases = [{ id: "s1", date: "2026-08-12", what: "Example workshop", amount: 240 },
    { id: "s2", date: "2026-09-12", what: "Example workshop", amount: 120 }];
  const r = proposeBudget(tx().concat(purchases), lines, "2026-10-01");
  assert.ok(!r.proposals.some(p => p.txIds.includes("s1")));
  const review = r.reviews.find(p => p.key.includes("workshop"));
  assert.deepEqual([review.total, review.count, review.last], [360, 2, "2026-09-12"]);
  const html = budgetFromHistoryHtml(proposeBudget(purchases, [], "2026-10-01"));
  assert.match(html, /Review purchases \(1\)/);
  assert.doesNotMatch(html, /data-bh-apply|a year/);
});

test("variable estimates use their own observed months and leave out the current partial month", () => {
  const purchases = [
    ["2026-04-03", 60], ["2026-06-07", 90], ["2026-09-20", 120], ["2026-10-01", 1000]
  ].map(([date, amount], i) => ({ id: "p" + i, date, amount, what: "Example pottery" }));
  const r = proposeBudget(tx().concat(purchases), lines, "2026-10-03");
  const p = r.proposals.find(p => p.txIds.includes("p0"));
  assert.deepEqual([p.amount, p.months, p.txIds], [90, 3, ["p0", "p1", "p2"]]);
});

test("widely separated purchases stay review-only", () => {
  const txs = [["02",40],["06",60],["11",80]].map(([month, amount]) =>
    ({date:"2026-" + month + "-12", what:"Example studio", amount}));
  const result = proposeBudget(txs, [], "2026-12-09");
  assert.deepEqual(result.proposals, []);
  assert.equal(result.reviews[0].total, 180);
  assert.match(result.reviews[0].reason, /3 of 10 months/);
});

test("only a full reconciled month on the purchasing account can add a quiet month", async () => {
  const { proposeHouseholdBudget } = await import("../src/calc/budgetfromhistory.js");
  const statement = { opening:{date:"2026-08-01",balance:500}, date:"2026-08-31",balance:500 };
  const st = { shared:[], accounts:[{id:"a",name:"Saver",type:"savings"}], transactions:
    ["06","07","09"].map((month,i) => ({date:"2026-" + month + "-10",what:"Example lessons",account:"Saver",amount:60+i*20})),
    monthReviews:{"2026-08":{bankStatements:{a:statement}}} };
  const estimate = () => proposeHouseholdBudget(st, "", "2026-10-15").proposals[0];
  assert.equal(estimate().amount, 60);
  statement.balance = 600;
  assert.equal(estimate().amount, 80);
  statement.balance = 500;
  statement.opening.date = "2026-08-02";
  assert.equal(estimate().amount, 80);
});
