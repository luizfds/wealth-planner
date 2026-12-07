import { textDialog } from "./dialogs.js";
import { state, commit } from "../state.js";
import { sacrificeModeToLabel, MARKET_CURRENCY } from "../constants.js";
import { showToast, showPersistentToast } from "./toast.js";
import { localDateStr } from "./format.js";
import { ipProperties } from "../calc/property.js";
import { transactionsInRange, householdYearToDate } from "../calc/ledger.js";
import { shareFlows, priceDatesNeeded, benchmarkFormula } from "../calc/performance.js";
import { toAudAmount, currentScenario } from "../calc/engine.js";
import { backfillStart } from "../calc/pricesheet.js";
import { receiptIds, withReceiptFiles } from "../calc/receipts.js";
import { backupReceiptFiles, packReceipts } from "./receipts.js";
import { readBackupArchive, writeBackupArchive } from "./backuparchive.js";

function isoDateStamp(){
  var d = new Date();
  var mm = String(d.getMonth() + 1).padStart(2, "0");
  var dd = String(d.getDate()).padStart(2, "0");
  var hh = String(d.getHours()).padStart(2, "0");
  var mi = String(d.getMinutes()).padStart(2, "0");
  var ss = String(d.getSeconds()).padStart(2, "0");
  return d.getFullYear() + "-" + mm + "-" + dd + "_" + hh + "-" + mi + "-" + ss;
}
// Encryption is entirely client-side (Web Crypto API): a passphrase derives an
// AES-256-GCM key via PBKDF2 (250k iterations, random salt), which encrypts the
// backup on the device. Nothing is sent anywhere — same privacy promise as the rest of the
// app — this only protects the exported *file* if it ends up somewhere less trusted
// than this browser (cloud sync, email, a shared drive). Forgetting the passphrase
// means the backup is unrecoverable; there's no reset path by design.
// v3.170.0 (item 201): a backup carries the receipts' files with it (calc/receipts.js withReceiptFiles).
export function backupText(pretty){
  return packReceipts(state).then(function(files){ return JSON.stringify(withReceiptFiles(state, files), null, pretty ? 2 : 0); });
}
export function bufToBase64(buf){
  var bytes = new Uint8Array(buf), binary = "";
  for(var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
export function base64ToBuf(b64){
  var binary = atob(b64), bytes = new Uint8Array(binary.length);
  for(var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
export function deriveBackupKey(passphrase, saltBytes){
  var enc = new TextEncoder();
  return crypto.subtle.importKey("raw", enc.encode(passphrase), {name: "PBKDF2"}, false, ["deriveKey"])
    .then(function(keyMaterial){
      return crypto.subtle.deriveKey(
        {name: "PBKDF2", salt: saltBytes, iterations: 250000, hash: "SHA-256"},
        keyMaterial, {name: "AES-GCM", length: 256}, false, ["encrypt", "decrypt"]
      );
    });
}
function encryptBackup(payloadStr, passphrase){
  var salt = crypto.getRandomValues(new Uint8Array(16));
  var iv = crypto.getRandomValues(new Uint8Array(12));
  return deriveBackupKey(passphrase, salt).then(function(key){
    var enc = new TextEncoder();
    return crypto.subtle.encrypt({name: "AES-GCM", iv: iv}, key, enc.encode(payloadStr)).then(function(ciphertextBuf){
      return JSON.stringify({
        wealthPlannerEncrypted: true, v: 1,
        salt: bufToBase64(salt), iv: bufToBase64(iv), ciphertext: bufToBase64(ciphertextBuf)
      }, null, 2);
    });
  });
}
export function decryptBackup(envelope, passphrase){
  var salt = new Uint8Array(base64ToBuf(envelope.salt));
  var iv = new Uint8Array(base64ToBuf(envelope.iv));
  return deriveBackupKey(passphrase, salt).then(function(key){
    return crypto.subtle.decrypt({name: "AES-GCM", iv: iv}, key, base64ToBuf(envelope.ciphertext)).then(function(plainBuf){
      return new TextDecoder().decode(plainBuf);
    });
  });
}

const archiveMagic = new Uint8Array([87, 80, 90, 73, 80, 1]); // WPZIP plus the format version
const zipMagic = new Uint8Array([80, 75, 3, 4]);
const saltSize = 16, ivSize = 12;
const headerSize = archiveMagic.length + saltSize + ivSize;
const archiveMime = "application/octet-stream";

function hasPrefix(bytes, magic){ return magic.every((byte, index) => byte === bytes[index]); }

async function protectArchive(archive, passphrase){
  const salt = crypto.getRandomValues(new Uint8Array(saltSize));
  const iv = crypto.getRandomValues(new Uint8Array(ivSize));
  const key = await deriveBackupKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt({ name:"AES-GCM", iv, additionalData:archiveMagic }, key, await archive.arrayBuffer());
  return new Blob([archiveMagic, salt, iv, cipher], { type:archiveMime });
}

async function unlockArchive(file, passphrase){
  const bytes = new Uint8Array(await file.arrayBuffer());
  if(!hasPrefix(bytes, archiveMagic) || bytes.length < headerSize + 16) throw new Error("Invalid encrypted archive");
  const salt = bytes.subarray(archiveMagic.length, archiveMagic.length + saltSize);
  const iv = bytes.subarray(archiveMagic.length + saltSize, headerSize);
  const key = await deriveBackupKey(passphrase, salt);
  const zip = await crypto.subtle.decrypt({ name:"AES-GCM", iv, additionalData:archiveMagic }, key, bytes.subarray(headerSize));
  return readBackupArchive(new Blob([zip]));
}

export async function makeBackupFile(copy, passphrase = ""){
  const json = JSON.stringify(copy, null, 2);
  const snapshot = JSON.parse(json);
  const refs = receiptIds(snapshot);
  if(!refs.length){
    const body = passphrase ? await encryptBackup(json, passphrase) : json;
    return { body, extension:passphrase ? "-encrypted.json" : ".json", mime:"application/json", missing:0 };
  }
  const files = await backupReceiptFiles(snapshot);
  const archive = await writeBackupArchive(snapshot, files);
  const body = passphrase ? await protectArchive(archive, passphrase) : archive;
  return { body, extension:passphrase ? "-encrypted.wpbackup" : ".zip", mime:body.type, missing:refs.length - files.length };
}

async function parseBackupSource(source, metadataOnly){
  if(typeof source !== "string"){
    const prefix = new Uint8Array(await source.slice(0, archiveMagic.length).arrayBuffer());
    if(hasPrefix(prefix, zipMagic)) return readBackupArchive(source, metadataOnly);
    if(hasPrefix(prefix, archiveMagic)) return { protectedArchive:source };
    source = await source.text();
  }
  const parsed = JSON.parse(source.replace(/^\uFEFF/, ""));
  return parsed?.wealthPlannerEncrypted ? { envelope:parsed } : { parsed };
}

export async function backupFileMetadata(source){
  const { parsed, envelope, protectedArchive } = await parseBackupSource(source, true);
  return { savedAt:parsed?.savedAt, savedBy:parsed?.savedBy || "", encrypted:!!(envelope || protectedArchive) };
}

export async function readBackupSource(source){
  let decoded;
  try{ decoded = await parseBackupSource(source, false); }
  catch{ throw new Error("That file doesn't look like a valid backup"); }
  const { envelope, protectedArchive } = decoded;
  if(!envelope && !protectedArchive) return decoded;
  const passphrase = await textDialog("This backup is encrypted. Enter its passphrase to unlock it:", "",
    { title:"Unlock backup", label:"Passphrase", accept:"Unlock backup", password:true });
  if(passphrase == null) return null;
  try{
    if(protectedArchive) return await unlockArchive(protectedArchive, passphrase);
    if(envelope.v === 2) return await unlockArchive(new Blob([base64ToBuf(envelope.archive)]), passphrase);
    return { parsed:JSON.parse(await decryptBackup(envelope, passphrase)) };
  } catch { throw new Error("Wrong passphrase, or this backup is corrupted."); }
}

export function missingBackupFilesText(missing){
  return missing === 1 ? "One attachment was unavailable." : missing > 1 ? missing + " attachments were unavailable." : "";
}
export function backupAttachmentSummary(receipts, missing){
  const count = receipts.length;
  return (count + " attachment" + (count === 1 ? "" : "s") + " included. " + missingBackupFilesText(missing)).trim();
}

// Only a completed download handoff or successful share clears the reminder. Browser downloads
// cannot confirm the person kept the file; cancellation and encryption failures never count.
function preparedBackup(passphrase){
  return makeBackupFile({ ...state, lastBackupDate:localDateStr() }, passphrase);
}
function markBackedUp(){
  state.lastBackupDate = localDateStr();
  commit(["lastBackupDate"]);
}

export async function doExport(){
  const message = receiptIds(state).length
    ? "Your backup includes receipts and invoices. Leave the passphrase blank for a standard ZIP. Add one to protect the backup and use it to restore in Wealth Planner."
    : "Optional: encrypt this backup with a passphrase (leave blank for a plain, unencrypted backup as before). You'll need this exact passphrase to import it again — it can't be recovered if you forget it.";
  var passphrase = (await textDialog(message, "", {"title":"Protect your data","label":"Passphrase","accept":"Download backup","password":true,"repeat":true,"required":false}));
  if(passphrase === null) return;
  return preparedBackup(passphrase).then(function(file){
    const filename = "wealth-planner-backup-" + isoDateStamp() + file.extension;
    const message = "Backup download started" + (file.missing ? ". " + missingBackupFilesText(file.missing) : "");
    return finishExport(file.body, filename, file.mime, message).then(function(ok){ if(ok) markBackedUp(); return ok; });
  }).catch(function(){ showToast("Backup failed — nothing was exported. Try again."); return false; });
}
// ---------------- Share: hand the backup straight to another device ----------------
// Same underlying data as Export, but framed as a device-to-device transfer instead of a backup —
// the OS share sheet (AirDrop, Messages, email, whatever's installed) gets the file *and* a short
// explanation of what to do with it, so the "why am I looking at a .json file" confusion a bare
// Export never addressed doesn't happen on the receiving end.
//
// Unlike Export (where the passphrase is optional — the user controls where that downloaded file
// ends up), a passphrase here is mandatory: a share sheet is one fat-fingered tap from going to
// the wrong contact instead of AirDrop-to-self, and this is a full financial profile (income,
// tax, assets, super, property). Cancelling or leaving it blank aborts the share entirely rather
// than falling back to plaintext.
export function canShareFiles(){
  if(!navigator.canShare) return false;
  try{
    // Tested with the same extension/MIME doShare() actually sends (see the comment there) —
    // canShare() can structurally approve a type Chromium's OS-level share intent then refuses,
    // but there's no reason to let this capability check and the real send disagree about which
    // type they're even testing.
    return navigator.canShare({ files: [new File(["x"], "x.txt", { type: "text/plain" })] });
  }catch(e){
    return false;
  }
}
// Mirrors nav.js's own BASE_PATH detection (GitHub Pages serves this project under a fixed
// /wealth-planner path; local dev and any custom domain serve it from root) — duplicated rather
// than imported so this lib file doesn't take on a dependency on a UI component module.
function appRootUrl(){
  var base = location.hostname.indexOf("github.io") !== -1 ? "/wealth-planner" : "";
  return location.origin + base + "/";
}
// A recipient who's never seen this app before landing straight on the Dashboard (empty, with no
// obvious connection to "someone just sent me a file") is a worse first impression than a short
// explainer page — welcome.html is a static page (not part of the SPA's client routing) that
// walks through saving the file, opening the app, and importing it.
function welcomeUrl(){
  return appRootUrl() + "welcome.html";
}
export async function doShare(){
  if(!canShareFiles()){
    showToast("Sharing files isn't supported in this browser — use Export instead, then send the file yourself.");
    return;
  }
  var passphrase = (await textDialog("Set a passphrase to protect this share (required — whoever you send this to will need it to open it). Choose one you can tell them separately, e.g. in person or by text.", "", {"title":"Protect your data","label":"Passphrase","accept":"Prepare share","password":true,"repeat":true,"required":true}));
  if(!passphrase){
    if(passphrase !== null) showToast("A passphrase is required to share — nothing was sent.");
    return;
  }
  // Sent as .txt/text/plain with a JSON envelope — Chromium's navigator.share() only hands a file to the OS
  // share sheet if its type is on an internal safelist, checked again at share() time regardless
  // of what canShare() already approved, and application/json apparently isn't reliably on it
  // (confirmed: a real Android device's installed PWA rejected it with NotAllowedError even from
  // a fresh gesture). "Plain text" is about as universally accepted as file shares get. The
  // Import file pickers (index.html's #importFile, welcome.html's #welcomeImportFile) accept
  // .txt too so a recipient can still pick this file up — parsing only checks that the content
  // is valid JSON, never the filename or MIME type.
  var filename = "wealth-planner-backup-" + isoDateStamp() + "-encrypted.txt";
  var text = "My Wealth Planner data (password-protected). Open " + welcomeUrl() + " for how to load it, or go straight to Import and enter the passphrase I gave you.";
  return preparedBackup(passphrase).then(async function(backup){
    const encPayload = typeof backup.body === "string" ? backup.body : JSON.stringify({
      wealthPlannerEncrypted:true, v:2, archive:bufToBase64(await backup.body.arrayBuffer())
    });
    var file = new File([encPayload], filename, { type: "text/plain" });
    // navigator.share() only works when it's the direct, synchronous result of a user gesture —
    // encryption above is async (Web Crypto), so by the time it resolves, the click that started
    // this has gone stale as far as some browsers are concerned. A persistent toast with its own
    // action button gives us a fresh, guaranteed-synchronous click to hang the real share() call
    // off of, instead of triggering it from inside this .then().
    showPersistentToast("Ready to share (encrypted)" + (backup.missing ? ". " + missingBackupFilesText(backup.missing) : ""), "Send", function(){
      // The OS share sheet is handed both a file and a text/title, but plenty of apps only
      // surface one or the other when both are present — confirmed on a real device: the file
      // now attaches (see the .txt/text-plain change above) but the passphrase-and-import
      // message doesn't come through with it. Copying the message to the clipboard as well
      // means it's there to paste manually regardless of what the receiving app decided to show.
      if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(function(){});
      navigator.share({ files: [file], title: "Wealth Planner backup", text: text }).then(function(){
        markBackedUp();
        showToast("Shared — message also copied, paste it if it didn't come through with the file");
      }).catch(function(err){
        if(err && err.name === "AbortError") return; // user dismissed the share sheet — not a failure
        // The share sheet itself can still fail for reasons outside our control even for a type
        // (text/plain) meant to be about as widely accepted as file shares get (confirmed: a real
        // Android device — an installed/standalone PWA — rejected this outright with
        // NotAllowedError, even from a fresh synchronous gesture). Rather than dead-end there,
        // fall back to a direct download of the same encrypted file so the user still ends up
        // with something to hand over manually. The raw error name goes to the console only, not
        // the toast — a user report of "not allowed" showed that surfacing it in a single
        // fast-dismissing toast alongside "downloading the file instead" reads as a scary failure
        // and buries the actually-reassuring part (a file WAS saved). One short, plainly positive
        // toast instead of two competing ones.
        console.error("navigator.share() failed:", err);
        if(fallbackExport(encPayload, filename, "text/plain", "Couldn't attach the file — downloaded it instead")) markBackedUp();
        // Attaching the file is the part that can still fail even for a broadly-accepted type —
        // plain text/link shares (no file attached at all) don't have that problem, since
        // virtually every messaging/email app accepts those. Offer a second,
        // separate attempt at just the message, so the user still gets the actual OS share sheet
        // they're expecting and can pick an app to send the (already-downloaded) file through
        // manually. This needs its own fresh "Send" click: navigator.share() consumes the page's
        // user-activation the moment it's called, even on failure, so retrying programmatically
        // from inside this .catch() would just fail a second time with "must be handling a user
        // gesture" instead of actually opening the sheet.
        showPersistentToast("Share the message instead?", "Send", function(){
          navigator.share({ title: "Wealth Planner backup", text: text }).then(function(){
            showToast("Message shared — attach the file we just saved");
          }).catch(function(err2){
            if(err2 && err2.name === "AbortError") return;
            console.error("navigator.share() (text-only) failed:", err2);
            showToast("Couldn't open the share sheet — the file is still saved, send it however you like");
          });
        });
      });
    });
  }).catch(function(){
    showToast("Encryption failed — nothing was shared. Try again.");
  });
}

function finishExport(payload, filename, mime, savedMsg){
  mime = mime || "application/json";
  savedMsg = savedMsg || "Backup download started";
  // Download and Share are deliberate, separate actions, regardless of browser capabilities.
  if(typeof payload === "string" && window.claude && window.claude.use){
    return window.claude.use("downloads").then(function(downloads){
      if(!downloads) return fallbackExport(payload, filename, mime, savedMsg);
      return downloads.save({filename: filename, data: payload}).then(function(){ showToast(savedMsg); return true; })
        .catch(function(err){ return err && err.code === "declined" ? false : fallbackExport(payload, filename, mime, savedMsg); });
    }).catch(function(){ return fallbackExport(payload, filename, mime, savedMsg); });
  }
  return Promise.resolve(fallbackExport(payload, filename, mime, savedMsg));
}
// Recovery exports never mark the saved household as backed up: they contain unsaved edits.
export function downloadBackupCopy(){
  return makeBackupFile(state).then(function(file){
    const msg = "Unsaved copy download started" + (file.missing ? ". " + missingBackupFilesText(file.missing) : "");
    return finishExport(file.body, "wealth-planner-unsaved-" + isoDateStamp() + file.extension, file.mime, msg);
  });
}
export function downloadDamagedHousehold(copy){
  return finishExport(copy, "wealth-planner-recovery-" + isoDateStamp() + ".json", "application/json", "Recovery copy download started");
}
// On iPad/Android, a plain download link just dumps the file into Downloads with no
// choice of where it goes — the same friction Import avoids by using the OS's native
// file picker. navigator.canShare() lets us check, synchronously and before ever
// calling .share(), whether this browser can hand a File to the OS share sheet (Save
// to Files, Drive, AirDrop, etc.) instead. Desktop browsers mostly don't support
// sharing files this way, so canShare() correctly returns false there and we fall
// straight through to the existing download-link behavior, unchanged.
function shareExport(payload, filename, mime, savedMsg){
  try{
    var file = new File([payload], filename, {type: mime});
    if(navigator.canShare && navigator.canShare({files: [file]})){
      navigator.share({files: [file], title: filename}).then(function(){
        showToast(savedMsg.replace("saved", "shared"));
      }).catch(function(err){
        if(err && err.name === "AbortError") return; // user dismissed the share sheet — not a failure
        fallbackExport(payload, filename, mime, savedMsg);
      });
      return;
    }
  }catch(e){ /* fall through to the direct download */ }
  fallbackExport(payload, filename, mime, savedMsg);
}
function fallbackExport(payload, filename, mime, savedMsg){
  try{
    var blob = new Blob([payload], {type: mime});
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
    showToast(savedMsg);
    return true;
  }catch(e){
    showToast("Couldn't download the file. Try again from a full browser tab.");
    return false;
  }
}

// ---------------- Per-section CSV export ----------------
// A lighter-weight sibling to the full JSON backup above: one section's rows as a plain CSV,
// for opening in a spreadsheet, sharing with an accountant, or a quick sanity check — not a
// backup/restore format, so there's no matching CSV import (yet).
// A cell that starts with =, + or @ opens as a formula in a spreadsheet — "=SUM(...)"
// would run, not display — so it is written with a leading tab, which spreadsheets show
// as text and this app's own parsers trim away on the way back in, so a round-tripped
// export reads back identically (roadmap item 268). A negative number ("-45.20") is
// left alone so it still opens as a number; only a "-" that is not a plain number
// ("-2+3") is escaped the same way. The tab is inside the quotes when the cell is
// quoted, so the cell still parses as one field.
export function csvCell(v){
  var s = v == null ? "" : String(v);
  if(/^[=+@]/.test(s) || (/^-/.test(s) && !/^-\d+(?:[.,]\d+)?$/.test(s))) s = "\t" + s;
  return /[",\r\n\t]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function buildCsv(headers, rows){
  var lines = [headers.map(csvCell).join(",")];
  rows.forEach(function(row){ lines.push(row.map(csvCell).join(",")); });
  return lines.join("\r\n");
}
function exportCsv(filename, headers, rows){
  if(!rows.length){ showToast("Nothing to export yet"); return; }
  finishExport(buildCsv(headers, rows), filename, "text/csv", "CSV saved");
}
// Any table as a CSV (v3.62.0) — Reports' "Download CSV".
export function exportTableCsv(filename, headers, rows){ exportCsv(filename, headers, rows); }
export function canShareCsv(){
  try { return !!navigator.canShare && navigator.canShare({ files: [new File(["x"], "report.csv", { type: "text/csv" })] }); } catch(e){ return false; }
}
export function shareTableCsv(filename, headers, rows){
  if(!rows.length){ showToast("Nothing to share yet"); return; }
  shareExport(buildCsv(headers, rows), filename, "text/csv", "CSV saved");
}
// Inverse of csvCell()/buildCsv() above — a small state-machine parser rather than a naive
// split(","), since a quoted field can itself contain commas, embedded newlines, or an escaped
// ("") quote (all of which csvCell() produces on the way out, so a round-tripped export needs to
// read back correctly, and so does a real spreadsheet's own CSV export). Returns an array of
// rows, each an array of raw string cells — no header handling or type coercion; callers own both.
// delimiter is the field separator (roadmap item 269): a European export separates with ";"
// and keeps the comma as its decimal point, so callers detect it first with
// detectCsvDelimiter() and pass it in. A leading BOM is stripped — it is not part of the
// first cell.
export function parseCsv(text, delimiter){
  var delim = delimiter || ",";
  text = String(text || "").replace(/^\uFEFF/, "");
  var rows = [], row = [], field = "", inQuotes = false, i = 0, len = text.length;
  while(i < len){
    var c = text[i];
    if(inQuotes){
      if(c === '"'){
        if(text[i + 1] === '"'){ field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if(c === '"'){ inQuotes = true; i++; continue; }
    if(c === delim){ row.push(field); field = ""; i++; continue; }
    if(c === "\r"){ i++; continue; } // swallowed — \n (or EOF) below ends the row either way
    if(c === "\n"){ row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += c; i++;
  }
  if(field.length || row.length){ row.push(field); rows.push(row); } // no trailing newline in the file
  // A trailing blank line (or a spreadsheet export's empty last row) shouldn't read as real data.
  while(rows.length && rows[rows.length - 1].every(function(cell){ return cell === ""; })) rows.pop();
  return rows;
}

// Source says which list a row belongs to, so exporting and re-importing round-trips instead of
// flattening housing into ordinary shared expenses. Kept last so a file from before this column
// existed still lines up column-for-column, and a blank value reads as "Shared".
var EXPENSES_CSV_HEADERS = ["What", "Classification", "Category", "Amount", "Frequency", "Account", "Source"];
var INCOME_CSV_HEADERS = ["What", "Person", "Type", "Amount", "Frequency", "Super", "Sacrifice mode", "Sacrifice value", "Account"];
// Real, dated spend for the household's year — the first export in this app that's a *period*
// document rather than a snapshot of the configuration. Every other CSV here answers "what does my
// budget look like"; this one answers "what did I actually spend between these two dates", which
// is the shape a tax return, an accountant or a yearly review asks for.
//
// Bounded to the household year (Accounts → Preferences) rather than exporting everything: the
// point is a file you can hand over for one year, and "all transactions ever" is a different,
// less useful thing — and one the JSON backup already covers.
//
// The category is *resolved*, not raw: a transaction usually has none of its own and inherits its
// linked budget line's, so exporting t.category alone would produce a column that's mostly empty
// on exactly the rows a category matters for. The resolver is passed in by the caller because the
// walk lives in components/expenses-lines.js (lib/ can't import a component).
var TRANSACTIONS_CSV_HEADERS = ["Date", "Description", "Amount", "Category", "Budget line", "Account", "Deductible", "Work-related %", "Claimed by", "Return label"];
export function exportYearTransactionsCsv(opts){
  opts = opts || {};
  var win = householdYearToDate();
  var txns = transactionsInRange(state.transactions, win.start, win.end)
    .slice()
    .sort(function(a, b){ return (a.date || "").localeCompare(b.date || ""); });
  if(!txns.length){
    showToast("Nothing logged in " + win.label + " yet — nothing to export.");
    return;
  }
  var rows = txns.map(function(t){
    var ded = opts.budgetLineFor ? opts.budgetLineFor(t) : null;
    return [
      t.date || "",
      opts.displayName ? opts.displayName(t) : (t.what || ""),
      Number(t.amount) || 0,
      opts.categoryFor ? (opts.categoryFor(t) || "") : (t.category || ""),
      opts.budgetLineName ? (opts.budgetLineName(t) || "") : "",
      opts.accountFor ? (opts.accountFor(t) || "") : (t.account || ""),
      // The deduction columns are the reason an accountant would want this file rather than a bank
      // statement: they carry the judgement calls (is this claimable, how much of it, whose) that
      // only the person who spent the money can make, and that get lost otherwise.
      ded && ded.deductible ? "Yes" : "",
      ded && ded.deductible ? (ded.deductiblePct == null ? 100 : ded.deductiblePct) : "",
      ded && ded.deductible ? (ded.deductiblePerson || "") : "",
      ded && ded.deductible ? (ded.deductionLabel || "D5") : ""
    ];
  });
  // The filename carries the period, because a folder of these is otherwise indistinguishable —
  // and "FY26/27" can't go in a filename, so the slash becomes a dash.
  var period = win.label.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  exportCsv("transactions-" + period + "-" + isoDateStamp() + ".csv", TRANSACTIONS_CSV_HEADERS, rows);
}

export function exportIncomeCsv(){
  var rows = state.income.filter(function(i){ return !i.computed; }).map(function(i){
    return [i.what, i.person || "", i.incomeType || "Net", i.amount, i.freq, i.superMode || "", sacrificeModeToLabel(i.sacrificeMode), i.sacrificeValue || "", i.account || ""];
  });
  exportCsv("income-" + isoDateStamp() + ".csv", INCOME_CSV_HEADERS, rows);
}
// Blank starting point for the Income page's "Import CSV" — same headers as the real export
// above, zero rows. See exportExpensesImportTemplateCsv's comment for the same rationale.
export function exportIncomeImportTemplateCsv(){
  finishExport(buildCsv(INCOME_CSV_HEADERS, []), "income-import-template.csv", "text/csv", "Template saved");
}
export function exportExpensesCsv(){
  function rowsFrom(items, source){
    return (items || []).filter(function(i){ return !i.computed; }).map(function(i){
      return [i.what, i.classification || "", i.category || "", i.amount, i.freq, i.account || "", source];
    });
  }
  // Exactly what the Budget tab lists: shared, the active scenario's housing, and each investment
  // property's own costs. Computed rows (a synced home-loan repayment) are skipped — they're
  // derived from the purchase calculator, so importing one back would just be overwritten on the
  // next recalc.
  //
  // An IP's rows carry the property's *name* as their Source rather than its id, for the same
  // reason a category is stored by name: this file gets opened in a spreadsheet and edited by
  // hand, and "12 Smith St" is something a person can retype correctly where "p_k3f9" isn't. The
  // import matches it back case-insensitively and falls back to a shared expense when no property
  // answers to it, so a renamed property degrades to a visible mismatch in the preview rather
  // than a row silently landing on the wrong property.
  var rows = rowsFrom(state.shared, "Shared")
    .concat(rowsFrom(state.home[currentScenario()], "Housing"));
  ipProperties().forEach(function(p){ rows = rows.concat(rowsFrom(p.expenses, p.what || "Investment property")); });
  exportCsv("expenses-" + isoDateStamp() + ".csv", EXPENSES_CSV_HEADERS, rows);
}
// A blank starting point for the Expenses page's "Import CSV" — same headers as the real export
// above (so an export and a template are interchangeable — filling in a past export works exactly
// as well as starting from this), just with zero rows. Bypasses exportCsv()'s "nothing to export"
// guard on purpose: an empty template is the whole point here, not an error.
export function exportExpensesImportTemplateCsv(){
  finishExport(buildCsv(EXPENSES_CSV_HEADERS, []), "expenses-import-template.csv", "text/csv", "Template saved");
}
var ASSETS_CSV_HEADERS = ["What", "Category", "Amount", "Symbol", "Market", "Quantity", "Avg cost", "Price", "Person", "Purchase price", "Purchase date", "Depreciation %/yr"];
export function exportAssetsCsv(){
  var rows = state.assets.map(function(a){
    return [a.what, a.category || "", a.amount, a.symbol || "", a.market || "", a.quantity != null ? a.quantity : "", a.avgCost != null ? a.avgCost : "", a.price != null ? a.price : "", a.person || "", a.purchasePrice != null ? a.purchasePrice : "", a.purchaseDate || "", a.depreciationRate != null ? a.depreciationRate : ""];
  });
  exportCsv("assets-" + isoDateStamp() + ".csv", ASSETS_CSV_HEADERS, rows);
}
// Blank starting point for the Assets page's "Import CSV" — same headers as the real export
// above, zero rows. See exportExpensesImportTemplateCsv's comment for the same rationale.
export function exportAssetsImportTemplateCsv(){
  finishExport(buildCsv(ASSETS_CSV_HEADERS, []), "assets-import-template.csv", "text/csv", "Template saved");
}
// The exchange-qualified ticker GOOGLEFINANCE expects, matching the manual convention already
// documented in the "Paste prices" hint text (assets.js): ASX needs an "ASX:" prefix, US tickers
// take no prefix (GOOGLEFINANCE defaults to US exchanges), and crypto is a currency pair against
// USD, e.g. "BTCUSD".
function googleFinanceTicker(a){
  var symbol = (a.symbol || "").trim().toUpperCase();
  if(!symbol) return "";
  if(a.market === "ASX") return "ASX:" + symbol;
  if(a.market === "Crypto") return symbol + "USD";
  return symbol;
}
// Shared by both the file-download export and the clipboard copy below — every current
// Shares/Crypto holding, with a live GOOGLEFINANCE formula already written for it, so a
// first-time setup means paste-this-in rather than hand-typing one formula per holding. Symbol
// and Price are adjacent columns (matching what the paste-back box expects) so after Sheets
// evaluates the formulas, selecting and copying those two columns is a single drag.
function sharesPriceTemplateTable(){
  var headers = ["What", "Market", "Symbol", "Price"];
  var shares = state.assets.filter(function(a){ return a.category === "Shares"; });
  var rows = shares.map(function(a){
    var ticker = googleFinanceTicker(a);
    // Crypto pairs ("BTCUSD") take no attribute: GOOGLEFINANCE("BTCUSD","price") doesn't resolve.
    var formula = !ticker ? "" : a.market === "Crypto" ? '=GOOGLEFINANCE("' + ticker + '")' : '=GOOGLEFINANCE("' + ticker + '","price")';
    return [a.what, a.market || "ASX", a.symbol || "", formula];
  });
  // Only worth including once there's an actual USD-denominated holding for it to convert — a
  // pure-AUD portfolio has nothing for a USD rate to do. "USDAUD" as the Symbol is what
  // the paste review (calc/pricepaste.js) looks for on the way back in — it routes straight to
  // state.fx.usdAud instead of trying to match it against a holding by ticker.
  var hasUsd = shares.some(function(a){ return (MARKET_CURRENCY[a.market] || "AUD") !== "AUD"; });
  if(hasUsd) rows.push(["USD → AUD exchange rate", "", "USDAUD", '=GOOGLEFINANCE("CURRENCY:USDAUD")']);
  // v3.35.0: the benchmark index (Dashboard → Benchmarks) on each date you bought or sold, and
  // today — "IOZ@2024-03-01" rows the paste review routes to state.benchmark.
  rows = rows.concat(benchmarkTemplateRows());
  return { headers: headers, rows: rows };
}
// The formula text (leading "=", embedded commas/quotes) round-trips correctly through CSV
// import in both Sheets and Excel, which treat a leading "=" in an imported cell as a live
// formula — the same mechanism spreadsheet CSV exports commonly rely on for this.
export function exportSharesPriceTemplateCsv(){
  var t = sharesPriceTemplateTable();
  exportCsv("shares-price-template-" + isoDateStamp() + ".csv", t.headers, t.rows);
}
// Tab-separated instead of comma — matches what a real spreadsheet range copies as, so pasting
// directly into a Google Sheets cell lands each field in its own column (a comma-separated paste
// would just dump the whole row as literal text into one cell). Same leading-"=" formula
// behavior applies on a plain paste as it does on CSV import.
function tsvCell(v){
  var s = v == null ? "" : String(v);
  return s.replace(/[\t\r\n]/g, " ");
}
function buildTsv(headers, rows){
  var lines = [headers.map(tsvCell).join("\t")];
  rows.forEach(function(row){ lines.push(row.map(tsvCell).join("\t")); });
  return lines.join("\r\n");
}
// navigator.clipboard.writeText needs a secure context (https:, or localhost) and is only
// reliably grantable from a direct user-gesture click handler — both true here. Falls back to
// the hidden-textarea + execCommand("copy") trick for anything older/unsupported, same pattern
// browsers have used for clipboard writes since before the async Clipboard API existed.
function copyTextToClipboard(text){
  if(navigator.clipboard && navigator.clipboard.writeText){
    return navigator.clipboard.writeText(text);
  }
  return new Promise(function(resolve, reject){
    try{
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      var ok = document.execCommand("copy");
      ta.remove();
      ok ? resolve() : reject(new Error("execCommand copy failed"));
    }catch(e){ reject(e); }
  });
}
export function copySharesPriceTemplateToClipboard(){
  var t = sharesPriceTemplateTable();
  if(!t.rows.length){ showToast("Nothing to copy yet"); return; }
  copyTextToClipboard(buildTsv(t.headers, t.rows)).then(function(){
    showToast("Copied — paste straight into a Google Sheets cell");
  }).catch(function(){
    showToast("Couldn't copy automatically — try the download button instead");
  });
}

export function exportPropertyLoansCsv(){
  var headers = ["Property", "What", "Balance", "Rate %", "Term (yrs)", "Type", "Repayment mode", "Manual repayment amount", "Offset balance"];
  var rows = [];
  state.properties.forEach(function(p){
    (p.loans || []).forEach(function(l){
      var rateDisplay = Math.round((Number(l.rate) || 0) * 100) / 100;
      rows.push([p.what, l.what, l.balance, rateDisplay, l.termYears, l.repaymentType, l.repaymentMode, l.repaymentMode === "manual" ? l.manualRepaymentAmount : "", l.offsetBalance]);
    });
  });
  exportCsv("property-loans-" + isoDateStamp() + ".csv", headers, rows);
}

// v3.34.0: the projection, a row per year and scenario, with its parts — the numbers behind the
// Projections chart for anyone who wants them in a spreadsheet.
export function exportProjectionCsv(seriesList, realTerms){
  var rows = [];
  seriesList.forEach(function(s){
    s.points.forEach(function(p){
      rows.push([s.label, p.x, Math.round(p.y), Math.round(p.investments || 0), Math.round(p.propertyEquity || 0), Math.round(p.debt || 0)]);
    });
  });
  exportCsv("projection-" + (realTerms ? "todays-dollars-" : "future-dollars-") + isoDateStamp() + ".csv",
    ["Scenario", "Year", "Net worth", "Investments and super", "Property equity", "Loans owed"], rows);
}

export function benchmarkTemplateRows(){
  var sym = (state.benchmark && state.benchmark.symbol) || "IOZ";
  var dates = priceDatesNeeded(shareFlows(state.assets, toAudAmount).flows);
  if(!dates.length) return [];
  return dates.concat(["now"]).map(function(d){
    return ["Benchmark " + sym + (d === "now" ? " today" : " close on or before " + d), "ASX", sym + "@" + (d === "now" ? "NOW" : d), benchmarkFormula(sym, d)];
  });
}
// Just the benchmark rows, from the Benchmarks tab's own copy button.
export function copyBenchmarkTemplateToClipboard(){
  var rows = benchmarkTemplateRows();
  if(!rows.length){ showToast("Add purchase lots to a holding first"); return; }
  copyTextToClipboard(buildTsv(["What", "Market", "Symbol", "Price"], rows)).then(function(){
    showToast("Copied — paste into Google Sheets, then copy the Symbol and Price columns back");
  }).catch(function(){ showToast("Couldn't copy automatically"); });
}

// ---------------- The price sheet template (v3.75.0) ----------------
// One block for the app to read on open (calc/pricesheet.js): Symbol | Price in A–B (the same rows
// the paste template has always had), then two columns per holding from D onwards with its weekly
// closes since its first purchase lot — or `fallbackFrom` for holdings with no lots — so history
// from before the first logged price can be filled in. Dates come out as yyyy-mm-dd text.
function historyFormula(a, from){
  var t = googleFinanceTicker(a);
  if(!t) return "";
  var crypto = a.market === "Crypto";
  var p = String(from).split("-");
  var g = 'GOOGLEFINANCE("' + (crypto ? "CURRENCY:" + t : t) + '","' + (crypto ? "price" : "close") + '",DATE(' + Number(p[0]) + "," + Number(p[1]) + "," + Number(p[2]) + '),TODAY(),"WEEKLY")';
  return '=IFERROR(LET(g,' + g + ',HSTACK(ARRAYFORMULA(TEXT(CHOOSECOLS(g,1),"yyyy-mm-dd")),CHOOSECOLS(g,2))),"no data")';
}
export function priceSheetGrid(fallbackFrom){
  var t = sharesPriceTemplateTable();
  var left = [["Symbol", "Price"]].concat(t.rows.map(function(r){ return [r[2], r[3]]; }));
  var seen = {}, blocks = [];
  state.assets.filter(function(a){ return a.category === "Shares" && (Number(a.quantity) > 0 || (a.lots || []).length); }).forEach(function(a){
    var sym = (a.symbol || "").trim().toUpperCase();
    if(!sym || seen[sym]) return;
    seen[sym] = true;
    var f = historyFormula(a, backfillStart(a, fallbackFrom));
    if(f) blocks.push([sym, f]);
  });
  var height = Math.max(left.length, 2);
  var grid = [];
  for(var i = 0; i < height; i++){
    var row = (left[i] || ["", ""]).slice();
    if(blocks.length) row.push("");
    blocks.forEach(function(b){ row.push(i === 0 ? b[0] : i === 1 ? b[1] : "", ""); });
    grid.push(row);
  }
  return grid;
}
export function copyPriceSheetTemplate(fallbackFrom){
  var grid = priceSheetGrid(fallbackFrom);
  if(grid.length < 2){ showToast("Add a holding first"); return Promise.resolve(false); }
  return copyTextToClipboard(grid.map(function(r){ return r.map(tsvCell).join("\t"); }).join("\r\n")).then(function(){
    showToast("Copied — click cell A1 of an empty sheet and paste");
    return true;
  }).catch(function(){ showToast("Couldn't copy automatically"); return false; });
}
