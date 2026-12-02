import { parseBankDate } from "./bank-import.js";
import { parseAmountInput } from "../lib/format.js";

const TOTAL_LABEL = /^(?:invoice total|total invoice amount|grand total|total(?: amount)?(?:\s*\(?\s*(?:incl\.?|including)\s+gst\s*\)?)?)\b\s*\)?/i;
const DUE_LABEL = /^(?:invoice due date|payment due date|due date|payment due(?: on)?|pay by|due)\b/i;
const AMOUNT = /^(?:AUD\s*|A\s*\$\s*)?\$?\s*(?:\d{1,3}(?:[, ]\d{3})+|\d+)(?:\.\d{2})?(?:\s*AUD)?$/i;
const DATE = /^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}|\d{1,2}(?:st|nd|rd|th)?[- /]+[a-z]{3,9}[- /,]+\d{2,4}|[a-z]{3,9}[- /]+\d{1,2}(?:st|nd|rd|th)?[- /,]+\d{2,4})$/i;

function textOf(cell){ return String(cell.s || "").replace(/\s+/g, " ").trim(); }
function afterLabel(text, label){
  const found = label.exec(text);
  if(!found) return null;
  return text.slice(found[0].length).replace(/^\s*(?:[:=–—-]\s*)?/, "");
}

function invoiceAmount(raw){
  if(!AMOUNT.test(raw)) return null;
  const amount = parseAmountInput(raw.replace(/\bAUD\b|^A(?=\s*\$)/gi, ""));
  return amount !== null && Number.isSafeInteger(Math.round(amount * 100)) ? amount : null;
}
function invoiceDate(raw){
  if(!DATE.test(raw)) return null;
  const clean = raw.replace(/(\d)(st|nd|rd|th)\b/gi, "$1").replace(/,(?=\s*\d)/g, " ");
  return parseBankDate(clean, "DMY");
}
function readValue(labels, read, onLine, below, values){
  for(const text of onLine){
    const tail = afterLabel(text, labels);
    if(tail === null) continue;
    const value = read(tail || below || "");
    if(value !== null) values.add(value);
  }
}
function unique(values){ return values.size === 1 ? values.values().next().value : null; }

// Use only explicit labels on a text invoice. In particular, a balance due already
// has credits or deposits applied. A field with competing values stays unfilled.
export function purchaseInvoiceDetails(lines){
  const amounts = new Set(), dates = new Set();
  lines.forEach((line, index) => {
    const cells = line.cells.map(textOf);
    const next = lines[index + 1];
    const sameBlock = next?.page === line.page && line.y - next.y > 0 && line.y - next.y <= 30;
    for(let i = 0; i < cells.length; i++){
      const onLine = [cells[i], cells.slice(i).join(" ")];
      if(i + 1 < cells.length) onLine.push(cells[i] + " " + cells[i + 1]);
      const below = sameBlock ? next.cells.filter(cell => Math.abs(cell.x - line.cells[i].x) <= 10).map(textOf) : [];
      readValue(TOTAL_LABEL, invoiceAmount, onLine, below.length === 1 ? below[0] : "", amounts);
      readValue(DUE_LABEL, invoiceDate, onLine, below.length === 1 ? below[0] : "", dates);
    }
  });
  return { amount:unique(amounts), dueDate:unique(dates) };
}
