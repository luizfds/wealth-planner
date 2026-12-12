import { draftFieldKey, errorSummaryLiveHtml } from "../lib/error-summary.js";
import { keepUi } from "../lib/keepui.js";
import { state } from "../state.js";
import { getTaxPeople, personTaxSettings, todayTaxFy, currentTaxFy, taxTablesFor, statutoryConcessionalCap, wfhRateForFy, rentalTaxSaving } from "../calc/tax.js";
import { fyLabel } from "../calc/property.js";
import { personReferences, ageOn } from "../calc/people.js";
import { fmtCurrency2, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { emptyStateHtml } from "../lib/empty.js";
import { formatMoney } from "../lib/field.js";

// ---------------- Accounts → People (v3.44.0) ----------------
//
// The details the app needs about each person, in one place: their name (renamed everywhere at
// once), date of birth, HELP balance, super cap and carry-forward, capital losses brought forward
// and working-from-home hours per year. These used to sit behind "Adjust…" on each tax card, which
// is a planning view; they're facts about the person, so they live here and the tax card links to
// them. Salary sacrifice and the top-up stay on the tax card — those are this year's choices.

// #261: each field's visible label is its label — tied by for/id, with the person's name for a screen reader (so the
// name starts with what's on screen: "HELP/HECS owing $ for Alex") — and its help shows under it, described, rather
// than in a title tooltip that touch and keyboard never reach. `control` is the input, built with id and describedby.
// November 2026: the floating-label box (lib/field.js's look) — the label inside, "$" before an amount (`pre`). Not a
// .proj-field: that one's label rules (uppercase, a fixed height) belong to the old look.
function field(id, label, person, control, help, pre){
  control = control.replace('class="pp-in ', 'class="pp-in fbox-control' + (pre ? " has-pre" : "") + ' ');
  return '<div class="field field-box pp-box"><div class="fbox"><label class="field-label fbox-label" for="' + id + '">' + label + '<span class="visually-hidden"> for ' + escapeAttr(person) + '</span></label>' +
    (pre ? '<span class="fbox-pre" aria-hidden="true">' + pre + '</span>' : '') +
    control.replace('<input ', '<input data-error-key="' + draftFieldKey(personTaxSettings(person), id.replace(/^pp-\d+-/, "")) + '" ') + '</div>' +
    (help ? '<p class="field-help" id="' + id + '-help">' + escapeAttr(help) + '</p>' : '') + '</div>';
}
// November 2026: a money field, as every other form has — "30,000", not "30000" (lib/moneyfield.js keeps the commas).
function numInput(cls, person, value, id, described){
  return '<input type="text" inputmode="decimal" autocomplete="off" data-money class="pp-in ' + cls + ' field-control" data-pp-person="' + escapeAttr(person) + '" id="' + id + '"' +
    (described ? ' aria-describedby="' + id + '-help"' : '') + ' value="' + escapeAttr(cls === "pp-cap" && value == null ? "" : formatMoney(Number(value) || 0)) + '">';
}

function usesText(ref){
  var bits = [];
  bits.push(ref.incomeRows + " income row" + (ref.incomeRows === 1 ? "" : "s"));
  ref.properties.forEach(function(p){ bits.push(p.pct + "% of " + escapeAttr(p.what)); });
  if(ref.assets) bits.push(ref.assets + " asset" + (ref.assets === 1 ? "" : "s"));
  if(ref.accounts) bits.push(ref.accounts + " account" + (ref.accounts === 1 ? "" : "s"));
  if(ref.deductibleLines) bits.push(ref.deductibleLines + " deductible line" + (ref.deductibleLines === 1 ? "" : "s"));
  if(ref.taxYears.length) bits.push("returns for " + ref.taxYears.map(fyLabel).join(", "));
  return bits.join(" · ");
}

export function personCardHtml(person, index, today){
  var st = personTaxSettings(person);
  var pid = escapeAttr(person);
  var age = ageOn(st.dateOfBirth, today);
  var thisFy = todayTaxFy(today);
  var hours = [];
  for(var fy = thisFy - 3; fy <= thisFy; fy++){
    var rate = wfhRateForFy(fy);
    var h = st.wfhHours && st.wfhHours[fy] != null ? st.wfhHours[fy] : "";
    hours.push('<div class="field field-box pp-box pp-hours"><div class="fbox"><label class="field-label fbox-label" for="pp-wfh-' + index + '-' + fy + '">' + fyLabel(fy) + ' · ' + Math.round(rate.rate * 100) + 'c/h</label>' +
      '<input type="number" min="0" step="1" id="pp-wfh-' + index + '-' + fy + '" class="pp-in fbox-control has-suf pp-wfh field-control" data-error-key="' + draftFieldKey(st, "wfh-" + fy) + '" data-pp-person="' + pid + '" data-fy="' + fy + '" aria-label="Hours worked from home in ' + fyLabel(fy) + ' for ' + pid + '" value="' + h + '" placeholder="0">' +
      '<span class="fbox-suf" aria-hidden="true">hrs</span></div></div>');
  }
  var ppid = "pp-" + index + "-";
  var rentalSaving = 0;
  try { rentalSaving = rentalTaxSaving(person); } catch(e){}
  // Item 284: the SAPTO flag — the Medicare levy thresholds are higher for a person entitled to
  // the seniors and pensioners tax offset. The figures are the current year's table, so the note
  // stays right when the ATO moves them.
  var med = taxTablesFor(currentTaxFy()).medicare;
  var saptoNote = med.sapto
    ? "No levy to $" + formatMoney(med.sapto.lower) + " as a single in " + fyLabel(currentTaxFy()) + " (instead of $" + formatMoney(med.lower) + "). Tick it only if the offset applies — myGov or the last notice of assessment says."
    : "The higher Medicare levy thresholds for seniors and pensioners.";
  var saptoBox = '<label class="pp-sapto-row"><input type="checkbox" class="pp-in pp-sapto" data-pp-person="' + pid + '"' + (st.sapto ? " checked" : "") + '> ' +
    '<span>Entitled to the seniors and pensioners tax offset (SAPTO) <small>' + saptoNote + '</small></span></label>';
  return '<div class="pp-card" data-error-scope="Tax details for ' + pid + '" data-pp-card="' + pid + '">' + errorSummaryLiveHtml() +
    '<div class="pp-head"><span class="m-avatar series-color-' + (index % 8) + '" aria-hidden="true">' + escapeAttr(person.charAt(0).toUpperCase()) + '</span>' +
      '<input type="text" class="pp-name inline-name" data-pp-person="' + pid + '" value="' + pid + '" aria-label="Name" aria-describedby="pp-' + index + '-uses">' +
      (age != null ? '<span class="pp-age">' + age + '</span>' : '') + '</div>' +
    // #261: what renaming does was a title tooltip on the name; it's said here, with what names them, and describes it.
    '<p class="pp-uses" id="pp-' + index + '-uses">Renaming updates everything that names them: ' + usesText(personReferences(person)) + '</p>' +
    '<div class="tax-inputs pp-fields">' +
      field(ppid + "dob", "Date of birth", person, '<input type="date" class="pp-in pp-dob field-control" data-pp-person="' + pid + '" id="' + ppid + 'dob" aria-describedby="' + ppid + 'dob-help" value="' + escapeAttr(st.dateOfBirth || "") + '">',
        "Used for the private health rebate (higher from 65 and 70), preservation age, and comparing super and net worth with people the same age on Today → How you compare.") +
      field(ppid + "help", "HELP/HECS owing", person, numInput("pp-help", person, st.helpBalance, ppid + "help", true),
        "What's still owed on a study loan. The compulsory repayment is worked out from this and comes out of take-home.", "$") +
      field(ppid + "cap", "Concessional cap a year", person, numInput("pp-cap", person, st.concessionalCap || null, ppid + "cap", true),
        "Leave blank to use the " + fyLabel(currentTaxFy()) + " standard cap of $" + formatMoney(statutoryConcessionalCap()) + ".", "$") +
      field(ppid + "carry", "Carry-forward available", person, numInput("pp-carry", person, st.carryForward, ppid + "carry", true),
        "Unused cap from the last five years, available while the total super balance was under $500,000 on 30 June last year — myGov shows it.", "$") +
      field(ppid + "losses", "Capital losses brought forward", person, numInput("pp-losses", person, st.capitalLossCarriedForward, ppid + "losses", true),
        "Net capital losses brought forward from earlier years, as on the last notice of assessment.", "$") +
      field(ppid + "week", "Hours worked a week", person, '<input type="number" min="0" max="168" step="0.5" class="pp-in pp-week field-control" data-pp-person="' + pid + '" id="' + ppid + 'week" aria-describedby="' + ppid + 'week-help" value="' + (st.hoursPerWeek != null && st.hoursPerWeek !== "" ? st.hoursPerWeek : "") + '" placeholder="38">',
        "What Money → Budget → Money in divides by when it's shown per hour. Empty counts as 38.") +
    '</div>' +
    saptoBox +
    (rentalSaving > 0.5 || st.withholdingVariation ? '<label class="pp-variation"><input type="checkbox" class="pp-in pp-var" data-pp-person="' + pid + '"' + (st.withholdingVariation ? " checked" : "") + '> ' +
      '<span>Pay already allows for the rental’s loss <small>' + (rentalSaving > 0.5 ?
        'A PAYG withholding variation puts the estimated ' + fmtCurrency2.format(rentalSaving) +
        ' annual rental tax saving in monthly pay. With this off, the saving is included at lodgement.' :
        'Estimated rental tax saving this year is $0.') + '</small></span></label>' : '') +
    '<div class="pp-hours-wrap"><div class="tax-inputs-label">Hours worked from home</div><div class="pp-hours-row">' + hours.join("") + '</div></div>' +
    '<div class="pp-card-actions"><button type="button" class="btn btn-sm btn-danger pp-remove" data-pp-remove="' + pid + '">Remove from tax<span class="visually-hidden">: ' + pid + '</span></button></div>' +
  '</div>';
}

export function peopleHtml(today){
  today = today || localDateStr();
  var people = getTaxPeople();
  if(!people.length) return emptyStateHtml("Nobody yet. A person appears once an income row is marked Gross and names them — or add one.", { add: "#addPersonBtn", label: "+ Add person" });
  return '<div class="pp-list">' + people.map(function(p, i){ return personCardHtml(p, i, today); }).join("") + '</div>';
}

export function renderPeople(){ return keepUi(drawPeople); }
function drawPeople(){
  var el = document.getElementById("peopleTable");
  if(el) el.innerHTML = peopleHtml();
}

// Field → setting. Number fields are clamped at zero; the date of birth is kept as typed.
export function setPersonField(person, cls, value, fy){
  var st = personTaxSettings(person);
  var n = Math.max(0, parseFloat(value) || 0);
  if(cls === "pp-dob") st.dateOfBirth = value || "";
  else if(cls === "pp-help") st.helpBalance = n;
  else if(cls === "pp-cap"){ if(n > 0) st.concessionalCap = n; else delete st.concessionalCap; }
  else if(cls === "pp-carry") st.carryForward = n;
  else if(cls === "pp-losses") st.capitalLossCarriedForward = n;
  // v3.138.0: hours a week, for income per hour; empty goes back to the 38 it's read as.
  else if(cls === "pp-var"){ if(value === true || value === "true") st.withholdingVariation = true; else delete st.withholdingVariation; }
  // Item 284: entitled to the seniors and pensioners tax offset — the higher Medicare levy
  // thresholds (see medicareLevyAU). A flag, like withholdingVariation: set or deleted.
  else if(cls === "pp-sapto"){ if(value === true || value === "true") st.sapto = true; else delete st.sapto; }
  else if(cls === "pp-week"){ if(value === "" || value == null) delete st.hoursPerWeek; else st.hoursPerWeek = Math.min(168, n); }
  else if(cls === "pp-wfh"){
    if(!st.wfhHours || typeof st.wfhHours !== "object") st.wfhHours = {};
    if(value === "" || value == null) delete st.wfhHours[fy]; else st.wfhHours[fy] = n;
  }
  else return false;
  return true;
}

// The household-level total the People tab heads with: who's in it and how many dates of birth are
// still missing (Benchmarks and the rebate need them).
export function peopleSummaryText(){
  var people = getTaxPeople();
  var missing = people.filter(function(p){ return !(state.tax.settings[p] && state.tax.settings[p].dateOfBirth); });
  return people.length + " " + (people.length === 1 ? "person" : "people") + (missing.length ? " · " + missing.length + " without a date of birth" : "");
}

export function renderPeopleTab(){
  renderPeople();
  var sum = document.getElementById("peopleSummary");
  if(sum) sum.textContent = peopleSummaryText();
}
