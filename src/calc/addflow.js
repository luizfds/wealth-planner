// ---------------- Adding something, one question at a time (November 2026) ----------------
//
// The owner chose, of three styles mocked, one question at a time for *adding* (and floating-label boxes for editing).
// This is the flow's order and its sums: which question comes next given the answers so far, the line under a figure
// that says what it means, and the record the answers make. components/addflow.js draws a question; addflowwiring.js
// runs the dialog. Nothing here touches the DOM.
//
// Answers (`a`), all optional but a kind and a name:
//   property: kind ("PPOR"|"IP"|"buying"), name, use ("PPOR"|"IP", when buying), price, bought (a date), value,
//             hasLoan (true|false), balance, rate, repaymentType ("PI"|"IO"), termYears, freq,
//             deposit, settlementDate, loanAmount, plan (a scenario's name, when buying)
//   account:  kind ("everyday"|"savings"|"offset"|"credit"), name, loanId (an offset's loan), balance
import { calcRepaymentMonthly } from "./property.js";
import { addPurchase, purchaseFromPlan } from "./purchase.js";
import { setAccountBalance } from "./accounts.js";
import { periodsOf } from "./ledger.js";

/** @param {any} v */
function num(v){ var n = Number(String(v == null ? "" : v).replace(/[\s,$]/g, "")); return isFinite(n) ? n : 0; }
/** @param {any} v */
function has(v){ return v != null && String(v).trim() !== ""; }

// The questions, in order, for what's been answered so far. "check" is the last: everything, to change any of it.
export function flowSteps(flow, a, hasAccounts = true){
  a = a || {};
  // November 2026: a person (their pay, then their date of birth), a budget line, a share holding.
  if(flow === "person") return ["name", "pay", "dob"];
  if(flow === "expense") return hasAccounts ? ["name", "amountFreq", "account"] : ["name", "amountFreq"];
  if(flow === "holding") return ["symbol", "units", "cost"];
  if(flow === "account"){
    var s = ["kind", "name"];
    if(a.kind === "offset") s.push("loan");
    s.push("balance");
    return s;
  }
  if(flow === "income"){
    // An income line: whose, pay or something else, what it's called, how much and how often. Super and
    // sacrifice only mean anything on pay, so they only ask on a Gross row — and the sacrifice's figure
    // only asks when a sacrifice was chosen at all.
    var inc = ["person", "type", "name", "amountFreq"];
    if(a.incomeType === "Gross"){
      inc.push("super", "sacrifice");
      if(a.sacrificeMode === "percent" || a.sacrificeMode === "amount") inc.push("sacrificeValue");
    }
    if(hasAccounts) inc.push("account");
    inc.push("check");
    return inc;
  }
  // A loan on a property of its own: what it's called, then the property's own three loan questions —
  // how much is owing, the rate, how it's paid off. The loan questions are the same ones the
  // property flow asks when a property is added with a loan, so the two never drift apart.
  if(flow === "loan") return ["name", "loanBalance", "loanRate", "loanRepay", "check"];
  // A cost on a property of its own: what it's for, how much and how often, the account — the
  // budget line's questions, with a check screen at the end (the budget line finishes on the
  // account question; a cost says where it goes on the check screen, so its property is named).
  if(flow === "cost") return hasAccounts ? ["name", "amountFreq", "account", "check"] : ["name", "amountFreq", "check"];
  if(a.kind === "buying") return ["kind", "name", "use", "priceDeposit", "settlement", "buyLoan", "check"];
  var steps = ["kind", "name", "bought", "value", "hasLoan"];
  if(a.hasLoan === true) steps.push("loanBalance", "loanRate", "loanRepay");
  steps.push("check");
  return steps;
}
// A question that has to be answered before Next: a kind, a name (and an offset's loan).
export function stepNeeds(flow, step, a){
  a = a || {};
  if(step === "kind") return has(a.kind) ? "" : "Choose one to go on.";
  if(step === "name" && flow === "person") return !has(a.name) ? "Their name, as you'd say it." : (a.taken || []).indexOf(String(a.name).trim()) !== -1 ? "There's already someone called that." : "";
  if(step === "name" && flow === "expense") return has(a.name) ? "" : "Name it — what it's for.";
  if(step === "name" && flow === "cost") return has(a.name) ? "" : "Name it — what it's for.";
  if(step === "name" && flow === "income") return has(a.name) ? "" : "Give it a name — \"Sam's pay\", \"Rent\", whatever you'd call it.";
  if(step === "name" && flow === "loan") return has(a.name) ? "" : "Give it a name — \"Home loan\", \"Investment loan\", whatever you'd call it.";
  if(step === "person") return a.person !== undefined ? "" : "Choose whose it is — or the household.";
  if(step === "type"){
    if(a.incomeType !== "Gross" && a.incomeType !== "Net") return "Choose one to go on.";
    // A Gross row with nobody on it is dead money — the tax chain only ever taxes a person's pay —
    // so the wizard never makes one; the type screen itself won't offer it for the household.
    if(a.incomeType === "Gross" && !has(a.person)) return "Pay belongs to a person — go back and pick one.";
    return "";
  }
  if(step === "sacrificeValue"){
    var sv = num(a.sacrificeValue);
    if(!(sv > 0)) return "How much — more than none.";
    if(a.sacrificeMode === "percent" && sv > 100) return "A percentage can't be more than 100.";
    return "";
  }
  if(step === "symbol") return /^[A-Za-z0-9.]{1,12}$/.test(String(a.symbol || "").trim()) ? "" : "The code it trades under — up to 12 letters or numbers.";
  if(step === "units") return Number(String(a.units || "").replace(/[\s,]/g, "")) > 0 ? "" : "How many units — more than none.";
  if(step === "name") return has(a.name) ? "" : (flow === "account" ? "Give it a name — the bank and the account." : "Give it a name — a street, a suburb, or \"Home\".");
  if(step === "loan") return has(a.loanId) ? "" : "Choose the loan it sits against.";
  if(step === "hasLoan") return a.hasLoan === true || a.hasLoan === false ? "" : "Choose Yes or No.";
  return "";
}
// The questions that can be left for later.
export function stepSkippable(step){ return ["bought", "value", "settlement", "buyLoan", "balance", "loanRate", "dob", "account", "cost", "pay"].indexOf(step) !== -1; }

// The loan a purchase needs: what the price less the deposit leaves.
export function suggestedLoan(a){ var p = num(a.price), d = num(a.deposit); return p > 0 && d >= 0 && p > d ? p - d : 0; }
// A month's repayment for the loan as answered, or 0 when there's not enough to say.
export function repaymentEstimate(a){
  var bal = num(a.balance), rate = num(a.rate), years = num(a.termYears) || 30;
  if(!(bal > 0) || !(rate > 0)) return 0;
  if(a.repaymentType === "IO") return bal * rate / 100 / 12;
  return calcRepaymentMonthly(bal, rate, years, "PI");
}

// The line under a figure that says what it means, or "".
export function liveLine(step, a, fmt){
  a = a || {};
  fmt = fmt || function(n){ return "$" + Math.round(n).toLocaleString("en-AU"); };
  var pct = function(x){ return Math.round(x * 100) + "%"; };
  if(step === "value" || step === "bought"){
    var paid = num(a.price), worth = num(a.value);
    if(step === "value" && paid > 0 && worth > 0){
      var d = worth - paid;
      return d === 0 ? "The same as you paid." : "Worth " + fmt(Math.abs(d)) + (d > 0 ? " more" : " less") + " than you paid — " + pct(Math.abs(d) / paid) + ".";
    }
    return "";
  }
  if(step === "loanBalance"){
    var b = num(a.balance), v = num(a.value);
    return b > 0 && v > 0 ? pct(b / v) + " of what it's worth." : "";
  }
  if(step === "loanRepay" || step === "loanRate"){
    var m = repaymentEstimate(a);
    return m > 0 ? "About " + fmt(m) + " a month" + (a.repaymentType === "IO" ? ", all interest." : ".") : "";
  }
  if(step === "priceDeposit"){
    var price = num(a.price), dep = num(a.deposit);
    if(!(price > 0)) return "";
    return dep > 0 ? pct(dep / price) + " down — a loan of about " + fmt(suggestedLoan(a)) + "." : "";
  }
  if(step === "amountFreq"){
    var amt = num(a.amount);
    if(amt > 0 && a.freq && a.freq !== "Monthly") return "That's about " + fmt(periodsOf(amt, a.freq).monthly) + " a month.";
    return "";
  }
  if(step === "buyLoan"){
    var lp = num(a.price), la = num(a.loanAmount);
    return lp > 0 && la > 0 ? pct(la / lp) + " of the price." : "";
  }
  return "";
}

// ---- What the answers make (pure but for `st`, changed in place; the caller commits) ----

// A property owned, with its loan when there is one.
export function propertyFromAnswers(a, genId){
  var ip = a.kind === "IP";
  var price = num(a.price), value = num(a.value) || price;
  var on = has(a.bought) ? String(a.bought) : "";
  var p = { id: genId("p"), what: String(a.name || "").trim() || (ip ? "Investment property" : "Home"), kind: ip ? "IP" : "PPOR",
    value: value, purchasePrice: price > 0 ? price : null, purchaseDate: on, acquisitionCosts: [],
    history: [], pmFee: ip ? { percent: 6, flat: 5.5 } : { percent: 0, flat: 0 }, incomePaidFreq: "Monthly",
    sectionsCollapsed: { acquisition: true, ownership: true, loans: true, income: true, expenses: true },
    ownership: {}, loans: [], income: [], expenses: [] };
  if(a.hasLoan === true){
    p.loans.push({ id: genId("l"), what: ip ? "Investment loan" : "Home loan", balance: num(a.balance), rate: num(a.rate),
      termYears: num(a.termYears) || 30, repaymentType: a.repaymentType === "IO" ? "IO" : "PI", repaymentMode: "auto",
      manualRepaymentAmount: 0, manualRepaymentFreq: a.freq || "Monthly", offsetBalance: 0 });
  }
  return p;
}
export function addPropertyFromAnswers(st, a, genId){
  var p = propertyFromAnswers(a, genId);
  st.properties = st.properties || [];
  st.properties.push(p);
  return p;
}
// A home being bought: a purchase (calc/purchase.js), from a scenario's plan when one was chosen, the answers on top.
export function addPurchaseFromAnswers(st, a, genId){
  var plan = a.plan && st.purchase ? st.purchase[a.plan] : null;
  var fields = Object.assign({}, plan ? purchaseFromPlan(plan, genId) : {}, { what: String(a.name || "").trim(), kind: a.use === "IP" ? "IP" : "PPOR" });
  ["price", "deposit", "rate"].forEach(function(k){ if(has(a[k])) fields[k] = num(a[k]); });
  if(has(a.loanAmount)) fields.loanAmount = num(a.loanAmount);
  else if(!has(fields.loanAmount) && suggestedLoan(a) > 0) fields.loanAmount = suggestedLoan(a);
  if(has(a.settlementDate)) fields.settlementDate = String(a.settlementDate);
  // Which plan it started from, so Checks can compare the two (#453) — neither is ever changed to match.
  if(plan) fields.fromPlan = a.plan;
  return addPurchase(st, fields, genId);
}
// An account, and its balance where it's kept (calc/accounts.js): a Cash asset, a card's debt, or a loan's offset.
export function addAccountFromAnswers(st, a, genId, today){
  var type = ["everyday", "savings", "offset", "credit"].indexOf(a.kind) !== -1 ? a.kind : "everyday";
  var acct = { id: genId("acct"), name: String(a.name || "").trim() || "Account", type: type, statementStartDay: 1, link: type === "offset" && a.loanId ? "offset:" + a.loanId : "" };
  st.accounts = st.accounts || [];
  st.accounts.push(acct);
  if(has(a.balance) && (type !== "offset" || acct.link)) setAccountBalance(acct, num(a.balance), today);
  return acct;
}

// A person: their pay before tax, on the household's income (tax and super are worked out from it), and their date of
// birth on their tax settings (super's preservation age, the pension age, offsets).
export function addPersonFromAnswers(st, a, genId){
  var name = String(a.name || "").trim();
  var row = { id: genId("inc"), what: name + "'s pay", classification: "", category: "", account: "", amount: num(a.amount), freq: a.freq || "Yearly",
    person: name, incomeType: "Gross", superMode: "On top", sacrificeMode: "none", sacrificeValue: 0 };
  st.income = st.income || [];
  st.income.push(row);
  if(has(a.dob)){
    st.tax = st.tax || {};
    st.tax.settings = st.tax.settings || {};
    st.tax.settings[name] = Object.assign({}, st.tax.settings[name], { dateOfBirth: String(a.dob) });
  }
  return row;
}
// A loan on a property of its own: the property flow's loan, without the property around it.
// (rows.js makes the row; propertieswiring.js files it under the property and opens it.)
// The shape is the property flow's loan shape and the plain form's new-loan shape, so nothing
// downstream — repayments, net worth, the projection — sees a difference.
export function loanFieldsFromAnswers(a){
  a = a || {};
  return { what: String(a.name || "").trim(), balance: num(a.balance), rate: num(a.rate),
    termYears: num(a.termYears) || 30, repaymentType: a.repaymentType === "IO" ? "IO" : "PI", repaymentMode: "auto",
    manualRepaymentAmount: 0, manualRepaymentFreq: a.freq || "Monthly", offsetBalance: 0 };
}
// An income line: what the wizard's answers make (rows.js addRow makes the row, filed under the
// person it was added from — these fields land on top of its defaults, including the person).
// A Gross row is pay — it needs a person, and super and sacrifice only mean anything on pay —
// so a household row is Net, super not applicable, no sacrifice, whatever the answers said.
export function incomeFieldsFromAnswers(a){
  a = a || {};
  var gross = a.incomeType === "Gross" && has(a.person);
  return { what: String(a.name || "").trim(), person: String(a.person || ""),
    incomeType: gross ? "Gross" : "Net", amount: num(a.amount),
    freq: a.freq || (gross ? "Yearly" : "Monthly"),
    superMode: gross ? (a.superMode || "On top") : "N/A",
    sacrificeMode: gross ? (a.sacrificeMode || "none") : "none",
    sacrificeValue: gross ? num(a.sacrificeValue) : 0,
    account: String(a.account || "") };
}
// A property cost's own fields (rows.js addRow makes the row, filed under the property —
// these fields land on top of its generic defaults, which is where Needs and the blank
// category come from, the same as a cost the plain form adds).
export function costFieldsFromAnswers(a){
  a = a || {};
  return { what: String(a.name || "").trim(), amount: num(a.amount),
    freq: a.freq || "Monthly", account: String(a.account || "") };
}
// A budget line's own fields (rows.js addRow makes the row, filed under the group it was added from).
export function expenseFieldsFromAnswers(a){
  return { what: String(a.name || "").trim(), amount: num(a.amount), freq: a.freq || "Monthly", account: String(a.account || "") };
}
// A share holding: its code, units and what was paid on average (its price comes with the next price update).
export function addHoldingFromAnswers(st, a){
  var code = String(a.symbol || "").trim().toUpperCase(), cost = has(a.cost) ? num(a.cost) : null;
  var h = { what: code, category: "Shares", symbol: code, market: a.market || "ASX", quantity: num(a.units), avgCost: cost, price: 0, priceUpdated: "",
    person: a.person || "", amount: 0 };
  st.assets = st.assets || [];
  st.assets.push(h);
  return h;
}
