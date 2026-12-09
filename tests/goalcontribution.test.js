import { test } from "node:test";
import assert from "node:assert/strict";
import { matchGoalContribution } from "../src/calc/goalcontribution.js";

test("only suggests a unique transfer into an account linked to the goal", () => {
  const goal = { accountIds: ["dest"], contributionFollowup: { amount: 500, source: "cash", savedOn: "2026-12-08" } };
  const accounts = [
    { id: "source", name: "General savings", link: "asset:cash", type: "savings" },
    { id: "dest", name: "Goal savings", type: "savings" },
    { id: "other", name: "Other savings", type: "savings" }
  ];
  const transfer = { id: "x1", from: accounts[0].name, to: accounts[1].name, date: "2026-12-09", amount: 500 };
  const household = { accounts, savingsGoals: [goal], transfers: [transfer] };
  assert.equal(matchGoalContribution(household, goal, "2026-12-09"), transfer);
  assert.equal(matchGoalContribution(household, goal, "2026-12-08"), null);
  assert.equal(matchGoalContribution({ ...household, transfers: [transfer, { ...transfer, id: "x2" }] }, goal, "2026-12-09"), null);
  assert.equal(matchGoalContribution({ ...household, savingsGoals: [goal, { ...goal }] }, goal, "2026-12-09"), null);
  goal.contributionFollowup.doneOn = "2026-12-09";
  assert.equal(matchGoalContribution(household, goal, "2026-12-09"), null);
});
