import test from "node:test";
import assert from "node:assert/strict";
import { receiptOcrLines } from "../src/lib/receiptocr.js";
import { receiptPdfDetails } from "../src/calc/purchaseinvoice.js";

test("OCR lines keep columns and reject a line containing an uncertain number", () => {
  const line = (y, words) => ({
    bbox:{ y0:y - 24, y1:y },
    words:words.map(([text, x0, confidence = 95]) => ({
      text, confidence, bbox:{ x0, x1:x0 + text.length * 12, y0:y - 24, y1:y }
    }))
  });
  const page = [{
    paragraphs:[{ lines:[
      line(60,[["Merchant:",40],["Example",158],["Market",250]]),
      line(100,[["Receipt",40],["date:",132],["02/11/2026",250]]),
      line(140,[["Total:",40],["$52.00",240,55]]),
      line(180,[["Balance",40],["due:",147],["$50.00",240]])
    ] }]
  }];
  const lines = receiptOcrLines(page, 760, 480, 2);
  assert.deepEqual(lines.map(row => row.page), [2,2,2]);
  assert.deepEqual(lines[0].cells.map(cell => cell.s), ["Merchant: Example Market"]);
  assert.deepEqual(lines[1].cells.map(cell => cell.s), ["Receipt date:", "02/11/2026"]);
  assert.deepEqual(receiptPdfDetails(lines), { merchant:"Example Market", date:"2026-11-02", amount:null });
  assert.deepEqual(receiptOcrLines(null,760,480,1), []);
});
