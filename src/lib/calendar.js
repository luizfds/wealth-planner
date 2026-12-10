import { localDateStr } from "./format.js";

export function parseCalendarDate(iso){
  const [year, month, day] = String(iso).split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function monthBounds(ym){
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return { start: ym + "-01", end: ym + "-" + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0") };
}
export function shiftMonth(ym, n){
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n;
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  return y + "-" + String(m + 1).padStart(2, "0");
}

// Month-based cycles use this span. Weekly and fortnightly occurrences advance in days.
export function freqStepMonths(freq){
  switch(freq){
    case "Quarterly": return 3;
    case "Half-yearly": return 6;
    case "Yearly": return 12;
    default: return 1;
  }
}

// Whole-day arithmetic on ISO dates, done in UTC so a daylight-saving change inside the range can't
// shave an hour off and round a day away. Tax apportionment (a deduction that stopped partway
// through the year, borrowing costs spread over five years) is counted in days, and the ATO's own
// calculators count them exactly — so these have to as well.
// Performance (v3.298): every bills calendar, notice and forecast turns the same few thousand date strings into day
// numbers, over and over — on a household with years of spending it was the largest cost of a page change. Worked out
// with integer arithmetic (days from civil, proleptic Gregorian: the same day count Date.UTC gives) and remembered.
var dayCache = new Map();
export function isoDayNumber(iso){
  var key = typeof iso === "string" ? iso : String(iso || "");
  var hit = dayCache.get(key);
  if(hit !== undefined) return hit;
  var p = key.split("-"), out;
  if(p.length !== 3) out = NaN;
  else {
    var y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    if(!isFinite(y) || !isFinite(m) || !isFinite(d)) out = NaN;
    else if(y >= 100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 && Math.floor(y) === y && Math.floor(m) === m && Math.floor(d) === d){
      y -= m <= 2 ? 1 : 0;
      var era = Math.floor(y / 400), yoe = y - era * 400, mp = (m + 9) % 12, doy = Math.floor((153 * mp + 2) / 5) + d - 1;
      out = era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
    } else out = Math.round(Date.UTC(y, m - 1, d) / 86400000);   // out-of-range parts roll over, and years 0–99 mean 19xx, as Date does
  }
  if(dayCache.size > 50000) dayCache.clear();
  dayCache.set(key, out);
  return out;
}

// Whole days from b to a.
export function daysBetween(a, b){ return isoDayNumber(a) - isoDayNumber(b); }

// Every date the line falls on within [start, end], stepping from `anchor` in both directions.
// Month steps keep the anchor's day, clamped to short months (31 Jan → 28 Feb → 31 Mar, not 3 Mar).
export function occurrencesBetween(anchor, freq, start, end){
  var out = [];
  var a = parseCalendarDate(anchor);
  if(isNaN(a.getTime())) return out;
  if(freq === "Weekly" || freq === "Fortnightly"){
    var step = freq === "Weekly" ? 7 : 14;
    var k = Math.floor(daysBetween(start, anchor) / step) - 1;
    for(var guard = 0; guard < 80; guard++, k++){
      var d = new Date(a.getFullYear(), a.getMonth(), a.getDate() + k * step);
      var s = localDateStr(d);
      if(s > end) break;
      if(s >= start) out.push(s);
    }
    return out;
  }
  var months = freqStepMonths(freq);
  var startD = parseCalendarDate(start);
  var diff = (startD.getFullYear() - a.getFullYear()) * 12 + (startD.getMonth() - a.getMonth());
  var m = Math.floor(diff / months) * months - months;
  for(var g = 0; g < 40; g++, m += months){
    var y = a.getFullYear(), mo = a.getMonth() + m;
    var last = new Date(y, mo + 1, 0).getDate();
    var dd = localDateStr(new Date(y, mo, Math.min(a.getDate(), last)));
    if(dd > end) break;
    if(dd >= start) out.push(dd);
  }
  return out;
}
