// ---------------- Receipts on a transaction (v3.170.0, item 201) ----------------
//
// For an Australian return a deduction needs its receipt, and the shoebox was the only place for it.
// A photo or PDF can now be attached to any transaction, budget line, deduction row on the tax-year
// worksheet, or a document on Tax → Documents. The file itself lives in IndexedDB on the device
// (lib/receipts.js) — localStorage is a few megabytes, a phone photo is several — and what the row
// carries is a reference: owner.receipts = [{ id, name, type, size, added }]. That keeps every list
// drawable without waiting on the database, and it's what syncs and merges like any other field.
//
// The files travel with the data: a backup or sync file carries them as `receiptFiles`
// ({ id: { name, type, size, added, data (base64) } }), packed when it's written and unpacked into
// IndexedDB when it's read (withReceiptFiles / takeReceiptFiles). Only receipts something still
// refers to are packed. Pure: no DOM, no IndexedDB.

export var MAX_FILE_BYTES = 4 * 1024 * 1024;   // a PDF over this is turned away
export var IMAGE_MAX_SIDE = 1600;              // photos are shrunk to this, as JPEG, on the device

// Share the attachment owners between backup, recovery and search.
export function* receiptOwners(st){
  st = st || {};
  function* holders(rows, kind, context = {}){
    for(const [index, row] of (rows || []).entries()){
      if(Array.isArray(row?.receipts) && row.receipts.length) yield { ...context, kind, row, index, refs:row.receipts };
    }
  }
  for(const event of [...(st.projects||[]),...(st.trips||[])]) yield* holders(event.items,"event-item",{event});
  yield* holders(st.transactions, "transaction");
  yield* holders(st.receiptInbox, "receipt-inbox");
  yield* holders(st.shared, "line");
  for(const purchase of st.purchases || []) yield* holders(purchase?.costs, "purchase-cost", { property:purchase });
  for(const property of st.properties || []){
    yield* holders(property?.purchaseBills, "property-bill", { property });
    yield* holders(property?.purchaseInvoices, "property-invoice", { property });
  }
  for(const [scenario, rows] of Object.entries(st.home || {})) yield* holders(rows, "line", { scenario });
  for(const [fy, record] of Object.entries(st.taxYears || {})){
    for(const [person, values] of Object.entries(record?.people || {})){
      yield* holders(values?.deductions, "deduction", { fy, person });
    }
    for(const [evidenceKey, receipts] of Object.entries(record?.evidenceReceipts || {})){
      if(Array.isArray(receipts) && receipts.length) yield { kind:"evidence", fy, evidenceKey, refs:receipts };
    }
  }
}

// Every receipt reference in the household's data, wherever it's attached.
export function receiptRefs(st){
  return [...receiptOwners(st)].flatMap(owner => owner.refs.filter(ref => ref?.id));
}

// Property invoice rows can come from a backup or an older sync copy.
export function normalizeInvoiceReceipts(holder){
  if(!holder || typeof holder !== "object" || !("receipts" in holder)) return;
  const seen = new Set();
  const refs = (Array.isArray(holder.receipts) ? holder.receipts : []).flatMap(ref => {
    if(!ref || typeof ref.id !== "string" || !ref.id.trim() || seen.has(ref.id)) return [];
    seen.add(ref.id);
    return [{ id:ref.id, name:typeof ref.name === "string" && ref.name.trim() ? ref.name : "Invoice",
      type:typeof ref.type === "string" ? ref.type : "", size:Number.isFinite(ref.size) && ref.size >= 0 ? ref.size : 0,
      added:typeof ref.added === "string" ? ref.added : "" }];
  });
  if(refs.length) holder.receipts = refs;
  else delete holder.receipts;
}
export function receiptHints(merchant, date, amount){
  const parsed = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
  return {
    merchant:typeof merchant === "string" ? merchant.trim().slice(0, 160) : "",
    date:Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date ? date : "",
    amount:Number.isFinite(amount) && Number.isSafeInteger(Math.round(amount * 100)) && amount > 0 ? Math.round(amount * 100) / 100 : null
  };
}

export function normalizeReceiptInbox(st){
  const rows = Array.isArray(st.receiptInbox) ? st.receiptInbox : [];
  const seen = new Set();
  // A file already filed on a synced copy has finished its trip through the inbox.
  if(rows.length){
    for(const owner of receiptOwners(st)){
      if(owner.kind === "receipt-inbox") continue;
      for(const ref of owner.refs) if(ref?.id) seen.add(ref.id);
    }
  }
  st.receiptInbox = rows.flatMap(row => {
    const holder = { receipts:row?.receipts };
    normalizeInvoiceReceipts(holder);
    const ref = holder.receipts?.[0];
    if(!ref || seen.has(ref.id)) return [];
    seen.add(ref.id);
    return [{ id:ref.id, name:ref.name, receipts:[ref], ...receiptHints(row.merchant, row.date, row.amount) }];
  });
}

export function receiptIds(st){
  return [...new Set(receiptRefs(st).map(ref => String(ref.id)))];
}
export function receiptRefsById(st){
  return new Map(receiptRefs(st).map(ref => [ref.id, ref]));
}

// Restored content can come from a selected file outside the app. This type is
// used for viewing the blob while keeping the original file bytes.
export function receiptPreviewType(type){
  return /^(application\/pdf|image\/(?:png|jpeg|gif|webp|heic|heif|avif|bmp|tiff))$/i.test(type || "") ? type : "application/octet-stream";
}

// Attach and detach: the reference only — the caller stores or forgets the file.
export function attachReceipt(holder, ref){
  if(!holder || !ref || !ref.id) return null;
  if(!Array.isArray(holder.receipts)) holder.receipts = [];
  if(!holder.receipts.some(function(r){ return r.id === ref.id; })) holder.receipts.push({ id: ref.id, name: ref.name || "Receipt", type: ref.type || "", size: Number(ref.size) || 0, added: ref.added || "" });
  return holder.receipts;
}
export function detachReceipt(holder, id){
  if(!holder || !Array.isArray(holder.receipts)) return null;
  var i = holder.receipts.findIndex(function(r){ return r.id === id; });
  if(i === -1) return null;
  var gone = holder.receipts.splice(i, 1)[0];
  if(!holder.receipts.length) delete holder.receipts;
  return gone;
}

export function receiptIsPdf(file){
  return file?.type === "application/pdf" || /\.pdf$/i.test(String(file?.name || ""));
}

// Whether a file can be kept: an image (any size — it's shrunk first) or a PDF under the cap.
export function receiptAccepts(file){
  var type = String(file && file.type || ""), name = String(file && file.name || "");
  var isImage = /^image\//.test(type) || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(name);
  var isPdf = receiptIsPdf(file);
  if(!isImage && !isPdf) return { ok: false, reason: "A receipt has to be a photo or a PDF." };
  if(isPdf && (Number(file.size) || 0) > MAX_FILE_BYTES) return { ok: false, reason: "That PDF is over 4 MB — a receipt that size is usually a scan at too high a setting." };
  return { ok: true, image: isImage };
}
// The size to shrink a photo to, keeping its shape.
export function shrunkSize(w, h, max){
  max = max || IMAGE_MAX_SIDE;
  var scale = Math.min(1, max / Math.max(w || 1, h || 1));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

// A copy of the data with the files it refers to — what a backup or sync file holds. `files` is
// { id: { name, type, size, added, data } } as read from IndexedDB; unreferenced ones stay behind.
export function withReceiptFiles(st, files){
  var ids = receiptIds(st), packed = {};
  ids.forEach(function(id){ if(files && files[id]) packed[id] = files[id]; });
  var out = Object.assign({}, st);
  if(Object.keys(packed).length) out.receiptFiles = packed; else delete out.receiptFiles;
  return out;
}
// The other way: the files, taken out of a loaded backup or sync copy (which is left without them).
export function takeReceiptFiles(obj){
  if(!obj || typeof obj !== "object") return {};
  var files = obj.receiptFiles && typeof obj.receiptFiles === "object" ? obj.receiptFiles : {};
  delete obj.receiptFiles;
  return files;
}

// Tax → Documents: every deduction for the year, and whether it has its receipt. Two kinds: a
// transaction logged against a deductible budget line in the year (its own receipt, or one on the
// line — an annual invoice covers the year's payments), and a deduction typed on the worksheet.
// opts: { lines (every budget line), window ({ start, end }), fy, nameOf(t) }.
export function deductionReceipts(st, opts){
  opts = opts || {};
  var win = opts.window || {};
  var byId = {};
  (opts.lines || []).forEach(function(l){ if(l && l.id) byId[l.id] = l; });
  var out = [];
  (st.transactions || []).forEach(function(t, i){
    var line = t && t.linkedExpenseId ? byId[t.linkedExpenseId] : null;
    if(!line || !line.deductible || !t.date || t.date < win.start || t.date > win.end) return;
    var own = (t.receipts || []).length, onLine = (line.receipts || []).length;
    out.push({ kind: "tx", key: "tx:" + (t.id || i), index: i, date: t.date, what: opts.nameOf ? opts.nameOf(t) : (t.what || line.what), line: line.what,
      person: line.claimProperty ? "" : (line.deductiblePerson || ""), amount: Number(t.amount) || 0, receipts: t.receipts || [], hasReceipt: own > 0 || onLine > 0, viaLine: !own && onLine > 0 });
  });
  var rec = (st.taxYears || {})[opts.fy] || {};
  Object.keys(rec.people || {}).forEach(function(p){
    ((rec.people[p] || {}).deductions || []).forEach(function(d, i){
      if(!(Number(d.amount) > 0) && !d.what) return;
      out.push({ kind: "ded", key: "ded:" + opts.fy + ":" + p + ":" + i, person: p, index: i, date: "", what: d.what || (d.label || "D5") + " deduction", line: d.label || "D5",
        amount: Number(d.amount) || 0, receipts: d.receipts || [], hasReceipt: (d.receipts || []).length > 0, viaLine: false });
    });
  });
  return out.sort(function(a, b){ return (a.hasReceipt === b.hasReceipt ? 0 : a.hasReceipt ? 1 : -1) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0); });
}
