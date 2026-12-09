import test from "node:test";
import assert from "node:assert/strict";
import { estimateFromUsage } from "../src/calc/expectedspend.js";

test("confirmed visit and pack prices support fractional estimates and planned pauses", () => {
  const line = { amount: 60, pipCost: { kind: "visit", amount: 20 } };
  assert.equal(estimateFromUsage(line, 1), 20);
  assert.equal(estimateFromUsage(line, 0), 0);
  assert.equal(estimateFromUsage(line, -1), null);
  assert.equal(estimateFromUsage({ ...line, irregular: true }, 1), null);
  assert.equal(estimateFromUsage({ ...line, pipCost: { kind: "pack", amount: 85 } }, 0.5), 42.5);
  assert.equal(estimateFromUsage({ ...line, pipCost: { kind: "regular", amount: 20 } }, 1), null);
  assert.equal(line.amount, 60);
});
