// One shared number/date parser for every import — bank CSV, broker trades, spreadsheet
// row imports, PDF statements and payslips (roadmap item 268). Every importer used to
// parse numbers and dates its own way, and each had a quiet failure: a decimal-comma
// amount read 100x wrong in bank imports, "12.3.4" truncated to 12.3, a row import
// flipping an accounting negative (45.20) to +45.20, broker trades always reading DD/MM
// so a US file swapped month and day, and PDF statements dropping whole-dollar amounts.
//
// parseAmount(raw) is the one place an imported amount is read. It returns:
//   null            — blank (no amount at all)
//   { value }       — a number that read cleanly
//   { error }       — text that says what could not be read, so the preview can flag the
//                     row instead of saving a wrong number
// parseImportDate(raw, order) reads one date as DD/MM (order "DMY") or MM/DD (order
// "MDY"). detectDateOrder(rawDates) reads the file's format from its data — a day value
// over 12 pins it — and dateOrderAmbiguous(rawDates) says when a date could be read
// either way and the user needs to choose.
//
// This module is pure: no DOM, no state, no imports. The importers keep their own
// shapes and error lists; they just stop parsing numbers and dates by hand.

var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
var NUMERIC_DATE = /^(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{2,4})$/;
var ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})/;
var NAMED_DATE = /^(\d{1,2})\s*[-\s/]\s*([A-Za-z]{3,9})\s*[-\s/]\s*(\d{2,4})$/;
var NAMED_FIRST_DATE = /^([A-Za-z]{3,9})\s*[-\s/,]+\s*(\d{1,2})\s*[-\s/,]+\s*(\d{2,4})$/;

function malformed(raw){
  return { error: "\"" + String(raw).trim() + "\" is not a readable amount" };
}

// Read one imported amount. A decimal comma is a decimal point ("12,50" is 12.50, not
// 1,250); a single comma followed by exactly three digits is a thousands separator
// ("1,234" is 1234) — unless the first group starts with 0, in which case "0,123"
// is ambiguous (0.123 or 123) and is an error for the preview to flag; when both
// separators appear the last one is the decimal ("1.234,56" and "1,234.56" are 1234.56).
// An amount in parentheses is negative, and so is a leading or trailing minus. Anything the parser
// cannot read cleanly — "12.3.4", "12.5a", a lone comma — is an error, never a silent
// truncation to a plausible-looking number.
export function parseAmount(raw){
  if(raw == null) return null;
  var s = String(raw).trim();
  if(!s) return null;
  // An accounting negative: (45.20) is -45.20. The parentheses may carry the sign and
  // the currency symbol inside or outside them.
  var negative = false;
  if(/^\(.*\)$/.test(s)){
    negative = true;
    s = s.slice(1, -1).trim();
  }
  // A leading or trailing minus (or a minus after the currency symbol) is a negative.
  // The sign is stripped both before and after the currency code below, so "$-2.00"
  // and "USD -45.20" both land: the code strip can expose a sign that was hidden
  // behind the code.
  var stripSign = function(s){
    if(s.charAt(0) === "-"){ negative = true; s = s.slice(1).trim(); }
    else if(s.charAt(0) === "+"){ s = s.slice(1).trim(); }
    if(s.charAt(s.length - 1) === "-"){ negative = true; s = s.slice(0, -1).trim(); }
    else if(s.charAt(s.length - 1) === "+"){ s = s.slice(0, -1).trim(); }
    return s;
  };
  // Currency symbols and spaces go; a three-letter currency code ("45.20 AUD",
  // "USD 45.20") goes too. Any other letter glued to a number ("12.5a") is not an
  // amount at all — it is a malformed one, so flag it rather than stripping it.
  var stripped = stripSign(s.replace(/[$€£¥₹\s]/g, ""));
  stripped = stripSign(stripped.replace(/^([A-Za-z]{3})([+-]?\d)/, "$2").replace(/(\d)[A-Za-z]{3}$/, "$1"));
  if(/[A-Za-z]/.test(stripped)) return malformed(raw);
  // A cell with no digits at all — "-", "—", "$" — is a blank, not a malformed number:
  // broker files write "-" where there is no fee, and a bank writes "-" where there is
  // no amount. Only a cell that claims to be a number and isn't one is an error.
  if(!/\d/.test(stripped)) return null;
  if(/^[.,]\d+$/.test(stripped)) return { value: (negative ? -1 : 1) * Number("0" + stripped.replace(",", ".")) };
  if(!/^\d+(?:[.,]\d+)*$/.test(stripped)) return malformed(raw);
  var sign = negative ? -1 : 1;
  var parts = stripped.split(/[.,]/);
  if(parts.length === 1) return { value: sign * Number(parts[0]) };
  if(parts.length > 2){
    var last = parts[parts.length - 1];
    var mixed = stripped.includes(",") && stripped.includes(".");
    if(!mixed && last.length === 3){
      // Every group after the first is exactly three digits: "1,234,567" is 1234567.
      for(var i = 1; i < parts.length; i++){
        if(parts[i].length !== 3) return malformed(raw);
      }
      return { value: sign * Number(parts.join("")) };
    }
    // Otherwise the last separator is the decimal point and the groups before it are
    // thousands groups: "1.234,56" is 1234.56, and "12.3.4" is malformed — it never
    // silently becomes 12.3.
    if(mixed){
      var decimalIndex = stripped.length - last.length - 1;
      if(stripped.slice(0, decimalIndex).includes(stripped[decimalIndex])) return malformed(raw);
    }
    for(var j = 1; j < parts.length - 1; j++){
      if(parts[j].length !== 3) return malformed(raw);
    }
    return { value: sign * Number(parts.slice(0, -1).join("") + "." + last) };
  }
  // Two groups: a comma followed by exactly three digits with a short first group is
  // a thousands separator ("1,234" is 1234, "12,345" is 12345); otherwise the last
  // separator is the decimal point ("12,50" is 12.50, "1.234" is 1.234).
  if(stripped.indexOf(",") !== -1 && parts[1].length === 3 && parts[0].length <= 3){
    // Item 290: "0,123" is ambiguous, not a thousands group — no formatter writes
    // 123 as "0,123", while as a decimal comma it is 0.123. Either reading is a
    // plausible-looking number, so neither is guessed: it is an error, and the
    // preview flags the row instead of importing 1000x wrong.
    if(parts[0].charAt(0) === "0") return { error: "\"" + String(raw).trim() + "\" could be " + parts[0] + "." + parts[1] + " or " + Number(parts[0] + parts[1]) + " — check the amount" };
    return { value: sign * Number(parts[0] + parts[1]) };
  }
  return { value: sign * Number(parts[0] + "." + parts[1]) };
}

// True when a cell looks like a date at all — a numeric date, an ISO date, or a named
// month — so a preview can tell a malformed date ("31/02/2025") from a row that is
// simply not a date (a footer, a total, a note).
export function looksLikeDate(raw){
  if(raw == null) return false;
  var s = String(raw).trim();
  if(!s) return false;
  if(NUMERIC_DATE.test(s) || ISO_DATE.test(s)) return true;
  var m = NAMED_DATE.exec(s);
  if(m && MONTHS[m[2].toLowerCase().slice(0, 3)]) return true;
  m = NAMED_FIRST_DATE.exec(s);
  if(m && MONTHS[m[1].toLowerCase().slice(0, 3)]) return true;
  // A bare "12/2025" or "2025-03" is a date-shaped cell too, even though it has no day.
  return /^\d{1,2}[/\-.]\d{4}$/.test(s) || /^\d{4}[/\-.]\d{1,2}$/.test(s);
}

function fullYear(y){
  y = Number(y);
  return y < 100 ? 2000 + y : y;
}

// A real calendar date, or null. Feb 29 only exists in leap years, and no month has
// more than 31 days — "31/02/2025" is not a date in either order.
function isoFrom(y, m, d){
  y = fullYear(y); m = Number(m); d = Number(d);
  if(m < 1 || m > 12 || d < 1 || d > 31) return null;
  var dt = new Date(Date.UTC(y, m - 1, d));
  if(dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

// Read one imported date. order is "DMY" (12/03 is 12 March) or "MDY" (12/03 is
// December 3). ISO dates and named months ("4 Mar 2025") read the same in either
// order; a two-digit year is 20xx.
export function parseImportDate(raw, order){
  if(raw == null) return null;
  var s = String(raw).trim();
  if(!s) return null;
  var m = ISO_DATE.exec(s);
  if(m) return isoFrom(m[1], m[2], m[3]);
  m = NUMERIC_DATE.exec(s);
  if(m){
    if(order === "MDY") return isoFrom(m[3], m[1], m[2]);
    return isoFrom(m[3], m[2], m[1]);
  }
  m = NAMED_DATE.exec(s);
  if(m){
    var month = MONTHS[m[2].toLowerCase().slice(0, 3)];
    if(month) return isoFrom(m[3], month, m[1]);
  }
  m = NAMED_FIRST_DATE.exec(s);
  if(m){
    var monthFirst = MONTHS[m[1].toLowerCase().slice(0, 3)];
    if(monthFirst) return isoFrom(m[3], monthFirst, m[2]);
  }
  return null;
}

// Read the file's date format from its data: a day value over 12 pins it. A date
// whose first part is over 12 can only be DMY; one whose second part is over 12 can
// only be MDY. When nothing pins it, DMY is the default — Australian files are the
// common case, and the preview lets the user flip it.
export function detectDateOrder(rawDates){
  var dates = (rawDates || []).filter(function(d){ return d != null && String(d).trim(); });
  var dayFirstProof = 0, monthFirstProof = 0;
  for(var i = 0; i < dates.length; i++){
    var m = NUMERIC_DATE.exec(String(dates[i]).trim());
    if(!m) continue;
    var first = Number(m[1]), second = Number(m[2]);
    if(first > 12 && second <= 12) dayFirstProof++;
    else if(second > 12 && first <= 12) monthFirstProof++;
  }
  // Proof both ways means the file disagrees with itself — trust the local convention
  // rather than whichever happened to come first.
  if(monthFirstProof > 0 && dayFirstProof === 0) return "MDY";
  return "DMY";
}

// True when a date in the file could be read either way — both parts are 12 or under
// and no date in the file pins the format — so the preview has to ask.
export function dateOrderAmbiguous(rawDates){
  var dates = (rawDates || []).filter(function(d){ return d != null && String(d).trim(); });
  var anyNumeric = false;
  for(var i = 0; i < dates.length; i++){
    var m = NUMERIC_DATE.exec(String(dates[i]).trim());
    if(!m) continue;
    anyNumeric = true;
    var first = Number(m[1]), second = Number(m[2]);
    if(first > 12 || second > 12) return false;
  }
  return anyNumeric;
}

// True when the CSV text ends inside a quoted cell — an unclosed quote swallows the
// rest of the file, so the rows after it never arrive. parseCsv itself just ends the
// field at EOF; callers check this first and flag the file.
export function csvUnclosedQuote(text){
  if(text == null) return false;
  var s = String(text);
  var inQuotes = false;
  for(var i = 0; i < s.length; i++){
    var c = s.charAt(i);
    if(c === "\""){
      if(inQuotes && s.charAt(i + 1) === "\""){ i++; continue; }
      inQuotes = !inQuotes;
    }
  }
  return inQuotes;
}

// ---------------- Delimiter and encoding (roadmap item 269) ----------------
//
// A European bank exports semicolon-separated CSV ("Date;Description;Amount" — the
// comma is the decimal point there), and a file in Windows-1252 reads as mojibake
// when it is decoded as UTF-8. Both used to fail without saying why. These two
// helpers are the one place that answers them, so every import that reads text
// files — bank, broker, row — answers the same way.

// Which character separates this CSV's fields. The first few non-empty lines are
// parsed with each candidate; the one that gives a consistent column count of two
// or more wins. A tie, or no candidate winning, is a comma — the behaviour every
// import already had, so a file that read before still reads the same way.
export function detectCsvDelimiter(text){
  var lines = String(text || "").split(/\r?\n/).filter(function(l){ return l.trim(); }).slice(0, 5);
  if(!lines.length) return ",";
  function score(delim){
    var counts = lines.map(function(l){
      var n = 0, inQuotes = false;
      for(var i = 0; i < l.length; i++){
        var c = l.charAt(i);
        if(c === "\""){
          if(inQuotes && l.charAt(i + 1) === "\""){ i++; continue; }
          inQuotes = !inQuotes;
        } else if(!inQuotes && c === delim) n++;
      }
      return n + 1;
    });
    // The modal column count wins: a footer line of a different width ("Balance:
    // 123.45") must not veto the delimiter the data rows all use.
    var freq = {};
    counts.forEach(function(c){ freq[c] = (freq[c] || 0) + 1; });
    var best = 0, bestCount = 0;
    Object.keys(freq).forEach(function(k){ if(freq[k] > bestCount){ bestCount = freq[k]; best = Number(k); } });
    if(best < 2 || bestCount < Math.ceil(counts.length / 2)) return 0;
    return best * 10 + bestCount;
  }
  var semi = score(";"), tab = score("\t"), comma = score(",");
  if(semi > 0 && semi >= comma && semi >= tab) return ";";
  if(tab > 0 && tab >= comma && tab >= semi) return "\t";
  return ",";
}

// Read a file's bytes as text. A BOM says the encoding outright (UTF-8, UTF-16LE,
// UTF-16BE); without one, BOM-less UTF-16 is sniffed from its null bytes, then strict
// UTF-8 is tried and Windows-1252 is the fallback — a Latin-1 bank export's "Café"
// reads as Café, not "Caf�". The result says which encoding was used and whether it
// was a guess, so the preview can say so plainly instead of showing garbled words
// in silence. A leading BOM is stripped either way: it is not part of the first cell.
export function decodeImportBytes(bytes){
  var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  function stripBom(s){ return s.charAt(0) === "\uFEFF" ? s.slice(1) : s; }
  if(b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF){
    return { text: stripBom(new TextDecoder("utf-8").decode(b.subarray(3))), encoding: "UTF-8", guessed: false };
  }
  if(b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE){
    return { text: stripBom(new TextDecoder("utf-16le").decode(b.subarray(2))), encoding: "UTF-16", guessed: false };
  }
  if(b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF){
    return { text: stripBom(new TextDecoder("utf-16be").decode(b.subarray(2))), encoding: "UTF-16", guessed: false };
  }
  // Item 292: BOM-less UTF-16. Pure-ASCII UTF-16LE decodes "successfully" as UTF-8
  // (null bytes are valid UTF-8), and non-ASCII UTF-16LE fails strict UTF-8 and
  // lands in Windows-1252 — either way garbled. So null bytes are sniffed before
  // the UTF-8 attempt: in UTF-16LE the high byte of every Latin-1 character is
  // 0x00 (odd positions in the byte stream), in UTF-16BE the low byte is (even
  // positions). A file whose nulls sit mostly on one parity is UTF-16; a stray
  // null or two in a UTF-8 file is not.
  var sniffed = sniffUtf16(b);
  if(sniffed) return { text: stripBom(new TextDecoder(sniffed).decode(b)), encoding: "UTF-16", guessed: true };
  try {
    return { text: stripBom(new TextDecoder("utf-8", { fatal: true }).decode(b)), encoding: "UTF-8", guessed: false };
  } catch(e){
    return { text: stripBom(new TextDecoder("windows-1252").decode(b)), encoding: "Windows-1252", guessed: true };
  }
}

function sniffUtf16(b){
  if(b.length < 4) return null;
  var n = Math.min(b.length, 512), evenNull = 0, oddNull = 0, even = 0, odd = 0;
  for(var i = 0; i < n; i++){
    if(i % 2 === 0){ even++; if(b[i] === 0) evenNull++; }
    else { odd++; if(b[i] === 0) oddNull++; }
  }
  if(odd && oddNull / odd >= 0.5 && evenNull / even <= 0.1) return "utf-16le";
  if(even && evenNull / even >= 0.5 && oddNull / odd <= 0.1) return "utf-16be";
  return null;
}

// A name with only trivial differences removed — accents folded ("Café" is "cafe"),
// separators collapsed, a trailing reference number dropped ("Fern Grocer 1234" is
// "fern grocer") — so a row import can tell a near-duplicate from a new row without
// calling two genuinely different rows the same. Words are never dropped: "Fern
// Grocer (weekly)" stays different from "Fern Grocer", because the word in brackets
// may be the whole distinction.
export function nearDuplicateName(s){
  return String(s == null ? "" : s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+\d+$/, "").trim();
}

// The payment instrument can sit before the price, after the shop, or
// on its own OCR line. Strip only the instrument, keeping text on either side.
function notificationMerchant(line){
  const name=line
    .replace(/\b(?:(?:on|using|with|from|to|via)\s+)?(?:your\s+)?(?:(?:credit|debit)\s+)?(?:master\s*card|visa|amex|american express|(?:card|account)(?=\s*(?:ending|ends|last four|[.…•·*x#:\d-]|$)))\b(?:\s+(?:debit|credit|card))?(?:\s*(?:ending(?:\s+in)?|ends(?:\s+in)?|last four)\b)?(?:[\s.…•·*x#:-]*\d{4}\b)?/gi," ")
    .replace(/\bending(?:\s+in)?[\s.…•·*x#:-]*\d{4}\b/gi," ")
    .trim()
    .replace(/^.*?\b(?:at|from|to|merchant)\s*:?\s+/i,"")
    .replace(/^(?:(?:you|spent|paid|received|purchase|payment|refund|debited|credited|was|of|transaction|made(?:\s+a)?|has|been|used|for|at|via|on)\b[\s:.-]*)+/i,"")
    .replace(/^[\s.…•·*|:-]+|[\s.…•·*|:-]+$/g,"").replace(/\s+/g," ");
  if(/^(?:commbank|anz|nab|westpac|macquarie|bank|tap to view|view details|google wallet|apple pay)$/i.test(name) || !/\p{L}/u.test(name) || /\b(?:ending|balance|notification|passcode|otp|verification)\b/i.test(name)) return "";
  return name;
}

// Android groups card alerts as header, amount and merchant. An amount
// may push the masked suffix onto the merchant row. Never borrow another
// alert's merchant, even when two consecutive payments have the same price.
function cardAlertMerchant(line, next){
  const suffix=/\bending(?:\s+in)?[\s.…•·*x#:-]*\d{4}\b[.\s]*/i;
  const inline=line.split(suffix)[1]?.trim();
  const candidate=(inline || next.replace(suffix,"").trim()).replace(/^[0W]\s{3,}/,"");
  if(!candidate || /[$€£]|\b(?:payment|pending|declined|notification|verification|balance|otp|security code|master\s*card|ending|westpac?)\b/i.test(candidate)) return "";
  const shop=candidate.split(/\s{3,}/)[0].replace(/\s+(?:sydney|melbourne|brisbane|perth|adelaide|canberra|hobart|darwin)(?:\s+au)?[\s.…]*$/i,"").trim();
  if(/^(?:sydney|melbourne|brisbane|perth|adelaide|canberra|hobart|darwin|au)(?:\s+au)?[\s.…]*$/i.test(shop)) return "";
  return notificationMerchant(shop);
}

// Extract candidates only. Missing years and relative dates require explicit review.
export function notificationDrafts(text){
  const drafts=[];
  let date="",prior="";
  const day=/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{1,2} [a-z]{3,9} \d{4})\b/i;
  const price=/(?:[+−-]?\s*(?:A?\$|AUD)\s*[+−-]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?|[+−-]?\d+\.\d{2}\s*AUD)(?!\d|[.,]\d)/gi;
  const source=String(text).slice(0,12000);
  const single=(source.match(price) || []).length===1;
  let lookAhead=0;
  const lines=source.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  let headerTime="",skipPayment=false;
  for(const [index,raw] of lines.entries()){
    let line=raw;
    if(/\bpayment\b/i.test(line) && !line.match(price)){
      prior="";
      lookAhead=0;
      skipPayment=/\b(?:failed|declined|cancelled|unsuccessful|pending|rejected)\b/i.test(line);
      headerTime=line.match(/\b\d{1,2}:\d{2}(?:\s?[ap]m)?\b/i)?.[0] || "";
      date=parseImportDate(line.match(day)?.[0],"DMY") || "";
      continue;
    }
    if(/\b(?:declined|unsuccessful|failed|cancelled|verification|passcode|otp|security code|credit limit|pending|rejected|withdrawal limit|one.time (?:password|code)|USD|NZD|CAD|SGD|HKD|EUR|GBP)\b/i.test(line)){ prior=""; lookAhead=0; continue; }
    const stamp=line.match(day);
    if(stamp || /\b(today|yesterday)\b/i.test(line)) date=stamp?parseImportDate(stamp[0],"DMY") || "":"";
    line=line.replace(day,"").replace(/\b(?:today|yesterday|\d{1,2}:\d\d(?:\s?[ap]m)?)\b/ig,"").split(/\b(?:available|balance|remaining)\b/i)[0].trim();
    const amounts=line.match(price) || [];
    if(/\b(?:US|NZ|CA?|SG?|HK)\$/i.test(line)){ prior=""; lookAhead=0; continue; }
    if(!amounts.length){
      const name=/\d{4,}/.test(line) && !/\b(?:ending|master\s*card|visa|card)\b/i.test(line)?"":notificationMerchant(line);
      if(lookAhead>0 && name){
        drafts[0].description=name.slice(0,100);
        lookAhead=0;
      }else if(lookAhead>0) lookAhead--;
      if(name || !line) prior=name;
      continue;
    }
    if(skipPayment || amounts.length!==1){ prior=date=headerTime=""; skipPayment=false; continue; }
    const value=Number(amounts[0].replace(/[^\d.]/g,""));
    if(!(value>0) || !Number.isSafeInteger(Math.round(value*100))) continue;
    if(/\bpaid\s+from\s+(?:your\s+)?(?:master\s*card|visa|amex|card)\b/i.test(line)){
      const description=cardAlertMerchant(raw,lines[index+1] || "").slice(0,100);
      drafts.push({date,description,amount:value,direction:"debit",...(headerTime?{time:headerTime}:{})});
      prior=date=headerTime="";
      lookAhead=0;
      if(drafts.length>=40) break;
      continue;
    }
    headerTime="";
    const merchant=notificationMerchant(line.replace(amounts[0]," "));
    lookAhead=single && !merchant && !prior ? 2 : 0;
    const direction=/\b(?:received|refund|credited|deposit)\b|\+\s*\$/i.test(line)?"credit":
      /\b(?:spent|paid|purchase|debited)\b|[−-]\s*\$/i.test(line)?"debit":"";
    drafts.push({date,description:(merchant || prior).slice(0,100),amount:value,direction});
    prior="";
    if(drafts.length>=40) break;
  }
  return drafts;
}
