import test from "node:test";
import assert from "node:assert/strict";
import { availableEventBudgets, canFileEvent, eventBudgetItems, eventItem, fileProject, itemSpending, projectRemaining, projectSpent } from "../src/calc/projects.js";

test("event budget counts only unpaid amounts against the remaining budget and nets refunds", () => {
  const event = { id:"example", budget:1000, items:[{id:"first",budget:450,paymentDate:"2026-12-21"},{id:"second",budget:150,paymentDate:"2026-12-19"},
    {id:"paid",budget:120}] };
  const tx = [{ project:event.id,eventItemId:"first",amount:220 },{ project:event.id,eventItemId:"first",amount:-10.10 },
    { project:event.id,eventItemId:"paid",amount:129 },{ project:event.id,amount:50 }];
  const total = projectSpent(event,tx);
  const figures = eventBudgetItems(event,tx,total);
  assert.deepEqual(figures.open.map(r=>r.item.id),["second","first"]);
  assert.equal(figures.planned,39010);
  assert.equal(figures.unassigned,5000);
  assert.equal(figures.covered[0].remaining,0);
  assert.equal(Math.round((event.budget - total) * 100) - figures.planned,22100);
});

test("event spending includes bookings made early and subtracts refunds", () => {
  const event = { id: "home", budget: "1000", spent: "100", startDate: "2026-10-01", items: [{ id: "sofa", amount: 450 }] };
  const transactions = [
    { project: "home", eventItemId: "sofa", date: "2026-09-01", amount: 420.31 },
    { project: "home", eventItemId: "sofa", date: "2026-10-05", amount: -20.12 },
    { project: "home", amount: 50 },
    { project: "other", eventItemId: "sofa", amount: 300 }
  ];
  assert.equal(Math.round(projectSpent(event, transactions) * 100), 55019);
  assert.equal(Math.round(projectRemaining(event, transactions) * 100), 44981);
  assert.equal(projectRemaining({ ...event, budget: 500 }, transactions), 0);
  assert.deepEqual(eventItem(event, "sofa"), { id: "sofa", amount: 450 });
  assert.deepEqual([...itemSpending(event, transactions)], [["sofa", 40019]]);
  assert.deepEqual([...itemSpending({ id: "trip" }, [{ trip: "trip", eventItemId: "hire", amount: 35 }])], [["hire", 3500]]);
});

test("filing across event types links the trip budget line and clears stale item assignments", () => {
  const st = { trips: [{ id: "trip", lineId: "holidays" }], projects: [{ id: "home" }] };
  const tx = { amount: 200, tripNo: "trip", linkedExpenseId: "other" };
  assert.equal(fileProject(st, tx, "trip"), true);
  assert.deepEqual(tx, { amount: 200, trip: "trip", linkedExpenseId: "holidays" });
  tx.eventItemId = "booking";
  assert.equal(fileProject(st, tx, "trip"), true);
  assert.equal(tx.eventItemId, "booking");
  assert.equal(fileProject(st, tx, ""), true);
  assert.deepEqual(tx, { amount: 200, tripNo: "trip", linkedExpenseId: "holidays" });
  assert.equal(fileProject(st, tx, "trip"), true);
  assert.equal(fileProject(st, tx, "home"), true);
  assert.deepEqual(tx, { amount: 200, project: "home", linkedExpenseId: null });
});

test("archived, shared and property spending keep their existing links", () => {
  const st = {
    projects: [{ id: "home" }, { id: "archived", archived: true }],
    trips: [{ id: "trip", lineId: "holidays" }],
    eventSharing: [{ id: "trip", purchases: [{ transactionId: "booking" }] }]
  };
  assert.deepEqual(availableEventBudgets(st).map(event => event.id), ["home", "trip"]);
  assert.deepEqual(availableEventBudgets(st, "archived").map(event => event.id), ["home", "archived", "trip"]);
  for(const tx of [{ id: "booking", trip: "trip", amount: 80 }, { refundOf: "booking", trip: "trip", amount: -20 }]){
    const before = { ...tx };
    assert.equal(fileProject(st, tx, ""), false);
    assert.equal(fileProject(st, tx, "home"), false);
    assert.deepEqual(tx, before);
  }
  assert.equal(canFileEvent(st, { project: "archived" }, "archived"), true);
  assert.equal(canFileEvent(st, {}, "archived"), false);
  assert.equal(canFileEvent(st, { forProperty: "house" }, "home"), false);
  assert.equal(canFileEvent(st, {}, "missing"), false);
});
