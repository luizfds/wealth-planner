// Turning a merchant string into a budget line, and remembering the answer.
//
// The first import is not what makes this feature worth building — the second one is. Categorising
// 200 rows by hand once is roughly as much work as logging them by hand, so unless the app learns
// from what you picked, an import just moves the tedium around. Every rule here is created as a
// side effect of a choice the user was already making in the review screen; there is no rule
// editor to visit and no setup step before the first import.
//
// Pure: no DOM, no state writes. The caller owns state.importRules[] and passes it in.
import { normaliseDescription } from "./bank-import.js";
import { commonMerchant, knownMerchant, knownWord, merchantKey } from "./merchantbook.js";
import { isActiveOn } from "./ledger.js";
import { routedBudgetLine } from "./simplifybudget.js";

export { commonMerchant, merchantKey };

function ruleKind(r){ return r.transferAccount ? "x:" + (r.transferDirection || "debit") + ":" + r.transferAccount : r.incomeTarget ? "i:" + r.incomeTarget : "s:" + (r.linkedExpenseId || "") + "|" + (r.category || "") + "|" + (r.account || ""); }
// Merges every pair of rules that file to the same place and share a merchant, until none are left.
// Returns { rules, merges: [{ into, from: [matches] }] } — rules is a new array; the merged rule keeps
// the first one's id and the summed hits. Pure.
export function mergeSimilarRules(rules){
  var list = (rules || []).map(function(r){ return Object.assign({}, r); });
  var merges = [];
  var changed = true;
  while(changed){
    changed = false;
    outer: for(var i = 0; i < list.length; i++){
      for(var j = i + 1; j < list.length; j++){
        if(ruleKind(list[i]) !== ruleKind(list[j])) continue;
        var m = commonMerchant(list[i].match, list[j].match);
        if(!m) continue;
        // A shorter rule elsewhere that files somewhere else and is the same words would now tie —
        // leave those two alone rather than guess.
        if(list.some(function(r, k){ return k !== i && k !== j && r.match === m && ruleKind(r) !== ruleKind(list[i]); })) continue;
        var rec = merges.find(function(g){ return g.into === list[i].match || g.into === list[j].match; });
        var from = [list[i].match, list[j].match];
        list[i].hits = (list[i].hits || 0) + (list[j].hits || 0);
        if(m !== list[i].match || m !== list[j].match) list[i].starts = true;
        list[i].match = m;
        list.splice(j, 1);
        if(rec){ rec.into = m; from.forEach(function(f){ if(rec.from.indexOf(f) === -1 && f !== m) rec.from.push(f); }); }
        else merges.push({ into: m, from: from.filter(function(f, k){ return from.indexOf(f) === k; }) });
        changed = true;
        break outer;
      }
    }
  }
  return { rules: list, merges: merges };
}

// ---------------- Matching ----------------
// A rule matches when its key is a whole-word prefix-or-contained run of the description's
// normalised text. Longest match wins, so a specific rule ("grocermart petrol") beats the general
// one ("grocermart") that was learned first — which is the only way a second, more precise answer
// can ever override an earlier rough one without a rule editor.
export function matchRule(description, rules){
  var norm = normaliseDescription(description);
  if(!norm) return null;
  var best = null;
  (rules || []).forEach(function(rule){
    var key = (rule.match || "").trim();
    if(!key) return;
    // A merged rule (v3.110.0) is shorter than anything it was learnt from, so it only claims a
    // description whose merchant *starts* with it — "fern cafe" files FERN CAFE GLEBE, not a
    // statement line that happens to mention a fern cafe further along.
    // Either the merchant key or the description itself — rules learnt before v3.110.0 kept a
    // processor's "sq …" in front, which today's merchantKey drops.
    if(rule.starts){
      var mk = merchantKey(description);
      var leads = function(s){ return s === key || s.indexOf(key + " ") === 0; };
      if(!leads(mk) && !leads(norm)) return;
    }
    else if(!containsWholeWords(norm, key)) return;
    if(!best || key.length > (best.match || "").length) best = rule;
  });
  return best;
}
function containsWholeWords(haystack, needle){
  var i = haystack.indexOf(needle);
  while(i !== -1){
    var beforeOk = i === 0 || haystack[i - 1] === " ";
    var after = i + needle.length;
    var afterOk = after === haystack.length || haystack[after] === " ";
    if(beforeOk && afterOk) return true;
    i = haystack.indexOf(needle, i + 1);
  }
  return false;
}

// Before any rule exists, the budget lines themselves are a usable guess: somebody with a "Spotify"
// line almost certainly wants "SPOTIFY P2B3C4" on it. This is what makes the *first* import useful
// rather than a wall of uncategorised rows.
//
// Whole-word matching is what stops a short line name from swallowing unrelated merchants: a line
// called "Gas" must not claim GASTRONOMY, because a wrong suggestion accepted in bulk is worse than
// no suggestion at all. Whole words handle that on their own — "gas" isn't a word in "gastronomy
// bar exampleton" but is one in "origin gas bill" — so the length floor is only here to block names so
// short they'd be noise as whole words too. Three, not four: "Gas", "Car" and "Pet" are real budget
// line names and genuinely identify their merchants.
var MIN_NAME_MATCH = 3;
export function matchBudgetLineByName(description, budgetLines){
  var norm = normaliseDescription(description);
  if(!norm) return null;
  var best = null, bestLen = 0;
  (budgetLines || []).forEach(function(line){
    var name = normaliseDescription(line.what);
    if(name.length < MIN_NAME_MATCH) return;
    if(!containsWholeWords(norm, name)) return;
    if(name.length > bestLen){ best = line; bestLen = name.length; }
  });
  return best;
}

// One row's best guess at where it belongs. `source` says how confident to look in the UI: a rule
// the user taught is shown as settled, a name match as a suggestion to glance at, and nothing at
// all is left blank rather than guessed — an import that quietly files things in the wrong place
// is worse than one that asks.
//
// v3.49.0: money in learns too. A rule can carry an `incomeTarget` (see calc/received.js) instead
// of a budget line, and the two kinds never cross: a credit only ever takes an income rule, a debit
// only a spending rule — a payroll credit from an employer that also has shops must not file the
// groceries as salary, or the other way round.
// v3.111.0: last, a well-known brand (calc/merchantbook.js) — onto your one line in its category,
// else the category itself if you have it. opts.categories is your category list.
function knownSuggestion(description, budgetLines, opts){
  var k = knownMerchant(description);
  if(!k) return null;
  return suggestionInCategory(k.category, budgetLines, opts, { source: "known", known: k.name });
}
// November 2026: then a plain word that says what kind of place it was (merchantbook.js knownWord).
function wordSuggestion(description, budgetLines, opts){
  var w = knownWord(description);
  if(!w) return null;
  return suggestionInCategory(w.category, budgetLines, opts, { source: "word", word: w.shown });
}
// Onto your one line in that category, else the category itself if you have it.
function suggestionInCategory(category, budgetLines, opts, extra){
  var cat = category.toLowerCase();
  var inCat = (budgetLines || []).filter(function(l){ return !l.computed && String(l.category || "").trim().toLowerCase() === cat; });
  if(inCat.length === 1) return Object.assign({ linkedExpenseId: inCat[0].id || null, category: inCat[0].category || "", account: inCat[0].account || "", ruleId: null }, extra);
  var has = (opts && opts.categories || []).find(function(c){ return String(c).toLowerCase() === cat; });
  if(has) return Object.assign({ linkedExpenseId: null, category: has, account: "", ruleId: null }, extra);
  return null;
}
export function suggestFor(description, rules, budgetLines, direction, opts){
  var credit = direction === "credit";
  // A transfer rule (v3.64.0) wins for its own direction: "TRANSFER TO SAVINGS" is never spending.
  var tRule = matchRule(description, (rules || []).filter(function(r){ return r.transferAccount && (r.transferDirection || "debit") === (credit ? "credit" : "debit"); }));
  if(tRule) return { source: "rule", linkedExpenseId: null, category: "", account: "", ruleId: tRule.id || null, transferAccount: tRule.transferAccount };
  var rule = matchRule(description, (rules || []).filter(function(r){ return !r.transferAccount && (credit ? !!r.incomeTarget : !r.incomeTarget); }));
  if(rule && credit){
    return { source: "rule", linkedExpenseId: null, category: "", account: rule.account || "", ruleId: rule.id || null, incomeTarget: rule.incomeTarget };
  }
  if(credit) return { source: null, linkedExpenseId: null, category: "", account: "", ruleId: null };
  if(rule){
    return {
      source: "rule",
      linkedExpenseId: rule.linkedExpenseId || null,
      category: rule.category || "",
      account: rule.account || "",
      ruleId: rule.id || null
    };
  }
  var line = matchBudgetLineByName(description, budgetLines);
  if(line){
    return { source: "name", linkedExpenseId: line.id || null, category: line.category || "", account: line.account || "", ruleId: null };
  }
  var known = knownSuggestion(description, budgetLines, opts);
  if(known) return known;
  var word = wordSuggestion(description, budgetLines, opts);
  if(word) return word;
  return { source: null, linkedExpenseId: null, category: "", account: "", ruleId: null };
}

// Annotates parsed rows in place-ish (returns new objects) with their suggestion, so the review
// screen renders from one pass rather than re-matching per row per render.
export function applySuggestions(rows, rules, budgetLines, opts){
  const affected = new Set();
  for(const line of budgetLines || []) if(typeof line.budgetReplacement === "string"){
    affected.add(line.id);
    affected.add(line.budgetReplacement);
  }
  return (rows || []).map(function(row){
    const available = affected.size && row.date ? budgetLines.filter(line=>!affected.has(line.id) || isActiveOn(line,row.date)) : budgetLines;
    const suggestion = suggestFor(row.description, rules, available, row.direction, opts);
    if(affected.has(suggestion.linkedExpenseId)){
      const route = routedBudgetLine(suggestion.linkedExpenseId,budgetLines,row.date);
      if(route){
        suggestion.linkedExpenseId = route.line?.id || null;
        suggestion.category = suggestion.category || route.source.category || "";
      }
      // Keep the same merchant's old and new budget lines in separate review groups.
      suggestion.budgetRouting = JSON.stringify([suggestion.linkedExpenseId,suggestion.category]);
    }
    return { ...row, suggestion };
  });
}

// ---------------- Learning ----------------
// Called once per row the user actually confirmed, with what they chose. Keyed on merchantKey, so
// confirming one Grocermart row teaches every Grocermart row — including next month's, which is
// the entire point.
//
// A choice always wins over the stored rule rather than being ignored as a duplicate: correcting
// last month's mistake has to be possible from the same screen that made it, since there is
// nowhere else to do it.
export function learnRule(rules, description, choice, idFactory){
  var key = merchantKey(description);
  if(!key) return rules;
  // Nothing to learn from a row the user left unassigned — and storing an empty rule would sit
  // there matching future rows and filing them nowhere, which looks like the app forgetting.
  if(choice && choice.transferAccount){
    var dir = choice.transferDirection || "debit";
    var t = (rules || []).find(function(r){ return r.match === key && r.transferAccount && (r.transferDirection || "debit") === dir; });
    if(t){ t.transferAccount = choice.transferAccount; t.hits = (t.hits || 0) + 1; return rules; }
    // A transfer answer replaces a spending/income rule for the same words and direction.
    for(var i = rules.length - 1; i >= 0; i--){
      var r0 = rules[i];
      if(r0.match === key && !r0.transferAccount && (!!r0.incomeTarget === (dir === "credit"))) rules.splice(i, 1);
    }
    rules.push({ id: idFactory ? idFactory() : "rule_x_" + key.replace(/\s+/g, "_"), match: key, transferAccount: choice.transferAccount, transferDirection: dir,
      linkedExpenseId: null, category: "", account: "", hits: 1 });
    return rules;
  }
  if(!choice || (!choice.linkedExpenseId && !(choice.category || "").trim() && !choice.incomeTarget)) return rules;
  var income = !!choice.incomeTarget;
  // Same merchant key, same direction: a credit and a debit from one name are two rules.
  var existing = (rules || []).find(function(r){ return r.match === key && !r.transferAccount && !!r.incomeTarget === income; });
  if(existing && income){
    existing.incomeTarget = choice.incomeTarget;
    if(choice.account) existing.account = choice.account;
    existing.hits = (existing.hits || 0) + 1;
    return rules;
  }
  if(income){
    rules.push({ id: idFactory ? idFactory() : "rule_in_" + key.replace(/\s+/g, "_"), match: key, incomeTarget: choice.incomeTarget,
      linkedExpenseId: null, category: "", account: choice.account || "", hits: 1 });
    return generaliseLatest(rules);
  }
  if(existing){
    existing.linkedExpenseId = choice.linkedExpenseId || null;
    existing.category = choice.category || "";
    if(choice.account) existing.account = choice.account;
    existing.hits = (existing.hits || 0) + 1;
    return rules;
  }
  rules.push({
    id: idFactory ? idFactory() : "rule_" + key.replace(/\s+/g, "_"),
    match: key,
    linkedExpenseId: choice.linkedExpenseId || null,
    category: choice.category || "",
    account: choice.account || "",
    hits: 1
  });
  return generaliseLatest(rules);
}
// v3.110.0: the rule just learnt, merged with one already filing to the same place under the same
// merchant ("fern cafe oakbay" + "fern cafe fernvale" → "fern cafe"). In place, so callers holding
// state.importRules see it.
function generaliseLatest(rules){
  var n = rules[rules.length - 1];
  for(var i = 0; i < rules.length - 1; i++){
    var r = rules[i];
    if(ruleKind(r) !== ruleKind(n)) continue;
    var m = commonMerchant(r.match, n.match);
    if(!m) continue;
    if(rules.some(function(o){ return o !== r && o !== n && o.match === m && ruleKind(o) !== ruleKind(n); })) continue;
    if(m !== r.match || m !== n.match) r.starts = true;
    r.match = m; r.hits = (r.hits || 0) + (n.hits || 0);
    rules.pop();
    return rules;
  }
  return rules;
}

// A category rename retargets the rules filing under it too: a rule's category is a live
// filing target (suggestFor returns it), and leaving the old name behind orphans the rule
// exactly the way a renamed budget line used to orphan its rows (ST-1).
export function retargetRuleCategory(rules, oldName, newName){
  (rules || []).forEach(function(rule){ if((rule.category || "") === oldName) rule.category = newName; });
}

// Replaces a rule list's contents in place (ST-1/ST-2 undo): the callers keep the same array
// identity rather than assigning a new one to state.importRules.
export function replaceRules(rules, next){
  rules.splice.apply(rules, [0, rules.length].concat(next || []));
}

// A deleted category clears off the rules filing under it; a rule left with nothing to file
// to (no line, category, income target or transfer) is dropped, the way migration step 7
// already drops one on the next load — keeping it would file next month's spend nowhere (ST-1).
export function clearRuleCategory(rules, name){
  if(!name) return;
  for(var i = (rules || []).length - 1; i >= 0; i--){
    var rule = rules[i];
    if((rule.category || "") === name) rule.category = "";
    if(!rule.linkedExpenseId && !(rule.category || "").trim() && !rule.incomeTarget && !rule.transferAccount) rules.splice(i, 1);
  }
}

// Rules pointing at a budget line that no longer exists would silently file next month's spend
// against nothing. Called after a budget line is deleted; keeps a rule that only carried a
// category, since that part still works.
export function pruneRules(rules, budgetLines){
  var live = {};
  (budgetLines || []).forEach(function(l){ if(l.id) live[l.id] = true; });
  return (rules || []).filter(function(rule){
    // Income rules are checked against the income targets when they're applied (bank-import.js);
    // transfer rules name an account, which outlives any budget line.
    if(rule.incomeTarget || rule.transferAccount) return true;
    if(!rule.linkedExpenseId) return !!(rule.category || "").trim();
    if(live[rule.linkedExpenseId]) return true;
    rule.linkedExpenseId = null;
    return !!(rule.category || "").trim();
  });
}

// Health for the Settings index (V4 improvements): which rules point at a budget line or a
// category that no longer exists. pruneRules clears these on a line delete, but a rule can
// still arrive broken — a backup restored after its lines, a sync adoption — and the list
// itself only says so on the rule's own row ("a deleted line"). { total, broken, matches } —
// matches are the words to find them by on the rules list.
export function brokenImportRules(rules, lineIds, categories){
  var liveLines = {}, liveCats = {};
  (lineIds || []).forEach(function(id){ if(id) liveLines[id] = true; });
  (categories || []).forEach(function(c){ if(c) liveCats[String(c).trim()] = true; });
  var broken = (rules || []).filter(function(r){
    return (r.linkedExpenseId && !liveLines[r.linkedExpenseId]) ||
      ((r.category || "").trim() && !liveCats[(r.category || "").trim()]);
  });
  return { total: (rules || []).length, broken: broken.length, matches: broken.map(function(r){ return r.match; }) };
}

// How much of an import the rules can place without being asked — the number that says whether
// this feature is earning its keep, and what the review screen leads with.
export function coverageOf(rows){
  var total = (rows || []).length;
  if(!total) return { total: 0, placed: 0, fraction: 0, byRule: 0, byName: 0, byKnown: 0, byWord: 0 };
  var byRule = rows.filter(function(r){ return r.suggestion && r.suggestion.source === "rule"; }).length;
  var byName = rows.filter(function(r){ return r.suggestion && r.suggestion.source === "name"; }).length;
  var byKnown = rows.filter(function(r){ return r.suggestion && r.suggestion.source === "known"; }).length;
  var byWord = rows.filter(function(r){ return r.suggestion && r.suggestion.source === "word"; }).length;
  var placed = byRule + byName + byKnown + byWord;
  return { total: total, placed: placed, fraction: placed / total, byRule: byRule, byName: byName, byKnown: byKnown, byWord: byWord };
}

// ---------------- Turning a merchant into a budget line ----------------
// The import already knows everything a budget line needs: who you paid, how often, and how much.
// Before this, an import into an app with no budget placed 0 of 11 rows — every merchant landed in
// "Needs you" with nothing in the dropdown to assign it to. Offering to create the line turns one
// statement into a working budget, which is the onboarding path this app never had.

// A merchant key is lowercase and stripped; a budget line is something you read in a list. Only
// the first letter of each word — not a smart-casing attempt, because "BP" becoming "Bp" is a worse
// failure than "Grocermart" being slightly over-formal, and the field is editable either way.
export function suggestedLineName(key){
  return (key || "").split(" ").filter(Boolean).map(function(word){
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(" ");
}

// What this merchant costs per month, derived from the rows themselves rather than guessed.
//
// The denominator is the number of distinct calendar months the *import* touches, not the months
// this merchant appears in: shopping at Grocermart in two of the three months you imported is still
// a three-month average, and dividing by two would overstate it by half. Floor of 1, so a
// single-month import returns that month's spend rather than dividing by zero.
//
// A part-month import understates the true monthly rate — 18 days of spending divided by one whole
// month. That's stated in the UI rather than corrected for here: inflating a real figure to cover
// days the file doesn't include would be inventing spending.
export function monthlyRateFrom(rows, allRows){
  var mine = rows || [];
  if(!mine.length) return { amount: 0, months: 0, total: 0, transactions: 0 };
  var total = mine.reduce(function(s, r){ return s + (Number(r.amount) || 0); }, 0);
  var months = distinctMonths(allRows && allRows.length ? allRows : mine);
  return {
    amount: Math.round((total / Math.max(1, months)) * 100) / 100,
    months: months,
    total: Math.round(total * 100) / 100,
    transactions: mine.length
  };
}
function distinctMonths(rows){
  var seen = {};
  (rows || []).forEach(function(r){
    if(r && typeof r.date === "string" && r.date.length >= 7) seen[r.date.slice(0, 7)] = true;
  });
  return Object.keys(seen).length;
}

// The whole proposal for one merchant group, ready to be shown and edited before anything is
// written. Deliberately not applied here: the review screen's promise is that nothing reaches
// state until Import is pressed, and a line created the moment you picked it from a dropdown would
// break that for anyone who then cancels.
export function proposedLineFor(group, allRows){
  var rate = monthlyRateFrom(group && group.rows, allRows);
  return {
    what: suggestedLineName(group && group.key),
    amount: rate.amount,
    freq: "Monthly",
    category: (group && group.choice && group.choice.category) || "",
    classification: "Needs",
    basis: rate
  };
}

// ---------------- Transfers between your own accounts (v3.64.0) ----------------
// A guess at which of the household's other accounts a statement line moved money to or from:
// another account named in the description ("TRANSFER TO BANK ONE SAVINGS"), else null. Words alone
// ("TRANSFER", "PAYMENT THANK YOU") say it's probably a transfer without saying where, which is
// `likely` — the review offers it as a transfer but leaves the account to the person.
var TRANSFER_WORDS = /\b(transfer|tfr|xfer|internal|payment.{0,15}thank ?you|payment received|card payment|repayment|osko|pay ?anyone|to savings|from savings)\b/;
// v3.77.0: paying a credit card, seen from either side. On the card's statement it's "PAYMENT -
// BPAY - THANK YOU"; on the bank's it's "BPAY Bill Payment Bank One Cards …". Neither names an
// account in the app, so these are matched by what they say, and the other account comes from the
// account types (the household's one card) or from where earlier payments to this card came from.
var CARD_PAID = /\b(payment.{0,15}thank ?you|payment received|autopay|direct debit payment|bpay payment|card payment)\b/;
export function isCardRepayment(description){ return CARD_PAID.test(normaliseDescription(description)); }
var PAYING_A_CARD = /\b(cards?|credit card|amex|mastercard)\b/;
function usualPayer(card, transfers){
  var count = {};
  (transfers || []).forEach(function(t){ if(t && t.to === card && t.from) count[t.from] = (count[t.from] || 0) + 1; });
  return Object.keys(count).sort(function(a, b){ return count[b] - count[a]; })[0] || "";
}
// ctx (optional): { accounts: [{ name, type }], transfers: state.transfers }.
export function detectTransfer(description, accountNames, statementAccount, ctx){
  var norm = normaliseDescription(description);
  if(!norm) return null;
  var hit = null;
  (accountNames || []).forEach(function(n){
    if(!n || n === statementAccount) return;
    var k = normaliseDescription(n);
    if(k && (" " + norm + " ").indexOf(" " + k + " ") !== -1 && (!hit || k.length > normaliseDescription(hit).length)) hit = n;
  });
  if(hit) return { account: hit, likely: true };
  var accounts = (ctx && ctx.accounts) || [];
  var here = accounts.find(function(a){ return a.name === statementAccount; });
  if(here && here.type === "credit" && (CARD_PAID.test(norm) || TRANSFER_WORDS.test(norm))){
    return { account: usualPayer(statementAccount, ctx.transfers), likely: true, cardPayment: true };
  }
  if((!here || here.type !== "credit") && PAYING_A_CARD.test(norm) && /\b(bpay|payment|repay|pay)\b/.test(norm)){
    var cards = accounts.filter(function(a){ return a.type === "credit" && a.name !== statementAccount; });
    return { account: cards.length === 1 ? cards[0].name : "", likely: true, cardPayment: true };
  }
  return TRANSFER_WORDS.test(norm) ? { account: "", likely: true } : null;
}
// The balance the statement ends on: the running balance on its last row by date. Files run
// newest-first as often as oldest-first, so for a tie on the last date the row nearest that end of
// the file wins. Returns { date, balance } or null when the file has no balance column.
export function closingBalance(rows){
  var withBal = (rows || []).filter(function(r){ return r.balance != null && !isNaN(r.balance); });
  if(!withBal.length) return null;
  var newestFirst = withBal.length > 1 && withBal[0].date > withBal[withBal.length - 1].date;
  var best = null;
  withBal.forEach(function(r, i){
    if(!best || r.date > best.date || (r.date === best.date && !newestFirst && i > best.i)) best = { date: r.date, balance: r.balance, i: i };
  });
  return { date: best.date, balance: best.balance };
}

// ---------------- Money in that is your pay (November 2026) ----------------
// Pay started as "don't import" on every statement until a rule was learned — the commonest credit there
// is, answered by hand each time. A credit group is offered as an income row received when its usual
// amount is that row's pay for a week, a fortnight or a month (within 3%), or, failing an amount, when its
// words say pay and there's one take-home row to give it to. Two rows that fit equally well offer neither.
// `targets` are calc/received.js incomeTargets(); only regular ones (pay, other income, rent) are tried.
var PAY_WORDS = /\b(pay|salary|wage|wages|payroll)\b/i;
export function matchIncomeTarget(rows, targets){
  var amounts = (rows || []).map(function(r){ return Math.abs(Number(r.amount) || 0); }).filter(function(a){ return a > 0; }).sort(function(a, b){ return a - b; });
  if(!amounts.length) return null;
  var usual = amounts[Math.floor(amounts.length / 2)];
  var words = (rows || []).map(function(r){ return r.description || ""; }).join(" ");
  var regular = (targets || []).filter(function(t){ return !t.irregular && (t.kind === "net" || t.kind === "income" || t.kind === "rent") && Number(t.monthly) > 0; });
  var fits = regular.filter(function(t){
    var m = Number(t.monthly);
    return [m, m * 12 / 26, m * 12 / 52].some(function(per){ return Math.abs(usual - per) <= per * 0.03; });
  });
  if(fits.length > 1){
    var said = fits.filter(function(t){ return t.kind === "rent" ? /\brent\b/i.test(words) : PAY_WORDS.test(words); });
    fits = said.length ? said : fits;
  }
  if(fits.length === 1) return { key: fits[0].key, label: fits[0].label };
  if(fits.length) return null;
  var pay = regular.filter(function(t){ return t.kind === "net"; });
  if(PAY_WORDS.test(words) && pay.length === 1) return { key: pay[0].key, label: pay[0].label };
  return null;
}
