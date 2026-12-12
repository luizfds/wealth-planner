import "./_env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { state, setState, migrateState } from "../src/state.js";
import { demoHousehold } from "../src/calc/demo.js";
import { recalcComputedItems } from "../src/calc/engine.js";
import { recordAssetSale, parseAssetsImportCsv } from "../src/components/assets.js";
import { saleCapitalGain } from "../src/calc/tax.js";
import { classOf, mixGaps, ASX_INTERNATIONAL_SYMBOLS } from "../src/calc/investreturn.js";
import { rowImportPanelHtml } from "../src/components/rowimport.js";

// The demo household (Alex & Sam) at 2026-12-12: VAS holds 260 units in lots
// 120 @ $96, 80 @ $97.59, 60 @ $100.62 (brokerage $9.50 each) but avgCost null.
var TODAY = "2026-12-12";
function withDemo(fn){
  var keep = state;
  try {
    setState(migrateState(demoHousehold(TODAY)));
    recalcComputedItems();
    fn();
  } finally { setState(keep); }
}
function vasIdx(){ return state.assets.findIndex(function(a){ return a.symbol === "VAS"; }); }

test("IN-1: a sale with only an acquired date uses FIFO from the lots, not a $0 cost base", function(){
  withDemo(function(){
    var out = recordAssetSale(vasIdx(), { units: 60, proceeds: 7000, date: TODAY, acquired: "2025-07-31", costBase: "" });
    assert.equal(out.error, undefined);
    // 60 x $96 + half the $9.50 lot brokerage, exactly as the no-manual-fields sale.
    assert.equal(out.sale.costBase, 5764.75);
    assert.equal(saleCapitalGain(out.sale).assessable, 617.63);
    assert.equal(out.sale.parcels.length, 1);
  });
});

test("IN-1: the no-manual-fields sale is unchanged, and a typed cost base still wins", function(){
  withDemo(function(){
    var fifo = recordAssetSale(vasIdx(), { units: 60, proceeds: 7000, date: TODAY, acquired: "", costBase: "" });
    assert.equal(fifo.sale.costBase, 5764.75);
    assert.equal(saleCapitalGain(fifo.sale).assessable, 617.63);
  });
  withDemo(function(){
    var manual = recordAssetSale(vasIdx(), { units: 60, proceeds: 7000, date: TODAY, acquired: "", costBase: "6000" });
    assert.equal(manual.sale.costBase, 6000);
    assert.equal(saleCapitalGain(manual.sale).raw, 1000);
  });
});

test("IN-1: a holding with no lots and no avg cost refuses the sale instead of recording $0", function(){
  withDemo(function(){
    state.assets.push({ what: "Converted", category: "Shares", symbol: "CNV", quantity: 1, price: 500, amount: 500, avgCost: null, lots: [], market: "ASX" });
    var out = recordAssetSale(state.assets.length - 1, { units: 1, proceeds: 600, date: TODAY, acquired: "", costBase: "" });
    assert.match(out.error, /average cost|purchase lots/);
    assert.equal(state.assets[state.assets.length - 1].quantity, 1, "nothing was sold");
    assert.equal((state.assets[state.assets.length - 1].sales || []).length, 0, "no sale recorded");
  });
});

test("IN-1: lots that don't cover the sale fall back to an avg cost that exists", function(){
  withDemo(function(){
    var vas = state.assets[vasIdx()];
    vas.lots = [{ id: "l1", date: "2025-07-31", units: 10, price: 96, brokerage: 0, soldUnits: 0 }];
    vas.avgCost = 100;
    var out = recordAssetSale(vasIdx(), { units: 60, proceeds: 7000, date: TODAY, acquired: "2025-07-31", costBase: "" });
    assert.equal(out.error, undefined);
    assert.equal(out.sale.costBase, 6000);
  });
});

test("IN-3: ASX-listed international ETFs count as international in the target mix", function(){
  assert.equal(classOf({ category: "Shares", market: "ASX", symbol: "IVV" }), "International shares");
  assert.equal(classOf({ category: "Shares", market: "ASX", symbol: "VGS" }), "International shares");
  assert.equal(classOf({ category: "Shares", market: "ASX", symbol: "VAS" }), "Australian shares");
  assert.equal(classOf({ category: "Shares", market: "ASX", symbol: "CBA" }), "Australian shares");
  assert.equal(classOf({ category: "Shares", market: "US", symbol: "VOO" }), "International shares");
  // A holding's own Kind still wins over the list.
  assert.equal(classOf({ category: "Shares", market: "ASX", symbol: "IVV", assetClass: "Australian shares" }), "Australian shares");
  assert.ok(ASX_INTERNATIONAL_SYMBOLS.indexOf("IVV") !== -1);
});

test("IN-3: the demo mix splits VAS and IVV instead of putting both in Australian shares", function(){
  withDemo(function(){
    var mix = mixGaps(state.assets, { "Australian shares": 70, "International shares": 20, "Cash": 10 });
    var by = {};
    mix.rows.forEach(function(r){ by[r.cls] = r; });
    assert.equal(by["Australian shares"].value, 27905.8);
    assert.equal(by["International shares"].value, 17052.5);
    // No pinned gap: the mix total includes the Family car, whose declining-balance value
    // uses the real wall clock (engine.js uses Date.now()), so the absolute drifts. The gap
    // is the target share of the live total less the class value.
    assert.equal(by["International shares"].gap, Math.round((0.20 * mix.total - by["International shares"].value) * 100) / 100);
  });
});

var H = "What,Category,Amount,Symbol,Market,Quantity,Avg cost,Price,Person,Purchase price,Purchase date,Depreciation %/yr\n";

test("IN-4: a negative Cash amount is rejected on import, not accepted", function(){
  var r = parseAssetsImportCsv(H + "Savings,Cash,-500,,,,,,,,,,\n");
  assert.equal(r.valid.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].reason, /can't be negative/);
  var ok = parseAssetsImportCsv(H + "Savings,Cash,500,,,,,,,,,,\n");
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.valid[0].amount, 500);
});

test("IN-7: an unrecognised market, avg cost or price is an error, not a silent default", function(){
  var m = parseAssetsImportCsv(H + "Foo,Shares,,FOO,XXX,10,100,105,,,,,\n");
  assert.equal(m.valid.length, 0);
  assert.match(m.errors[0].reason, /Market "XXX"/);
  var n = parseAssetsImportCsv(H + "Foo,Shares,,FOO,NASDAQ,10,100,105,,,,,\n");
  assert.match(n.errors[0].reason, /Market "NASDAQ"/);
  var a = parseAssetsImportCsv(H + "Foo,Shares,,FOO,ASX,10,abc,105,,,,,\n");
  assert.equal(a.valid.length, 0);
  assert.match(a.errors[0].reason, /abc/);
  var p = parseAssetsImportCsv(H + "Foo,Shares,,FOO,ASX,10,100,xyz,,,,,\n");
  assert.equal(p.valid.length, 0);
  assert.match(p.errors[0].reason, /xyz/);
  var q = parseAssetsImportCsv(H + "Foo,Shares,,FOO,ASX,-10,100,105,,,,,\n");
  assert.match(q.errors[0].reason, /can't be negative/);
});

test("IN-7: a blank price or depreciation still defaults, but the review says so", function(){
  var p = parseAssetsImportCsv(H + "Foo,Shares,,FOO,ASX,10,100,,,,,,\n");
  assert.equal(p.valid.length, 1);
  assert.equal(p.valid[0].price, 0);
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0].reason, /Price left blank/);
  var v = parseAssetsImportCsv(H + "Car,Vehicle,,,,,,,,10000,2020-01-01,\n");
  assert.equal(v.valid.length, 1);
  assert.equal(v.valid[0].depreciationRate, 15);
  assert.equal(v.warnings.length, 1);
  assert.match(v.warnings[0].reason, /Depreciation left blank/);
  var bad = parseAssetsImportCsv(H + "Car,Vehicle,,,,,,,,10000,2020-01-01,abc\n");
  assert.equal(bad.valid.length, 0);
  assert.match(bad.errors[0].reason, /abc/);
  var panel = rowImportPanelHtml("assets", { status: "review", name: "f.csv", parsed: v, includeDups: false });
  assert.match(panel, /Defaults applied/);
  assert.match(panel, /Depreciation left blank/);
});
