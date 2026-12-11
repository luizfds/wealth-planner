import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { propertyTargets, propertyOf, isPropertyMoney, purchaseFromTransactions, linkTransaction, linkEffect, propertySuggestions, lineSuggestions,
  setLineProperty, moveToProperty, settlementCheck, settlementPaymentCandidates, costTransactions, propertyYear, spendingTransactions, propertyPaymentTarget, purchaseBillBalance } from "../src/calc/propertymoney.js";
import { nextDepositPayment, purchaseFigures, purchaseInstalments, scheduledPurchaseCosts, separatePurchaseBills, settlePurchase, syncDepositAsset, syncLinkedPurchaseDeposits } from "../src/calc/purchase.js";
import { liquidityForecast, purchaseBillCommitments, settlementCommitments } from "../src/calc/liquidity.js";
import { forecastInputs } from "../src/calc/dailyforecast.js";
import { confirmPurchaseBillInvoice, linkedBorrowingCosts, linkPurchaseBillCost, purchaseBillCostChoices, purchaseBillCostRecord } from "../src/calc/propertymoney.js";

// Invented household: buying 1 Example St (a home), owning 2 Sample Rd (an investment).
function household(){
  return {
    purchases: [{ id: "buy1", what: "1 Example St", kind: "PPOR", price: 800000, deposit: 60000, contractDate: "2026-10-01", settlementDate: "2027-01-15",
      costs: [{ id: "bp", what: "Building & pest inspection", amount: 0, kind: "purchase" }, { id: "conv", what: "Conveyancer", amount: 0, kind: "purchase" },
        { id: "lf", what: "Loan fees", amount: 600, kind: "loan", financed: true }] }],
    properties: [{ id: "ip1", what: "2 Sample Rd", kind: "IP", expenses: [{ id: "rep", what: "Repairs", amount: 500, freq: "Yearly" }, { id: "rates", what: "Council rates", amount: 250, freq: "Quarterly" }] }],
    shared: [{ id: "groc", what: "Groceries", amount: 200, freq: "Weekly" }, { id: "hr", what: "Council rates", amount: 500, freq: "Quarterly" }, { id: "rent", what: "Rent", amount: 1800, freq: "Monthly" }],
    transactions: [
      { id: "t1", date: "2026-11-09", amount: 500, what: "Building & pest report", account: "Card A" },
      { id: "t2", date: "2026-11-18", amount: 58000, what: "House deposit", account: "Offset" },
      { id: "t3", date: "2026-11-20", amount: 600, what: "EXAMPLE LAWYERS TRUST", account: "Everyday" },
      { id: "t4", date: "2026-10-02", amount: 300, what: "FIXIT PLUMBING", linkedExpenseId: "rep" },
      { id: "t5", date: "2026-10-20", amount: 200, what: "FIXIT PLUMBING", linkedExpenseId: "rep" },
      { id: "t6", date: "2026-11-09", amount: 300, what: "FIXIT PLUMBING", linkedExpenseId: "groc" },
      { id: "t7", date: "2026-11-10", amount: 184, what: "Shop One", linkedExpenseId: "groc" }
    ],
    incomeLog: []
  };
}

test("every property a dollar can be for: a purchase in progress, a home, an investment", function(){
  var st = household();
  st.properties.push({ id: "home2", what: "3 Sold Ln", kind: "PPOR", soldDate: "2025-01-01" });
  var t = propertyTargets(st);
  assert.deepEqual(t.map(x => [x.id, x.kind, x.home]), [["buy1", "purchase", true], ["ip1", "investment", false]], "a sold property isn't offered");
  assert.match(t[0].sub, /Your home · buying, settles 15 Jan/);
});

test("linking a purchase's cost: it reads as the property's, its cost is paid from the transaction, and undo puts it back", function(){
  var st = household(), t = st.transactions[0];
  var undo = linkTransaction(st, t, { type: "purchase", id: "buy1", cost: "bp" });
  assert.deepEqual([t.forProperty, t.forCost, t.linkedExpenseId], ["buy1", "bp", null]);
  var o = propertyOf(t, st);
  assert.deepEqual([o.name, o.kind, o.what, o.capital], ["1 Example St", "purchase", "Building & pest inspection", true]);
  assert.ok(isPropertyMoney(t, st), "kept out of spending");
  var f = purchaseFromTransactions(st, st.purchases[0]);
  var bp = f.purchase.costs.find(c => c.id === "bp");
  assert.deepEqual([bp.paid, bp.amount, bp.byTx, f.count, f.paidByTx], [true, 500, 1, 1, 500]);
  assert.equal(st.purchases[0].costs[0].paid, undefined, "the stored cost isn't changed");
  undo();
  assert.ok(!("forProperty" in t) && !("forCost" in t));
  assert.equal(propertyOf(t, st), null);
});

test("an instalment leaves the rest of the invoice in the settlement forecast", function(){
  const st = household(), p = st.purchases[0], cost = p.costs[1];
  cost.amount = 1200;
  const add = (date, amount) => st.transactions.push({ date, amount, forProperty:p.id, forCost:cost.id });
  const figures = today => purchaseFigures(purchaseFromTransactions(st, p, today).purchase, today, null);
  const balance = today => {
    const f = figures(today);
    return [f.costsPaid, f.costsToPay, f.costs.find(c => c.id === cost.id).paid];
  };

  add("2026-11-10", 400);
  add("2026-12-10", 800);
  assert.deepEqual(balance("2026-11-20"), [400, 800, false]);
  const plan = settlementCommitments(st, "2026-11-20")[0];
  assert.equal(plan.figures.costsToPay, 800);
  assert.equal(plan.amount, -(p.price - p.deposit + 800), "the settlement month includes just the unpaid part");
  assert.equal(settlementCheck(st, p, "2026-11-20").rows.find(r => r.raw.id === cost.id).amount, 1200);
  assert.match(linkEffect({ ...st, transactions:[] }, { amount:400 }, { type:"purchase", id:p.id, cost:cost.id }).lines[0][1], /Applies \$400.00 to Conveyancer/);

  cost.amount = 400;
  assert.deepEqual(balance("2026-11-20"), [400, 0, true], "a lower final total can close the balance");
  cost.amount = 1200;
  assert.deepEqual(balance("2026-12-10"), [1200, 0, true]);
  add("2026-12-11", -0.25);
  assert.deepEqual(balance("2026-12-11"), [1199.75, 0.25, false], "a refund reopens the unpaid amount to the cent");
  cost.amount = 1100;
  assert.equal(figures("2026-12-11").costs.find(c => c.id === cost.id).amount, 1199.75, "linked actuals can exceed the estimate");
  cost.tbc = true;
  assert.deepEqual(balance("2026-12-11"), [1199.75, 0, false], "a cost with an unknown total stays open");
  assert.equal(figures("2026-12-11").toConfirm, 1);
  assert.equal(figures("2026-12-11").financed, 600);
  assert.equal(cost.amount, 1100, "figures leave the stored estimate alone");
});

test("linked deposit payments update the held asset and settlement once selected", function(){
  const st = household(), p = st.purchases[0], today = "2026-11-20";
  p.loanAmount = 740000;
  p.depositTarget = 60000;
  p.costs = [];
  const id = () => "deposit-held";
  const figures = () => settlementCommitments(st, today)[0].figures;
  const add = (id, date, amount) => st.transactions.push({ id, date, amount, forProperty:p.id, forCost:"deposit" });
  add("first", "2026-11-10", 10000);
  add("future", "2026-12-13", 50000);
  syncDepositAsset(st, p, id, today);
  assert.equal(st.assets[0].amount, 60000, "a manual deposit remains authoritative");
  assert.equal(figures().cashNeeded, 0);
  p.depositFromTransactions = true;
  syncLinkedPurchaseDeposits(st, id, today);
  assert.equal(st.assets[0].amount, 10000, "only cleared deposit payments are held");
  assert.equal(figures().cashNeeded, 50000, "the rest of the deposit remains in the cash to bring");
  assert.equal(nextDepositPayment(purchaseFromTransactions(st, p, today).deposit), 50000);
  add("refund", "2026-11-15", -10000);
  syncLinkedPurchaseDeposits(st, id, today);
  assert.equal(st.assets.length, 0);
  assert.equal(figures().cashNeeded, 60000);
  p.depositFromTransactions = false;
  syncDepositAsset(st, p, id, today);
  assert.equal(st.assets[0].amount, 60000);
  assert.equal(p.deposit, 60000, "the original manual figure was preserved");

  const justAdded = { what:"Example vehicle", category:"Vehicle" };
  st.assets.push(justAdded);
  st.purchases.push({ id:"no-deposit", deposit:"" });
  assert.equal(syncLinkedPurchaseDeposits(st, id, today), false);
  assert.ok(st.assets.includes(justAdded), "a purchase without a deposit asset never takes over an asset without an ID");
});

test("a linked settlement payment offsets the forecast and carries over when the purchase settles", function(){
  const st = household(), p = st.purchases[0], today = "2027-01-15";
  p.loanAmount = 690000;
  p.costs = [{ id:"legal", what:"Conveyancing", amount:1200 }];
  p.settlementStatementCash = 51200;
  const payment = { id:"closing", date:today, amount:51200, what:"Example conveyancer payment", linkedExpenseId:"groc" };
  st.transactions.push(payment, { id:"split", date:today, amount:51200, splitGroup:"split" });
  assert.deepEqual(settlementPaymentCandidates(st, p, today, 51200, "").map(t => t.id), ["closing"]);
  const undo = linkTransaction(st, payment, { type:"purchase", id:p.id, cost:"settlement" });
  const f = settlementCommitments(st, today)[0].figures;
  assert.equal(f.cashAtSettlement, 51200, "the comparison retains the calculated total");
  assert.equal(f.cashNeeded, 0, "the bank debit is no longer a future payment");
  assert.ok(!spendingTransactions(st).includes(payment));
  undo();
  assert.equal(payment.linkedExpenseId, "groc");
  linkTransaction(st, payment, { type:"purchase", id:p.id, cost:"settlement" });
  const fed = purchaseFromTransactions(st, p, today).purchase;
  const property = settlePurchase(st, fed, today, key => key);
  moveToProperty(st, p.id, property.id, p);
  assert.equal(property.settlementStatementCash, 51200);
  assert.equal(payment.forWhat, "Settlement payment");
  assert.ok(isPropertyMoney(payment, st));
});

test("a separate purchase bill follows the property and is forecast once for the unpaid amount", function(){
  const st = household(), p = st.purchases[0], today = "2026-11-20";
  p.loanAmount = 740000;
  p.costs = [{ id:"legal", what:"Conveyancing", amount:1200, kind:"purchase" }, { id:"reg", what:"Transfer registration", amount:200, kind:"purchase" }];
  const prepayment = { id:"first", date:today, amount:400, forProperty:p.id, forCost:"legal" };
  st.transactions.push(prepayment);
  const fed = purchaseFromTransactions(st, p, today).purchase;
  const result = separatePurchaseBills(purchaseFigures(fed, today, null), new Map([
    ["legal", {dueDate:"2026-12-09", accountId:"everyday"}]
  ]));
  assert.equal(result.figures.cashAtSettlement, 200);
  assert.equal(result.figures.paySeparately, 800);
  const property = settlePurchase(st, fed, today, key => key);
  property.purchaseBills = result.bills;
  moveToProperty(st, p.id, property.id, p);
  assert.ok(property.acquisitionCosts.some(c => c.what === "Conveyancing" && c.amount === 1200));
  assert.deepEqual(purchaseBillCommitments(st, today).map(e => [e.date, e.amount]), [["2026-12-09", -800]]);
  const months = [{ year:2026, month:11, net:0 }, { year:2026, month:12, net:0 }];
  assert.deepEqual(liquidityForecast({ ...st, today, months, startCash:10000 }).months.map(m => m.net), [0, -800]);
  const account = { id:"everyday", name:"Everyday", type:"everyday" };
  assert.deepEqual(forecastInputs(st, account, today, 90).events.filter(e => e.kind === "purchase-bill").map(e => [e.date, e.amount]), [["2026-12-09", -800]]);
  assert.equal(forecastInputs(st, { ...account, id:"other" }, today, 90).events.some(e => e.kind === "purchase-bill"), false);

  const payment = { id:"second", date:today, amount:800 };
  st.transactions.push(payment);
  const undo = linkTransaction(st, payment, propertyPaymentTarget(st, property.id, "legal", true));
  assert.equal(propertyOf(payment, st).what, "Conveyancing");
  assert.equal(isPropertyMoney(payment, st), true);
  assert.deepEqual(purchaseBillCommitments(st, today), []);
  undo();
  assert.equal(purchaseBillCommitments(st, "2026-12-10")[0].date, "2026-12-10", "an overdue bill stays in the forecast");
});

test("dated Buying costs use their remaining balance and stay out of cash at settlement", function(){
  const st = household(), p = st.purchases[0], today = "2026-11-20";
  p.loanAmount = 700000;
  p.settlementAccountId = "settlement";
  p.costs = [
    { id:"legal", what:"Conveyancing", amount:1200, dueDate:"2026-12-29", paidFrom:"everyday" },
    { id:"search", what:"Searches", amount:250, dueDate:"2026-11-19", paidFrom:"everyday" },
    { id:"register", what:"Registration", amount:200, dueDate:p.settlementDate, paidFrom:"everyday" },
    { id:"not-dated", what:"Adjustments", amount:100 },
    { id:"withheld", what:"Loan fee", amount:300, kind:"loan", withheld:true, dueDate:"2026-12-01" }
  ];
  st.transactions = [{ id:"part", date:today, amount:300, forProperty:p.id, forCost:"legal" }];
  const months = [11, 12, 1].map(month => ({ year:month === 1 ? 2027 : 2026, month, net:0 }));
  const run = () => liquidityForecast({ ...st, today, months, startCash:50000 });
  assert.deepEqual(run().months.map(m => m.net), [-250, -900, -40600]);
  assert.equal(run().earmarked, 41750);
  const account = { id:"everyday", name:"Everyday", type:"everyday" };
  assert.deepEqual(forecastInputs(st, account, today, 90).events.filter(e => e.kind === "purchase-bill").map(e => [e.date, e.dueDate, e.amount]),
    [["2026-12-29","2026-12-29",-900], [today,"2026-11-19",-250]]);
  const settlement = forecastInputs(st, { ...account, id:"settlement" }, today, 90).events.filter(e => e.kind === "settlement");
  assert.deepEqual(settlement.map(e => [e.date,e.amount]), [["2027-01-15",-40600]]);
  st.transactions.push({ id:"rest", date:today, amount:900, forProperty:p.id, forCost:"legal" });
  assert.deepEqual(run().months.map(m => m.net), [-250, 0, -40600]);
  p.settlementDate = "";
  assert.deepEqual(run().months.map(m => m.net), [-250, 0, -200]);
});

test("instalments keep their balance and transaction links through settlement", function(){
  const st = household(), purchase = st.purchases[0], today = "2026-11-20";
  purchase.loanAmount = 740000;
  const instalments = [{id:"first",amount:600,dueDate:"2026-11-23"},{id:"last",amount:1800,dueDate:"2026-12-21"}];
  purchase.costs = [{id:"legal",what:"Conveyancing",amount:2400,instalments,paidFrom:"everyday"}];
  st.transactions = [{forProperty:purchase.id,forCost:"legal",amount:200,date:today}];
  assert.deepEqual(settlementCommitments(st,today)[0].payments.map(row=>[row.date,row.amount]), [["2026-11-23",-400],["2026-12-21",-1800]]);
  const bankPayment = {amount:1800,date:today};
  const undo = linkTransaction(st,bankPayment,{type:"purchase",id:purchase.id,cost:"legal",instalmentId:"last"});
  st.transactions.push(bankPayment);
  assert.deepEqual(settlementCommitments(st,today)[0].payments.map(row=>[row.date,row.amount]), [["2026-11-23",-400]]);
  const fed = purchaseFromTransactions(st,purchase,today).purchase;
  const figures = purchaseFigures(fed,today,null);
  const {bills} = separatePurchaseBills(figures,scheduledPurchaseCosts(figures,purchase.settlementDate));
  const property = settlePurchase(st,fed,today,key=>key,bills);
  moveToProperty(st,purchase.id,property.id,purchase);
  assert.equal(bankPayment.forInstalment,"last");
  assert.deepEqual(property.purchaseBills[0].instalments,instalments);
  assert.deepEqual(purchaseBillCommitments(st,today).map(row=>[row.date,row.amount]), [["2026-11-23",-400]]);
  undo();
  assert.equal(bankPayment.forInstalment,undefined);
  const adjusted = purchaseInstalments(instalments,1000,200);
  assert.deepEqual(adjusted.entries.map(row=>row.remaining),[400,400],"a corrected invoice caps the schedule");
  assert.equal(adjusted.unscheduled,0);
});

test("an unconfirmed invoice stays open and the forecast uses only a known estimate or final amount", function(){
  const st = household(), p = st.purchases[0], today = "2026-11-20";
  p.loanAmount = 740000;
  p.costs = [
    { id:"estimate", what:"Conveyancing", amount:1200, tbc:true, kind:"purchase" },
    { id:"unknown", what:"Post-settlement search", amount:0, tbc:true, kind:"purchase" }
  ];
  const existing = { id:"first", date:today, amount:200, forProperty:p.id, forCost:"unknown" };
  st.transactions.push(existing);
  const fed = purchaseFromTransactions(st, p, today).purchase;
  const when = {dueDate:"2026-12-09", accountId:"everyday"};
  const { bills, figures } = separatePurchaseBills(purchaseFigures(fed, today, null),
    new Map([["estimate",when], ["unknown",when]]));
  assert.equal(figures.cashAtSettlement, 0);
  assert.equal(figures.unpricedSeparateBills, 1);
  assert.deepEqual(bills.map(bill => [bill.amount, bill.invoicePending]), [[1200,true], [null,true]]);
  let nextId = 0;
  const property = settlePurchase(st, fed, today, key => key + (++nextId), bills);
  moveToProperty(st, p.id, property.id, p);
  const months = [{ year:2026, month:11, net:0 }, { year:2026, month:12, net:0 }];
  const forecast = () => liquidityForecast({ ...st, today, months, startCash:10000 });
  assert.equal(forecast().months[1].net, -1200);
  assert.match(forecast().missing.join(), /Post-settlement search needs a confirmed invoice total/);
  const [estimate, unknown] = property.purchaseBills;
  assert.deepEqual(purchaseBillBalance(st,property,unknown,today), { paid:200, remaining:0, pending:true, open:true });
  const account = { id:"everyday", name:"Everyday", type:"everyday" };
  const accountForecast = forecastInputs(st, account, today, 90);
  assert.deepEqual(accountForecast.events.filter(e => e.kind === "purchase-bill").map(e => e.amount), [-1200]);
  assert.deepEqual(accountForecast.unpricedPurchaseBills.map(e => e.what), ["1 Example St · Post-settlement search"]);
  st.transactions.push({ id:"invoice", date:today, amount:950, forProperty:property.id, forCost:estimate.id });
  assert.equal(forecast().months[1].net,-250);
  assert.equal(confirmPurchaseBillInvoice(property, estimate, 950), true);
  assert.equal(confirmPurchaseBillInvoice(property, unknown, 480), true);
  assert.equal(purchaseBillCostRecord(property, estimate).amount, 950);
  assert.equal(purchaseBillCostRecord(property, unknown).amount, 480);
  assert.equal(property.acquisitionCosts.length, 2);
  assert.equal(purchaseBillBalance(st,property,estimate,today).open,false);
  assert.equal(forecast().months[1].net,-280);
  assert.equal(forecast().missing.some(text => text.includes("confirmed invoice total")),false);
});

test("final loan invoices replace their own estimates and preserve the other borrowing costs", function(){
  const st = household(), p = st.purchases[0], today = "2026-11-20";
  p.loanAmount = 740000;
  p.costs = [
    { id:"estimate", what:"Valuation fee", amount:300.25, tbc:true, kind:"loan" },
    { id:"unknown", what:"Loan administration fee", amount:0, tbc:true, kind:"loan" },
    { id:"other", what:"LMI", amount:600, kind:"loan", financed:true }
  ];
  const { bills } = separatePurchaseBills(purchaseFigures(p,today,null), new Map([["estimate",{}], ["unknown",{}], ["other",{}]]));
  const property = settlePurchase(st,p,today,key => key,bills);
  const [estimate, unknown] = property.purchaseBills;
  const [loan] = property.loans;
  assert.equal(loan.borrowingCosts, 900.25);
  assert.equal(loan.balance, 740600);
  assert.equal(linkedBorrowingCosts(property,loan.id), 300.25);
  assert.equal(confirmPurchaseBillInvoice(property,estimate,200.50), true);
  assert.equal(confirmPurchaseBillInvoice(property,unknown,50.15), true);
  assert.equal(loan.borrowingCosts, 850.65);
  assert.equal(confirmPurchaseBillInvoice(property,estimate,200.50), true);
  assert.equal(loan.borrowingCosts, 850.65);
  assert.equal(confirmPurchaseBillInvoice(property,unknown,0), true);
  assert.equal(loan.borrowingCosts, 800.50);
  assert.equal(linkedBorrowingCosts(property,loan.id), 200.50);
  assert.deepEqual(property.acquisitionCosts, []);
});

test("an older bill updates only the cost record expressly linked during review", function(){
  const legal = { id:"ac", what:"Conveyancing", amount:1200 };
  const loan = { id:"ln", borrowingCosts:900 };
  const first = { id:"first", what:"Conveyancing", amount:950 };
  const second = { id:"second", what:"Loan fee", amount:200 };
  const third = { id:"third", what:"Title search", amount:null, invoicePending:true };
  const property = { acquisitionCosts:[legal], loans:[loan], purchaseBills:[first,second,third] };
  assert.equal(confirmPurchaseBillInvoice(property,first,950), true);
  assert.equal(legal.amount,1200);
  const undo = linkPurchaseBillCost(property,first,"acquisition:ac",0);
  assert.equal(legal.amount,950);
  assert.equal(linkPurchaseBillCost(property,third,"acquisition:ac",0),null);
  assert.equal(linkPurchaseBillCost(property,second,"loan:ln",1000),null);
  assert.ok(linkPurchaseBillCost(property,second,"loan:ln",300));
  assert.equal(loan.borrowingCosts,800);
  assert.equal(purchaseBillCostChoices(property).find(choice => choice.key === "loan:ln").available,600);
  assert.ok(linkPurchaseBillCost(property,third,"new",0,() => "new"));
  assert.equal(purchaseBillCostRecord(property,third).amount,0);
  assert.equal(confirmPurchaseBillInvoice(property,third,80),true);
  assert.equal(purchaseBillCostRecord(property,third).amount,80);
  undo();
  assert.equal(legal.amount,1200);
  assert.equal(first.costRecord,undefined);
  assert.equal(loan.borrowingCosts,800);
  assert.equal(second.costRecord.includedAmount,200);
});

test("a new cost from a transaction; a hand-ticked cost's account balance given back", function(){
  var st = household(), t = st.transactions[2];
  var undo = linkTransaction(st, t, { type: "purchase", id: "buy1", cost: "new" }, { genId: () => "pcNew" });
  assert.equal(st.purchases[0].costs.at(-1).what, "EXAMPLE LAWYERS TRUST");
  assert.equal(t.forCost, "pcNew");
  undo();
  assert.equal(st.purchases[0].costs.length, 3);
  // Ticked Paid by hand from an account earlier: the bank's transaction says it now, so the balance goes back.
  st.purchases[0].costs[1].paid = true; st.purchases[0].costs[1].paidTaken = 600; st.purchases[0].costs[1].paidFrom = "acc1";
  var gave = [];
  linkTransaction(st, t, { type: "purchase", id: "buy1", cost: "conv" }, { giveBack: (p, c) => { gave.push(c.id); delete c.paidTaken; } });
  assert.deepEqual(gave, ["conv"]);
  assert.match(linkEffect(st, st.transactions[0], { type: "purchase", id: "buy1", cost: "conv" }).lines[0][1], /Conveyancer already has 1 transaction \(20 Nov\)/);
});

test("an investment's line or none; a household line for a home stays spending", function(){
  var st = household();
  var o = propertyOf(st.transactions[3], st);
  assert.deepEqual([o.name, o.kind, o.what, o.capital], ["2 Sample Rd", "investment", "Repairs", true]);
  linkTransaction(st, st.transactions[6], { type: "property", id: "ip1" });
  assert.equal(propertyOf(st.transactions[6], st).what, "Other cost");
  st.properties.push({ id: "home1", what: "1 Home Rd", kind: "PPOR" });
  setLineProperty(st, st.shared[1], "home1");
  var rates = { id: "r", date: "2026-11-01", amount: 500, linkedExpenseId: "hr" };
  st.transactions.push(rates);
  assert.deepEqual([propertyOf(rates, st).name, isPropertyMoney(rates, st)], ["1 Home Rd", false], "a home's rates are household spending");
});

test("a line for an investment is the property's and claimable; for a home, it isn't; undo restores", function(){
  var st = household(), line = st.shared[1];
  var undo = setLineProperty(st, line, "ip1");
  assert.deepEqual([line.propertyId, line.claimProperty, line.deductible], ["ip1", "ip1", true]);
  undo();
  assert.ok(!("propertyId" in line) && !("claimProperty" in line));
  setLineProperty(st, line, "buy1");
  assert.deepEqual([line.propertyId, line.claimProperty], ["buy1", undefined]);
  setLineProperty(st, line, "");
  assert.ok(!("propertyId" in line));
});

test("the app suggests a link: a purchase word in the purchase's dates, the address, a shop seen at an investment", function(){
  var st = household();
  var s = propertySuggestions(st, "2026-11-23", {});
  var by = {}; s.forEach(x => { by[x.t.id] = x; });
  assert.deepEqual([by.t1.to.id, by.t1.cost], ["buy1", "bp"]);
  assert.deepEqual([by.t2.to.id, by.t2.cost], ["buy1", "deposit"]);
  assert.deepEqual([by.t3.to.id, by.t3.cost], ["buy1", "conv"]);
  assert.deepEqual([by.t6.to.id, by.t6.lineId, by.t6.now], ["ip1", "rep", "Groceries line"], "the plumber's third visit, filed on Groceries");
  assert.match(by.t6.why, /linked to 2 Sample Rd 2 times before/);
  assert.equal(by.t7, undefined, "an ordinary shop isn't asked about");
  assert.equal(by.t4, undefined, "already an investment's");
  assert.equal(propertySuggestions(st, "2026-11-23", { "inbox:prop|t1": true }).some(x => x.t.id === "t1"), false, "a no is remembered");
  // Outside the purchase's dates, a "deposit" is just a word.
  st.transactions.push({ id: "old", date: "2026-03-01", amount: 100, what: "Bond deposit" });
  assert.equal(propertySuggestions(st, "2026-11-23", {}).some(x => x.t.id === "old"), false);
});

test("MO-2: a merchant mostly filed on a household line is never suggested for a property", function(){
  var st = household();
  // FIXIT PLUMBING is already on the investment twice and on Groceries once; two more
  // household filings make the household the majority — the next visit is an ordinary
  // shop, not a property lead, and the Groceries visit stops being suggested too.
  st.transactions.push(
    { id: "t8", date: "2026-11-12", amount: 150, what: "FIXIT PLUMBING", linkedExpenseId: "groc" },
    { id: "t9", date: "2026-11-15", amount: 90, what: "FIXIT PLUMBING", linkedExpenseId: "groc" },
    { id: "t10", date: "2026-11-20", amount: 210, what: "FIXIT PLUMBING" }
  );
  var s = propertySuggestions(st, "2026-11-23", {});
  assert.equal(s.some(function(x){ return x.t.id === "t10"; }), false);
  assert.equal(s.some(function(x){ return x.t.id === "t6"; }), false);
});

test("a rates line with a home and an investment is asked about once", function(){
  var st = household();
  var s = lineSuggestions(st, {});
  assert.deepEqual(s.map(x => [x.line.id, x.home.id, x.investment.id]), [["hr", "buy1", "ip1"]]);
  st.shared.find(line => line.id === "hr").what = "Council rates (owner-occupied)";
  assert.equal(lineSuggestions(st, {})[0].investment, null, "an explicitly owner-occupied expense cannot be suggested for a rental");
  assert.deepEqual(lineSuggestions(st, { "inbox:propline|hr": true }), []);
  assert.deepEqual(lineSuggestions({ shared: st.shared, purchases: st.purchases }, {}), [], "one property: nothing to choose between");
});

test("settlement: the costs as the transactions say, and the transactions move to the new property", function(){
  var st = household();
  linkTransaction(st, st.transactions[0], { type: "purchase", id: "buy1", cost: "bp" });
  linkTransaction(st, st.transactions[1], { type: "purchase", id: "buy1", cost: "deposit" });
  var c = settlementCheck(st, st.purchases[0]);
  assert.deepEqual(c.rows.map(r => [r.what, r.amount, r.note]), [["Building & pest inspection", 500, "1 transaction · 9 Nov"], ["Conveyancer", null, "no transaction yet"]]);
  assert.equal(c.txs.length, 2);
  setLineProperty(st, st.shared[1], "buy1");
  var undo = moveToProperty(st, "buy1", "newp");
  assert.deepEqual(st.transactions.slice(0, 2).map(t => [t.forProperty, t.forWhat]), [["newp", "Building & pest inspection"], ["newp", "Deposit"]]);
  assert.equal(st.shared[1].propertyId, "newp");
  st.properties.push({ id: "newp", what: "1 Example St", kind: "PPOR" });
  assert.deepEqual([propertyOf(st.transactions[1], st).what, isPropertyMoney(st.transactions[1], st)], ["Deposit", true], "a deposit stays the property's after it settles");
  undo();
  assert.deepEqual([st.transactions[1].forProperty, "forWhat" in st.transactions[1]], ["buy1", false]);
  assert.equal(costTransactions(st, "buy1", "deposit").length, 1);
});

test("a property's year: its transactions and lines", function(){
  var st = household();
  var y = propertyYear(st, "ip1", { start: "2026-07-01", end: "2027-06-30" }, { planOf: l => l.id === "rep" ? 500 : 1000 });
  assert.equal(y.txs.length, 2);
  assert.equal(y.spent, 500);
  assert.deepEqual(y.lines.map(l => [l.what, l.planYear, l.spent]), [["Repairs", 500, 500], ["Council rates", 1000, 0]]);
});

test("a house deposit isn't the month's spending: spendingTransactions leaves a purchase's money out, Today's month too", async function(){
  const st = household();
  const deposit = st.transactions.find(t => t.id === "t2");
  deposit.forProperty = "buy1"; deposit.forCost = "deposit";
  const ids = spendingTransactions(st).map(t => t.id);
  assert.ok(!ids.includes("t2"), "the deposit is the purchase's");
  assert.ok(ids.includes("t6") && ids.includes("t7"), "groceries are still spending");
  assert.ok(!ids.includes("t4"), "an investment's line is the property's too");
  // Today's month (calc/monthreview.js): November's spending is the groceries, not the deposit.
  const { state } = await import("../src/state.js");
  const { monthReview } = await import("../src/calc/monthreview.js");
  const keep = {};
  ["transactions", "purchases", "properties", "shared", "incomeLog"].forEach(k => { keep[k] = state[k]; state[k] = st[k]; });
  try {
    const r = monthReview("2026-11", { items: st.shared, today: "2026-11-24" });
    assert.equal(r.spent, 500 + 600 + 300 + 184, "the report and the lawyer's trust account, not linked, still count; the deposit doesn't");
  } finally { Object.assign(state, keep); }
});
