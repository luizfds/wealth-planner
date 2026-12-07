// ---------------- A payslip, read (v3.116.0) ----------------
//
// The withholding check (calc/withholding.js) needs three figures off the latest payslip, and the
// plan's salary is only as right as the last time someone typed it. A payslip states both — this
// reads them from its text (a PDF's lines, or text pasted from one).
//
// Payslips differ by payroll system but share a vocabulary: Gross, Tax / PAYG, Net, Super, Salary
// sacrifice, and a "This pay" and a "YTD" column. Each line is matched by its label; of the amounts
// on it, the first is this pay and the last, when there are two or more, year to date. Dates come
// from "period ending" / "pay date" / "period: x to y" wording. Anything not found is left null
// rather than guessed. Pure.

var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
function pad(n){ return String(n).padStart(2, "0"); }
function iso(y, m, d){ y = Number(y); if(y < 100) y += 2000; return y + "-" + pad(m) + "-" + pad(d); }

// Every date on a line, as YYYY-MM-DD: 31/10/2026, 31-10-26, 31 Oct 2026, 2026-10-31.
export function datesIn(text){
  var out = [], s = String(text || ""), m;
  var re = /(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})|(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})/g;
  while((m = re.exec(s))){
    if(m[1]) out.push(iso(m[1], m[2], m[3]));
    else if(m[4]){ if(Number(m[5]) <= 12) out.push(iso(m[6], m[5], m[4])); }
    else { var mo = MONTHS[m[8].slice(0, 4).toLowerCase()] || MONTHS[m[8].slice(0, 3).toLowerCase()]; if(mo) out.push(iso(m[9], mo, m[7])); }
  }
  return out;
}
// The amounts on a line — "4,500.00", "$1,234.56", "(120.00)" negative — leaving out anything that
// sits inside a date and bare small integers like hours or rates of "38". Cents are optional, but a
// whole-dollar amount needs a marker — "$", a minus sign, or parentheses — so a bare "38" is still
// not an amount, while "$4,500" reads as 4500.
export function amountsIn(text){
  var s = String(text || "").replace(/(\d{4})-(\d{2})-(\d{2})|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/g, " ");
  var out = [], m, re = /(\()?(-?)\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\)?/g;
  while((m = re.exec(s))){
    if(m[4] == null && m[0].indexOf("$") === -1 && !m[1] && m[2] !== "-") continue;
    var v = Number(m[3].replace(/,/g, "") + "." + (m[4] || "00"));
    out.push(m[1] || m[2] === "-" ? -v : v);
  }
  return out;
}

var LABELS = [
  // a tie on position goes to the earlier entry here
  { key: "sacrifice", re: /\b(salary sacrifice|sal(ary)? sac|pre[- ]?tax super|super sacrifice)\b/i },
  { key: "net", re: /\b(net pay|net income|net amount|net earnings|take[- ]home|amount (paid|deposited)|net)\b/i },
  { key: "tax", re: /\b(payg( withholding| tax)?|tax withheld|income tax|withholding tax|^tax\b|\btax\b)/i },
  { key: "super", re: /\b(superannuation|super guarantee|employer super|sgc|super)\b/i },
  { key: "gross", re: /\b(gross( pay| earnings| income| wages)?|total earnings|total gross)\b/i }
];

// lines: strings. Returns { periodStart, periodEnd, payDate, gross, tax, net, super, sacrifice,
// ytd: { gross, tax, super }, found: [keys] }.
export function parsePayslip(lines){
  var r = { periodStart: null, periodEnd: null, payDate: null, gross: null, tax: null, net: null, super: null, sacrifice: null, ytd: { gross: null, tax: null, super: null }, found: [] };
  (lines || []).forEach(function(line){
    var text = String(line || "").trim();
    if(!text) return;
    var low = text.toLowerCase();
    var ds = datesIn(text);
    if(ds.length){
      // Each label takes the dates that follow it, so "Period: x to y   Pay date: z" on one line reads all three.
      var after = function(re){ var m = re.exec(low); return m ? datesIn(text.slice(m.index)) : []; };
      var pd = after(/pay date|payment date|paid on|date paid/);
      if(pd.length && !r.payDate) r.payDate = pd[0];
      var per = after(/pay period|period from|period:|period\b(?! end)/);
      var end = after(/period end(ing)?|end date|week ending/);
      if(per.length >= 2 && !r.periodEnd){ r.periodStart = per[0]; r.periodEnd = per[1]; }
      else if(end.length && !r.periodEnd) r.periodEnd = end[0];
    }
    // The label that comes first on the line: "Gross (before tax)" is gross, not tax.
    // v3.148.0: "before tax" / "after-tax" name a kind of deduction or payment, never the tax itself —
    // blanked out (same length, so positions hold) before looking for labels; "Total Before Tax
    // Deductions $0.00" had been read as no tax at all.
    var masked = text.replace(/\b(before|after|pre|post)[- ]tax\b/gi, function(m){ return " ".repeat(m.length); });
    var lab = null, at = Infinity;
    LABELS.forEach(function(l){ var m = l.re.exec(masked); if(m && m.index < at){ at = m.index; lab = l; } });
    if(!lab) return;
    // Amounts from the label on: a summary column often shares its line with something else
    // ("Annual (Hours) 100.02 … Total Gross $15,707.50 $81,380.44").
    var amounts = amountsIn(text.slice(at)).map(Math.abs);
    if(!amounts.length) return;
    if(r[lab.key] != null){
      // The first line with a label wins — but a later summary line that repeats this pay's figure
      // with a year-to-date one beside it supplies the year to date.
      if(amounts.length >= 2 && amounts[0] === r[lab.key] && Object.prototype.hasOwnProperty.call(r.ytd, lab.key) && r.ytd[lab.key] == null) r.ytd[lab.key] = amounts[amounts.length - 1];
      return;
    }
    r[lab.key] = amounts[0];
    if(amounts.length >= 2 && Object.prototype.hasOwnProperty.call(r.ytd, lab.key)) r.ytd[lab.key] = amounts[amounts.length - 1];
    r.found.push(lab.key);
  });
  if(!r.periodEnd && r.payDate) r.periodEnd = r.payDate;
  return r;
}

// How often this pays, from the period's length; null without both ends.
export function payFrequency(p){
  if(!p || !p.periodStart || !p.periodEnd) return null;
  var days = Math.round((Date.parse(p.periodEnd) - Date.parse(p.periodStart)) / 86400000) + 1;
  if(days >= 5 && days <= 8) return "Weekly";
  if(days >= 12 && days <= 16) return "Fortnightly";
  if(days >= 27 && days <= 32) return "Monthly";
  return null;
}


// A staged YTD replacement, assessed without changing household state.
export function payslipYtdReview(slip, current){
  var p = slip || {}, y = p.ytd || {};
  if(y.gross == null || y.tax == null || !p.periodEnd) return { status: "missing", value: null };
  var date = /^\d{4}-\d{2}-\d{2}$/.test(p.periodEnd) ? new Date(p.periodEnd + "T00:00:00Z") : null;
  if(!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== p.periodEnd ||
    !Number.isFinite(y.gross) || !Number.isFinite(y.tax) || y.gross < 0 || y.tax < 0) return { status: "invalid", value: null };
  var value = { asOf: p.periodEnd, gross: y.gross, withheld: y.tax }, saved = current || {};
  var same = saved.asOf === value.asOf && saved.gross === value.gross && saved.withheld === value.withheld;
  return { status: same ? "same" : saved.asOf && saved.asOf > value.asOf ? "older" : "ready", value: value };
}
