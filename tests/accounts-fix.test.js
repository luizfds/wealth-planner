import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold } from "../src/calc/demo.js";
import { recalcComputedItems, totalNetWorthValue } from "../src/calc/engine.js";
import { assetAllocationValues, allocationBuckets, setAssetPersonFilter, assetPersonScopeNote, todaysMixHtml } from "../src/components/assets.js";
import { netWorthPageHtml } from "../src/components/networth.js";
import { netWorthList } from "../src/calc/networthlist.js";
import { benchmarkCardHtml, targetMixCardHtml, distributionsAheadCardHtml } from "../src/components/investreturn.js";

// The demo household (Alex & Sam) at 2026-12-12.
var TODAY = "2026-12-12";
function withDemo(fn){
  var keep = state;
  try {
    setState(migrateState(demoHousehold(TODAY)));
    recalcComputedItems();
    fn();
  } finally { setState(keep); }
}
// setAssetPersonFilter redraws, so the renderers need a document that answers "no such
// element" — every one of them returns early on a missing container.
if(typeof globalThis.document === "undefined") globalThis.document = { getElementById: function(){ return null; } };

test("AC-1: the Allocation fold is whole-household whatever the person filter says", function(){
  withDemo(function(){
    var whole = assetAllocationValues();
    assert.equal(whole.Cash, 87278.45);
    assert.equal(whole.Shares, 44958.3);
    assert.equal(whole.Super, 298955.96);
    assert.equal(whole.Property, 194000);
    assert.equal(whole.Offset, 26840);
    setAssetPersonFilter("Alex");
    try {
      // Before the fix this read Liquid $26,840 (offset only) and Illiquid $374,314 — one
      // person's cash/shares/super against the whole household's property and offset.
      assert.deepEqual(assetAllocationValues(), whole);
      assert.deepEqual(allocationBuckets().map(function(b){ return b.key; }), ["Super", "Shares", "Cash", "Property", "Other"]);
      assert.equal(allocationBuckets().find(function(b){ return b.key === "Shares"; }).records.length, 2, "both holdings, not Alex's none");
      assert.match(assetPersonScopeNote("accounts"), /Showing Alex on Investments/);
      assert.match(assetPersonScopeNote(), /Showing Alex on the list above/);
    } finally { setAssetPersonFilter(""); }
    assert.equal(assetPersonScopeNote(), "");
  });
});

test("AC-1: the whole-household cards say so when a filter is on, and stay quiet when it isn't", function(){
  withDemo(function(){
    assert.equal(benchmarkCardHtml(TODAY).indexOf("whole household"), -1);
    assert.equal(targetMixCardHtml().indexOf("whole household"), -1);
    assert.equal(distributionsAheadCardHtml(TODAY).indexOf("whole household"), -1);
    var note = "Showing Alex on the list above — this card is the whole household.";
    assert.ok(benchmarkCardHtml(TODAY, note).indexOf("whole household") !== -1);
    assert.ok(targetMixCardHtml(note).indexOf("whole household") !== -1);
    assert.ok(distributionsAheadCardHtml(TODAY, note).indexOf("whole household") !== -1);
  });
});

test("AC-2: the hero bar says Property is before loans, and the mix says after loans", function(){
  withDemo(function(){
    var html = netWorthPageHtml();
    assert.match(html, /What you own before loans/);
    assert.match(html, /Property \(before loans\)/);
    assert.match(html, /Property \$646,000 before loans/);
    var mix = todaysMixHtml(allocationBuckets(), TODAY);
    assert.match(mix, /What you own today, after loans/);
    assert.match(mix, /Property.*\$220,840/s);
  });
});

test("IN-5: a purchase with no deposit yet is not a $0 row in the Accounts list", function(){
  var st = { assets: [{ id: "dep1", what: "Deposit held — 1 Example St", category: "Other", amount: 60000, depositFor: "b1" }],
    purchases: [{ id: "b1", what: "1 Example St", depositAssetId: "dep1", settlementDate: "2026-12-20" }, { id: "b2", what: "2 Sample Rd" }], properties: [] };
  var l = netWorthList(st);
  var prop = l.groups.find(function(g){ return g.key === "property"; });
  assert.deepEqual(prop.rows.map(function(r){ return [r.name, r.value]; }), [["1 Example St", 60000]]);
  assert.equal(l.total, 60000);
  withDemo(function(){
    var demo = netWorthList(state, function(a, v){ return v; }, {});
    assert.equal(demo.groups.find(function(g){ return g.key === "property"; }).rows.length, 1);
    // No pinned total: the demo's Family car value is a declining balance on the real wall
    // clock (engine.js uses Date.now()), so the absolute drifts ~$1 a day. The invariant is
    // that dropping the $0 row changes no total.
    assert.equal(demo.total, totalNetWorthValue(), "dropping the $0 row changes no total");
  });
});

test("Accounts leaves net worth incomplete and shows USD holdings in their own currency until a rate is set", function(){
  withDemo(function(){
    assert.doesNotMatch(netWorthPageHtml(), /Exchange rate needed/);
    state.assets.push({ id:"example-us-fund", what:"Example US Fund", category:"Shares", symbol:"EXA", market:"US",
      quantity:10, price:500, amount:5000 });
    const incomplete = netWorthPageHtml();
    assert.match(incomplete, /Net worth<\/h2><b>Incomplete/);
    assert.match(incomplete, /Exchange rate needed[\s\S]*Example US Fund · [\s\S]*5,000/);
    assert.match(incomplete, /Set the rate in Shares/);
    assert.doesNotMatch(incomplete, /What you own before loans/);
    state.fx = { usdAud:1.52, usdAudUpdated:TODAY };
    assert.doesNotMatch(netWorthPageHtml(), /Exchange rate needed|<b>Incomplete/);
  });
});
