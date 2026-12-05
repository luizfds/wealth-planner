import { state } from "../state.js";
import { classWord } from "../constants.js";
import { budgetSimplification } from "../calc/simplifybudget.js";
import { currentScenario, scenarioTotals } from "../calc/engine.js";
import { escapeAttr } from "../lib/html.js";
import { fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { emptyStateHtml } from "../lib/empty.js";

export const simplifyDraft = { mode:"combine", ids:[], name:null, amount:null };
const monthly = value => fmtCurrency2.format(value) + "/mo";

export function simplifyResultHtml(plan, left){
  if(plan.error) return '<p class="field-help">' + escapeAttr(plan.error) + '</p>';
  const heading = plan.combine ? escapeAttr(plan.name) : "Lines to retire";
  const date = escapeAttr(fmtDate(plan.start, {year:true}));
  const moved = plan.moved.length;
  return '<section class="simplify-result" aria-label="Preview budget changes">' +
    '<h3>' + heading + '</h3><dl><div><dt>Monthly plan for selected lines</dt><dd>' + monthly(plan.before) + ' → ' + monthly(plan.amount) + '</dd></div>' +
    '<div><dt>Left in a normal month</dt><dd>' + monthly(left) + ' → ' + monthly(left + plan.before - plan.amount) + '</dd></div></dl>' +
    '<p class="field-help">Starts ' + date + '. Earlier months keep their existing lines. ' + (plan.combine
      ? (moved ? moved + (moved === 1 ? " entry moves" : " entries move") + " to the combined line. " : "") + 'Bank rules file new charges here.'
      : 'Past entries keep their labels. Bank rules use the old line’s category for new charges.') + '</p>' +
    '<button type="button" class="btn btn-primary" data-simplify-apply>' + (plan.combine ? "Apply combination" : "Retire " + plan.rows.length + (plan.rows.length === 1 ? " line" : " lines")) + '</button></section>';
}

export function simplifyBudgetHtml(plan, draft, left){
  if(!plan.eligible.length && !draft.ids.length){
    return emptyStateHtml("Add an everyday household budget line to start here.", { done:true });
  }
  const options = plan.eligible.filter(line=>!draft.ids.includes(line.id)).slice().sort((a,b)=>(a.what || "").localeCompare(b.what || ""));
  const choices = options.map(line=>'<option value="' + escapeAttr(line.id) + '">' + escapeAttr(line.what || "Unnamed line") + ' · ' +
    escapeAttr(classWord(line.classification)) + (line.account ? ' · ' + escapeAttr(line.account) : '') + '</option>').join("");
  const rows = draft.ids.map(id=>{
    const row = plan.rows?.find(row=>row.line.id===id);
    const label = row?.line.what || plan.eligible.find(line=>line.id===id)?.what || "Unavailable line";
    return '<li><div><b>' + escapeAttr(label) + '</b>' + (row ? '<small>Plan ' + monthly(row.monthly) + ' · ' + (row.typical.monthsSpent
      ? 'typical ' + monthly(row.typical.monthly) + ' over ' + row.typical.months + (row.typical.months===1 ? ' month' : ' months') : 'no spending logged in the last 12 full months') + '</small>' : '') + '</div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-simplify-remove="' + escapeAttr(id) + '" aria-label="' + escapeAttr("Deselect " + label) + '">Deselect</button></li>';
  }).join("");
  const combine = draft.mode === "combine";
  return '<div class="seg" role="group" aria-label="Budget change">' +
    '<button type="button" class="seg-option' + (combine ? ' active' : '') + '" data-simplify-mode="combine" aria-pressed="' + combine + '">Combine lines</button>' +
    '<button type="button" class="seg-option' + (!combine ? ' active' : '') + '" data-simplify-mode="retire" aria-pressed="' + !combine + '">Retire lines</button></div>' +
    '<p class="field-help">Choose everyday household lines. Use each line’s settings for bills, set-aside pots or lines linked to other features.</p>' +
    '<div class="simplify-fields"><label><span id="simplifyBudgetLineLabel">Budget line</span><select class="field-control" data-simplify-line aria-labelledby="simplifyBudgetLineLabel"><option value="">Choose a line…</option>' + choices + '</select></label>' +
    '<button type="button" class="btn" data-simplify-add disabled>+ Add line</button></div>' +
    (rows ? '<ul class="simplify-lines">' + rows + '</ul>' : '') +
    (combine && plan.name !== undefined ? '<div class="simplify-fields"><label>Combined name<input type="text" class="field-control" data-simplify-name value="' + escapeAttr(plan.name) + '"></label>' +
      '<label>Monthly amount ($)<input type="number" class="field-control" data-simplify-amount step="0.01" min="0" value="' + escapeAttr(draft.amount ?? plan.amount) + '"></label></div>' +
      (plan.typical == null ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-simplify-typical>Use typical spending · ' + monthly(plan.typical) + '</button>') : '') +
    '<div data-simplify-result>' + simplifyResultHtml(plan,left) + '</div>';
}

export function simplifyModel(){
  const plan = budgetSimplification(state,simplifyDraft,localDateStr());
  // The review uses the same household baseline as Adjust the plan.
  const left = plan.error ? 0 : scenarioTotals(currentScenario()).regularNetMonthly;
  return { plan, left };
}

export function renderSimplifyBudget(){
  const el = typeof document !== "undefined" && document.getElementById("simplifyBudgetBody");
  if(!el || !el.parentElement.open) return;
  const { plan, left } = simplifyModel();
  el.innerHTML = simplifyBudgetHtml(plan,simplifyDraft,left);
}
