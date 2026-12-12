import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { pipActionAnswer, pipGoalAnswer } from "../src/calc/pipactions.js";
import { state } from "../src/state.js";
import { withQuickLogSession, submitQuickLog } from "../src/components/expenses-quicklog.js";
import { confirmSingleBillPayment, billPaymentDefaults } from "../src/components/expenses-bills.js";
import { logIncomeReceived, deleteIncomeReceived } from "../src/calc/received.js";
import { answerAutoPay, dueAutoPays } from "../src/calc/autopay.js";
import { needsTargetPct, setNeedsTarget } from "../src/calc/needstarget.js";

// V4 slice 3: an instruction becomes a proposal showing exact figures, or an honest
// decline. Nothing here writes — the write happens on the card's Confirm tap, through
// the sheets' own paths (the second half of this file pins those cores).

const ctx = {
  today: "2026-11-03",
  lines: [
    { id: "g", what: "Groceries", category: "Groceries", account: "Credit Card" },
    { id: "e", what: "Eating out", category: "Eating out", account: "Credit Card" },
    { id: "w", what: "Water", category: "Housing", account: "Everyday Account" },
    { id: "hi", what: "Health insurance", category: "Insurance", account: "Everyday Account" },
    { id: "ci", what: "Car insurance", category: "Insurance", account: "Credit Card" }
  ],
  categories: ["Groceries", "Eating out", "Housing", "Insurance", "Fuel"],
  accounts: [{ name: "Everyday Account" }, { name: "Credit Card" }, { name: "High Interest Savings" }],
  incomeTargets: [
    { key: "net:Alex", label: "Alex — take-home pay", kind: "net" },
    { key: "net:Sam", label: "Sam — take-home pay", kind: "net" },
    { key: "oneoff:Alex", label: "Alex bonus — after tax", kind: "oneoff" },
    { key: "payout:0", label: "VAS — distribution", kind: "payout" }
  ],
  bills: [
    { kind: "bill", id: "w", what: "Water", due: "2026-11-05", amount: 294.66, paidOn: "2026-11-03", account: "Everyday Account" },
    { kind: "autopay", id: "ap1", what: "Savings transfer", due: "2026-11-03", amount: 500, from: "Everyday Account", to: "High Interest Savings" }
  ],
  merchants: [{ name: "Fern Grocer", lineId: "g" }],
  needsTarget: 50
};
const ask = q => pipActionAnswer(q, ctx);

test("a spend instruction proposes amount, line, date and account exactly", () => {
  const a = ask("Log $42.50 groceries");
  assert.equal(a.proposal.kind, "spend");
  assert.equal(a.proposal.amount, 42.5);
  assert.equal(a.proposal.lineId, "g");
  assert.equal(a.proposal.date, "2026-11-03");
  assert.equal(a.proposal.account, "Credit Card");
  assert.deepEqual(a.rows.map(r => r.label), ["Amount", "Budget line", "Category", "Date", "Account"]);
  assert.equal(a.proposal.source.kind, "transactions");
});

test("dinner at a grocer resolves to Eating out and says the merchant usually differs", () => {
  const a = ask("Log $90 dinner at Fern Grocer yesterday");
  assert.equal(a.proposal.lineId, "e");
  assert.equal(a.proposal.note, "Fern Grocer");
  assert.equal(a.proposal.date, "2026-11-02");
  assert.match(a.detail, /usually goes to Groceries/);
});

test("an explicit account and an explicit date win over the defaults", () => {
  const a = ask("Log $30 lunch from Everyday Account on 1 Nov 2026");
  assert.equal(a.proposal.account, "Everyday Account");
  assert.equal(a.proposal.date, "2026-11-01");
  assert.equal(ask("Log $42.50 groceries last Friday").proposal.date, "2026-10-30");
});

test("partial or ambiguous spends decline instead of guessing", () => {
  assert.match(ask("Log groceries").title, /How much/);
  assert.match(ask("Log $42.50").title, /What was it for/);
  assert.match(ask("Log $50 insurance").title, /Which line/);
  assert.match(ask("Log $42.50 groceries on Friday").detail, /won't guess a date/);
  assert.equal(ask("Log $10 and $20 groceries").proposal, undefined);
  for (const q of ["Log groceries", "Log $42.50", "Log $50 insurance"])
    assert.equal(ask(q).proposal, undefined, q);
});

test("income needs a unique target; a payout declines for its franking credit", () => {
  assert.equal(ask("Log $4,000 Alex salary").proposal.target, "net:Alex");
  assert.equal(ask("Log $500 bonus").proposal.target, "oneoff:Alex");
  assert.match(ask("Log $2,000 income").title, /Which income/);
  assert.equal(ask("Log $2,000 income").proposal, undefined);
  const payout = ask("Log $221 VAS distribution");
  assert.equal(payout.proposal, undefined);
  assert.match(payout.title, /franking credit/);
});

test("confirming a bill only proposes a bill that is actually waiting", () => {
  const a = ask("Confirm the water bill");
  assert.equal(a.proposal.kind, "bill");
  assert.equal(a.proposal.amount, 294.66);
  assert.equal(a.proposal.paidOn, "2026-11-03");
  assert.equal(a.proposal.account, "Everyday Account");
  const auto = ask("Confirm the savings transfer");
  assert.equal(auto.proposal.kind, "autopay");
  assert.equal(auto.proposal.amount, 500);
  const missing = ask("Confirm the gas bill");
  assert.equal(missing.proposal, undefined);
  assert.match(missing.title, /can't find that bill/);
  assert.equal(missing.source.kind, "bills");
});

test("the Essentials target proposes from and to, and refuses nonsense", () => {
  const a = ask("Set Essentials to 45%");
  assert.deepEqual([a.proposal.kind, a.proposal.from, a.proposal.to], ["needsTarget", 50, 45]);
  assert.equal(ask("Set Essentials to 150%").proposal, undefined);
  assert.match(ask("Set Essentials to 50%").title, /already 50%/);
  assert.match(ask("Set Essentials").title, /What share/);
});

test("questions are not instructions", () => {
  assert.equal(ask("How much did I spend on groceries?"), null);
  assert.equal(ask("What bills are due soon?"), null);
  assert.equal(ask("/spending groceries"), null);
});

test("a goal question answers from the goal figures, with the way there", () => {
  const a = pipGoalAnswer("How is my house deposit goal going?",
    [{ name: "House deposit", target: 100000, current: 60000, left: 40000, by: "2027-02-03", tracked: true, neededMonthly: 13333.33 }]);
  assert.match(a.title, /\$40,000\.00 to go/);
  assert.equal(a.source.kind, "goals");
  assert.equal(pipGoalAnswer("How much did I spend?", []), null);
  assert.match(pipGoalAnswer("How are my goals going?", []).title, /No goals yet/);
});

// ---- The write cores a Confirm tap runs ----

function resetHousehold(){
  state.shared = [
    { id: "g", what: "Groceries", category: "Groceries", amount: 800, freq: "Monthly", classification: "Needs", account: "Credit Card" },
    { id: "w", what: "Water", category: "Housing", amount: 294.66, freq: "Quarterly", classification: "Needs", account: "Everyday Account" }
  ];
  state.home = {};
  state.accounts = [
    { id: "a1", name: "Credit Card", type: "credit" },
    { id: "a2", name: "Everyday Account", type: "everyday" }
  ];
  state.transactions = [{ id: "t0", date: "2026-11-01", amount: 100, what: "Fern Grocer", linkedExpenseId: "g", account: "Credit Card" }];
  state.incomeLog = [];
  state.transfers = [];
  state.autoPayments = [];
  delete state.needsTarget;
}
const spent = () => state.transactions.reduce((s, t) => s + t.amount, 0);

test("a confirmed spend writes through submitQuickLog and totals move by exactly its amount", () => {
  resetHousehold();
  const before = spent();
  const t = withQuickLogSession("g", () => submitQuickLog(42.5, "", "2026-11-03", "Groceries", false));
  assert.equal(t.linkedExpenseId, "g");
  assert.equal(t.account, "Credit Card");
  assert.equal(spent() - before, 42.5);
  // Undo is the normal delete: the row goes, the total is restored to the cent.
  state.transactions.splice(state.transactions.findIndex(x => x.id === t.id), 1);
  assert.equal(spent(), before);
});

test("a confirmed bill logs through confirmReviewBills, at the sheet's defaults", () => {
  resetHousehold();
  assert.deepEqual(billPaymentDefaults(state.shared[1], "2026-11-05", "2026-11-03"),
    { account: "Everyday Account", paidOn: "2026-11-03" });
  const before = spent();
  const t = confirmSingleBillPayment({ lineId: "w", due: "2026-11-05", amount: 294.66, paidOn: "2026-11-03", account: "Everyday Account" });
  assert.equal(t.linkedExpenseId, "w");
  assert.equal(Math.round((spent() - before) * 100), 29466);
  state.transactions.splice(state.transactions.findIndex(x => x.id === t.id), 1);
  assert.equal(spent(), before);
  assert.equal(confirmSingleBillPayment({ lineId: "gone", due: "2026-11-05", amount: 1, paidOn: "2026-11-03", account: "" }), null);
});

test("confirmed income logs and undoes through the received record", () => {
  resetHousehold();
  const rec = logIncomeReceived({ target: "net:Alex", amount: 4000, date: "2026-11-03", what: "", account: "" });
  assert.equal(state.incomeLog.length, 1);
  assert.equal(state.transactions.length, 1, "income never lands in spending");
  deleteIncomeReceived(rec.id);
  assert.equal(state.incomeLog.length, 0);
});

test("a confirmed auto-pay records the transfer; undo reverses it", () => {
  resetHousehold();
  state.autoPayments = [{ id: "ap1", what: "Savings transfer", from: "Everyday Account", to: "High Interest Savings",
    amount: 500, freq: "Monthly", start: "2026-11-03", asksFrom: "2026-11-01", answers: {} }];
  assert.equal(dueAutoPays(state, "2026-11-03").length, 1);
  const r = answerAutoPay(state, "ap1", "2026-11-03", { paid: true }, prefix => prefix + "-test");
  assert.equal(r.transfer.amount, 500);
  assert.equal(state.transfers.length, 1);
  answerAutoPay(state, "ap1", "2026-11-03", { undo: true });
  assert.equal(state.transfers.length, 0);
  assert.equal(dueAutoPays(state, "2026-11-03").length, 1);
});

test("the Essentials target writes and restores through setNeedsTarget", () => {
  resetHousehold();
  assert.equal(needsTargetPct(state), 50);
  assert.equal(setNeedsTarget(state, 45), true);
  assert.equal(needsTargetPct(state), 45);
  assert.equal(setNeedsTarget(state, 50), true);
  assert.equal(needsTargetPct(state), 50);
  assert.equal(setNeedsTarget(state, 150), false);
});

test("save scenario is a proposal with the person's own name, never an overwrite", () => {
  const ctx = { today: "2026-12-12", lines: [], categories: [], accounts: [], incomeTargets: [],
    bills: [], merchants: [], needsTarget: 50,
    scenarios: ["Renting", "Buy a house"], baseline: "Renting" };
  const r = pipActionAnswer("Save scenario called Buy in February", ctx);
  assert.equal(r.proposal.kind, "scenario");
  assert.equal(r.proposal.name, "Buy in February");
  assert.equal(r.proposal.confirmLabel, "Save scenario");
  assert.equal(r.proposal.status, "pending");
  const taken = pipActionAnswer("Save scenario called buy a house", ctx);
  assert.equal(taken.proposal, undefined);
  assert.match(taken.title, /already a scenario/);
  const unnamed = pipActionAnswer("Save scenario", ctx);
  assert.equal(unnamed.proposal, undefined);
  assert.match(unnamed.title, /called/);
});
