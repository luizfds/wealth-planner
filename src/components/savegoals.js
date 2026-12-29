import { renderCashDecision } from "./cashdecision.js";
import { scenarioTotals, currentScenario } from "../calc/engine.js";
import { goalsOverview, goalStatus } from "../calc/savegoals.js";
import { emptyStateHtml } from "../lib/empty.js";
import { fieldHtml } from "../lib/field.js";
import { fmtCurrency0, fmtPercent0, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { state, commit, onStateReplaced } from "../state.js";
import { renderCanBuy } from "./canbuy.js";
import { renderEmergencyFund } from "./emergency.js";
import { goalsFireHtml } from "./retirement.js";
import { monthlyGoalScenario } from "../calc/cashdecision.js";
import { showPage, showPlanSubpage } from "./nav.js";
import { detailLinkHtml } from "./detail.js";


// ---------------- Accounts → Savings goals (v3.65.0) ----------------
export var goalOpen = {};
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function ym(s){ return s ? MONTHS[Number(s.slice(5, 7)) - 1] + " " + s.slice(0, 4) : ""; }
function money(n){ return (n < 0 ? "−" : "") + fmtCurrency0.format(Math.abs(n || 0)); }
var STATUS = { done: ["Reached", "ok"], "on-track": ["On track", "ok"], possible: ["Within the plan", "ok"], behind: ["Behind", "warn"], moving: ["Growing", ""], open: ["No date", ""],
  untracked: ["Not tracked yet", "warn"] };

function goalLine(g){
  var bits = [];
  // #456: no balance to measure — said, not counted as $0 saved.
  if(g.allocationIssues?.length) return "Review the amounts reserved in " + g.allocationIssues.join(", ") + ". Shared money needs an amount for each goal, within the account balance.";
  if(g.tracked === false) return !(g.accounts || []).length ? "No account chosen to measure it on — open it and tick the accounts it's saved in."
    : g.accounts.join(", ") + (g.accounts.length === 1 ? " has" : " have") + " no balance yet — record one and its progress shows here.";
  if(g.status === "done"){
    bits.push(g.over > 0 ? "Target reached — " + money(g.over) + " over." : "Target reached.");
    var to = g.surplusTo;
    if(to && to.kind === "goal") bits.push((to.finishes ? "Moving " + money(to.amount) + " of it would finish " : "It could go toward ") + to.name + (to.finishes ? "." : " (" + money(to.amount) + ")."));
    else if(to && to.kind === "offset") bits.push("Kept in " + to.name + " instead, it would bring the loan's interest down.");
  }
  else {
    if(g.overdue) bits.push("Target date " + ym(g.by) + " has passed — " + money(g.left) + " still needed, now.");
    else if(g.neededMonthly != null) bits.push(money(g.neededMonthly) + "/mo needed to reach it by " + ym(g.by) + ".");
    if(g.pace != null) bits.push("Balances have moved " + (g.pace >= 0 ? "+" : "") + money(g.pace) + "/mo over the last " + g.paceMonths + " months" + (g.projected ? " — at that pace, " + ym(g.projected + "-01") + "." : "."));
    else bits.push("Update the balances now and then to see the pace.");
  }
  if(g.missing.length) bits.push(g.missing.join(", ") + (g.missing.length === 1 ? " has" : " have") + " no balance yet.");
  return bits.join(" ");
}

let preview = null;
onStateReplaced(() => { preview = null; });

function goalPreviewHtml(g, gid){
  if(g.tracked === false || g.missing.length || g.left <= 0 || g.pace == null) return "";
  const additional = preview?.id === g.id ? preview.additional : null;
  const trial = monthlyGoalScenario(g, additional, localDateStr());
  const month = value => value ? ym(value + "-01") : "No date yet";
  const result = trial ? '<div class="planning-result goal-whatif-result" tabindex="-1"><span>What if · Save ' + money(trial.additional) + ' more a month</span>' +
    '<dl><div><dt>At your recorded pace</dt><dd>' + month(trial.baseline) +
    '</dd></div><div><dt>With extra savings</dt><dd>' + month(trial.scenario) + '</dd></div></dl>' +
    '<p>Based on ' + money(trial.pace) + ' a month in balance changes. Assumes a steady pace and no extra interest.</p></div>' : '';
  return '<details class="goal-whatif"' + (trial ? " open" : "") + '><summary>What if we saved more?</summary>' + result +
    '<form class="goal-whatif-form" data-goal-whatif="' + escapeAttr(g.id) + '">' +
    fieldHtml({ id:gid + "-more", label:"Extra savings each month", type:"number", unit:"$", value:additional ?? "",
      attrs:{ name:"additional", min:"0.01", step:"0.01", required:true, inputmode:"decimal" } }) +
    '<button type="submit" class="btn">Compare dates</button></form>' +
    '<button type="button" class="link-btn" data-pip-goal="' + escapeAttr(g.id) + '">Ask Kit about this goal</button></details>';
}

export async function openGoalScenario(id, additional){
  if(!state.savingsGoals.some(goal => goal.id === id)) return;
  preview = { id, additional };
  if(await showPage("plan") === false) return;
  await showPlanSubpage("goals", { replace:true });
  renderSavingsGoals();
  focusGoalPreview(id);
}

function focusGoalPreview(id){
  const form = [...document.querySelectorAll("[data-goal-whatif]")].find(el => el.dataset.goalWhatif === id);
  const target = form?.parentElement.querySelector(".goal-whatif-result");
  target?.focus({ preventScroll:true });
  target?.scrollIntoView({ block:"nearest" });
}

export function wireGoalScenarios(){
  document.getElementById("savingsGoalsBody").addEventListener("submit", event => {
    const form = event.target.closest("[data-goal-whatif]");
    if(!form) return;
    event.preventDefault();
    const goal = state.savingsGoals.find(row => row.id === form.dataset.goalWhatif);
    const additional = Number(new FormData(form).get("additional"));
    const today = localDateStr();
    if(!goal || !monthlyGoalScenario(goalStatus(goal, today), additional, today)) return;
    preview = { id:goal.id, additional };
    renderSavingsGoals();
    focusGoalPreview(goal.id);
  });
}

export function goalCardHtml(g, i, opts){
  opts = opts || {};
  var st = STATUS[g.status] || ["", ""];
  var open = !opts.compact && goalOpen[g.id];
  // In compact mode (Today) the name navigates to Plan → Goals rather than expanding
  // anything, so it carries no aria-expanded — the old value said whether the goal was open
  // on a tab the user was not looking at.
  var head = '<div class="sgl-head"><button type="button" class="sgl-name" data-goal-toggle="' + escapeAttr(g.id) + '"' + (opts.compact ? ' data-goal-go' : ' aria-expanded="' + !!open + '"') + '>' + escapeAttr(g.name) + '</button>' +
    '<span class="sgl-status ' + st[1] + '">' + st[0] + '</span></div>' +
    (g.tracked === false ? '<div class="sgl-amounts"><b>—</b><span>of ' + money(g.target) + (g.by ? ' by ' + ym(g.by) : '') + ' · not known yet</span></div><div class="sgl-bar is-unknown"></div>'
    : '<div class="sgl-amounts"><b>' + money(g.current) + '</b><span>of ' + money(g.target) + (g.by ? ' by ' + ym(g.by) : '') + ' · ' + (g.over > 0 && g.times >= 1.1 ? g.times + '× the target' : fmtPercent0.format(g.pct)) + '</span></div>' +
    '<div class="sgl-bar"><i style="width:' + Math.max(1, Math.round(g.pct * 100)) + '%"></i></div>');
  if(opts.compact) return '<div class="sgl sgl-compact">' + head + (g.over > 0 && g.surplusTo ? '<p class="sgl-hint">' + escapeAttr(g.surplusTo.kind === "goal"
      ? money(g.over) + " over — " + (g.surplusTo.finishes ? money(g.surplusTo.amount) + " of it would finish " : "it could go toward ") + g.surplusTo.name
      : money(g.over) + " over — in " + g.surplusTo.name + " it would cut the loan's interest") + '</p>' : '') + '</div>';
  var accts = (state.accounts || []).filter(function(a){ return a.name; });
  var gid = "sgl-" + String(g.id || i).replace(/[^A-Za-z0-9_-]/g, "");
  var edit = open ? '<div class="sgl-edit">' +
      // #254 / #261: shared fields — a label tied to each control, named for the goal it belongs to when several are
      // open, and help where a rule isn't obvious. The data-goal-* attributes are what accountswiring.js reads.
      fieldHtml({ id: gid + "-name", label: "Goal name", value: g.name, attrs: { "data-goal-field": "name", "data-goal-index": i } }) +
      fieldHtml({ id: gid + "-target", label: "Target", type: "number", unit: "$", value: g.target == null ? "" : g.target,
        help: "The amount the goal is for, measured on the accounts below.",
        attrs: { "data-goal-field": "target", "data-goal-index": i, min: "0", step: "100", inputmode: "decimal" } }) +
      fieldHtml({ id: gid + "-by", label: "Reach it by", type: "date", value: g.by || "",
        help: "Optional. Without a date, it shows its pace instead of what's needed each month.",
        attrs: { "data-goal-field": "by", "data-goal-index": i } }) +
      '<label class="work-filter">Reserved amounts cover<select class="field-control" data-cover data-goal-index="'+i+'">'+
      [["","A separate goal"],["emergency","Household emergency reserve"],["settlement","Forecast property settlement"]]
        .map(([key,name])=>'<option value="'+key+'"'+(g.cover===key?' selected':'')+'>'+name+'</option>').join("")+'</select></label>'+
      '<fieldset class="sgl-accts"><legend>Counts the balance of</legend>' + (accts.length ? accts.map(function(a){
        const selected=g.accounts.includes(a.name);
        const reserve=a.id && ["savings","everyday","offset"].includes(a.type) ?
          '<div data-goal-reservation'+(selected?'':' hidden')+'>'+fieldHtml({id:gid+"-reserve-"+accts.indexOf(a),
            label:"Reserve from "+a.name,unit:"$",type:"number",value:g.reservations?.[a.id] ?? "",
            help:"Blank tracks the whole balance for one goal. For shared accounts, enter each goal’s share. Matching protection counts once up to the forecast requirement.",
            attrs:{"data-goal-reserve":a.id,"data-goal-index":i,min:"0",step:"0.01",inputmode:"decimal"}})+'</div>' : "";
        return '<label><input type="checkbox" data-goal-acct="' + escapeAttr(a.name) + '" data-goal-index="' + i + '"' + (g.accounts.indexOf(a.name) !== -1 ? " checked" : "") + '> ' + escapeAttr(a.name) + '</label>'+reserve;
      }).join("") : '<p class="ledger-note" style="margin:0">Add an account first.</p>') + '</fieldset>' +
      '<div class="sgl-edit-foot"><button type="button" class="btn btn-danger btn-sm acct-del" data-goal-del="' + i + '">Delete goal</button></div></div>' : '';
  const links = accts.filter(account => g.accounts.includes(account.name)).map(account =>
    detailLinkHtml("account", account.id, account.name));
  const source = links.length ? '<div class="goal-source-links"><span>Saved in</span>' + links.join("") + '</div>' : '';
  return '<div class="sgl' + (open ? " is-open" : "") + '">' + head + '<p class="sgl-note">' + escapeAttr(goalLine(g)) +
    '</p>' + source + goalPreviewHtml(g, gid) + edit + '</div>';
}

export function goalsSectionHtml(today, surplusMonthly){
  var ov = goalsOverview(today || localDateStr(), surplusMonthly);
  if(!ov.goals.length) return emptyStateHtml("No goals yet. A goal is a target by a date — a house deposit, an emergency fund — measured on the accounts you keep it in, so it moves whenever their balances do.", { beside: true }) +
    '<button type="button" class="btn btn-sm" data-goal-add>+ Add goal</button>';
  var cover = ov.goals.some(g=>g.allocationIssues.length) ? '<p class="sgl-cover warn">Review shared balances before comparing goal contributions.</p>' : ov.surplusMonthly == null || !ov.neededMonthly ? '' :
    '<p class="sgl-cover ' + (ov.covered ? "ok" : "warn") + '">Your goals need <b>' + money(ov.neededMonthly) + '/mo</b> together; the plan leaves <b>' + money(ov.surplusMonthly) + '/mo</b>' +
      (ov.covered ? ' — enough.' : ' — ' + money(ov.neededMonthly - ov.surplusMonthly) + '/mo short. Push a date out, lower a target, or find it in the budget.') + '</p>';
  return '<div class="sgl-list">' + ov.goals.map(function(g, i){ return goalCardHtml(g, i); }).join("") + '</div>' + cover +
    '<div class="ledger-footer"><button type="button" class="btn btn-sm btn-ghost" data-goal-add>+ Add goal</button></div>';
}

// v3.129.0: Plan → Goals — the emergency fund and savings goals (from Accounts), Can we buy? and
// where financial independence stands.
export function renderGoalsTab(){ renderCashDecision(); renderSavingsGoals(); renderCanBuy(); var f = document.getElementById("goalsFireBody"); if(f) f.innerHTML = goalsFireHtml(); }
// ---------------- Accounts → Savings goals (v3.65.0) ----------------
var savingFrom = null; // the goal card whose field change is being saved (renderSavingsGoals keeps its editor)
export function renderSavingsGoals(){
  var el = document.getElementById("savingsGoalsBody");
  if(el){
    var html = goalsSectionHtml(localDateStr(), scenarioTotals(currentScenario()).netMonthly);
    // An editor someone is working in stays in the page through the redraw (#261). Tab picks the next field before the
    // change that saves (and so redraws) fires; replacing the editor — even detaching it for a moment — dropped focus to
    // the page body. So the redraw is built aside and swapped in around that card: its header and note, the other cards
    // and the totals are new; its editor's elements never leave the page.
    // The card being worked in: the one with focus — or, while a change is saving, the one it came from (the browser has
    // already taken focus off the field and not yet given it to the next, so activeElement is the body then).
    var working = Array.prototype.find.call(el.querySelectorAll(".sgl.is-open"), function(c){ return c.contains(document.activeElement) || c === savingFrom; });
    var keepId = working && working.querySelector("[data-goal-toggle]") ? working.querySelector("[data-goal-toggle]").getAttribute("data-goal-toggle") : null;
    var aside = document.createElement("div");
    aside.innerHTML = html;
    var freshCard = keepId ? Array.prototype.find.call(aside.querySelectorAll(".sgl.is-open"), function(c){ var t = c.querySelector("[data-goal-toggle]"); return t && t.getAttribute("data-goal-toggle") === keepId; }) : null;
    var liveList = working && working.parentNode, freshList = freshCard && freshCard.parentNode;
    if(!freshCard || !liveList || liveList.parentNode !== el || !freshList || freshList.parentNode !== aside) el.innerHTML = html;
    else {
      var editor = working.querySelector(".sgl-edit");
      Array.prototype.slice.call(working.children).forEach(function(c){ if(c !== editor) c.remove(); });
      Array.prototype.slice.call(freshCard.children).forEach(function(c){ if(!c.classList.contains("sgl-edit")) working.insertBefore(c, editor); });
      working.className = freshCard.className;
      swapAround(liveList, working, freshList, freshCard);
      swapAround(el, liveList, aside, freshList);
    }
  }
  renderEmergencyFund();
}
// Replaces everything in live except `keep` with everything in fresh except its counterpart, in the same order.
function swapAround(live, keep, fresh, counterpart){
  Array.prototype.slice.call(live.children).forEach(function(c){ if(c !== keep) c.remove(); });
  var before = true;
  Array.prototype.slice.call(fresh.children).forEach(function(c){
    if(c === counterpart){ before = false; return; }
    if(before) live.insertBefore(c, keep); else live.appendChild(c);
  });
}

export function saveSavingsGoalEdit(card){
  savingFrom = card;
  try { commit(["savingsGoals"]); } finally { savingFrom = null; }
}
