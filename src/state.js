import { savedMoneyDecisions } from "./calc/moneydecisions.js";
import { habitSettings } from "./calc/spendinghabits.js";
import { validPaydayPlan } from "./calc/payday.js";
import { validShortfallPlan } from "./calc/cashshortfall.js";
import { validCardStatement, validStatementRepayment } from "./calc/cardstatement.js";
import { validUsageBasis } from "./calc/expectedspend.js";
import { validSavedCashWhatIf } from "./lib/cashwhatifs.js";
import { genId, randomIdSuffix } from "./lib/ids.js";
import { hasSharedActivity, normaliseEventSharing, sharingFor } from "./calc/eventsplits.js";
import { STORAGE_KEY, HOME_CATEGORIES, TRANSFER_FEE_BY_STATE, MORTGAGE_REG_FEE_BY_STATE, OLD_DEFAULT_REG_FEES, INVEST_LEG_TYPES, DEFAULT_CATEGORIES, IP_CATEGORY } from "./constants.js";
import { showToast, showUndoToast } from "./lib/toast.js";
// Scenario migrations live in calc/scenariochanges.js, which takes the state it reads —
// no cycle back into this module (item 272).
import { migrateScenarios } from "./calc/scenariochanges.js";
import { linkAllByName } from "./calc/accountlinks.js";
import { normalisePurchaseInstalments, paymentDate, syncLinkedPurchaseDeposits } from "./calc/purchasepayments.js";
import { normalizeInvoiceReceipts, normalizeReceiptInbox } from "./calc/receipts.js";
import { purchaseInvoiceMatchDetails } from "./calc/purchaseinvoice.js";
import { localDateStr } from "./lib/format.js";

export function defaultPurchaseConfig(price, depositPct, rate, termYears, stateCode, enabled){
  return {
    enabled: !!enabled,
    price: price,
    depositPct: depositPct,
    rate: rate,
    termYears: termYears,
    state: stateCode,
    firstHomeBuyer: false,
    repaymentType: "PI",
    ioRate: rate,
    propertyGrowthRate: null,
    syncRepayment: !!enabled,
    lmiCapitalized: false,
    otherCosts: [
      {what:"Conveyancing / Legal Fees", amount:1800},
      {what:"Building & Pest Inspection", amount:500},
      {what:"Loan Application Fee", amount:600},
      // Item 254: `fee` rows follow the purchase's state and price (calc/property.js purchaseCostAmount); `amount` is
      // what they came to when made, kept for anyone reading the saved figures.
      {what:"Mortgage Registration Fee", fee:"mortgage", amount: MORTGAGE_REG_FEE_BY_STATE[stateCode] != null ? MORTGAGE_REG_FEE_BY_STATE[stateCode] : MORTGAGE_REG_FEE_BY_STATE.Other},
      {what:"Transfer Fee", fee:"transfer", amount: TRANSFER_FEE_BY_STATE[stateCode] != null ? TRANSFER_FEE_BY_STATE[stateCode] : TRANSFER_FEE_BY_STATE.Other}
    ]
  };
}

// A scenario's alternative to defaultPurchaseConfig(): invest instead of buying. Mutually
// exclusive with the purchase leg in the UI (enabling one disables the other) — see
// computeNetWorthSeries() for why that matters for the math, not just the display.
export function defaultInvestConfig(assetType){
  var meta = INVEST_LEG_TYPES.find(function(t){ return t.key === assetType; }) || INVEST_LEG_TYPES[0];
  return {
    enabled: false,
    assetType: meta.key,
    initialAmount: 0,
    // "auto" redirects the scenario's own real monthly cash-flow surplus into this leg's growth
    // rate instead of the generic portfolio rate — see computeNetWorthSeries(). "manual" lets the
    // user pin an exact monthly figure instead, independent of actual cash flow.
    contributionMode: "auto",
    monthlyContribution: 0,
    growthRatePct: meta.defaultGrowthRate
  };
}

export function deepClone(o){ return JSON.parse(JSON.stringify(o)); }
export { genId };

// Fills in a Shares-holding asset's quantity/price/avgCost/market/symbol from whatever it had
// before (a plain dollar amount, most commonly) — used both by migrateState() below for
// legacy/imported data and by app.js's category-switch handler, so an existing Cash/Other/etc.
// asset (a crypto holding tracked under "Other", say) keeps its dollar value intact the moment
// its category is changed to "Shares" live in the UI, not just on the next reload.
export function normalizeShareAsset(a){
  if(a.quantity == null) a.quantity = 1;
  if(a.price == null) a.price = (Number(a.amount) || 0) / (Number(a.quantity) || 1);
  if(a.avgCost === undefined) a.avgCost = null;
  if(a.market == null) a.market = "ASX";
  if(a.symbol == null) a.symbol = "";
  if(a.person == null) a.person = "";
  if(a.priceUpdated == null) a.priceUpdated = "";
  // Dividend fields (v2.84.0). Per-unit yearly rather than a total, so the figure survives buying
  // or selling units — a total would silently become wrong the moment the holding changed size,
  // which is exactly when nobody thinks to revisit it.
  if(a.dividendPerUnit == null) a.dividendPerUnit = 0;
  // 0-100. Australian companies pay tax at 30% before distributing, and a fully franked dividend
  // carries a credit for that. Partially-franked and unfranked are both common (LICs, REITs,
  // foreign-sourced income), so this is a percentage rather than a flag.
  if(a.frankedPct == null) a.frankedPct = 100;
  // Purchase lots (v3.21.0) — see calc/tax.js. Empty = no parcels kept; sales use Avg cost.
  if(!Array.isArray(a.lots)) a.lots = [];
  // v3.38.0: distributions received.
  if(!Array.isArray(a.payouts)) a.payouts = [];
  // Annual tax statements (v3.22.0) — see calc/tax.js personFundStatements().
  if(!Array.isArray(a.taxStatements)) a.taxStatements = [];
  a.amount = Math.round((Number(a.quantity) || 0) * (Number(a.price) || 0) * 100) / 100;
  return a;
}

export function defaultState(){
  return {
    activeScenario: "Current situation",
    scenarios: ["Current situation"],
    baselineScenario: "Current situation",
    income: [],
    ip: [],
    shared: [],
    // Real, dated spend events — deliberately separate from state.shared[]'s amount/freq (the
    // planned budget, unaffected by these). Each optionally links to a state.shared[] item via
    // its id (see migrateState()) so a period's actual spend can be compared against what was
    // budgeted for it; unlinked (linkedExpenseId: null) covers a one-off that has no matching
    // budget line at all. See expenses.js's renderTransactions()/renderActualVsPlannedPanel().
    transactions: [],
    reviewPreferences: {},
    spendingHabits: {},
    moneyDecisions: [],
    receiptInbox: [],
    recurringRules: [], // User-approved local schedules; never auto-post transactions.
    // Money received against an income line, a property's rent or (as payouts) a holding — see
    // calc/received.js (v3.46.0). Kept apart from transactions, which are spending.
    incomeLog: [],
    // Dashboard → Review (v3.54.0): {ym: {statements: {account: amount}, done: date}}.
    monthReviews: {},
    weekRecaps: {},
    // #305: observations put away — {adviceId: the title it had}. One comes back when its title (its figures) changes.
    noticesDismissed: {},
    dismissedBillOccurrences: {},
    cashWhatIfs: [],
    paydayPlan: null,
    shortfallPlan: null,
    offsetPlanning: { accounts: {}, loans: {}, decisions: {} },
    // Budget → Tidy up (calc/tidy.js): {"<merchant>|<lineId>": true} — a merchant someone said belongs on that line.
    tidyOk: {},
    // What the bank-import review screen has been taught: {id, match, linkedExpenseId, category,
    // account, hits}. Written only as a side effect of confirming an import — there is no rule
    // editor, because a rule you have to go and maintain is a rule you stop maintaining.
    importRules: [],
    // Money moved between the household's own accounts (v3.59.0): {id, date, amount, from, to, what}.
    // Never spending, so never in state.transactions — see calc/cashflowlist.js.
    transfers: [],
    // Automatic payments between them, confirmed on the day (v3.196.0) — see calc/autopay.js.
    autoPayments: [],
    // Children or others the household supports (v3.198.0) — what lenders' living-cost floor counts.
    dependants: 0,
    // Expenses → Budget: which group cards are collapsed, by group name. See migrateState.
    budgetGroupsCollapsed: {},
    // Named money sources referenced by the free-text "account" field elsewhere (income, shared
    // expenses, property income/expenses, transactions). {id, name, type: "debit"|"credit",
    // statementStartDay}. type controls what the Accounts card shows/expects: a credit account
    // has a statement cycle (statementStartDay, 1-28) used to group transactions into "the bill"
    // instead of a calendar month — see calc/ledger.js's currentStatementCycle(); a debit account
    // has no due date, since spending there just draws down whatever's in it. Seeded once from
    // existing account strings in migrateState() so nothing already typed in gets orphaned.
    accounts: [],
    // User-managed spending categories (Accounts → Categories). A budget line's own `category`
    // holds the name, not an id — same trade-off as `account` above: renaming retargets every
    // referencing row (renameCategoryEverywhere), which keeps CSV import/export and hand-edited
    // backups readable instead of full of opaque ids.
    categories: DEFAULT_CATEGORIES.slice(),
    // v3.157.0 (item 187): a category's own colour and icon, by name — { [name]: { color, icon } }.
    // Only what the household picked; everything else is worked out from the name (calc/categorylook.js).
    categoryLooks: {},
    // v3.161.0 (item 191): parts the household said it has or hasn't — { property: "on"|"off", shares: … };
    // a part not named here shows once there's one in the data (calc/parts.js).
    parts: {},
    // Which axis the Budget tab groups its cards (and its composition bar) by: "type" is the
    // Needs/Wants/Savings budgeting frame, "category" the where-does-it-go rollup. Persisted
    // rather than session-only because it's a stable way of looking at your own budget, and
    // resetting it on every load of a daily-use app would be its own small annoyance.
    budgetGroupBy: "type",
    // Whether the Dashboard's setup checklist has been dismissed for good. Persisted rather than
    // session-only: it is a daily-use app, and re-offering a checklist the user has already waved
    // away would be its own small annoyance. See lib/setup.js.
    setupDismissed: false,
    // Which twelve months the household thinks of as "a year" — "financial" (Jul-Jun) or
    // "calendar". Defaults to financial: this is an Australian app, a tax return is a
    // financial-year document, and most of what a household here calls "a year of" something
    // (insurance, rates, the private-health rebate) runs Jul-Jun too.
    //
    // Deliberately NOT offering "rolling12" at household level, even though reserveYearWindow
    // supports it per line: a rolling window is a way of budgeting one lumpy line, not a year
    // anyone else recognises, and "what did we spend last year" has to mean something you could
    // put in front of an accountant.
    yearBasis: "financial",
    // #389: the share of regular monthly take-home Needs should be at most — the scenario comparison works out the
    // take-home that would take. 50 is Home's 50/30/20; the household can set its own (1–100).
    needsTarget: 50,
    // #400: the monthly check-in on next year's plan — the month review's "Your plan" and a bell item when a goal is
    // behind. Opt-in: off until the household turns it on.
    planCheckIn: false,
    home: { "Current situation": defaultHomeBlock() },
    purchase: { "Current situation": defaultPurchaseConfig(0, 20, 6.0, 30, "NSW", false) },
    invest: { "Current situation": defaultInvestConfig() },
    assets: [],
    debts: [],
    savedReports: [],
    lifeEvents: [],
    properties: [],
    // A home being bought, until it settles (calc/purchase.js) — then it's one of the properties.
    purchases: [],
    // Scenarios put away, to restore as they were (calc/scenarioarchive.js).
    scenarioArchive: [],
    // A frozen copy of a past projection, graded against real logged net worth over time — see
    // dashboard.js's setProjectionReference()/renderProjectionAccuracyPanel(). null until the
    // user sets one; never auto-captured, since silently freezing on first load would grade
    // against assumptions the user hasn't actually reviewed yet.
    projectionReference: null,
    // Manual, roughly-monthly net-worth snapshots (see dashboard.js's logNetWorthSnapshot()) —
    // deliberately not derived from assets/properties/debts history, since those are logged on
    // whatever cadence the user updates each item, not necessarily together or monthly.
    netWorthLog: [],
    // incomeGrowthRate defaults to the inflation rate: the model has to assume *something* about
    // pay over 20 years, and "keeps pace with prices" is the least wrong default. Assuming 0 —
    // which is what the projection did implicitly until now — quietly has the surplus shrinking
    // every year and turning negative partway through the horizon.
    // realTerms shows the series in today's dollars rather than future ones.
    projection: { horizonYears: 20, investReturnRate: 7, propertyAppreciationRate: 5, inflationRate: 3, rateShockPct: 0, incomeGrowthRate: 3, realTerms: true, investVolatility: 12, propertyVolatility: 6 },
    // Age now, target retirement age, and when super unlocks — see calc/fire.js.
    fire: { planningAges: {}, retireAge: null, preservationAge: 60 },
    // Hospital cover and family threshold settings apply to the household.
    tax: { sgRate: null, settings: {}, privateHospitalCover: false, familyThresholds: false, medicareDependentChildren: 0 },
    // 1 USD in AUD — the only cross-currency conversion this app needs, since MARKET_CURRENCY
    // only ever produces AUD or USD. Set via the Shares page's "Paste prices" box (pasting a
    // USDAUD row alongside your holdings, same GOOGLEFINANCE("CURRENCY:USDAUD") template
    // mechanism already used for share prices — see calc/engine.js's toAudAmount()) or typed in
    // directly. null until set, which every AUD total already treats the same as "no conversion
    // available" (US/Crypto holdings' native amounts pass through unconverted rather than being
    // zeroed out) — this app has never fetched anything itself, and a portfolio with no USD
    // holdings needs no rate at all.
    fx: { usdAud: null, usdAudUpdated: "" },
    // v3.35.0: the index your shares are compared with (Dashboard → Benchmarks), and the prices
    // typed or pasted for it, per ticker: prices[symbol][date] = close on or before that date,
    // prices[symbol].now / .nowDate = the latest.
    benchmark: { symbol: "IOZ", fixedRate: 7, prices: {} },
    // v3.36.0: your own targets — [{id, kind, target, category?, label?}].
    goals: [],
    // Savings goals measured on account balances (v3.65.0, calc/savegoals.js).
    savingsGoals: [],
    // v3.75.0: the Google Sheet share prices are read from on open (calc/pricesheet.js).
    // v3.78.0: trips as date ranges (calc/trips.js).
    projects: [],
    trips: [],
    eventSharing: [],
    // v3.168.0: saved views of Spending (calc/txviews.js) — [{ id, name, filter }].
    txViews: [],
    priceSheet: { url: "", lastRead: "", lastResult: null, backfillFrom: "" },
    // v3.132.0: prices with no setup (calc/autoprices.js).
    autoPrices: { on: true, crypto: true, fx: true, lastRead: "", lastResult: null },
    // Item 249: the RBA cash rate as last read from the site's file (calc/cashrate.js); null until then.
    cashRate: null,
    // v3.178.0 (item 203): a target mix by asset class, as percentages — optional, {} when not set.
    targetMix: {},
    // v3.179.0 (item 205): per repeating payee (merchant key) — { cancelBy, ignored }.
    subscriptionNotes: {},
    // v3.194.0 (item 225): a note per scenario — why it's being looked at.
    scenarioNotes: {},
    // Last time Export or Share produced a full backup — not touched by CSV/template exports
    // (those are partial, one-section-at-a-time, not a way to recover from data loss) or Import.
    // "" until the first one. Powers the backup-reminder notification (lib/notifications.js) —
    // the only way this browser-only, no-backend app's data survives clearing site data or losing
    // the device.
    lastBackupDate: "",
    lastFolderBackup: ""
  };
}

export function defaultHomeBlock(){
  return HOME_CATEGORIES.map(function(what, i){
    var item = { what: what, classification: "Needs", account: "", amount: 0, freq: "Monthly" };
    if(i === 0) item.id = "homeLoanRow";
    return item;
  });
}

// Shared by every ledger array below (income, shared expenses, home costs, property
// income/expenses) — irregular marks a lumpy, unpredictable-timing spend (Extras, property
// maintenance) as a smoothed reserve rather than a bill expected on a fixed schedule; dueMonth
// (1-12) optionally pins which calendar month a less-than-monthly item actually lands in, for the
// 12-month cash flow forecast (calc/cashflow.js) — see resolvedDueMonth() in calc/ledger.js for
// how an unset dueMonth falls back to inferring it from the item's own logged history instead.
function applyTimingDefaults(item){
  // When this row stops, if it ever does. "" means it runs forever, which is the default and the
  // common case — see calc/ledger.js's isActiveOn/isActiveInYear.
  if(item.endDate === undefined) item.endDate = "";
  // When this row begins (v3.32.0), the other end of the same idea: "" means it was always running.
  // A cost that starts next month shouldn't count from today, and a claim's year starts with it.
  if(item.startDate === undefined) item.startDate = "";
  if(item.irregular == null) item.irregular = false;
  if(item.dueMonth === undefined) item.dueMonth = null;
  // Which twelve months an irregular (reserve) line is measured over on the Spending tab —
  // "calendar" (Jan–Dec), "financial" (the Australian Jul–Jun year) or "rolling12" (the twelve
  // months ending today). Only meaningful when irregular is set, but stored unconditionally so
  // ticking that box never has to backfill a field. Defaults to "calendar", which is what every
  // reserve line was measured over before this was a choice — an existing save keeps its numbers.
  // "" means "follow the household default" (state.yearBasis) — see reserveYearWindowFor(). Left
  // blank rather than stamped with a basis so a line created before the household preference
  // existed starts following it, instead of being silently pinned to calendar years forever.
  if(item.reserveYear == null) item.reserveYear = "";
  // Work-related deduction fields (v2.83.0). deductible is the flag; deductiblePct is the
  // work-related share, because the honest answer for a phone bill or a car is rarely 100%.
  // deductiblePerson attributes the claim — only meaningful in a two-income household.
  if(item.deductible == null) item.deductible = false;
  if(item.deductiblePct == null) item.deductiblePct = 100;
  if(item.deductiblePerson == null) item.deductiblePerson = "";
  // When the claim itself starts/stops, as distinct from the expense (endDate). Blank = the whole
  // year. See calc/tax.js's deductionYearFraction() for why these can't just reuse endDate.
  if(item.deductibleFrom == null) item.deductibleFrom = "";
  if(item.deductibleUntil == null) item.deductibleUntil = "";
  // The return label this claim goes on (v3.24.0) — see constants.js DEDUCTION_LABELS. Blank = D5.
  if(item.deductionLabel == null) item.deductionLabel = "";
}

// ---------------- Migrations (v3.203.2, item 235a) ----------------
//
// Every load, backup, sync copy and sample household goes through these, in order: each step brings one
// part of an older (or partial) save up to today's shape. Every step is idempotent — it runs on every load
// and changes nothing the second time; the few true one-offs carry their own flag (ipCategorySeeded,
// propertiesMigratedFromIp…). A new field or a change of shape is a new step at the end, with a test in
// tests/migrations.test.js from the shape before it.
export var MIGRATION_STEPS = [
  { n: 1, name: "income rows: how super is paid, and an id to log money against", run: function(s){
    if(Array.isArray(s.income)){
      s.income.forEach(function(item){
        if(item.superMode == null) item.superMode = item.superIncluded ? "Included" : "On top";
        // An id to log money received against (v3.46.0). The synthetic rows are rebuilt every
        // recalculation and are found by syntheticNetFor/syntheticRentForProperty instead.
        if(!item.id && !item.syntheticNetFor && !item.syntheticRentForProperty && !item.syntheticOneOffFor && !item.syntheticRefundFor && !item.syntheticEndingFor) item.id = genId("inc");
      });
    }
  } },
  { n: 2, name: "scenarios: each has a home block with ids; one is the household (the baseline), first", run: function(s){
    if(!s.home) s.home = {};
    if(!Array.isArray(s.scenarios) || !s.scenarios.length) s.scenarios = Object.keys(s.home);
    if(!s.scenarios.length) s.scenarios = ["Renting"];
    s.scenarios.forEach(function(name){ if(!s.home[name]) s.home[name] = defaultHomeBlock(); });
    s.scenarios.forEach(function(name){ (s.home[name] || []).forEach(applyTimingDefaults); });
    s.scenarios.forEach(function(name){
      var block = s.home[name];
      if(block && block.length && !block.some(function(i){ return i.id === "homeLoanRow"; })) block[0].id = "homeLoanRow";
    });
    // Housing rows need stable ids for the same reason shared expenses do: a transaction links to
    // its budget line by id, and the Budget tab now lists housing alongside everything else, so
    // rent and rates can be logged against and get their own progress bars. Only the loan row
    // carried an id before (it's found by a fixed "homeLoanRow" id, above); the rest were addressed
    // purely by array position, which no transaction can hold onto.
    //
    // Ids are per scenario, deliberately: "Council Rates" under two Buy scenarios
    // are different amounts for different hypothetical houses, so sharing an id would let a
    // transaction logged against one silently count towards the other.
    s.scenarios.forEach(function(name){
      (s.home[name] || []).forEach(function(item){ if(!item.id) item.id = genId("exp"); });
    });
    if(!s.activeScenario || s.scenarios.indexOf(s.activeScenario) === -1) s.activeScenario = s.scenarios[0];
    // One-shot-per-load (not flagged — cheap and idempotent): if there's no baseline yet, or the
    // named baseline no longer exists (e.g. it was renamed before this field existed), designate
    // whichever scenario is currently active as "Current situation" and pin it at index 0 so
    // every renderer that just iterates state.scenarios in order shows it first automatically.
    if(!s.baselineScenario || s.scenarios.indexOf(s.baselineScenario) === -1){
      s.baselineScenario = s.activeScenario;
      var baseIdx = s.scenarios.indexOf(s.baselineScenario);
      if(baseIdx > 0){
        s.scenarios.splice(baseIdx, 1);
        s.scenarios.unshift(s.baselineScenario);
      }
    }
  } },
  { n: 3, name: "each scenario's purchase settings", run: function(s){
    if(!s.purchase) s.purchase = {};
    s.scenarios.forEach(function(name){
      if(!s.purchase[name]) s.purchase[name] = defaultPurchaseConfig(0, 20, 6.0, 30, "NSW", false);
      var pcfg = s.purchase[name];
      if(pcfg.repaymentType == null) pcfg.repaymentType = "PI";
      if(pcfg.ioRate == null) pcfg.ioRate = pcfg.rate;
      if(pcfg.propertyGrowthRate === undefined) pcfg.propertyGrowthRate = null;
      if(pcfg.lmiCapitalized == null) pcfg.lmiCapitalized = false;
    });
  } },
  { n: 4, name: "each scenario's invest settings; never both legs on", run: function(s){
    if(!s.invest) s.invest = {};
    s.scenarios.forEach(function(name){
      if(!s.invest[name]) s.invest[name] = defaultInvestConfig();
      var icfg = s.invest[name];
      if(icfg.assetType == null || !INVEST_LEG_TYPES.some(function(t){ return t.key === icfg.assetType; })) icfg.assetType = INVEST_LEG_TYPES[0].key;
      if(icfg.initialAmount == null) icfg.initialAmount = 0;
      if(icfg.contributionMode !== "manual") icfg.contributionMode = "auto";
      if(icfg.monthlyContribution == null) icfg.monthlyContribution = 0;
      if(icfg.growthRatePct == null) icfg.growthRatePct = defaultInvestConfig(icfg.assetType).growthRatePct;
      // Never carry both legs enabled at once out of a partial/manual edit to a saved backup —
      // see computeNetWorthSeries() for why that would double-count. Invest wins if both are
      // somehow true, matching computeNetWorthSeries()'s own precedence; the UI itself keeps them
      // mutually exclusive so this should only ever bite a hand-edited or very old backup.
      if(icfg.enabled && s.purchase[name]) s.purchase[name].enabled = false;
    });
  } },
  { n: 5, name: "debts, saved reports and life events", run: function(s){
    if(!Array.isArray(s.debts)) s.debts = [];
    // v3.124.0: reports pinned with their settings — { id, name, key, frame: { range, from, to, compare, group } }.
    if(!Array.isArray(s.savedReports)) s.savedReports = [];
    s.savedReports = s.savedReports.filter(function(r){ return r && r.key; });
    // v3.126.0: life events on the projection — { id, kind, what, year, years, amount } (calc/lifeevents.js).
    if(!Array.isArray(s.lifeEvents)) s.lifeEvents = [];
    s.lifeEvents = s.lifeEvents.filter(function(e){ return e && e.kind; });
    s.lifeEvents.forEach(function(e){ if(!e.id) e.id = genId("ev"); });
    s.debts.forEach(function(d){ if(d.balance == null) d.balance = 0; });
  } },
  { n: 6, name: "budget lines and transactions, the tax-year record, collapsed budget groups", run: function(s){
    if(!Array.isArray(s.shared)) s.shared = [];
    // A stable id so a transaction (see below) can still find the right expense after this array
    // is reordered/added to elsewhere — an array index would silently point at the wrong row.
    s.shared.forEach(function(item){ if(!item.id) item.id = genId("exp"); applyTimingDefaults(item); });
    if(!Array.isArray(s.transactions)) s.transactions = [];
    // The tax-year record (v3.26.0) — actuals per financial year, see calc/taxyear.js.
    if(!s.taxYears || typeof s.taxYears !== "object" || Array.isArray(s.taxYears)) s.taxYears = {};
    // Tax-year statement rows carry a stable id (see components/taxyear.js evidenceItems):
    // a checklist tick keyed by row index moves to another document when a row is deleted,
    // so rows saved before ids existed get one here — and any tick or attached receipt
    // stored under the old index key moves to the id key with it.
    Object.keys(s.taxYears).forEach(function(fy){
      var rec = s.taxYears[fy];
      if(!rec || typeof rec !== "object" || !rec.people || typeof rec.people !== "object") return;
      var moveKey = function(store, oldKey, newKey){
        if(!store || typeof store !== "object" || oldKey === newKey) return;
        if(store[oldKey] && !store[newKey]) store[newKey] = store[oldKey];
        delete store[oldKey];
      };
      Object.keys(rec.people).forEach(function(person){
        var p = rec.people[person];
        if(!p || typeof p !== "object") return;
        [["incomeStatements", "is"], ["interest", "int"], ["deductions", "ded"]].forEach(function(pair){
          var rows = p[pair[0]];
          if(!Array.isArray(rows)) return;
          rows.forEach(function(r, i){
            if(!r || typeof r !== "object") return;
            if(!r.id) r.id = genId(pair[1]);
            if(pair[1] === "ded") return;
            var oldKey = person + ":" + pair[1] + ":" + i, newKey = person + ":" + pair[1] + ":" + r.id;
            moveKey(rec.evidence, oldKey, newKey);
            moveKey(rec.evidenceReceipts, oldKey, newKey);
          });
        });
      });
    });
    // Which budget groups on the Expenses tab are collapsed, keyed by group name. Persisted rather
    // than session-only for the same reason a property card's sections are: a structural edit
    // anywhere on the page rebuilds the whole list, which would otherwise reset every group to its
    // default state mid-session.
    if(!s.budgetGroupsCollapsed || typeof s.budgetGroupsCollapsed !== "object" || Array.isArray(s.budgetGroupsCollapsed)){
      s.budgetGroupsCollapsed = {};
    }
  } },
  { n: 7, name: "import rules, transfers, automatic payments, dependants", run: function(s){
    if(!Array.isArray(s.importRules)) s.importRules = [];
    if(!Array.isArray(s.transfers)) s.transfers = [];
    s.transfers = s.transfers.filter(function(x){ return x && x.date && Number(x.amount); });
    s.transfers.forEach(function(x){ if(!x.id) x.id = genId("x"); });
    s.dependants = Math.max(0, Math.floor(Number(s.dependants) || 0));
    if(!Array.isArray(s.autoPayments)) s.autoPayments = [];
    s.autoPayments = s.autoPayments.filter(function(x){ return x && typeof x === "object"; });
    s.autoPayments.forEach(function(x){ if(!x.id) x.id = genId("ap"); if(!x.answers || typeof x.answers !== "object" || Array.isArray(x.answers)) x.answers = {}; });
    // A rule with no match string can never fire and would sit in a backup forever; one with neither
    // a line nor a category fires and files the row nowhere, which reads as the app forgetting.
    s.importRules = s.importRules.filter(function(r){
      return r && typeof r.match === "string" && r.match.trim() && (r.linkedExpenseId || (r.category || "").trim() || r.incomeTarget || r.transferAccount);
    });
  } },
  { n: 8, name: "budget preferences: grouping, rollover, the setup checklist, the household year", run: function(s){
    // Categories are a later addition, so an older save has none: seed the defaults so the feature
    // works on first load rather than presenting an empty manager. An existing (possibly emptied)
    // list is left exactly as the user left it — only a missing key seeds.
    if(s.budgetGroupBy !== "category" && s.budgetGroupBy !== "flex" && s.budgetGroupBy !== "property") s.budgetGroupBy = "type";
    if(!s.rollover || typeof s.rollover !== "object" || Array.isArray(s.rollover)) s.rollover = {};
    // A save from before the setup checklist existed has no preference either way. Left undefined it
    // would be falsy and so behave correctly, but normalising keeps the exported backup honest about
    // what the app stores.
    s.setupDismissed = s.setupDismissed === true;
    // A save from before the household year existed gets the financial year — the app's new default
    // — rather than being pinned to the calendar year its reserve lines happened to use. Those lines
    // keep any basis the user chose explicitly; only ones left on the old implicit default follow
    // the household now (see applyTimingDefaults).
    if(s.yearBasis !== "calendar") s.yearBasis = "financial";
  } },
  { n: 9, name: "categories: the registry, looks, parts; every name a line uses is in it", run: function(s){
    if(!Array.isArray(s.categories)) s.categories = DEFAULT_CATEGORIES.slice();
    s.categories = s.categories.filter(function(name){ return typeof name === "string" && name.trim(); });
    if(!s.categoryLooks || typeof s.categoryLooks !== "object" || Array.isArray(s.categoryLooks)) s.categoryLooks = {};
    if(!s.parts || typeof s.parts !== "object" || Array.isArray(s.parts)) s.parts = {};
    // Every array the Budget tab lists, in the same order expenses.js's budgetLineSources() walks
    // them. Categories started out as a state.shared-only idea, but housing and investment-property
    // costs are budget lines now too — normalising and seeding from state.shared alone left a
    // category typed onto one of those missing from the manager (and its usage count wrong).
    function everyBudgetArray(){
      var arrays = [s.shared];
      Object.keys(s.home || {}).forEach(function(name){ if(Array.isArray(s.home[name])) arrays.push(s.home[name]); });
      (s.properties || []).forEach(function(p){ if(Array.isArray(p.expenses)) arrays.push(p.expenses); });
      return arrays;
    }
    everyBudgetArray().forEach(function(items){
      items.forEach(function(item){ if(typeof item.category !== "string") item.category = ""; });
    });
    // Same idempotent, every-load seeding as accounts below: pick up any category name already on a
    // budget line (a CSV import, a restored backup) that isn't in the registry yet, so nothing a row
    // references is missing from the manager.
    (function seedCategoriesFromUsage(){
      var knownCats = {};
      s.categories.forEach(function(name){ knownCats[name] = true; });
      everyBudgetArray().forEach(function(items){
        items.forEach(function(item){
          var name = (item.category || "").trim();
          if(name && !knownCats[name]){ knownCats[name] = true; s.categories.push(name); }
        });
      });
    })();
  } },
  { n: 10, name: "accounts: the registry, every name a row uses is in it, links", run: function(s){
    if(!Array.isArray(s.accounts)) s.accounts = [];
    s.accounts.forEach(function(a){
      if(!a.id) a.id = genId("acct");
      if(a.statementStartDay == null) a.statementStartDay = 1;
    });
    // One-shot-per-load, idempotent: pick up every distinct account name already typed into an
    // "Account" field before this registry existed, so nothing gets silently orphaned. Only adds
    // names not already present — safe to re-run every load, unlike the one-off migrations below.
    (function seedAccountsFromUsage(){
      var known = {};
      s.accounts.forEach(function(a){ known[a.name] = true; });
      function collect(items){
        (items || []).forEach(function(item){
          var name = (item.account || "").trim();
          if(name && !known[name]){
            known[name] = true;
            s.accounts.push({ id: genId("acct"), name: name, type: "everyday", statementStartDay: 1 });
          }
        });
      }
      collect(s.income);
      collect(s.shared);
      (s.properties || []).forEach(function(p){ collect(p.income); collect(p.expenses); });
    })();
    migrateAccounts(s);
  } },
  { n: 11, name: "ages for the FIRE bridge, the projection reference, the net worth log", run: function(s){
    // Ages for the FIRE bridge (calc/fire.js). null means "not told yet", which the panel reports as
    // a prompt rather than inventing a plausible age — the whole point of the bridge view is that
    // it's specific to when *you* want to stop working.
    if(!s.fire) s.fire = {};
    if(s.fire.currentAge === undefined) s.fire.currentAge = null;
    if(s.fire.retireAge === undefined) s.fire.retireAge = null;
    if(s.fire.preservationAge == null) s.fire.preservationAge = 60;
    if(s.projectionReference === undefined) s.projectionReference = null;
    if(!Array.isArray(s.netWorthLog)) s.netWorthLog = [];
  } },
  { n: 12, name: "assets: shares normalised", run: function(s){
    if(!Array.isArray(s.assets)) s.assets = [];
    s.assets.forEach(function(a){
      if((a.category || "Other") === "Shares") normalizeShareAsset(a);
    });
  } },
  { n: 13, name: "projection settings", run: function(s){
    if(!s.projection) s.projection = { horizonYears: 20, investReturnRate: 7, propertyAppreciationRate: 5, inflationRate: 3, rateShockPct: 0 };
    if(s.projection.inflationRate == null) s.projection.inflationRate = 3;
    if(s.projection.rateShockPct == null) s.projection.rateShockPct = 0;
    // An existing save has been running with an implicit 0% — but 0 was never a considered choice,
    // it was the absence of one, so this seeds the same default a new save gets rather than
    // preserving an assumption nobody made. Called out in the release notes for that reason.
    if(s.projection.incomeGrowthRate == null) s.projection.incomeGrowthRate = s.projection.inflationRate != null ? s.projection.inflationRate : 3;
    if(s.projection.realTerms == null) s.projection.realTerms = true;
    // v3.125.0: how unevenly returns arrive, for the range of outcomes (calc/outcomes.js).
    if(s.projection.investVolatility == null || s.projection.investVolatility === "") s.projection.investVolatility = 12;
    if(s.projection.propertyVolatility == null || s.projection.propertyVolatility === "") s.projection.propertyVolatility = 6;
  } },
  { n: 14, name: "tax settings", run: function(s){
    if(!s.tax) s.tax = { sgRate: null, settings: {} };
    if(!s.tax.settings) s.tax.settings = {};
    if(s.tax.sgRate == null) s.tax.sgRate = null;
    // Default false for both: assuming someone holds private hospital cover would silently zero a
    // real cost, and assuming family thresholds would halve a real one. An unset save gets the
    // conservative reading, and the toggles are right there on the card.
    if(typeof s.tax.privateHospitalCover !== "boolean") s.tax.privateHospitalCover = false;
    // Private health rebate (v3.25.0): annual premiums before the rebate, and the tier the insurer
    // applies (0-3, -1 = none taken up front). 0 premiums = not modelled.
    if(s.tax.phiPremiums == null) s.tax.phiPremiums = 0;
    if(s.tax.phiTierClaimed == null) s.tax.phiTierClaimed = 0;
    if(typeof s.tax.familyThresholds !== "boolean") s.tax.familyThresholds = false;
  } },
  { n: 15, name: "exchange rate, benchmark, goals, notes, logs and price settings", run: function(s){
    if(!s.fx) s.fx = { usdAud: null, usdAudUpdated: "" };
    if(!s.benchmark || typeof s.benchmark !== "object") s.benchmark = { symbol: "IOZ", fixedRate: 7, prices: {} };
    if(!s.benchmark.prices || typeof s.benchmark.prices !== "object") s.benchmark.prices = {};
    if(s.benchmark.fixedRate == null || s.benchmark.fixedRate === "") s.benchmark.fixedRate = 7;
    if(!s.benchmark.symbol) s.benchmark.symbol = "IOZ";
    if(!Array.isArray(s.goals)) s.goals = [];
    // Checks marked "Looks right" (v3.70.0): {checkId: signature}.
    if(!s.checksDismissed || typeof s.checksDismissed !== "object" || Array.isArray(s.checksDismissed)) s.checksDismissed = {};
    if(!Array.isArray(s.savingsGoals)) s.savingsGoals = [];
    if(!Array.isArray(s.trips)) s.trips = [];
    if(!Array.isArray(s.txViews)) s.txViews = [];
    // v3.170.0: a backup or sync copy's receipt files are unpacked into IndexedDB before this; never kept in state.
    delete s.receiptFiles;
    // v3.171.0: who changed what (calc/activity.js).
    if(!Array.isArray(s.activity)) s.activity = [];
    // November 2026: a trip being planned may have no dates yet — kept while it has a name.
    s.trips = s.trips.filter(function(t){ return t && typeof t === "object" && (t.from || t.name); });
    if(!s.priceSheet || typeof s.priceSheet !== "object") s.priceSheet = {};
    ["url", "lastRead", "backfillFrom"].forEach(function(k){ if(typeof s.priceSheet[k] !== "string") s.priceSheet[k] = ""; });
    if(s.priceSheet.lastResult === undefined) s.priceSheet.lastResult = null;
    if(!s.targetMix || typeof s.targetMix !== "object" || Array.isArray(s.targetMix)) s.targetMix = {};
    if(!s.subscriptionNotes || typeof s.subscriptionNotes !== "object" || Array.isArray(s.subscriptionNotes)) s.subscriptionNotes = {};
    if(!s.scenarioNotes || typeof s.scenarioNotes !== "object" || Array.isArray(s.scenarioNotes)) s.scenarioNotes = {};
    if(!s.autoPrices || typeof s.autoPrices !== "object") s.autoPrices = {};
    ["on", "crypto", "fx"].forEach(function(k){ if(typeof s.autoPrices[k] !== "boolean") s.autoPrices[k] = true; });
    if(typeof s.autoPrices.lastRead !== "string") s.autoPrices.lastRead = "";
    if(s.autoPrices.lastResult === undefined) s.autoPrices.lastResult = null;
    s.savingsGoals = s.savingsGoals.filter(function(g){ return g && typeof g === "object"; });
    s.savingsGoals.forEach(function(g){ if(!g.id) g.id = genId("sg"); if(!Array.isArray(g.accounts)) g.accounts = []; g.target = Math.max(0, Number(g.target) || 0); });
    if(!Array.isArray(s.incomeLog)) s.incomeLog = [];
    if(!s.monthReviews || typeof s.monthReviews !== "object" || Array.isArray(s.monthReviews)) s.monthReviews = {};
    if(!s.weekRecaps || typeof s.weekRecaps !== "object" || Array.isArray(s.weekRecaps)) s.weekRecaps = {};
    if(s.projection && s.projection.source !== "actuals") s.projection.source = "plan";
    if(s.fx.usdAud === undefined) s.fx.usdAud = null;
    if(s.fx.usdAudUpdated == null) s.fx.usdAudUpdated = "";
    if(s.lastBackupDate == null) s.lastBackupDate = "";
    // The last automatic backup into a chosen folder (v3.63.0, lib/safekeeping.js).
    if(s.lastFolderBackup == null) s.lastFolderBackup = "";
  } },
  { n: 16, name: "income rows: salary sacrifice and when each is paid", run: function(s){
    (s.income || []).forEach(function(i){
      if(i.sacrificeMode == null) i.sacrificeMode = "none";
      if(i.sacrificeValue == null) i.sacrificeValue = 0;
      // When this row is actually paid. Three fields rather than one polymorphic "payDay" because
      // each frequency family needs different information (see calc/ledger.js's nextPayDate) — and
      // because keeping them apart means switching a row from Monthly to Weekly and back doesn't
      // throw away what was already set. null throughout = not told yet, which reads as "—" and
      // produces no next-pay date rather than a guess.
      if(i.payDay === undefined) i.payDay = null;          // 1–31 or "last"  (Monthly and less often)
      if(i.payWeekday === undefined) i.payWeekday = null;  // 0=Sun … 6=Sat   (Weekly)
      if(i.payAnchor === undefined) i.payAnchor = "";      // a real pay date (Fortnightly)
      applyTimingDefaults(i);
    });
  } },
  { n: 17, name: "properties: loans, income, costs, depreciation, ownership, sections", run: function(s){
    if(!Array.isArray(s.properties)) s.properties = [];
    s.properties.forEach(function(p){
      if(!Array.isArray(p.loans)) p.loans = [];
      if(!Array.isArray(p.income)) p.income = [];
      if(!Array.isArray(p.expenses)) p.expenses = [];
      p.income.forEach(applyTimingDefaults);
      p.expenses.forEach(applyTimingDefaults);
      // Same reason housing rows got ids above: an investment property's costs are budget lines on
      // the Expenses page now, so a transaction has to be able to link to one and a review queue has
      // to be able to hold onto it across a re-render. Per property, never shared between them —
      // "Council Rates" on two different properties are two different bills.
      p.expenses.forEach(function(item){ if(!item.id) item.id = genId("exp"); });
      if(!Array.isArray(p.history)) p.history = [];
      if(p.kind !== "IP" && p.kind !== "PPOR") p.kind = "IP";
      if(p.value == null) p.value = 0;
      // Land value and state, purely so land tax can be computed (calc/property.js). Both default to
      // "unset" rather than a guess: land value is a specific figure off the council/valuer-general
      // notice and is nothing like a fraction of market value you could infer, and a wrong state
      // would silently apply the wrong scale. With either missing the property is simply left out of
      // the land tax calculation, which is the honest answer — see landTaxableProperties().
      if(p.landValue == null) p.landValue = 0;
      if(p.state == null) p.state = "";
      // What was actually paid, and when — distinct from p.value (kept current via the Value
      // section's own Log button) and from p.history (a log of *current* value over time, which for
      // a property added to the app well after buying it starts from whatever day it was first
      // logged, not the purchase date). null/"" until set — capital gain and yield-on-cost both
      // gate on purchasePrice > 0 rather than guessing $0, same convention as Vehicle assets'
      // identical purchasePrice/purchaseDate fields (assets.js).
      if(p.purchasePrice === undefined) p.purchasePrice = null;
      if(p.purchaseDate == null) p.purchaseDate = "";
      // Stamp duty, legal/conveyancing, buyer's agent, building/pest inspection — itemized as
      // {id, what, amount} rows rather than auto-calculated from calcStampDuty() (that function's
      // brackets are today's rates, meant for planning a *future* purchase; recomputing "what stamp
      // duty would've been" for a property bought years ago against current brackets would misstate
      // a fixed historical fact, not approximate it). Meaningless without a purchase price, so it
      // only ever adds to the cost base alongside it — see propertyCapitalGain()/
      // propertyYieldOnCost() in calc/property.js, which sum this array.
      //
      // Was a single lump-sum number before itemization — a positive legacy value becomes one row
      // rather than being dropped, so nobody's already-entered total silently vanishes.
      if(typeof p.acquisitionCosts === "number"){
        p.acquisitionCosts = p.acquisitionCosts > 0 ? [{ id: genId("ac"), what: "Acquisition costs", amount: p.acquisitionCosts }] : [];
      }
      if(!Array.isArray(p.acquisitionCosts)) p.acquisitionCosts = [];
      // Depreciation (v2.86.0). Two schedules, kept separate because they are two different things
      // with different rules — see calc/property.js.
      //
      // constructionCost is the original BUILD cost, not the purchase price: land isn't depreciable,
      // and conflating the two is the commonest way capital works gets overstated. Defaults to 0
      // (claim nothing) rather than guessing a share of the purchase price, because a wrong
      // depreciation figure is a wrong tax return.
      if(p.constructionCost == null) p.constructionCost = 0;
      if(p.constructionDate == null) p.constructionDate = "";
      if(p.plantValue == null) p.plantValue = 0;
      if(p.plantEffectiveLife == null) p.plantEffectiveLife = 10;
      // Second-hand plant (v3.18.0) — see calc/property.js plantIsClaimable(). Defaults to false so an
      // existing save's figures don't move; the field's own note says when it applies.
      if(p.plantSecondHand == null) p.plantSecondHand = false;
      // A quantity surveyor's year-by-year table (v3.19.0): [{fy, capitalWorks, plant}], fy = the
      // calendar year the financial year starts in. Empty = use the formula. See calc/property.js.
      if(!Array.isArray(p.depreciationSchedule)) p.depreciationSchedule = [];
      p.acquisitionCosts.forEach(function(c){
        if(c.id == null) c.id = genId("ac");
        if(c.what == null) c.what = "";
        if(c.amount == null) c.amount = 0;
      });
      if(!p.pmFee) p.pmFee = { percent: 6, flat: 5.5 };
      if(p.pmFee.percent == null) p.pmFee.percent = 6;
      if(p.pmFee.flat == null) p.pmFee.flat = 5.5;
      // Purely informational — doesn't feed any calculation. Rent is typically entered/quoted
      // weekly (the AU market convention), but a property manager usually batches it into one
      // monthly disbursement — this just notes that expectation on the card, defaulting to the
      // overwhelmingly common case rather than leaving it unset.
      if(p.incomePaidFreq == null) p.incomePaidFreq = "Monthly";
      // Which of the card's five sections (value/acquisition/loans/income/expenses) are collapsed —
      // was a session-only in-memory map (propertySectionCollapsed) before this, which meant every
      // reload started from the same all-open state no matter what the user last set. Defaulting
      // everyone to acquisition/loans/income/expenses collapsed (value stays open) on first migration
      // through this code is deliberate, not just a placeholder default: a property card stacking all
      // five open is the single longest scroll in the app on mobile, and nobody has "customized" this
      // away from all-open before now since persistence didn't exist yet to customize.
      if(!p.sectionsCollapsed || typeof p.sectionsCollapsed !== "object"){
        p.sectionsCollapsed = { acquisition: true, loans: true, income: true, expenses: true };
      }
      // Who owns this property, as person -> percent. Seeded from the old single global
      // state.tax.ipOwnership, which applied one split to the whole portfolio: with two investment
      // properties owned differently there was no way to say so, and nothing ever checked that the
      // percentages summed to 100 — two people could each claim 100% and the app would deduct the
      // same negative-gearing loss twice, silently. An absent/empty map still means "split evenly
      // between everyone with a Gross income row", exactly as before; see propertyOwnershipPct().
      if(!p.ownership || typeof p.ownership !== "object" || Array.isArray(p.ownership)) p.ownership = {};
      // Same reasoning as the all-collapsed default above: a card that grew a section shouldn't grow
      // by a section's height on everyone's next load. Keyed off `in` rather than truthiness so
      // deliberately expanding it and reloading doesn't re-collapse it.
      if(!("ownership" in p.sectionsCollapsed)) p.sectionsCollapsed.ownership = true;
      if(!("sale" in p.sectionsCollapsed)) p.sectionsCollapsed.sale = true;
      if(!("strategy" in p.sectionsCollapsed)) p.sectionsCollapsed.strategy = true;
      p.loans.forEach(function(l){
        if(l.id == null) l.id = genId("l");
        if(l.repaymentMode !== "manual") l.repaymentMode = "auto";
        if(l.manualRepaymentAmount == null) l.manualRepaymentAmount = 0;
        if(l.manualRepaymentFreq == null) l.manualRepaymentFreq = "Monthly";
        if(l.offsetBalance == null) l.offsetBalance = 0;
        if(l.repaymentType !== "IO") l.repaymentType = "PI";
        if(l.balance == null) l.balance = 0;
        if(l.rate == null) l.rate = 0;
        if(l.termYears == null) l.termYears = 30;
        // Borrowing costs (v3.17.0) — see calc/property.js. settlementDate starts the five-year
        // clock; borrowingTermYears is the loan's ORIGINAL term, only consulted when it's under five
        // years (termYears above is what's left, which is a different number).
        if(l.borrowingCosts == null) l.borrowingCosts = 0;
        if(l.settlementDate == null) l.settlementDate = "";
        if(l.borrowingTermYears == null) l.borrowingTermYears = 0;
        // Paid out / refinanced on (v3.27.0): the undeducted borrowing costs are written off that year.
        if(l.endedOn == null) l.endedOn = "";
      });
    });
  } },
  { n: 18, name: "once: the old portfolio-wide ownership split onto each investment property", run: function(s){
    // The one-off half of the ownership migration above: copy the retired global split onto every
    // investment property that doesn't carry one yet, so an existing save's tax figures don't move
    // on the upgrade. Flagged rather than idempotent, so that later setting a property back to the
    // even split isn't undone on the next load. The legacy key is dropped once it's been read —
    // leaving it would give the app two sources of truth for the same number.
    if(!s.ipOwnershipPerProperty && s.tax && s.tax.ipOwnership && Object.keys(s.tax.ipOwnership).length){
      (s.properties || []).forEach(function(p){
        if(p.kind !== "IP") return;
        if(Object.keys(p.ownership || {}).length) return;
        p.ownership = Object.assign({}, s.tax.ipOwnership);
      });
      s.ipOwnershipPerProperty = true;
    }
    if(s.tax) delete s.tax.ipOwnership;
  } },
  { n: 19, name: "once: investment-property costs get the Investment property category", run: function(s){
    // One-off: give every existing investment-property cost the "Investment property" category, so
    // the Budget tab's Group-by-Category view and the spending charts have something meaningful to
    // roll them up under from the first load rather than a wall of "Uncategorised". Flagged rather
    // than idempotent on purpose — deliberately clearing or re-categorising one of these rows must
    // stick, and an every-load seed would silently undo that on the next refresh.
    if(!s.ipCategorySeeded){
      var seededAny = false;
      s.properties.forEach(function(p){
        if(p.kind !== "IP") return;
        p.expenses.forEach(function(item){
          if(!(item.category || "").trim()){ item.category = IP_CATEGORY; seededAny = true; }
        });
      });
      if(seededAny && s.categories.indexOf(IP_CATEGORY) === -1) s.categories.push(IP_CATEGORY);
      s.ipCategorySeeded = true;
    }
  } },
  { n: 20, name: "once: the old single investment property (state.ip) becomes a property", run: function(s){
    var hasLegacyIp = (s.income || []).some(function(i){ return i.id === "rentIncome"; }) || !!(s.ip && s.ip.length > 0);
    if(hasLegacyIp && !s.propertiesMigratedFromIp){
      var rentIdx = (s.income || []).findIndex(function(i){ return i.id === "rentIncome"; });
      var rentRow = rentIdx !== -1 ? s.income.splice(rentIdx, 1)[0] : null;
      var pmFeeIdx = (s.ip || []).findIndex(function(i){ return i.id === "pmFee6"; });
      var pmFeeRow = pmFeeIdx !== -1 ? s.ip.splice(pmFeeIdx, 1)[0] : null;
      var remainingExpenses = (s.ip || []).slice();
      s.properties.push({
        id: genId("p"),
        what: rentRow ? (rentRow.what || "Investment Property").replace(/\s*-\s*Rent$/i, "") : "Investment Property",
        kind: "IP", value: 0, history: [], loans: [],
        pmFee: {
          percent: (s.pmFee && s.pmFee.percent != null) ? s.pmFee.percent : 6,
          flat: (s.pmFee && s.pmFee.flat != null) ? s.pmFee.flat : 5.5
        },
        incomePaidFreq: "Monthly",
        income: rentRow ? [{ what: rentRow.what || "Rent", account: rentRow.account || "", amount: rentRow.amount || 0, freq: rentRow.freq || "Monthly", classification: "" }] : [],
        expenses: remainingExpenses.concat(pmFeeRow ? [pmFeeRow] : [])
      });
      s.ip = [];
      s.propertiesMigratedFromIp = true;
    }
  } },
  { n: 21, name: "once: property assets become properties", run: function(s){
    var legacyPropertyAssets = (s.assets || []).filter(function(a){ return (a.category || "Other") === "Property"; });
    if(legacyPropertyAssets.length && !s.assetPropertiesMigrated){
      legacyPropertyAssets.forEach(function(a){
        s.properties.push({
          id: genId("p"), what: a.what || "Property", kind: "IP",
          value: Number(a.amount) || 0, history: Array.isArray(a.history) ? a.history : [],
          pmFee: { percent: 6, flat: 5.5 }, incomePaidFreq: "Monthly",
          loans: [], income: [], expenses: []
        });
      });
      s.assets = (s.assets || []).filter(function(a){ return (a.category || "Other") !== "Property"; });
      s.assetPropertiesMigrated = true;
      showToast("Moved " + legacyPropertyAssets.length + " propert" + (legacyPropertyAssets.length === 1 ? "y" : "ies") + " to Accounts → Property — check the kind (IP/PPOR) for each");
    }
  } },
  { n: 22, name: "once: scenarios as sealed sandboxes (calc/scenariochanges.js)", run: function(s){
    // v3.172.0 (item 207): scenarios as sealed sandboxes — per-scenario amounts move into the scenario,
    // today's home rows into Budget (calc/scenariochanges.js). Once.
    if(!s.scenarioChanges || typeof s.scenarioChanges !== "object" || Array.isArray(s.scenarioChanges)) s.scenarioChanges = {};
    migrateScenarios(s, genId);
  } },
  // v3.204.0 (item 235b): every account link carries the account's id; see calc/accountlinks.js.
  { n: 23, name: "accounts linked by id, not just by name", run: function(s){
    linkAllByName(s);
  } },
  // Item 243: the interest and fees the bank charged on a loan, from its imported statements (calc/loancharges.js).
  { n: 24, name: "loans keep the bank's charges", run: function(s){
    (Array.isArray(s.properties) ? s.properties : []).forEach(function(p){
      (p && Array.isArray(p.loans) ? p.loans : []).forEach(function(l){ if(l && !Array.isArray(l.charges)) l.charges = []; });
    });
  } },
  // Item 249: the RBA cash rate, read from the site's file (calc/cashrate.js) — nothing until the first read.
  { n: 25, name: "a place for the RBA cash rate", run: function(s){
    if(!s.cashRate || typeof s.cashRate !== "object" || Array.isArray(s.cashRate)) s.cashRate = null;
  } },
  // Item 254: a purchase's transfer and mortgage registration fees follow its state and price — the rows still at a
  // default the app once filled in (never one someone typed their own figure into).
  { n: 26, name: "a purchase's government fees follow its state and price", run: function(s){
    var p = s.purchase && typeof s.purchase === "object" ? s.purchase : {};
    Object.keys(p).forEach(function(k){
      ((p[k] && Array.isArray(p[k].otherCosts)) ? p[k].otherCosts : []).forEach(function(c){
        if(!c || c.fee) return;
        var kind = c.what === "Transfer Fee" ? "transfer" : c.what === "Mortgage Registration Fee" ? "mortgage" : null;
        if(kind && OLD_DEFAULT_REG_FEES.indexOf(Math.round((Number(c.amount) || 0) * 100) / 100) !== -1) c.fee = kind;
      });
    });
  } },
  // #305: an Opportunity or a Worth knowing can be put away. Kept with the household so it follows a backup and sync.
  { n: 27, name: "a place for the observations put away", run: function(s){
    var d = s.noticesDismissed;
    if(!d || typeof d !== "object" || Array.isArray(d)){ s.noticesDismissed = {}; return; }
    Object.keys(d).forEach(function(id){ if(typeof d[id] !== "string" || !d[id]) delete d[id]; });
  } },
  // #389: the target share of take-home for Needs. A household saved before it has none; anything that isn't a
  // percentage above 0 and at most 100 becomes the default, 50.
  { n: 28, name: "a target share of take-home for Needs", run: function(s){
    var t = Number(s.needsTarget);
    s.needsTarget = t > 0 && t <= 100 ? t : 50;
  } },
  // #398: a cash account's interest rate (% a year, before tax), entered on Investments → Cash. Optional: an account
  // without one is listed, not guessed. Anything that isn't a rate from 0 to 25 is dropped.
  { n: 29, name: "a cash account's interest rate", run: function(s){
    (s.assets || []).forEach(function(a){
      if(!a || !("interestRate" in a)) return;
      var r = Number(a.interestRate);
      if(a.interestRate === null || a.interestRate === "" || !(r >= 0 && r <= 25)) delete a.interestRate; else a.interestRate = r;
    });
  } },
  // #399: a savings goal saved from next year's plan keeps what the plan gave it a month and the year it's for
  // (#400 measures progress against them). Optional: other goals have neither. Anything malformed is dropped.
  { n: 30, name: "a planned goal's monthly amount and year", run: function(s){
    (s.savingsGoals || []).forEach(function(g){
      if(!g) return;
      if("plannedMonthly" in g){ var m = Number(g.plannedMonthly); if(g.plannedMonthly === null || g.plannedMonthly === "" || !(m >= 0)) delete g.plannedMonthly; else g.plannedMonthly = m; }
      if("planYear" in g && (typeof g.planYear !== "string" || !g.planYear)) delete g.planYear;
    });
  } },
  // #400: progress against next year's plan. A planned goal keeps the day it was saved and its balance that day
  // (planFrom, planStart) to measure from; the check-in is a household setting, off by default.
  { n: 31, name: "where a planned goal started, and the plan check-in", run: function(s){
    (s.savingsGoals || []).forEach(function(g){
      if(!g) return;
      if("planFrom" in g && !(typeof g.planFrom === "string" && /^\d{4}-\d{2}-\d{2}$/.test(g.planFrom))) delete g.planFrom;
      if("planStart" in g){ var b = Number(g.planStart); if(g.planStart === null || g.planStart === "" || !isFinite(b)) delete g.planStart; else g.planStart = b; }
    });
    s.planCheckIn = s.planCheckIn === true;
  } },
  // November 2026: a home being bought, until it settles (calc/purchase.js). Its figures are numbers (blank stays
  // blank), its kind a home unless it's an investment, and each cost has an id, a what and whether it's paid.
  { n: 32, name: "homes being bought", run: function(s){
    if(!Array.isArray(s.purchases)){ s.purchases = []; return; }
    var n = function(v){ if(v === "" || v == null) return ""; var x = Number(v); return isFinite(x) && x >= 0 ? x : ""; };
    s.purchases = s.purchases.filter(function(p){ return p && typeof p === "object"; });
    s.purchases.forEach(function(p, i){
      if(!p.id) p.id = "buy-" + i;
      p.kind = p.kind === "IP" ? "IP" : "PPOR";
      ["price", "deposit", "loanAmount", "rate"].forEach(function(k){ p[k] = n(p[k]); });
      p.firstHome = p.firstHome === true;
      p.costs = (Array.isArray(p.costs) ? p.costs : []).filter(function(c){ return c && typeof c === "object"; });
      p.costs.forEach(function(c, j){
        if(!c.id) c.id = p.id + "-c" + j;
        c.amount = n(c.amount) === "" ? 0 : n(c.amount);
        c.paid = c.paid === true;
        if(c.auto !== true) delete c.auto;
      });
    });
  } },
  // November 2026: scenarios put away, to restore as they were (calc/scenarioarchive.js) — each with its name.
  { n: 33, name: "archived scenarios", run: function(s){
    s.scenarioArchive = (Array.isArray(s.scenarioArchive) ? s.scenarioArchive : []).filter(function(e){ return e && typeof e === "object" && typeof e.name === "string" && e.name.trim(); });
    s.scenarioArchive.forEach(function(e){
      if(!Array.isArray(e.overrides)) e.overrides = [];
      if(!Array.isArray(e.includedBy)) e.includedBy = [];
      if(typeof e.archivedOn !== "string") e.archivedOn = "";
    });
  } },
  // November 2026: a cost of a home being bought says what it's for — the purchase or the loan — whether it's added to
  // the loan rather than paid in cash, and whether its amount is still to come (calc/purchase.js). One saved before
  // says what its name says ("Loan fees" is the loan's).
  { n: 34, name: "a purchase cost's kind, financed and still to come", run: function(s){
    var LOAN = /loan|lender|lmi|mortgage insurance|low deposit|mortgage reg|valuation|discharge|establishment|settlement fee/i;
    (s.purchases || []).forEach(function(p){
      (p && Array.isArray(p.costs) ? p.costs : []).forEach(function(c){
        if(!c) return;
        if(c.kind !== "loan" && c.kind !== "purchase") c.kind = LOAN.test(String(c.what || "")) ? "loan" : "purchase";
        c.financed = c.kind === "loan" && c.financed === true;
        c.tbc = c.tbc === true;
      });
    });
  } },
  // November 2026 (Tidy up, calc/tidy.js): a purchase can be Needs or Wants itself, whatever its line is — anything else
  // it said is dropped, so it follows its line; and the merchant/line pairs someone said are right, so they aren't asked again.
  { n: 35, name: "Needs or Wants on a purchase, and tidy-up answers", run: function(s){
    (Array.isArray(s.transactions) ? s.transactions : []).forEach(function(t){
      if(t && typeof t === "object" && "classification" in t && t.classification !== "Needs" && t.classification !== "Wants") delete t.classification;
    });
    var ok = s.tidyOk && typeof s.tidyOk === "object" && !Array.isArray(s.tidyOk) ? s.tidyOk : {};
    s.tidyOk = {};
    Object.keys(ok).forEach(function(k){ if(ok[k] === true && k.indexOf("|") > 0) s.tidyOk[k] = true; });
  } },
  // November 2026 (calc/budgetsplit.js): a set-aside line is a pot, and can say what it held on a day — `potStart` on
  // `potFrom`. Both or neither: a figure with no day, or a day that isn't one, goes, and the pot starts empty again.
  { n: 36, name: "what a set-aside line's pot held, and when", run: function(s){
    var fix = function(l){
      if(!l || typeof l !== "object") return;
      var start = Number(l.potStart), dated = typeof l.potFrom === "string" && /^\d{4}-\d{2}-\d{2}$/.test(l.potFrom);
      if(dated && l.potStart !== "" && l.potStart != null && isFinite(start)) l.potStart = start;
      else { delete l.potStart; delete l.potFrom; }
    };
    (Array.isArray(s.shared) ? s.shared : []).forEach(fix);
    Object.keys(s.home && typeof s.home === "object" ? s.home : {}).forEach(function(k){ (Array.isArray(s.home[k]) ? s.home[k] : []).forEach(fix); });
  } },
  // November 2026 (calc/propertymoney.js): a transaction can be for a property — `forProperty` (a purchase's or a
  // property's id), `forCost` (which of a purchase's costs, or "deposit") and `forWhat` (the cost's name, kept when a
  // purchase settles); a budget line can be too (`propertyId`). Each is a non-empty string or absent: anything else goes,
  // and a cost with no property is dropped with it.
  { n: 37, name: "a transaction or a line for a property", run: function(s){
    var str = function(v){ return typeof v === "string" && v.trim() !== ""; };
    (Array.isArray(s.transactions) ? s.transactions : []).forEach(function(t){
      if(!t || typeof t !== "object") return;
      if(!str(t.forProperty)){ delete t.forProperty; delete t.forCost; delete t.forWhat; return; }
      if(!str(t.forCost)) delete t.forCost;
      if(!str(t.forWhat)) delete t.forWhat;
    });
    (Array.isArray(s.shared) ? s.shared : []).forEach(function(l){ if(l && typeof l === "object" && "propertyId" in l && !str(l.propertyId)) delete l.propertyId; });
  } },
  { n: 38, name: "a trip's budget and planned month; a purchase answered as a trip's, or not", run: function(s){
    var trips = (Array.isArray(s.trips) ? s.trips : []).filter(function(t){ return t && typeof t === "object"; });
    trips.forEach(function(t){
      var b = Number(t.budget);
      t.budget = isFinite(b) && b > 0 ? Math.round(b * 100) / 100 : 0;
      if(t.from || !/^\d{4}-\d{2}$/.test(String(t.month || ""))) delete t.month;
    });
    var ids = {};
    trips.forEach(function(t){ if(t.id) ids[t.id] = t; });
    (Array.isArray(s.transactions) ? s.transactions : []).forEach(function(tx){
      if(!tx || typeof tx !== "object") return;
      if("trip" in tx && !(typeof tx.trip === "string" && ids[tx.trip])) delete tx.trip;
      if("tripNo" in tx && !(typeof tx.tripNo === "string" && ids[tx.tripNo])) delete tx.tripNo;
      // Spending filed to a trip's line inside its dates before trips were asked about counts as answered "yes".
      if(tx.trip || tx.tripNo) return;
      var hit = trips.find(function(t){ return t.id && t.from && t.lineId && tx.linkedExpenseId === t.lineId && tx.date >= t.from && tx.date <= (t.to || t.from); });
      if(hit) tx.trip = hit.id;
    });
  } },
  { n: 39, name: "saved projects and furnishing estimates", run: function(s){
    if(!Array.isArray(s.projects)) s.projects = [];
    (s.purchases || []).forEach(function(p){
      if(!p.furnishing) return;
      s.projects.push(Object.assign({}, p.furnishing, {id:"project-" + p.id, name:"Furnish the new home", kind:"Home setup", purchaseId:p.id, propertyName:p.what}));
      delete p.furnishing;
    });
  } },
  { n: 40, name: "planning ages belong to a person", run: function(s){
    if(!s.fire || typeof s.fire !== "object" || Array.isArray(s.fire)) s.fire = {};
    var f = s.fire;
    if(!f.planningAges || typeof f.planningAges !== "object" || Array.isArray(f.planningAges)){
      f.planningAges = {};
      if(f.currentAge != null && f.currentAge !== "" && Number.isFinite(Number(f.currentAge))){
        var first = (Array.isArray(s.income) ? s.income : []).find(function(row){ return row && row.incomeType === "Gross" && row.person; });
        var person = typeof f.person === "string" && f.person || (first && first.person) || "";
        f.planningAges = { [person]: Number(f.currentAge) };
        f.scenarioAgePerson = person;
      }
    }
    delete f.currentAge;
  } },
  { n: 41, name: "shared event purchases and participants", run: function(s){
    s.eventSharing = normaliseEventSharing(s.eventSharing);
  } },
  { n: 42, name: "event sharing is an opt-in", run: function(s){
    const events = (s.projects || []).concat(s.trips || []);
    for(const event of events){
      if(!event?.id) continue;
      event.splitWithFriends = !!(event.splitWithFriends === true || hasSharedActivity(s, event.id) ||
        (event.splitWithFriends !== false && sharingFor(s, event.id)?.people.length));
    }
  } },
  { n: 43, name: "archived events and cash forecast accounts", run: function(s){
    const cleanId = (record, key) => {
      if(typeof record[key] !== "string" || !record[key].trim()) delete record[key];
    };
    for(const event of (s.projects || []).concat(s.trips || [])){
      if(!event || typeof event !== "object") continue;
      if(event.archived !== true) delete event.archived;
      if(!Array.isArray(event.items)) continue;
      for(const item of event.items){
        if(item && typeof item === "object") cleanId(item, "paymentAccountId");
      }
    }
    for(const purchase of s.purchases || []) cleanId(purchase, "settlementAccountId");
  } },
  { n: 44, name: "bank statement balances in monthly review", run: function(s){
    const valid = row => row && typeof row.balance === "number" && Number.isFinite(row.balance) &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.date || "") && Number.isFinite(Date.parse(row.date)) &&
      new Date(row.date).toISOString().slice(0, 10) === row.date;
    for(const [ym, review] of Object.entries(s.monthReviews || {})){
      if(!review?.bankStatements) continue;
      review.bankStatements = Object.fromEntries(Object.entries(review.bankStatements).filter(([id, row]) =>
        id.trim() && valid(row) && row.date.slice(0, 7) === ym
      ).map(([id, row]) => [id, { date:row.date, balance:row.balance,
        opening:valid(row.opening) && row.opening.date <= row.date ? row.opening : null }]));
    }
  } },
  { n: 45, name: "deposit payment source and settlement statement amount", run: function(s){
    for(const p of s.purchases || []){
      if(!p) continue;
      if(typeof p.depositFromTransactions !== "boolean") delete p.depositFromTransactions;
      if(!Number.isFinite(p.depositTarget) || p.depositTarget <= 0) delete p.depositTarget;
      if(!Number.isFinite(p.settlementStatementCash) || p.settlementStatementCash < 0) delete p.settlementStatementCash;
    }
    for(const p of s.properties || []){
      if(p && (!Number.isFinite(p.settlementStatementCash) || p.settlementStatementCash < 0)) delete p.settlementStatementCash;
    }
    syncLinkedPurchaseDeposits(s, genId, localDateStr());
  } },
  { n: 46, name: "purchase bills carried past settlement", run: function(s){
    for(const p of s.properties || []){
      if(!p || !("purchaseBills" in p)) continue;
      const seen = new Set();
      p.purchaseBills = (Array.isArray(p.purchaseBills) ? p.purchaseBills : []).flatMap(bill => {
        if(!bill || typeof bill.id !== "string" || !bill.id.trim() || seen.has(bill.id) ||
          (bill.amount !== null && (!Number.isFinite(bill.amount) || bill.amount < 0))) return [];
        seen.add(bill.id);
        const date = bill.dueDate;
        const valid = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
        return [{ id:bill.id, what:typeof bill.what === "string" && bill.what.trim() ? bill.what : "Purchase bill", amount:bill.amount,
          ...(bill.invoicePending === true ? { invoicePending:true } : {}),
          ...(bill.costRecord ? { costRecord:bill.costRecord } : {}),
          ...(bill.receipts ? { receipts:bill.receipts } : {}),
          dueDate:valid ? date : "", accountId:typeof bill.accountId === "string" ? bill.accountId : "" }];
      });
      if(!p.purchaseBills.length) delete p.purchaseBills;
    }
  } },
  { n: 47, name: "purchase invoices can be pending or confirmed at zero", run: function(s){
    for(const p of s.properties || []){
      for(const bill of p?.purchaseBills || []){
        if(bill.amount === null || bill.invoicePending === true) bill.invoicePending = true;
        else delete bill.invoicePending;
        if(Number.isFinite(bill.amount)) bill.amount = Math.round(bill.amount * 100) / 100;
      }
    }
  } },
  { n: 48, name: "purchase bills linked to property cost records", run: function(s){
    for(const p of s.properties || []){
      const used = new Set();
      for(const bill of p?.purchaseBills || []){
        const link = bill.costRecord;
        if(link?.type === "acquisition" && typeof link.id === "string" && link.id && !used.has(link.id) &&
          p.acquisitionCosts?.some(row => row.id === link.id)){
          used.add(link.id);
          bill.costRecord = { type:"acquisition", id:link.id };
        } else if(link?.type === "loan" && typeof link.id === "string" && link.id && p.loans?.some(row => row.id === link.id) &&
          Number.isSafeInteger(Math.round(link.includedAmount * 100)) && Number.isFinite(link.includedAmount) && link.includedAmount >= 0){
          bill.costRecord = { type:"loan", id:link.id, includedAmount:Math.round(link.includedAmount * 100) / 100 };
        } else delete bill.costRecord;
      }
    }
  } },
  { n: 49, name: "property purchase invoice attachments", run: function(s){
    for(const p of s.purchases || []){
      if(Array.isArray(p?.costs)) p.costs.forEach(normalizeInvoiceReceipts);
    }
    for(const p of s.properties || []){
      (p?.purchaseBills || []).forEach(normalizeInvoiceReceipts);
      if(!p || !("purchaseInvoices" in p)) continue;
      const seen = new Set((p.purchaseBills || []).map(bill => bill.id));
      const invoices = (Array.isArray(p.purchaseInvoices) ? p.purchaseInvoices : []).flatMap(invoice => {
        if(!invoice || typeof invoice.id !== "string" || !invoice.id.trim() || seen.has(invoice.id)) return [];
        seen.add(invoice.id);
        const row = { id:invoice.id, what:typeof invoice.what === "string" && invoice.what.trim() ? invoice.what : "Purchase cost",
          amount:Number.isFinite(invoice.amount) && invoice.amount >= 0 ? invoice.amount : null };
        if(invoice.receipts){
          row.receipts = invoice.receipts;
          normalizeInvoiceReceipts(row);
        }
        return [row];
      });
      if(invoices.length) p.purchaseInvoices = invoices;
      else delete p.purchaseInvoices;
    }
  } },
  { n: 50, name: "receipts waiting to be filed", run: normalizeReceiptInbox },
  { n: 51, name: "Buying invoice match details", run: function(s){
    for(const purchase of s.purchases || []){
      for(const cost of purchase.costs || []){
        if(!("invoiceMatch" in cost)) continue;
        const details = purchaseInvoiceMatchDetails(cost, cost.invoiceMatch?.receiptId, cost.invoiceMatch);
        if(details) cost.invoiceMatch = details;
        else delete cost.invoiceMatch;
      }
    }
  } },
  { n: 52, name: "Buying cost due dates", run: function(s){
    for(const purchase of s.purchases || []){
      for(const cost of purchase.costs || []){
        if("dueDate" in cost && !paymentDate(cost.dueDate)) delete cost.dueDate;
      }
    }
  } },
  { n: 53, name: "purchase cost instalments", run: function(s){
    for(const costs of (s.purchases || []).map(p => p?.costs).concat((s.properties || []).map(p => p?.purchaseBills))){
      for(const cost of costs || []){
        if(!cost || !("instalments" in cost)) continue;
        const rows = normalisePurchaseInstalments(cost.instalments);
        if(rows.length) cost.instalments = rows;
        else delete cost.instalments;
      }
    }
    for(const tx of s.transactions || []){
      if(tx && "forInstalment" in tx && (typeof tx.forInstalment !== "string" || !tx.forInstalment || !tx.forCost || !tx.forProperty)) delete tx.forInstalment;
    }
  } },
  { n: 54, name: "split purchase descriptions", run: function(s){
    for(const tx of s.transactions || []){
      if(tx && "splitWhat" in tx && (!tx.splitGroup || typeof tx.splitWhat !== "string")) delete tx.splitWhat;
    }
  } },
  { n: 55, name: "archived budget line routing", run: function(s){
    for(const line of s.shared || []){
      if(!line || typeof line !== "object" || !("budgetReplacement" in line)) continue;
      if(!line.endDate || typeof line.budgetReplacement !== "string") delete line.budgetReplacement;
      else if(line.budgetReplacement === line.id) line.budgetReplacement = "";
    }
  } },
  { n: 56, name: "dismissed bill reminders by occurrence", run: function(s){
    var dismissed = s.dismissedBillOccurrences;
    if(!dismissed || typeof dismissed !== "object" || Array.isArray(dismissed)){ s.dismissedBillOccurrences = {}; return; }
    Object.keys(dismissed).forEach(function(key){
      if(dismissed[key] !== true || !/^.+:\d{4}-\d{2}-\d{2}$/.test(key)) delete dismissed[key];
    });
  } },
  { n: 57, name: "eligible dependent children for the Medicare levy", run: function(s){
    var children = Number(s.tax.medicareDependentChildren);
    s.tax.medicareDependentChildren = Number.isInteger(children) && children > 0 ? children : 0;
  } },
  { n: 58, name: "offset terms and planning decisions", run: function(s){
    const config = s.offsetPlanning;
    s.offsetPlanning = Object.fromEntries(["accounts", "loans", "decisions"].map(key => {
      const value = config?.[key];
      return [key, value && typeof value === "object" && !Array.isArray(value) ? value : {}];
    }));
  } },
  { n: 59, name: "saved cash-flow what-ifs", run: function(s){
    const seen = new Set();
    s.cashWhatIfs = (Array.isArray(s.cashWhatIfs) ? s.cashWhatIfs : []).filter(row => {
      if(!validSavedCashWhatIf(row) || seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });
  } },
  { n: 60, name: "saved goal contributions", run: function(s){
    for(const goal of s.savingsGoals || []){
      const plan = goal?.contributionFollowup;
      if(plan && (!(Number.isFinite(plan.amount) && plan.amount > 0) || typeof plan.source !== "string" ||
        typeof plan.savedOn !== "string")) delete goal.contributionFollowup;
    }
  } },
  { n: 61, name: "saved usage estimates on budget lines", run: function(s){
    const lists = [s.shared, ...Object.values(s.home || {}), ...(s.properties || []).map(p => p.expenses)];
    for(const list of lists.filter(Array.isArray)) for(const line of list){
      if(!line) continue;
      if(line.usageBasis && !validUsageBasis(line.usageBasis, line.freq)) delete line.usageBasis;
      const once = line.usageOnce;
      if(once && (!validUsageBasis(once, line.freq) || !["Weekly", "Fortnightly", "Monthly"].includes(line.freq) ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(once.month))) delete line.usageOnce;
    }
  } },
  { n: 62, name: "imported credit card statements by closing date", run: function(s){
    for(const [ym, review] of Object.entries(s.monthReviews || {})){
      if(!review?.cardStatements) continue;
      const accounts = [];
      for(const [id, saved] of Object.entries(review.cardStatements)){
        if(!id.trim()) continue;
        const byEnd = new Map();
        for(const statement of Array.isArray(saved) ? saved : [saved]){
          if(!validCardStatement(statement, ym)) continue;
          const record = { start:statement.start, end:statement.end, entries:statement.entries ?? null };
          if(statement.manualDates === true) record.manualDates = true;
          if(Number.isFinite(statement.override)) record.override = statement.override;
          if(statement.repayment) record.repayment = statement.repayment;
          if(byEnd.get(record.end)?.entries && !record.entries) continue;
          byEnd.set(record.end, record);
        }
        if(byEnd.size) accounts.push([id, [...byEnd.values()].sort((a,b) => a.end.localeCompare(b.end))]);
      }
      review.cardStatements = Object.fromEntries(accounts);
    }
  } },
  { n: 63, name: "saved payday plan", run: function(s){
    if(!validPaydayPlan(s.paydayPlan)) s.paydayPlan = null;
  } },
  { n: 64, name: "confirmed credit card statement repayments", run: function(s){
    for(const review of Object.values(s.monthReviews || {})){
      for(const statements of Object.values(review?.cardStatements || {})){
        for(const statement of statements){
          if(!validStatementRepayment(statement.repayment, statement.end)) delete statement.repayment;
        }
      }
    }
  } },
  { n: 65, name: "saved cash shortfall reminder", run: function(s){
    if(!validShortfallPlan(s.shortfallPlan)) s.shortfallPlan = null;
  } },
  { n: 66, name: "bill occurrence payment details", run: function(s){
    (s.transactions || []).forEach(function(row){
      const occurrence = row?.billOccurrence;
      if(!occurrence || typeof occurrence !== "object") return;
      if(!Number.isFinite(occurrence.expected) || occurrence.expected <= 0) delete occurrence.expected;
      if(occurrence.settled !== true) delete occurrence.settled;
    });
  } },
  { n: 67, name: "spending habit preferences", run: function(s){
    s.spendingHabits = habitSettings(s.spendingHabits);
  } },
  { n: 68, name: "saved money decisions", run: function(s){
    s.moneyDecisions = savedMoneyDecisions(s.moneyDecisions);
  } },
  { n:69, name:"household comparison preferences", run:function(s){
    const raw=s.reviewPreferences || {};
    const clean={};
    if(["ACT","NSW","NT","QLD","SA","TAS","VIC","WA"].includes(raw.region)) clean.region=raw.region;
    if(["bills","offset","quiet"].includes(raw.priority)) clean.priority=raw.priority;
    if(Array.isArray(raw.hidden)) clean.hidden=raw.hidden.filter(k=>typeof k==="string" && k.length<512).slice(-60);
    if(Array.isArray(raw.localDates)) clean.localDates=raw.localDates.filter(k=>typeof k==="string" && /^\d{4}-\d{2}-\d{2}$/.test(k)).slice(-60);
    const b=raw.baseline;
    if(b && /^\d{4}-\d{2}-\d{2}$/.test(b.date) && [b.net,b.loans,b.committed,b.bills].every(Number.isFinite)){
      clean.baseline={date:b.date,net:b.net,loans:b.loans,committed:b.committed,bills:b.bills};
    }
    s.reviewPreferences=clean;
  } }
];

export function migrateState(s){
  delete s._tabWrite;
  for(const step of MIGRATION_STEPS){
    try { step.run(s); }
    catch(cause){ throw new Error("Household upgrade step " + step.n + " failed", { cause }); }
  }
  if(!Array.isArray(s.recurringRules)) s.recurringRules = [];
  return s;
}

export var storageAvailable = true;
export var state;
export let startupStorageRecovery = null;
export let storageWriteProblem = null;
const storageProblemListeners = [];
export function onStorageWriteProblem(fn){ storageProblemListeners.push(fn); }
function writeProblem(error){ return error?.name === "QuotaExceededError" ? "full" : "unavailable"; }
function setWriteProblem(problem){
  storageAvailable = !problem;
  if(storageWriteProblem === problem) return;
  storageWriteProblem = problem;
  storageProblemListeners.forEach(fn => { try { fn(problem); } catch(e){} });
}

function parseHousehold(raw){
  const parsed = JSON.parse(raw);
  if(!Array.isArray(parsed?.income) || !parsed.home || typeof parsed.home !== "object" || Array.isArray(parsed.home)){
    throw new Error("Invalid saved household");
  }
  delete parsed._tabWrite;
  return parsed;
}

// Put the ancestry in the browser's saved record only. Backups and sync still use the household.
const TAB_WRITE = /^\{"_tabWrite":\{"id":"([a-z0-9-]+)","parent":"([a-z0-9-]*)"\},/;
function tabWrite(raw){ return typeof raw === "string" ? TAB_WRITE.exec(raw) : null; }
function savedBody(raw){
  const marker = tabWrite(raw);
  return marker ? "{" + raw.slice(marker[0].length) : raw;
}
let tabWriter, tabWriteCount = 0;
function localSaveText(body, parent){
  tabWriter ||= globalThis.crypto?.randomUUID?.() || genId("tab");
  const marker = { id:tabWriter + "-" + (++tabWriteCount).toString(36), parent:tabWrite(parent)?.[1] || "" };
  return '{"_tabWrite":' + JSON.stringify(marker) + "," + body.slice(1);
}

let original = null;
let storageRevision = null;
try { original = localStorage.getItem(STORAGE_KEY); }
catch { startupStorageRecovery = "unreadable"; }
if(!startupStorageRecovery){
  let candidate;
  try { candidate = original === null ? defaultState() : parseHousehold(original); }
  catch { startupStorageRecovery = "damaged"; }
  if(candidate){
    try { state = migrateState(candidate); }
    catch { startupStorageRecovery = "upgrade"; }
  }
}
if(startupStorageRecovery){
  storageAvailable = false;
  state = defaultState();
}else{
  storageRevision = original;
  // A failed write-back leaves the valid household in memory and the prior bytes on disk.
  const loaded = JSON.stringify(state);
  if(loaded !== savedBody(original)){
    try {
      const record = localSaveText(loaded, original);
      if(localStorage.getItem(STORAGE_KEY) === original){
        localStorage.setItem(STORAGE_KEY, record);
        storageRevision = record;
      }
    } catch(e){ setWriteProblem(writeProblem(e)); }
  }
  original = null;
}

export function damagedHouseholdCopy(){ return original; }
// Only a deliberate recovery can replace the unreadable copy. A second tab may have restored it
// while the user was opening a backup, so compare the original bytes immediately before writing.
export function saveRecoveredHousehold(household){
  if(original === null || !startupStorageRecovery) return "unavailable";
  try {
    if(localStorage.getItem(STORAGE_KEY) !== original) return "changed";
    localStorage.setItem(STORAGE_KEY, JSON.stringify(household));
    return "saved";
  } catch(e){ return writeProblem(e); }
}

// v3.171.0: told when the whole copy is replaced (sync, a backup, sample data) — not an edit anyone made here.
var replaced = [];
export function onStateReplaced(fn){ replaced.push(fn); }
// v3.298: counts every save and every replacement of the household, so what's worked out from it (the notifications, the
// advice) can be kept while nothing has changed instead of being worked out again on every page change.
export var stateVersion = 0;
export function setState(newState, source = "replace"){
  stateVersion++;
  state = newState;
  replaced.forEach(function(fn){ try { fn(source); } catch(e){} });
}

// Session-only revision guard: an older tab must never overwrite a newer saved copy.
// #269: and another tab's save is adopted here when this tab has nothing in progress, rather than every
// write anywhere (a startup save, a price refresh) stopping this tab saving. The guard stays the backstop:
// a storage event tells tabs about each other, but localStorage can't make two writes atomic.
var ownRevision = null; // the copy this tab last wrote itself (not one it loaded or adopted)
let ownParentRevision = null;
let lastUserWriteId = "", lastUserBase = null;
let mergeBaseRevision;
var lastSeen = storageRevision; // the newest saved copy this tab knows of: its own, adopted, or another tab's
var ownWasBackground = false; // whether that own write was a background one (nothing anyone typed rides on it)
var storageConflict = false;
export function hasTabSaveConflict(){ return storageConflict; }
var conflictListeners = [];
export function onStorageConflict(fn){ conflictListeners.push(fn); }
function flagConflict(reason){
  if(storageConflict) return;
  storageConflict = true;
  setStatus(false, reason === "overwritten" ? "Not saved — another tab saved over this tab’s last change" : "Not saved — another tab changed this household");
  conflictListeners.forEach(function(fn){ try { fn(reason); } catch(e){} });
}
function readStored(){ try { return localStorage.getItem(STORAGE_KEY); } catch(e){ return storageRevision; } }
export function checkStorageRevision(){
  if(storageConflict) return false;
  const stored = readStored();
  if(stored === storageRevision) return true;
  if(diverged(stored)){ markDivergence(stored); return false; }
  flagConflict("stale");
  return false;
}
export function storageChangedElsewhere(){ return readStored() !== storageRevision; }
// Work this tab holds that isn't in the saved copy: a typed field, an open editor or dialog. Each part of the app
// that can hold some says so here; a save this tab couldn't make counts too.
var pendingChecks = [];
export function onPendingWork(fn){ pendingChecks.push(fn); }
export function hasPendingWork(){
  if(storageConflict || startupStorageRecovery || storageWriteProblem) return true;
  return pendingChecks.some(function(fn){ try { return !!fn(); } catch(e){ return true; } });
}
// Take the saved copy as this tab's own. Only when nothing is pending, or someone chose to.
var adoptedListeners = [];
export function onAdopted(fn){ adoptedListeners.push(fn); }
export function adoptStoredCopy(){
  var stored = readStored(), parsed = null;
  if(stored === null || startupStorageRecovery || storageWriteProblem) return false;
  try { parsed = migrateState(parseHousehold(stored)); } catch { return false; }
  storageRevision = stored;
  lastSeen = stored;
  ownRevision = null;
  ownParentRevision = null;
  lastUserWriteId = "";
  lastUserBase = null;
  mergeBaseRevision = undefined;
  storageConflict = false;
  setState(parsed, "adopted");
  adoptedListeners.forEach(function(fn){ try { fn(); } catch(e){} });
  return true;
}
// StorageEvent.oldValue is what the browser replaced. The save's parent tells us what the
// writer actually read, even if both tabs read the same base and then wrote at the same time.
function diverged(incoming){
  if(ownRevision === null || lastSeen !== ownRevision) return false;
  const theirs = tabWrite(incoming), ours = tabWrite(ownRevision);
  if(!theirs || !ours || theirs[1] === ours[1] || theirs[2] === ours[1]) return false;
  if(!ownWasBackground) return true;
  // A background refresh can follow a real edit. If that refresh loses a race,
  // discard its bookkeeping only when the other tab saw the user's edit.
  return !!lastUserWriteId && theirs[2] !== lastUserWriteId && theirs[2] !== tabWrite(ownParentRevision)?.[1];
}
function markDivergence(incoming, oldValue){
  const theirs = tabWrite(incoming), parent = tabWrite(ownParentRevision);
  // Keep the first known common base when the other tab makes more edits before review.
  if(mergeBaseRevision === undefined){
    if((parent && theirs?.[2] === parent[1]) || (typeof oldValue === "string" && oldValue === ownParentRevision)){
      mergeBaseRevision = ownParentRevision;
    }else if(lastUserBase && theirs?.[2] === tabWrite(lastUserBase)?.[1]){
      mergeBaseRevision = lastUserBase;
    }else mergeBaseRevision = null;
  }
  flagConflict("overwritten");
}

export function takeOtherTabsSave(oldValue, newValue){
  var stored = readStored();
  if(stored === storageRevision) return "same";
  // A lost background write (a price, the cash rate, the activity log) is fetched or recorded again; only a lost
  // save someone made stops this tab. Otherwise it's simply an older copy than the other tab's.
  const incoming = typeof newValue === "string" ? newValue : stored;
  const hasNewMarker = tabWrite(incoming)?.[1] !== tabWrite(ownRevision)?.[1];
  const lost = diverged(incoming) || (!hasNewMarker && ownRevision !== null && !ownWasBackground &&
    lastSeen === ownRevision && typeof oldValue === "string" && oldValue !== ownRevision);
  if(lost){ markDivergence(incoming, oldValue); lastSeen = incoming; return "overwritten"; }
  lastSeen = typeof newValue === "string" ? newValue : stored;
  if(hasPendingWork()) return "pending";
  return adoptStoredCopy() ? "adopted" : "pending";
}
// Before a background refresh (prices, the cash rate) changes anything: start from the saved copy, so the
// refresh can't write back an older one. False when this tab is mid-edit — the refresh waits for another time.
export function freshForBackground(){
  // Pending work matters even when this tab is the only writer: a refresh can redraw
  // an invalid or incomplete field from its saved value and erase the draft.
  if(hasPendingWork()) return false;
  if(!storageChangedElsewhere()) return true;
  return adoptStoredCopy();
}
export function reviewTabChanges(){
  const latest = readStored();
  if(latest === null || latest === storageRevision) return null;
  if(diverged(latest)) markDivergence(latest);
  const base = mergeBaseRevision === undefined ? storageRevision : mergeBaseRevision;
  if(base === null) return null;
  try { return { latest, local:JSON.stringify(state), base:parseHousehold(base), theirs:parseHousehold(latest) }; }
  catch { return null; }
}
export function saveTabMerge(review, merged){
  if(readStored() !== review.latest || JSON.stringify(state) !== review.local) return "changed";
  return writeHousehold(merged, review.latest, false, false) ? "saved" : "blocked";
}
// A random id for this browser, kept in its own storage (never in a backup's meaning of "who").
export function deviceId(){
  try{
    var id = localStorage.getItem("wealthPlanner.deviceId");
    if(!id){ id = "dev" + randomIdSuffix(); localStorage.setItem("wealthPlanner.deviceId", id); }
    return id;
  }catch(e){ return "unknown"; }
}
// v3.134.0: told after each save reaches storage (folder sync marks itself as having changes), with
// { background } — whether it was a save nobody made (a refresh), which the activity log must not credit to anyone.
var afterSave = [];
var depositAssetRevision = 0;
export function onSaved(fn){ afterSave.push(fn); }
// { background: true }: a save nobody asked for (startup, a refresh). It never overwrites another tab's save and
// never raises the conflict — it catches up with the saved copy instead, when nothing here is pending.
export function persist(opts, committing = false){
  stateVersion++;
  if(startupStorageRecovery || (opts?.background && storageWriteProblem)) return false;
  try{
    if(opts && opts.background){
      if(storageChangedElsewhere()){
        if(!storageConflict && !hasPendingWork()) adoptStoredCopy();
        return false;
      }
    }
    if(!checkStorageRevision()) return false;
    return writeHousehold(state, storageRevision, !!opts?.background, committing);
  }catch(e){ return reportSaveProblem(e); }
}
function writeHousehold(copy, expected, background, committing){
  try{
    var depositChanged = syncLinkedPurchaseDeposits(copy, genId, localDateStr());
    if(depositChanged) depositAssetRevision++;
    // #269: a background save that changes nothing isn't written — a new savedAt alone is a change to every tab.
    if(background && !storageConflict && JSON.stringify(copy) === savedBody(storageRevision)) return true;
    // Save before returning: a reload or a closed tab cannot discard a delayed write.
    copy.savedAt = new Date().toISOString();
    copy.savedBy = deviceId();
    var who = localStorage.getItem("wealthPlanner.devicePerson");
    if(who) copy.savedByName = who; else delete copy.savedByName;
    var next = localSaveText(JSON.stringify(copy), expected);
    // Check again after assembling the record. The ancestry catches an intervening write
    // if the two tabs still reach setItem from the same parent.
    if(readStored() !== expected){ checkStorageRevision(); return false; }
    localStorage.setItem(STORAGE_KEY, next);
    ownParentRevision = expected;
    storageRevision = next;
    ownRevision = next;
    ownWasBackground = background;
    if(!background){
      lastUserWriteId = tabWrite(next)[1];
      lastUserBase = expected;
    }
    lastSeen = next;
    storageConflict = false;
    mergeBaseRevision = undefined;
    setWriteProblem(null);
    if(copy !== state) setState(copy, "tab-merge");
    setStatus(true, "Saved " + new Date().toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}));
    var saved = { background: ownWasBackground };
    afterSave.forEach(function(fn){ try { fn(saved); } catch(err){} });
    if(depositChanged && !committing) notifyCommit(["assets", "purchases", "transactions"]);
    return true;
  }catch(e){ return reportSaveProblem(e); }
}
function reportSaveProblem(error){
  const problem = writeProblem(error);
  setWriteProblem(problem);
  setStatus(false, problem === "full" ? "Not saved — browser storage is full" : "Not saved — storage unavailable");
  return false;
}
export function retryHouseholdSave(){ return !!storageWriteProblem && persist(); }
// ---------------- Commits (v3.204.1, item 235c) ----------------
// An edit says what it touched: commit(["transactions", "accounts"]) saves (persist) and tells everyone
// listening (onCommit) which parts of `state` changed — top-level keys — so a view that reads none of them
// can stay as it is (item 236). persist() on its own is an edit that didn't say: listeners hear ["*"],
// meaning anything may have changed. A new edit uses commit with what it touches; npm run check counts
// the bare persist() calls left in each file and fails if a file gains one (eslint-rules/ratchet.json).
var commitListeners = [];
export function onCommit(fn){ commitListeners.push(fn); }
function notifyCommit(keys, viewOptions){
  commitListeners.forEach(function(fn){ try { fn(keys, viewOptions); } catch(err){} });
}
export function commit(touched, opts){
  var depositBefore = depositAssetRevision;
  if(!persist(opts, true)) opts?.rollback?.();
  var t = Array.isArray(touched) && touched.length ? touched.slice() : ["*"];
  if(depositBefore !== depositAssetRevision && !t.includes("*")){
    if(!t.includes("assets")) t.push("assets");
    if(!t.includes("purchases")) t.push("purchases");
  }
  notifyCommit(t, opts?.views);
  return t;
}
export function saveSpendingHabit(key, rule){
  const previous = state.spendingHabits;
  state.spendingHabits = habitSettings({ ...previous, [key]:rule });
  let saved = true;
  commit(["spendingHabits"], { rollback(){ saved = false; state.spendingHabits = previous; } });
  return saved;
}
export function commitAppendedTransactions(previousLength){
  let saved = true;
  commit(["transactions"], { rollback(){
    state.transactions.splice(previousLength);
    saved = false;
  } });
  return saved;
}
export function storeGoalContribution(id, followup){
  const goal = state.savingsGoals.find(row => row.id === id);
  if(!goal) return false;
  const previous = goal.contributionFollowup;
  goal.contributionFollowup = followup;
  commit(["savingsGoals"], { rollback: () => {
    if(previous === undefined) delete goal.contributionFollowup;
    else goal.contributionFollowup = previous;
  } });
  return goal.contributionFollowup === followup;
}

export function storeMoneyDecision(record, expected){
  const previous = state.moneyDecisions;
  const current = previous.find(row => row.id === record.id);
  if(current !== expected) return false;
  const revised = savedMoneyDecisions([record])[0];
  if(!revised) return false;
  const next = current ? previous.map(row => row === current ? revised : row) : previous.concat(revised);
  state.moneyDecisions = next;
  commit(["moneyDecisions"], { rollback:() => { state.moneyDecisions = previous; } });
  return state.moneyDecisions === next;
}

export function savePlannedProject(project){
  const previous = state.projects;
  if(previous.some(row => row.id === project.id)) return false;
  const projects = previous.concat(project);
  state.projects = projects;
  commit(["projects"], { rollback: () => { state.projects = previous; } });
  return state.projects === projects;
}

export function updatePlannedPaymentDate(project, item, date){
  const previous = state.projects;
  if(!previous.includes(project) || project.archived || !project.items?.includes(item)) return false;
  const next = { ...project, items:project.items.map(row => row === item ? { ...row, paymentDate:date } : row) };
  const updated = previous.map(row => row === project ? next : row);
  state.projects = updated;
  commit(["projects"], { rollback:() => { state.projects = previous; } });
  return state.projects === updated;
}

export function storeCashWhatIfs(rows){
  const previous = state.cashWhatIfs;
  state.cashWhatIfs = rows;
  commit(["cashWhatIfs"], { rollback: () => { state.cashWhatIfs = previous; } });
  return state.cashWhatIfs === rows;
}

export function savePaydayPlan(plan){
  if(plan && !validPaydayPlan(plan)) return false;
  const previous = state.paydayPlan;
  state.paydayPlan = plan;
  commit(["paydayPlan"], { rollback: () => { state.paydayPlan = previous; } });
  return state.paydayPlan === plan;
}

export function saveShortfallPlan(plan){
  if(plan && !validShortfallPlan(plan)) return false;
  const previous = state.shortfallPlan;
  state.shortfallPlan = plan;
  commit(["shortfallPlan"], { rollback:() => { state.shortfallPlan = previous; } });
  return state.shortfallPlan === plan;
}

export function updateOffsetPlanning(patch){
  const previous = state.offsetPlanning;
  state.offsetPlanning = { ...previous, ...patch };
  commit(["offsetPlanning"], { rollback: () => { state.offsetPlanning = previous; } });
}

export function setStatus(ok, text){
  document.getElementById("statusDot").className = "status-dot" + (ok ? "" : " warn");
  document.getElementById("statusText").textContent = text;
  // v3.138.0: a mid-width header shows only the dot; the words stay on hover (and in the DOM for screen readers).
  var chip = document.getElementById("statusChip");
  if(chip) chip.title = text;
  // v3.140.0: a phone shows no saved chip — the avatar carries a dot when a save didn't go through.
  var dot = document.getElementById("avatarDot");
  if(dot){ dot.hidden = !!ok; dot.title = ok ? "" : text; }
}

// Mirrors calc/accounts.js resolveLink(), reduced to "is it still there".
function linkExists(link, s){
  var i = String(link).indexOf(":"), kind = link.slice(0, i), id = link.slice(i + 1);
  if(kind === "asset") return (s.assets || []).some(function(a){ return a && a.category === "Cash" && a.id === id; });
  if(kind === "debt") return (s.debts || []).some(function(d){ return d && d.id === id; });
  if(kind === "offset" || kind === "loan") return (s.properties || []).some(function(p){ return (p.loans || []).some(function(l){ return l.id === id; }); });
  if(kind === "property") return (s.properties || []).some(function(p){ return p && p.id === id; });
  return false;
}
// ---------------- Migration ----------------
// Run from migrateState(). Gives Cash assets and debts the ids a link needs, maps the old
// "debit" type to "everyday", and — once — joins each account to the record that's obviously its
// balance: same name, or the account's name appearing as a whole word in the record's ("Bank One"
// → "Sam's savings (Bank One)"), when exactly one record matches. Ambiguous ones are left for the
// person to pick. Once, because unlinking an account afterwards has to stay unlinked.
function migrateAccounts(s){
  // v3.128.0: every holding, not only cash, so each has a detail page to link to.
  (s.assets || []).forEach(function(a){ if(a && !a.id) a.id = genId("as"); });
  (s.debts || []).forEach(function(d){ if(d && !d.id) d.id = genId("debt"); });
  (s.accounts || []).forEach(function(a){
    if(["everyday", "savings", "offset", "credit", "loan", "agent"].indexOf(a.type) === -1) a.type = "everyday";
    if(a.link && !linkExists(a.link, s)) a.link = "";
    if(a.limit != null && !(Number(a.limit) >= 0)) delete a.limit;
  });
  if(s.accountsLinked) return;
  s.accountsLinked = true;
  var taken = {};
  (s.accounts || []).forEach(function(a){ if(a.link) taken[a.link] = true; });
  var norm = function(x){ return String(x || "").trim().toLowerCase(); };
  var wordIn = function(needle, hay){
    needle = norm(needle); hay = norm(hay);
    if(!needle) return false;
    var esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(^|[^a-z0-9])" + esc + "([^a-z0-9]|$)").test(hay);
  };
  (s.accounts || []).forEach(function(a){
    if(a.link || !a.name || a.type === "agent") return;
    var pool = a.type === "credit"
      ? (s.debts || []).map(function(d){ return { key: "debt:" + d.id, name: d.what }; })
      : (s.assets || []).filter(function(x){ return x && x.category === "Cash"; }).map(function(x){ return { key: "asset:" + x.id, name: x.what }; });
    pool = pool.filter(function(p){ return !taken[p.key]; });
    var exact = pool.filter(function(p){ return norm(p.name) === norm(a.name); });
    var hits = exact.length ? exact : pool.filter(function(p){ return wordIn(a.name, p.name); });
    if(hits.length === 1){ a.link = hits[0].key; taken[hits[0].key] = true; }
  });
}
// Do not roll back unrelated changes made while the undo toast was visible.
// A short in-memory history. Never replay a change across sync, restore or household switches.
const recentBatches=[];
onStateReplaced(()=>{ recentBatches.length=0; });
export function undoChoices(){
  return recentBatches.map(entry=>({message:entry.message,undo:entry.undo,available:entry.current()}));
}
export function saveBatch(keys,message,change){
  const snapshot = ()=>JSON.stringify(keys.map(k=>state[k]));
  const restore = value=>JSON.parse(value).forEach((v,i)=>{ state[keys[i]]=v; });
  const before = snapshot();
  if(change(state) === false){ restore(before); return false; }
  let ok = true;
  commit(keys,{rollback(){ restore(before); ok=false; }});
  if(!ok) return false;
  const after = snapshot();
  const entry={message,current:()=>snapshot()===after,undo(){
    if(!recentBatches.includes(entry) || !entry.current()){ showToast("Records changed. Review the latest values before editing."); return; }
    restore(before);
    commit(keys,{rollback(){ restore(after); ok=false; }});
    if(ok) recentBatches.splice(recentBatches.indexOf(entry),1);
  }};
  recentBatches.unshift(entry);
  if(recentBatches.length>6) recentBatches.pop();
  showUndoToast(message,entry.undo);
  return true;
}
