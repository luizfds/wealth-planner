import { state } from "../state.js";
import { getTaxPeople, todayTaxFy } from "./tax.js";
import { claimItems } from "./claims.js";
import { ipProperties, propertyOwnershipTotal, fyLabel } from "./property.js";
import { taxYearRecord } from "./taxyear.js";
import { budgetComparison, rentalComparison, householdBudgetLines } from "./closeyear.js";
import { localDateStr, fmtDate } from "../lib/format.js";
import { takeHomeDrifts } from "./takehome.js";
import { oddCardRepayments, unloggedCardRepayments } from "./bills.js";
import { rentCheck } from "./rentcheck.js";
import { integrityChecks } from "./integrity.js";
import { duplicateMortgageLines } from "./engine.js";

// ---------------- Data health (v3.48.0) ----------------
//
// One list of the places where the data disagrees with itself — the kind of thing that never
// throws an error but quietly makes a figure wrong: a deductible line nobody claims, a cost claimed
// against a property that's gone, a plan line half of what the year actually cost. Each check names
// the rows it found and says where to fix them. Pure apart from reading state; the Accounts →
// Checks tab renders it and the bell counts it.
//
// {id, severity: "bad"|"warn"|"info", title, detail, where: {page, sub}}
function names(list, max){
  max = max || 4;
  var shown = list.slice(0, max).map(function(x){ return "“" + (x || "Untitled") + "”"; }).join(", ");
  return list.length > max ? shown + " and " + (list.length - max) + " more" : shown;
}
function plural(n, one, many){ return n + " " + (n === 1 ? one : (many || one + "s")); }

export function dataHealthChecks(opts){
  opts = opts || {};
  var today = opts.today || localDateStr();
  var items = opts.items || claimItems();
  var people = getTaxPeople();
  var ipIds = ipProperties().map(function(p){ return p.id; });
  var out = [];
  var add = function(c){ out.push(c); };

  // A card's limit typed in as a debt (v3.55.0). Net worth counts every debt row as money owed, so
  // a $10,000 limit with $600 on the card understates net worth by $9,400. What's owed is the
  // balance on the latest statement — the limit belongs on the card, not in Debts.
  // Handled (v3.70.0): a debt that's a credit card's balance, where the card has its limit set and
  // what's owed isn't simply the limit again, is the fix this check asks for — the name can stay.
  var handled = function(d){
    var card = (state.accounts || []).find(function(a){ return a.type === "credit" && a.link === "debt:" + d.id; });
    return !!(card && Number(card.limit) > 0 && Math.abs((Number(d.balance) || 0) - Number(card.limit)) >= 1);
  };
  var limits = (state.debts || []).filter(function(d){ return /\blimit\b/i.test(d.what || "") && Number(d.balance) > 0 && !handled(d); });
  if(limits.length) add({ id: "debt-limit", severity: "warn", title: plural(limits.length, "debt") + " that look like a credit limit, not money owed",
    detail: names(limits.map(function(d){ return d.what; })) + " — net worth counts the whole amount as owed. On Accounts, open the card, type the limit in its Limit field, and Update its balance to what it actually owes.",
    where: { page: "accounts", sub: "accounts" } });

  // v3.139.0 (item 175): two things with one name. An account's name is how every transaction finds
  // it, so two accounts sharing one can't be told apart anywhere; two holdings, properties or loans
  // sharing one just read as one in every list.
  var dupes = function(list){
    var seen = {}, out = [];
    list.forEach(function(n){ var k = String(n || "").trim().toLowerCase(); if(!k) return; if(seen[k] === 1) out.push(String(n).trim()); seen[k] = (seen[k] || 0) + 1; });
    return out;
  };
  var dupAccounts = dupes((state.accounts || []).map(function(a){ return a.name; }));
  var dupOther = dupes((state.assets || []).map(function(a){ return a.what; })
    .concat((state.properties || []).map(function(p){ return p.what; }))
    .concat((state.properties || []).reduce(function(acc, p){ return acc.concat((p.loans || []).map(function(l){ return l.what; })); }, []))
    .concat((state.debts || []).map(function(d){ return d.what; })));
  if(dupAccounts.length) add({ id: "dup-accounts", severity: "warn", title: plural(dupAccounts.length, "account name") + " used twice",
    detail: names(dupAccounts) + " — transactions name their account, so two accounts with one name can't be told apart. Rename one on Accounts.",
    where: { page: "accounts", sub: "accounts" } });
  if(dupOther.length) add({ id: "dup-names", severity: "info", title: plural(dupOther.length, "name") + " shared by two things",
    detail: names(dupOther) + " — they read as one in Accounts and the reports. A name that says which is which helps.",
    where: { page: "networth" } });

  // v3.144.0: a card repayment logged from a loan or another card — usually the wrong account picked.
  // `fix` moves it to the account the card is usually paid from (app.js data-hc-fix).
  var odd = oddCardRepayments(state.accounts, state.transfers);
  if(odd.length){
    var usual = odd[0].usual;
    var fixable = odd.filter(function(o){ return o.usual; });
    add({ id: "card-from-loan:" + odd.map(function(o){ return o.transfer.id; }).join(","), severity: "warn",
      title: plural(odd.length, "card repayment") + " logged from a " + (odd.every(function(o){ return o.fromType === "credit"; }) ? "card" : "loan"),
      detail: odd.slice(0, 3).map(function(o){ return fmtDate(o.transfer.date) + " to " + o.card + " from " + o.transfer.from; }).join("; ") + (odd.length > 3 ? " and " + (odd.length - 3) + " more" : "") +
        " — that reads as borrowing more to pay the card." + (usual ? " Other repayments come from " + usual + "." : "") +
        " If the balances were moved when it was saved, check both accounts' balances on Accounts afterwards.",
      where: { page: "expenses", sub: "spending", label: "Open Transactions" },
      fix: fixable.length ? { label: fixable.every(function(o){ return o.usual === usual; }) ? "Change to " + usual : "Change to the usual accounts", kind: "card-from" } : null });
  }

  // v3.146.0: a card repayment day that's passed with nothing logged — check the amount against the
  // statement and save it, from here (app.js data-hc-fix="card-log").
  unloggedCardRepayments(state.accounts, state.transactions, state.transfers, today, null, state.monthReviews).forEach(function(r){
    add({ id: "card-unlogged:" + r.card + ":" + r.date, severity: r.direct ? "info" : "warn",
      title: r.card + " repayment on " + fmtDate(r.date) + (r.logged ? " is partly logged" : " isn't logged"),
      detail: (r.direct ? "It comes out of " + r.from + " by direct debit, so it's taken as paid — logging it moves both balances. " :
        r.logged ? "A payment is already recorded. The log action uses the remaining amount. " : "If it's been paid, log it here; if not, it's overdue. ") +
        "The amount is what was charged " + fmtDate(r.cycle.start) + " to " + fmtDate(r.cycle.end) + " — change it to the statement's closing balance if that's different.",
      where: { page: "expenses", sub: "bills", label: "Open Bills" },
      fix: r.from ? { label: "Save repayment", kind: "card-log", arg: r.card + "|" + r.date, amount: r.amount, amountLabel: "Statement balance $", from: r.from } : null });
  });

  // v3.153.0: a rental's rent in the plan that the agent's statements don't add up to.
  (state.properties || []).forEach(function(p){
    var rc = rentCheck(p);
    if(!rc) return;
    var per = rc.freq === "Weekly" ? "a week" : "a fortnight";
    add({ id: "rent-vs-statements:" + p.id + ":" + rc.planned, severity: "warn", title: (p.what || "A rental") + ": rent in the plan doesn't match the statements",
      detail: "The plan has $" + rc.planned.toFixed(2) + " " + per + ", but the last " + rc.statements + " statements are each a whole number of $" + rc.fromStatements.toFixed(2) + " payments. A monthly figure typed as " + rc.freq.toLowerCase() + "?",
      where: { page: "properties", label: "Open the property" },
      fix: { label: "Set it to $" + rc.fromStatements.toFixed(2) + " " + per, kind: "rent-from-statements", arg: p.id } });
  });

  // Deductions that land nowhere, or nowhere real.
  var unclaimed = items.filter(function(i){ return i.deductible && !i.claimProperty && !i.deductiblePerson && people.length > 1; });
  if(unclaimed.length) add({ id: "ded-noperson", severity: "bad", title: plural(unclaimed.length, "deductible line") + " claimed by nobody",
    detail: names(unclaimed.map(function(i){ return i.what; })) + " — with two or more people a line needs a person (or a property) under Claimed by, or it counts on no return.",
    where: { page: "expenses", sub: "budget" } });
  var orphanProp = items.filter(function(i){ return i.deductible && i.claimProperty && ipIds.indexOf(i.claimProperty) === -1; });
  if(orphanProp.length) add({ id: "ded-noprop", severity: "bad", title: plural(orphanProp.length, "line") + " claimed against a property that's gone",
    detail: names(orphanProp.map(function(i){ return i.what; })) + " — pick a person or another property under Claimed by.", where: { page: "expenses", sub: "budget" } });
  var orphanPerson = items.filter(function(i){ return i.deductible && i.deductiblePerson && people.indexOf(i.deductiblePerson) === -1; });
  if(orphanPerson.length) add({ id: "ded-gone", severity: "bad", title: plural(orphanPerson.length, "line") + " claimed by someone no longer in tax",
    detail: names(orphanPerson.map(function(i){ return i.what + " (" + i.deductiblePerson + ")"; })), where: { page: "expenses", sub: "budget" } });
  var personNoFlag = items.filter(function(i){ return !i.deductible && i.deductiblePerson; });
  if(personNoFlag.length) add({ id: "ded-noflag", severity: "info", title: plural(personNoFlag.length, "line") + " with a person but not ticked deductible",
    detail: names(personNoFlag.map(function(i){ return i.what + " (" + i.deductiblePerson + ")"; })) + " — tick Tax deduction if it's claimable, or clear Claimed by.", where: { page: "expenses", sub: "budget" } });
  var propDouble = [];
  (state.properties || []).forEach(function(p){ (p.expenses || []).forEach(function(e){ if(e.deductible) propDouble.push(e.what + " (" + (p.what || "property") + ")"); }); });
  if(propDouble.length) add({ id: "ded-propdouble", severity: "warn", title: plural(propDouble.length, "property cost") + " also ticked as a personal deduction",
    detail: names(propDouble) + " — already on the rental schedule; claiming it again would count it twice. Edit the row and untick it.", where: { page: "properties" } });

  // Ownership.
  ipProperties().forEach(function(p){
    var total = propertyOwnershipTotal(p);
    if(total != null && Math.abs(total - 100) > 0.01) add({ id: "own:" + p.id, severity: "bad", title: (p.what || "A property") + "'s ownership adds to " + total + "%",
      detail: "Each owner's share of its rent and costs is taken from these — they should add to 100%.", where: { page: "properties" } });
  });

  // Deductions the data says are being missed (v3.86.0).
  ipProperties().forEach(function(p){
    var name = p.what || "A property";
    // Building depreciation: anything whose construction began after 15 Sep 1987 is written off at
    // 2.5% a year. With no construction cost and no schedule from a report, nothing is claimed.
    var hasSchedule = Array.isArray(p.depreciationSchedule) && p.depreciationSchedule.some(function(r){ return (Number(r.capitalWorks) || 0) + (Number(r.plant) || 0) > 0; });
    var built = String(p.constructionDate || "");
    if(!hasSchedule && !(Number(p.constructionCost) > 0) && (!built || built >= "1987-09-16")) add({ id: "dep-missing:" + p.id, severity: "warn",
      title: name + ": no building depreciation claimed",
      detail: (built ? "Built " + built.slice(0, 4) + ", after September 1987, so its construction cost is written off at 2.5% a year — " : "If it was built after September 1987, its construction cost is written off at 2.5% a year — ") +
        "but there's no construction cost or depreciation schedule. A quantity surveyor's report (itself deductible) gives both; enter its year-by-year table on the property.",
      where: { page: "properties" } });
    (p.loans || []).forEach(function(l){
      if(l.endedOn && l.endedOn <= today) return;
      var lname = l.what || "A loan";
      // A split or top-up drawn after the purchase: what it paid for decides the deduction.
      if(p.purchaseDate && l.settlementDate && l.settlementDate > p.purchaseDate && (l.investPct == null || l.investPct === "")) add({ id: "loan-purpose:" + p.id + ":" + (l.id || lname), severity: "warn",
        title: lname + ": what was it used for?",
        detail: "Drawn " + fmtDate(l.settlementDate) + ", after " + name + " was bought. Its interest is deductible only for the share used to invest (the rental, shares) — not for your own home's deposit, a car or living costs, even though " + name + " secures it. Set Used to invest % on the loan; blank counts all of it.",
        where: { page: "properties" } });
      if(!(Number(l.borrowingCosts) > 0) && Number(l.balance) > 0 && !(p.purchaseDate && l.settlementDate && l.settlementDate > p.purchaseDate)) add({ id: "loan-borrowing:" + p.id + ":" + (l.id || lname), severity: "info",
        title: lname + ": no borrowing costs entered",
        detail: "LMI, the lender's establishment fee, mortgage registration and a lender's valuation are deducted over five years. The settlement statement lists them — mark this as looking right if there were none.",
        where: { page: "properties" } });
    });
  });

  // Take-home off the plan three months running (v3.87.0).
  takeHomeDrifts(today).forEach(function(d){
    add({ id: "takehome:" + d.person, severity: "warn", title: d.person + "'s pay is landing " + (d.gap < 0 ? "below" : "above") + " the plan",
      detail: "About $" + Math.round(Math.abs(d.gap)).toLocaleString("en-AU") + "/mo " + (d.gap < 0 ? "less" : "more") + " than planned for three months. Money → Budget → Money in can plan with what actually lands.",
      where: { page: "expenses", sub: "income" } });
  });

  // People.
  var noDob = people.filter(function(p){ return !(state.tax && state.tax.settings && state.tax.settings[p] && state.tax.settings[p].dateOfBirth); });
  if(noDob.length) add({ id: "people-dob", severity: "info", title: names(noDob) + " without a date of birth",
    detail: "Needed for the private health rebate from 65, and to compare with people the same age.", where: { page: "accounts", sub: "people" } });

  // Rows missing an account or category, and accounts named that don't exist.
  var budget = items.filter(function(i){ return !i.computed; });
  var noAccount = budget.filter(function(i){ return !(i.account || "").trim(); });
  if(noAccount.length) add({ id: "rows-noaccount", severity: "info", title: plural(noAccount.length, "budget line") + " with no account",
    detail: names(noAccount.map(function(i){ return i.what; })) + " — the account is what groups spending into a card's statement and the bank import into lines.", where: { page: "expenses", sub: "budget" } });
  var noCat = budget.filter(function(i){ return !(i.category || "").trim(); });
  if(noCat.length) add({ id: "rows-nocat", severity: "info", title: plural(noCat.length, "budget line") + " with no category",
    detail: names(noCat.map(function(i){ return i.what; })) + " — they show as Uncategorised in the spending charts.", where: { page: "expenses", sub: "budget" } });
  var known = (state.accounts || []).map(function(a){ return a.name; });
  if(known.length){
    var ghost = {};
    budget.concat((state.income || []).filter(function(i){ return !i.computed; })).forEach(function(i){ var a = (i.account || "").trim(); if(a && known.indexOf(a) === -1) ghost[a] = true; });
    var ghosts = Object.keys(ghost);
    if(ghosts.length) add({ id: "rows-ghostacct", severity: "warn", title: plural(ghosts.length, "account name") + " used on rows but not in your accounts",
      detail: names(ghosts) + " — add it under Accounts (re-adding the same spelling relinks every row), or change the rows.", where: { page: "accounts", sub: "accounts" } });
  }

  // Likely duplicates.
  var dupCosts = [];
  (state.properties || []).forEach(function(p){
    var seen = {};
    (p.acquisitionCosts || []).forEach(function(c){
      var amt = Math.round((Number(c.amount) || 0) * 100);
      if(amt <= 0) return;
      if(seen[amt]) dupCosts.push("“" + (seen[amt].what || "").trim() + "” and “" + (c.what || "").trim() + "” on " + (p.what || "a property"));
      else seen[amt] = c;
    });
  });
  if(dupCosts.length) add({ id: "dup-acq", severity: "warn", title: plural(dupCosts.length, "pair") + " of acquisition costs with the same amount",
    detail: dupCosts.slice(0, 3).join("; ") + " — if it's one fee entered twice, delete one; it inflates the cost base.", where: { page: "properties" } });
  var lineSeen = {}, dupLines = [];
  budget.forEach(function(i){
    var k = (i.what || "").trim().toLowerCase() + "|" + (Number(i.amount) || 0) + "|" + (i.freq || "");
    if(!(i.what || "").trim()) return;
    if(lineSeen[k]) dupLines.push(i.what); else lineSeen[k] = true;
  });
  if(dupLines.length) add({ id: "dup-lines", severity: "warn", title: plural(dupLines.length, "budget line") + " that look entered twice",
    detail: names(dupLines) + " — same name, amount and frequency as another line.", where: { page: "expenses", sub: "budget" } });

  // A manual mortgage line on top of a loan's "Include repayment in Budget": the same payment
  // twice. The totals already count it once (through the computed row); this says which line to
  // remove — or which toggle to switch off — so the Budget stops showing it twice.
  var dupMortgage = duplicateMortgageLines(state.baselineScenario || state.activeScenario);
  if(dupMortgage.length) add({ id: "dup-mortgage", severity: "warn",
    title: plural(dupMortgage.length, "mortgage line") + " that duplicate the loan's own repayment",
    detail: dupMortgage.map(function(d){
      var what = "“" + (d.line.what || "Untitled") + "”";
      return d.exact ? what + " is the same payment the loan's “Include repayment in Budget” already adds — the totals count it once. Delete the manual line, or switch the toggle off on the loan."
        : what + " looks like the same payment as the loan's “Include repayment in Budget”, but the amounts differ — check whether both should be there.";
    }).join(" "), where: { page: "expenses", sub: "budget" } });

  // The plan against the last finished year.
  var lastFy = todayTaxFy(today) - 1;
  var b = budgetComparison(householdBudgetLines(items, state.properties), state.transactions || [], lastFy, today);
  var far = b.rows.filter(function(r){ return r.canApply && r.off >= 0.3 && Math.abs(r.diff) >= 200; });
  if(far.length) add({ id: "plan-budget:" + lastFy, severity: "warn", title: plural(far.length, "budget line") + " far from what " + fyLabel(lastFy) + " actually cost",
    detail: names(far.map(function(r){ return r.what; })) + (b.months < 12 ? " (from " + b.months + " months of logging, scaled to a year)" : "") + ". Tax → Returns → Close " + fyLabel(lastFy) + " updates them.",
    where: { page: "tax", sub: "returns", fy: lastFy } });
  var rec = taxYearRecord(lastFy, false);
  if(rec){
    ipProperties().forEach(function(p){
      var offLines = rentalComparison(p, lastFy).filter(function(r){ return r.action && Math.abs(r.diff) >= Math.max(200, Math.abs(r.planned) * 0.2); });
      if(offLines.length) add({ id: "plan-rent:" + p.id + ":" + lastFy, severity: "warn", title: (p.what || "A property") + ": " + plural(offLines.length, "line") + " off " + fyLabel(lastFy) + "'s actuals",
        detail: names(offLines.map(function(r){ return r.label; })) + ". Tax → Returns → Close " + fyLabel(lastFy) + " updates the property's rows.",
        where: { page: "tax", sub: "returns", fy: lastFy } });
    });
  }
  // #453: records that disagree with each other — each says how sure it is (calc/integrity.js).
  integrityChecks(state, today).forEach(add);
  var order = { bad: 0, warn: 1, info: 2 };
  // "Looks right" (v3.70.0): a check the person has dismissed stays hidden while it says the same
  // thing, and comes back the moment it finds something different (another row, a new amount).
  var dismissed = state.checksDismissed || {};
  if(!opts.includeDismissed) out = out.filter(function(c){ return dismissed[c.id] !== checkSignature(c); });
  else out.forEach(function(c){ c.dismissed = dismissed[c.id] === checkSignature(c); });
  return out.sort(function(a, b2){ return order[a.severity] - order[b2.severity]; });
}

// What a dismissal is tied to: the check's title and detail, which name the rows and amounts.
export function checkSignature(c){ return String(c.title || "") + "|" + String(c.detail || ""); }
export function dismissCheck(c, on){
  if(!state.checksDismissed || typeof state.checksDismissed !== "object") state.checksDismissed = {};
  if(on) state.checksDismissed[c.id] = checkSignature(c); else delete state.checksDismissed[c.id];
}
