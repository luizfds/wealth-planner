import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { diffForLog, entriesFor, pruneActivity, undoEntry, whoText, MAX_CHARS, MAX_ENTRIES } from "../src/calc/activity.js";

// Invented household, before and after a few edits.
function household(){
  return {
    shared: [{ id: "l1", what: "Groceries", amount: 600, freq: "Monthly" }, { id: "l2", what: "Fern Cafe", amount: 80, freq: "Monthly" }],
    transactions: [{ id: "t1", date: "2026-10-03", amount: 84.5, what: "Fern Grocer" }],
    income: [{ id: "i1", what: "Salary", amount: 90000, person: "Alex", syntheticNetFor: null }, { id: "i2", what: "Alex net", amount: 6000, syntheticNetFor: "i1" }],
    tax: { settings: { Alex: { wfhHours: { 2026: 200 } } } },
    projection: { horizonYears: 20 },
    activeScenario: "Renting", savedAt: "x", activity: []
  };
}
var by = { by: "Alex", device: "devA", at: "2026-10-30T09:00:00.000Z", idFactory: (function(){ var n = 0; return function(){ return "e" + (++n); }; })() };

test("a field edit, an addition and a removal are each one entry, with what changed", function(){
  var a = household(), b = household();
  b.shared[0].amount = 650;
  b.transactions.push({ id: "t2", date: "2026-10-04", amount: 12, what: "Fern Cafe" });
  b.shared.splice(1, 1);
  b.projection.horizonYears = 25;
  b.activeScenario = "Buy a house"; b.savedAt = "y"; // how this device shows things: not logged
  b.income[1].amount = 6100;                        // a computed row: not logged
  var e = entriesFor(diffForLog(a, b), by);
  var whats = e.map(function(x){ return x.what; }).sort();
  assert.deepEqual(whats, ["Added Fern Cafe", "Groceries: amount 600 → 650", "Removed Fern Cafe", "horizon years: 20 → 25"].sort());
  assert.ok(e.every(function(x){ return x.by === "Alex" && x.device === "devA" && x.undo; }));
  assert.equal(e.find(function(x){ return /Groceries/.test(x.what); }).section, "Budget");
});

test("a burst — an import of many rows — is one entry, not one per row", function(){
  var a = household(), b = household();
  for(var i = 0; i < 30; i++) b.transactions.push({ id: "n" + i, date: "2026-10-05", amount: i + 1, what: "Row " + i });
  var e = entriesFor(diffForLog(a, b), by);
  assert.equal(e.length, 1);
  assert.equal(e[0].what, "Added 30 rows");
  assert.equal(e[0].section, "Spending");
});

test("each kind of entry can be undone, and says so when it no longer can", function(){
  var a = household(), b = household();
  b.shared[0].amount = 650;
  b.transactions.push({ id: "t2", date: "2026-10-04", amount: 12, what: "Fern Cafe" });
  b.shared.splice(1, 1);
  b.projection.horizonYears = 25;
  var e = entriesFor(diffForLog(a, b), by);
  var live = JSON.parse(JSON.stringify(b));
  e.forEach(function(x){ assert.ok(undoEntry(live, x), x.what); });
  assert.equal(live.shared.find(function(l){ return l.id === "l1"; }).amount, 600);
  assert.ok(live.shared.some(function(l){ return l.id === "l2"; }), "the removed line is back");
  assert.ok(!live.transactions.some(function(t){ return t.id === "t2"; }), "the added transaction is gone");
  assert.equal(live.projection.horizonYears, 20);
  // Already undone: the restore can't happen twice, the removal finds nothing.
  assert.equal(undoEntry(live, e.find(function(x){ return /^Added/.test(x.what); })), false);
});

test("the log keeps 90 days, newest first, and stays under its size cap", function(){
  var list = [];
  for(var i = 0; i < 1000; i++) list.push({ id: "x" + i, at: new Date(Date.UTC(2026, 9, 30) - i * 3600000).toISOString(), what: "Edit " + i + " " + "x".repeat(200), section: "Budget" });
  list.push({ id: "old", at: "2026-01-01T00:00:00.000Z", what: "Long ago" });
  var kept = pruneActivity(list, "2026-10-30");
  assert.ok(kept.length <= MAX_ENTRIES);
  assert.ok(JSON.stringify(kept).length <= MAX_CHARS);
  assert.ok(!kept.some(function(e){ return e.id === "old"; }));
  assert.ok(kept[0].at > kept[kept.length - 1].at);
});

test("names: the person, else this device or another", function(){
  assert.equal(whoText({ by: "Sam", device: "devB" }, "devA"), "Sam");
  assert.equal(whoText({ by: "", device: "devA" }, "devA"), "This device");
  assert.equal(whoText({ by: "", device: "devB" }, "devA"), "Another device");
});

test("an edit on device A reaches device B with A's name, merged with B's own", async function(){
  var { mergeStates } = await import("../src/calc/syncmerge.js");
  var base = household();
  var A = household(); A.shared[0].amount = 650;
  A.activity = entriesFor(diffForLog(base, A), { by: "Alex", device: "devA", at: "2026-10-30T09:00:00.000Z", idFactory: function(){ return "fromA"; } });
  A.savedByName = "Alex";
  var B = household(); B.projection.horizonYears = 30;
  B.activity = entriesFor(diffForLog(base, B), { by: "Sam", device: "devB", at: "2026-10-30T09:05:00.000Z", idFactory: function(){ return "fromB"; } });
  var r = mergeStates(base, B, A);
  assert.equal(r.conflicts.length, 0);
  var log = pruneActivity(r.merged.activity, "2026-10-30");
  assert.deepEqual(log.map(function(e){ return e.by + ": " + e.what; }), ["Sam: horizon years: 20 → 30", "Alex: Groceries: amount 600 → 650"]);
  assert.equal(r.merged.shared[0].amount, 650);
});

test("a background save (a price refresh) is never credited to whoever touches the page next", async function(){
  const S = await import("../src/state.js");
  const log = await import("../src/lib/activity.js");
  const keep = S.state;
  // Logging saves, and a save shows its status in the header: just enough of a document for that.
  const stubbed = typeof globalThis.document === "undefined";
  if(stubbed) globalThis.document = { getElementById: function(){ return { className: "", textContent: "" }; } };
  try {
    var s = S.defaultState();
    s.assets = [{ id: "h1", category: "Shares", what: "Example ETF", symbol: "EXA", units: 10, price: 100, amount: 1000 }];
    S.setState(s);
    log.rebaselineActivity();
    // The morning's prices land and save in the background…
    S.state.assets[0].price = 110; S.state.assets[0].amount = 1100;
    log.afterSaved({ background: true });
    // …and a second later someone opens a menu. Nothing they did changed a price.
    log.noteTouch();
    assert.equal(log.noteChanges(), 0, "the refresh was logged as the person's edit");
    assert.equal((S.state.activity || []).length, 0);
    // An edit they do make is still logged (the quiet spell's timer is what calls noteChanges in the app).
    S.state.assets[0].units = 12;
    log.noteTouch();
    assert.equal(log.noteChanges(), 1);
  } finally { S.setState(keep); if(stubbed) delete globalThis.document; }
});

test("activity logging waits while a tab-save conflict is set, and logs the same edits once it clears", async function(){
  const S = await import("../src/state.js");
  const log = await import("../src/lib/activity.js");
  const { STORAGE_KEY } = await import("../src/constants.js");
  const keep = S.state;
  const stubbed = typeof globalThis.document === "undefined";
  if(stubbed) globalThis.document = { getElementById: function(){ return { className: "", textContent: "" }; } };
  try {
    var s = S.defaultState();
    s.shared = [{ id: "l1", what: "Groceries", amount: 600, freq: "Monthly" }];
    S.setState(s);
    log.rebaselineActivity();
    // An edit, touched just before the save, whose quiet-spell timer is now pending…
    S.state.shared[0].amount = 650;
    log.noteTouch();
    log.afterSaved({ background: false });
    // …and before it runs, another tab saves a newer household: this tab's save is refused
    // and the conflict banner goes up (checkStorageRevision flags it the way the app does).
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({ _tabWrite: { id: "other-1", parent: "" }, shared: [] }));
    assert.equal(S.checkStorageRevision(), false);
    assert.equal(S.hasTabSaveConflict(), true);
    // The timer fires mid-review: nothing is logged, and the state is byte-identical, so the
    // merge guard — which compares the whole state — still sees the review's copy.
    var before = JSON.stringify(S.state);
    assert.equal(log.noteChanges(), 0, "activity was logged during a tab-save conflict");
    assert.equal(JSON.stringify(S.state), before);
    assert.equal((S.state.activity || []).length, 0);
    // The conflict clears (the merge is saved) and the next save's timer runs the same diff:
    // the edit is logged then, not lost.
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(S.defaultState()));
    assert.equal(S.adoptStoredCopy(), true);
    assert.equal(S.hasTabSaveConflict(), false);
    S.setState(s); // back to the edited household (adopt replaced it)
    log.afterSaved({ background: false });
    assert.equal(log.noteChanges(), 1);
    assert.equal(S.state.activity.length, 1);
    assert.match(S.state.activity[0].what, /Groceries/);
  } finally {
    log.afterSaved({ background: true });
    try { globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(S.defaultState())); S.adoptStoredCopy(); } catch(e){}
    try { globalThis.localStorage.removeItem(STORAGE_KEY); } catch(e){}
    S.setState(keep);
    if(stubbed) delete globalThis.document;
  }
});

test("a save nobody touched (startup) doesn't make the next background save count as an edit", async function(){
  const S = await import("../src/state.js");
  const log = await import("../src/lib/activity.js");
  const keep = S.state;
  const stubbed = typeof globalThis.document === "undefined";
  if(stubbed) globalThis.document = { getElementById: function(){ return { className: "", textContent: "" }; } };
  try {
    var s = S.defaultState();
    s.assets = [{ id: "h1", category: "Shares", what: "Example ETF", symbol: "EXA", units: 10, price: 100, amount: 1000 }];
    S.setState(s);
    log.rebaselineActivity();
    log.noteTouch(0); // a page just opened: nobody has touched it yet
    // Startup saves the household — nobody has touched the page — and its quiet-spell timer starts…
    log.afterSaved({ background: false });
    // …then the prices land before it's run, and someone clicks.
    S.state.assets[0].price = 110; S.state.assets[0].amount = 1100;
    log.afterSaved({ background: true });
    log.noteTouch();
    assert.equal(log.noteChanges(), 0, "the refresh was logged as the person's edit");
  } finally { log.afterSaved({ background: true }); S.setState(keep); if(stubbed) delete globalThis.document; }
});
