import { openQuickLogSheet } from "./cashflowwiring.js";
import { escapeAttr as esc } from "../lib/html.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr, parseAmountInput } from "../lib/format.js";
import { textDialog } from "../lib/dialogs.js";
import { showToast } from "../lib/toast.js";
import { state, saveSpendingHabit } from "../state.js";
import { savedSpendingHabits, upcomingHabits, habitDraft } from "../calc/spendinghabits.js";
import { budgetLineItems, transactionAccount } from "./expenses-lines.js";
import { openFigureDetails } from "./figuredetails.js";

function money(amount){
  return (Number.isInteger(amount) ? fmtCurrency0 : fmtCurrency2).format(amount);
}
function habitDate(habit, today){
  if(habit.groceries) return "Weekend of " + fmtDate(habit.due);
  return habit.due === today ? "Expected today" : "Around " + fmtDate(habit.due);
}
function usesCashForecast(habit){
  return habit.account && habit.evidence.every(entry => transactionAccount(entry.row) === habit.account.name);
}

export function habitPromptHtml(today, items){
  const [habit,...others] = upcomingHabits(state, today, items);
  if(!habit) return "";
  const more=others.length ? '<details class="home-other-tasks"><summary>'+others.length+' more upcoming '+(others.length===1?'routine':'routines')+'</summary><ul class="home-position">'+
    others.map(h=>'<li><button type="button" data-habit-upcoming="'+esc(h.key)+'" aria-haspopup="dialog"><span><strong>'+esc(h.label)+'</strong><small>'+esc(habitDate(h,today))+'</small></span><b>~'+money(h.amount)+'</b></button></li>').join("")+'</ul></details>' : "";
  const caption = habit.settings.status === "active" ? "Kit · Upcoming habit" : "Kit noticed a routine";
  return '<section class="home-habit" data-home-card="habit" aria-label="Upcoming spending habit">' +
    '<div class="habit-action"><div class="home-position"><button type="button" data-habit-prompt="' + esc(habit.key) + '" aria-haspopup="dialog">' +
    '<span><small>' + caption + '</small><strong>' + esc(habit.label) + '</strong><small>' + esc(habitDate(habit, today)) +
    '</small></span><b>~' + money(habit.amount) + ' <span aria-hidden="true">›</span></b></button></div>'+
    '<button type="button" class="btn btn-sm" data-log-habit="'+esc(habit.key)+'" data-habit-date="'+esc(habit.due)+'" aria-haspopup="dialog">Log purchase</button></div>'+more+'</section>';
}

export function savedHabitsHtml(today, items){
  if(!Object.values(state.spendingHabits || {}).some(rule => rule.status)) return "";
  const saved = savedSpendingHabits(state, today, items);
  return '<details class="home-other-tasks" id="savedSpendingHabits"><summary>Spending habits</summary><ul class="home-position">' +
    saved.map(habit => {
      const status = habit.settings.status === "paused" ? "Paused" : !habit.evidence ? "Waiting for recent payments" :
        usesCashForecast(habit) ? "In the account forecast" : "Today reminders";
      return '<li><button type="button" data-habit-manage="' + esc(habit.key) + '" aria-haspopup="dialog"><span><strong>' +
        esc(habit.label) + '</strong><small>' + status + '</small></span><span aria-hidden="true">›</span></button></li>';
    }).join("") + '</ul></details>';
}

function saveHabit(habit, patch, message){
  if(habit.household !== state || state.spendingHabits[habit.key] !== habit.savedRule){
    showToast("This habit changed. Open it again to review.");
    return;
  }
  const rule = { label:habit.label, ...habit.savedRule, ...patch };
  if(habit.settings.status === "paused" && patch.status === "active") delete rule.skipped;
  if(patch.amount === null) delete rule.amount;
  if(saveSpendingHabit(habit.key, rule)){
    if(document.activeElement === document.body) document.getElementById("homeNeedsHeading")?.focus({ preventScroll:true });
    showToast(message);
  }
}

async function editHabit(habit){
  const input = await textDialog("Set the expected amount per visit. Leave it blank to use the recent typical amount.",
    habit.settings.amount?.toFixed(2) || "", {
      title:"Edit spending habit", label:"Expected amount", inputMode:"decimal", accept:"Save estimate",
      alternative:"Rename habit", alternativeNeutral:true,
      validate: value => !value.trim() || (Number.isFinite(parseAmountInput(value)) && parseAmountInput(value) >= 0.01) ? "" : "Enter an amount of at least one cent."
    });
  if(input === null) return;
  if(input === "alternative"){
    const label = await textDialog("Choose a name you’ll recognise on Today and in the cash forecast.", habit.label, {
      title:"Rename habit", label:"Habit name", accept:"Save name", required:true,
      validate: value => value.trim().length > 80 ? "Use 80 characters or fewer." : ""
    });
    if(label !== null) saveHabit(habit, { label:label.trim() }, "Habit name saved");
    return;
  }
  saveHabit(habit, { amount:input.trim() ? Math.round(parseAmountInput(input) * 100) / 100 : null }, "Habit estimate saved");
}

function logHabit(key,due,opener){
  const current=upcomingHabits(state,localDateStr(),budgetLineItems()).find(h=>h.key===key && h.due===due);
  if(!current){ showToast("This reminder has changed. Check Today."); return; }
  openQuickLogSheet(null,null,null,opener,null,habitDraft(current));
}

export function openSpendingHabit(opener){
  if(opener.dataset.logHabit) return logHabit(opener.dataset.logHabit,opener.dataset.habitDate,opener);
  const today = localDateStr(), items = budgetLineItems();
  const key = opener.dataset.habitPrompt || opener.dataset.habitUpcoming || opener.dataset.habitManage;
  const habit = !opener.dataset.habitManage ? upcomingHabits(state,today,items).find(h=>h.key===key) :
    savedSpendingHabits(state, today, items).find(entry => entry.key === key);
  if(habit?.key !== key) return;
  habit.household = state;
  habit.savedRule = state.spendingHabits[key];
  const active = habit.settings.status === "active", paused = habit.settings.status === "paused";
  const forecast = usesCashForecast(habit);
  const recent = (habit.evidence || []).slice(-4).reverse();
  const note = !habit.evidence ? "Kit is waiting for recent transactions to recognise this routine again." :
    forecast ? "Kit uses this estimate on the expected date in " + habit.account.name + "’s cash forecast once confirmed." :
      "Kit can remind you on Today. Cash forecasting needs recent payments from one cash account.";
  const actions = [];
  if(habit.due) actions.push({
    label:"Log purchase",
    run:()=>logHabit(key,habit.due,opener)
  });
  if(!active) actions.push({
    label:paused ? "Resume habit" : "Yes, expect it",
    run:() => saveHabit(habit, { status:"active" }, forecast ? "Habit added to the account forecast" : "Habit confirmed")
  });
  if(habit.due) actions.push({
    label:"Skip this time",
    run:() => saveHabit(habit, { skipped:habit.due }, "Skipped this occurrence")
  });
  actions.push({ label:"Edit habit", run:() => editHabit(habit) });
  if(!paused) actions.push({
    label:active ? "Pause habit" : "Stop suggesting this",
    run:() => saveHabit(habit, { status:"paused" }, "Habit paused")
  });
  openFigureDetails(opener, {
    title:habit.label,
    value:habit.amount ? "About " + money(habit.amount) : "Waiting for payments",
    label:habit.due ? habitDate(habit, today) : habit.frequency || "",
    rowsLabel:recent.length ? "Recent transactions" : "",
    rows:recent.map(entry => ({ label:entry.name || "Recorded payment", note:fmtDate(entry.row.date), value:money(Number(entry.row.amount)) })),
    note
  }, actions);
}
