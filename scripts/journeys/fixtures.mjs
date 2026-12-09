// Invented statements for the journeys (v3.203.1, item 234) — no real bank, person or amount.

// A bank CSV, the way most Australian banks export it.
export const STATEMENT_CSV = "Date,Description,Amount\n" +
  "20/10/2026,FERN CAFE SYDNEY,-12.50\n" +
  "21/10/2026,BANK ONE TRANSFER IN,500.00\n" +
  "22/10/2026,GREEN GROCER,-48.20\n";

// A one-page PDF statement, written by hand: a heading, then one line per transaction (date, what,
// amount, balance), in Helvetica — the plain text layer a bank's PDF has.
export function statementPdf(lines){
  lines = lines || [
    ["Bank One Everyday Account statement"],
    ["Date", "Description", "Debit", "Credit", "Balance"],
    ["01 Oct 2026", "Opening balance", "", "", "2,000.00"],
    ["03 Oct 2026", "FERN CAFE", "18.40", "", "1,981.60"],
    ["09 Oct 2026", "CITY WATER", "92.15", "", "1,889.45"],
    ["15 Oct 2026", "EMPLOYER A PAY", "", "1,250.00", "3,139.45"],
    ["20 Oct 2026", "GREEN GROCER", "61.30", "", "3,078.15"]
  ];
  const cols = [50, 140, 330, 410, 490];
  let y = 760, text = "BT /F1 10 Tf\n";
  lines.forEach(function(row){
    row.forEach(function(cell, i){ if(cell) text += "1 0 0 1 " + cols[i] + " " + y + " Tm (" + String(cell).replace(/[()\\]/g, "") + ") Tj\n"; });
    y -= 18;
  });
  text += "ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + text.length + " >>\nstream\n" + text + "\nendstream"
  ];
  return encodePdf(objs);
}

function encodePdf(objects){
  const chunks = [Buffer.from("%PDF-1.4\n")], offsets = [];
  let size = chunks[0].length;
  objects.forEach((object, index) => {
    offsets.push(size);
    const chunk = Buffer.concat([Buffer.from(index + 1 + " 0 obj\n"),
      typeof object === "string" ? Buffer.from(object, "latin1") : object, Buffer.from("\nendobj\n")]);
    size += chunk.length;
    chunks.push(chunk);
  });
  const xref = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n" +
    offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("");
  const trailer = "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + size + "\n%%EOF\n";
  return Buffer.concat([...chunks, Buffer.from(xref + trailer)]);
}

// A PDF of raster pages with no hidden text layer.
export function scannedPdf(images, width, height){
  const kids = images.map((_, i) => (3 + i * 3) + " 0 R").join(" ");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [" + kids + "] /Count " + images.length + " >>"];
  for(const [index, image] of images.entries()){
    const pageId = 3 + index * 3;
    const content = "q " + width + " 0 0 " + height + " 0 0 cm /Scan Do Q";
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + width + " " + height + "] /Resources << /XObject << /Scan " +
      (pageId + 1) + " 0 R >> >> /Contents " + (pageId + 2) + " 0 R >>");
    objects.push(Buffer.concat([Buffer.from("<< /Type /XObject /Subtype /Image /Width " + width + " /Height " + height +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + image.length + " >>\nstream\n"), image, Buffer.from("\nendstream")]));
    objects.push("<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream");
  }
  return encodePdf(objects);
}

// v3.208.0 (item 240): a property manager's monthly statement — Money Out / Money In columns, rent in, the agency's
// fee out, what reached the owner. Invented: no real agency, property or amount.
export function agentStatementPdf(){
  return statementPdf([
    ["Example Realty — owner statement"],
    ["31 Oct 2026"],
    ["Property: 1 Example St"],
    ["Details", "", "Money Out", "Money In"],
    ["Rent paid to 24/10/2026", "", "", "1,200.00"],
    ["Management Fee", "", "84.00", ""],
    ["You Received", "", "", "", "1,116.00"]
  ]);
}

// Item 243: a loan account's statement — the bank's interest charges, a fee and the repayments. Invented amounts.
export const LOAN_STATEMENT_CSV = "Date,Description,Amount,Balance\n" +
  "31/07/2026,Interest Charge,-2310.40,-452100.40\n" +
  "15/08/2026,Repayment,2950.00,-449150.40\n" +
  "20/08/2026,Loan Service Fee,-10.00,-449160.40\n" +
  "31/08/2026,Interest Charge,-2295.10,-451455.50\n" +
  "15/09/2026,Repayment,2950.00,-448505.50\n" +
  "30/09/2026,Interest Charge,-2201.75,-450707.25\n" +
  "15/10/2026,Repayment,2950.00,-447757.25\n" +
  "31/10/2026,Interest Charge,-2260.30,-450017.55\n";

// A printed card cycle with a delayed posting, a refund and a repayment.
export function cardCyclePdf(){
  return statementPdf([
    ["Example Card", "Credit limit"],
    ["", "", "", "", "Closing Balance"],
    ["", "", "", "", "280.00"],
    ["", "Statement From", "Statement To", "", "Opening Balance"],
    ["30", "16 Mar 25", "14 Apr 25", "", "100.00"],
    ["", "", "New Purchases", "Fees"],
    ["", "", "200.00", "0.00"],
    ["Date", "Description", "Debit", "Credit"],
    ["14 Mar 25", "Example Workshop", "70.00"],
    ["16 Mar 25", "Example Grocer", "130.00"],
    ["20 Mar 25", "Example Workshop Refund", "", "10.00"],
    ["24 Mar 25", "Payment received", "", "10.00"]
  ]);
}
