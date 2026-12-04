import { parseBankDate } from "./bank-import.js";
import { parseAmountInput } from "../lib/format.js";

const TOTAL_LABEL = /^(?:invoice total|total invoice amount|grand total|total(?: amount)?(?:\s*\(?\s*(?:incl\.?|including)\s+gst\s*\)?)?)\b\s*\)?/i;
const DUE_LABEL = /^(?:invoice due date|payment due date|due date|payment due(?: on)?|pay by|due)\b/i;
const RECEIPT_TOTAL_LABEL = /^receipt total\b/i;
const CURRENCY_LABEL = /^currency\b/i;
const PURCHASE_DATE_LABEL = /^(?:purchase date|purchased on|receipt date|transaction date|invoice date|date of (?:purchase|sale)|date issued|sale date|date(?=\s*[:=–—-]|\s*\d|$))\b/i;
const MERCHANT_LABEL = /^(?:supplier name|merchant name|seller name|vendor name|merchant|supplier|seller|vendor|issued by|sold by|billed by|from(?=\s*[:=]))\b(?!\s+(?:id\b|no\b|number\b|copy\b|address\b|abn\b|tax\b))(?!['’])/i;
const OTHER_LABEL = /^(?:bill(?:ed)? to|ship(?:ped)? to|customer|abn|tax invoice|invoice (?:number|no\.?|#)|receipt (?:number|no\.?|#)|subtotal|gst|balance due|amount due|deposit|payment method|reference)\b/i;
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
function nearbyLine(line, next){
  return next?.page === line.page && line.y - next.y > 0 && line.y - next.y <= 30 ? next : null;
}

// Use only explicit labels on a text invoice. In particular, a balance due already
// has credits or deposits applied. A field with competing values stays unfilled.
export function purchaseInvoiceDetails(lines){
  const amounts = new Set(), dates = new Set();
  lines.forEach((line, index) => {
    const cells = line.cells.map(textOf);
    const next = nearbyLine(line, lines[index + 1]);
    for(let i = 0; i < cells.length; i++){
      const onLine = [cells[i], cells.slice(i).join(" ")];
      if(i + 1 < cells.length) onLine.push(cells[i] + " " + cells[i + 1]);
      const below = next ? next.cells.filter(cell => Math.abs(cell.x - line.cells[i].x) <= 10).map(textOf) : [];
      readValue(TOTAL_LABEL, invoiceAmount, onLine, below.length === 1 ? below[0] : "", amounts);
      readValue(DUE_LABEL, invoiceDate, onLine, below.length === 1 ? below[0] : "", dates);
    }
  });
  return { amount:unique(amounts), dueDate:unique(dates) };
}

function merchantName(text){
  return text.length <= 160 && /\p{L}/u.test(text) && !/[:=]/.test(text) &&
    !OTHER_LABEL.test(text) && !DUE_LABEL.test(text) && !/^(?:tax\s+)?(?:invoice|receipt)$/i.test(text) ? text : null;
}

const RECEIPT_FIELDS = [
  { key:"merchant", labels:[MERCHANT_LABEL], read:merchantName },
  { key:"date", labels:[PURCHASE_DATE_LABEL], read:invoiceDate },
  { key:"amount", labels:[RECEIPT_TOTAL_LABEL, TOTAL_LABEL], read:text => invoiceAmount(text) || null },
  { key:"currency", labels:[CURRENCY_LABEL], read:text => /^[a-z]{3}$/i.test(text) ? text.toUpperCase() : null }
];
const RECEIPT_BOUNDARIES = [...RECEIPT_FIELDS.flatMap(field => field.labels), OTHER_LABEL, DUE_LABEL];

// In an Australian receipt header, a business name directly above its ABN can
// identify the merchant even without a Merchant or Supplier label.
function businessHeader(lines){
  const first = lines.slice(0, 6).filter(line => line.page === 1);
  const at = first.findIndex(line => line.cells.length === 1 &&
    /^ABN\s*:?\s*\d{2}(?:\s?\d{3}){3}$/i.test(textOf(line.cells[0])));
  if(at < 1 || first.slice(0, at).some(line => line.cells.some(cell => /^(?:bill(?:ed)? to|ship(?:ped)? to|customer)\b/i.test(textOf(cell))))) return null;
  const heading = first[at - 1];
  if(heading.cells.length !== 1 || !nearbyLine(heading, first[at]) ||
    Math.abs(heading.cells[0].x - first[at].cells[0].x) > 10) return null;
  const text = textOf(heading.cells[0]);
  return RECEIPT_BOUNDARIES.some(label => label.test(text)) ? null : merchantName(text);
}

export function receiptPdfDetails(lines){
  const values = { merchant:new Set(), date:new Set(), amount:new Set(), currency:new Set() };
  lines.forEach((line, index) => {
    const cells = line.cells.map(textOf);
    cells.forEach((cell, i) => {
      const field = RECEIPT_FIELDS.find(item => item.labels.some(label => label.test(cell)));
      if(!field) return;
      const label = field.labels.find(pattern => pattern.test(cell));
      const boundary = cells.findIndex((text, j) => j > i && RECEIPT_BOUNDARIES.some(pattern => pattern.test(text)));
      let value = [afterLabel(cell, label), ...cells.slice(i + 1, boundary < 0 ? cells.length : boundary)].filter(Boolean).join(" ");
      if(!value){
        const x = line.cells[i].x;
        const limit = boundary < 0 ? Infinity : line.cells[boundary].x - 10;
        const below = nearbyLine(line, lines[index + 1])?.cells.filter(candidate => candidate.x >= x - 10 && candidate.x < limit);
        if(below?.length && below[0].x <= x + 10) value = below.map(textOf).join(" ");
      }
      if(!value) return;
      const result = field.read(value);
      if(result !== null) values[field.key].add(result);
    });
  });
  return {
    merchant:values.merchant.size ? unique(values.merchant) : businessHeader(lines),
    date:unique(values.date),
    amount:!values.currency.size || unique(values.currency) === "AUD" ? unique(values.amount) : null
  };
}

// Keep statement matching evidence tied to the invoice it came from.
export function purchaseInvoiceMatchDetails(cost, receiptId, details){
  if(typeof receiptId !== "string" || !receiptId || !cost.receipts?.some(ref => ref.id === receiptId)) return null;
  const supplier = typeof details?.supplier === "string" ? details.supplier.trim().slice(0, 160) : "";
  const date = typeof details?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(details.date) && invoiceDate(details.date) === details.date
    ? details.date : "";
  return supplier || date ? { receiptId, supplier, date } : null;
}
