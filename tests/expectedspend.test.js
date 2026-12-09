import test from "node:test";
import assert from "node:assert/strict";
import { estimateFromUsage, usageBasisText } from "../src/calc/expectedspend.js";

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

test("remembered prices explain a changed rate, and a one-period estimate expires", () => {
  const line = { freq:"Weekly", pipCost:{ kind:"visit", amount:18 },
    usageBasis:{ freq:"Weekly", kind:"visit", price:15, quantity:2 },
    usageOnce:{ freq:"Weekly", kind:"visit", price:15, quantity:0, month:"2026-12" } };
  assert.match(usageBasisText(line, "2026-12"), /2 × \$15.00 per visit = \$30.00/);
  assert.match(usageBasisText(line, "2026-12"), /Current price is \$18.00 per visit/);
  assert.match(usageBasisText(line, "2026-12"), /for one period this month/);
  assert.doesNotMatch(usageBasisText(line, "2027-01"), /one period/);
});
