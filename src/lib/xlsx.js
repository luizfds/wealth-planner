// ---------------- Reading a spreadsheet's cells (v3.96.0) ----------------
//
// Some brokers only export Excel (Stake's Investment Activity report is an .xlsx with a sheet per
// market). An .xlsx is a zip of XML files; this reads the zip's directory, inflates the parts it
// needs with the browser's own DecompressionStream, and pulls out each sheet's cells as a grid of
// strings. Values only — no formulas or styles. A number in a date-formatted cell is an Excel
// serial, not a number: 45658 is 2025-01-01, and reading it as "45658" put a raw number where a
// date belonged (roadmap item 269). The style table says which cells are dates; anything else
// stays exactly as written. No library, no network.
// Returns Promise<[{ name, grid: [[cell]] }]>.
function u16(b, o){ return b[o] | (b[o + 1] << 8); }
function u32(b, o){ return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

function zipEntries(bytes){
  // End of central directory: the last "PK\x05\x06".
  var eocd = -1;
  for(var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--){
    if(u32(bytes, i) === 0x06054b50){ eocd = i; break; }
  }
  if(eocd < 0) throw new Error("not a zip");
  var count = u16(bytes, eocd + 10), off = u32(bytes, eocd + 16), out = {};
  for(var n = 0; n < count; n++){
    if(u32(bytes, off) !== 0x02014b50) break;
    var method = u16(bytes, off + 10), csize = u32(bytes, off + 20);
    var nameLen = u16(bytes, off + 28), extraLen = u16(bytes, off + 30), commentLen = u16(bytes, off + 32);
    var local = u32(bytes, off + 42);
    var name = new TextDecoder().decode(bytes.subarray(off + 46, off + 46 + nameLen));
    var dataStart = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    out[name] = { method: method, data: bytes.subarray(dataStart, dataStart + csize) };
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
function inflate(entry){
  if(entry.method === 0) return Promise.resolve(entry.data);
  if(entry.method !== 8) return Promise.reject(new Error("unsupported compression"));
  var stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).arrayBuffer().then(function(b){ return new Uint8Array(b); });
}
function text(entries, name){
  var e = entries[name];
  return e ? inflate(e).then(function(b){ return new TextDecoder().decode(b); }) : Promise.resolve(null);
}
function unxml(s){
  return String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function(_, d){ return String.fromCharCode(+d); }).replace(/&#x([0-9a-f]+);/gi, function(_, h){ return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&amp;/g, "&");
}
function colIndex(ref){
  var m = /^([A-Z]+)/.exec(ref || ""), n = 0;
  if(!m) return -1;
  for(var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
  return n - 1;
}
function runsText(xml){
  var out = "", re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m;
  while((m = re.exec(xml))) out += unxml(m[1]);
  return out;
}
export function sheetGrid(xml, shared, styles){
  var rows = [], rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g, rm;
  while((rm = rowRe.exec(xml))){
    var row = [], cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm;
    while((cm = cellRe.exec(rm[1]))){
      var attrs = cm[1], body = cm[2] || "";
      var ref = (/\br="([A-Z]+\d+)"/.exec(attrs) || [])[1];
      var type = (/\bt="([^"]+)"/.exec(attrs) || [])[1];
      var style = (/\bs="(\d+)"/.exec(attrs) || [])[1];
      var v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
      var val = type === "s" ? (v != null ? shared[Number(v)] : "") : type === "inlineStr" ? runsText(body) : v != null ? unxml(v) : "";
      // A date-formatted number is an Excel serial, not a number: 45658 is 2025-01-01.
      // Only when the cell's style says date — a plain number in a General cell stays
      // a number, and a date-styled cell holding text stays text.
      if(val !== "" && (type == null || type === "n") && styles && style != null && styles[Number(style)]){
        var iso = excelSerialToIso(val);
        if(iso) val = iso;
      }
      var ci = ref ? colIndex(ref) : row.length;
      while(row.length < ci) row.push("");
      row[ci] = val == null ? "" : val;
    }
    rows.push(row);
  }
  return rows;
}

// An Excel serial date — days since 1899-12-30, with the 1900 leap-year bug baked in
// (serial 60 is the 29 February 1900 that never existed; it reads as 1 March, the
// day either side of it agrees on). -> "YYYY-MM-DD", or null when the value isn't a
// whole date: below 1, a fraction-only time, or not a number at all. A fractional
// part is a time of day; only the date is read.
export function excelSerialToIso(serial){
  var n = Number(serial);
  if(!Number.isFinite(n) || n < 1) return null;
  var whole = Math.floor(n);
  var days = whole + 1 - (whole > 60 ? 1 : 0);
  var t = new Date(Date.UTC(1899, 11, 30) + days * 86400000);
  return t.toISOString().slice(0, 10);
}

// Which cell formats are dates, from styles.xml: one flag per <xf> in <cellXfs>.
// A built-in date format (14-22, 27-36, 45-47, 50, 57) is a date; a custom one is a
// date when its format code names a year or a day ("dd/mm/yyyy", "mmm-yy") — a
// time-only code ("h:mm") has neither, so a time stays a number. Returns null when
// there is no style table at all, in which case nothing is converted.
var DATE_FMT_IDS = { 14: 1, 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 20: 1, 21: 1, 22: 1,
  27: 1, 28: 1, 29: 1, 30: 1, 31: 1, 32: 1, 33: 1, 34: 1, 35: 1, 36: 1,
  45: 1, 46: 1, 47: 1, 50: 1, 57: 1 };
function formatCodeIsDate(code){
  var c = unxml(String(code || "")).replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
  return /y|d|mmm|mmmm/i.test(c);
}
export function parseStyles(xml){
  var s = String(xml || "");
  var fmts = {};
  var fmtRe = /<numFmt\b[^>]*>/g, m;
  while((m = fmtRe.exec(s))){
    var id = (/\bnumFmtId="(\d+)"/.exec(m[0]) || [])[1];
    var code = (/\bformatCode="([^"]*)"/.exec(m[0]) || [])[1];
    if(id != null && code != null) fmts[id] = code;
  }
  var xfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(s);
  if(!xfsBlock) return null;
  var out = [];
  var xfRe = /<xf\b([^>]*?)(?:\/>|>([\s\S]*?)<\/xf>)/g;
  while((m = xfRe.exec(xfsBlock[1]))){
    var numFmt = (/\bnumFmtId="(\d+)"/.exec(m[1]) || [])[1] || "0";
    out.push(DATE_FMT_IDS[numFmt] ? true : (fmts[numFmt] != null ? formatCodeIsDate(fmts[numFmt]) : false));
  }
  return out;
}
export function readXlsx(buffer){
  var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  var entries;
  try { entries = zipEntries(bytes); } catch(e){ return Promise.reject(e); }
  return Promise.all([text(entries, "xl/workbook.xml"), text(entries, "xl/_rels/workbook.xml.rels"), text(entries, "xl/sharedStrings.xml"), text(entries, "xl/styles.xml")]).then(function(parts){
    var wb = parts[0] || "", rels = parts[1] || "", ss = parts[2] || "";
    var shared = [], siRe = /<si>([\s\S]*?)<\/si>/g, m;
    while((m = siRe.exec(ss))) shared.push(runsText(m[1]));
    var styles = parseStyles(parts[3] || "");
    var target = {};
    var relRe = /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g;
    while((m = relRe.exec(rels))) target[m[1]] = m[2].replace(/^\/?xl\//, "").replace(/^\//, "");
    var sheets = [], shRe = /<sheet\b([^>]*)\/?>/g, k = 0;
    while((m = shRe.exec(wb))){
      k++;
      var name = unxml((/\bname="([^"]*)"/.exec(m[1]) || [])[1] || "Sheet" + k);
      var rid = (/\br:id="([^"]+)"/.exec(m[1]) || [])[1];
      var path = "xl/" + (rid && target[rid] ? target[rid] : "worksheets/sheet" + k + ".xml");
      sheets.push({ name: name, path: path });
    }
    return Promise.all(sheets.map(function(s){ return text(entries, s.path).then(function(x){ return { name: s.name, grid: x ? sheetGrid(x, shared, styles) : [] }; }); }));
  });
}
