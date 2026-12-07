import { state, persist, deviceId } from "../state.js";
import { localDateStr } from "./format.js";
import { backupFileMetadata, decryptBackup, makeBackupFile } from "./backup.js";

// ---------------- Safekeeping (v3.63.0): backups to a folder, and a passcode ----------------
//
// Everything lives in this browser's storage, so the two real risks are losing it (cleared site
// data, a new phone) and someone else opening it on a shared device. A downloaded backup only helps
// if someone remembers to make one; a folder backup writes one by itself, at most weekly, to a
// folder the person picked (a synced Dropbox/OneDrive/iCloud folder makes it off-device too). It
// needs the File System Access API — Chrome and Edge on a computer; elsewhere the option says so.
//
// The passcode is a lock screen, not encryption: it stops a casual look on a shared computer, but
// the data in browser storage is still readable by anyone with access to the device's files. The
// settings page says exactly that. Stored as a salted PBKDF2 verifier in localStorage (per device),
// never in state, so it never travels in a backup.
var DB = "wealthPlanner.fs", STORE = "handles", KEY = "backupDir";
var PASS_KEY = "wealthPlanner.passcode";
var WEEK = 7;
const BACKUP_VERIFIER = "Wealth Planner folder backup";
let folderSecret = null;
let folderWrite = null;

export function folderBackupSupported(){ return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function" && typeof indexedDB !== "undefined"; }

export function idb(mode, fn){
  return new Promise(function(resolve, reject){
    var req = indexedDB.open(DB, 1);
    req.onupgradeneeded = function(){ req.result.createObjectStore(STORE); };
    req.onerror = function(){ reject(req.error); };
    req.onsuccess = function(){
      var tx = req.result.transaction(STORE, mode);
      var r = fn(tx.objectStore(STORE));
      tx.oncomplete = function(){ resolve(r && r.result); };
      tx.onerror = tx.onabort = function(){ reject(tx.error); };
    };
  });
}

const RECOVERY_COPY = "householdRecovery";
export function archiveDamagedHousehold(copy){ return idb("readwrite", store => store.put(copy, RECOVERY_COPY)); }
export function hasArchivedHousehold(){ return idb("readonly", store => store.count(RECOVERY_COPY)).catch(() => 0); }
export function archivedHousehold(){ return idb("readonly", store => store.get(RECOVERY_COPY)); }
export function clearArchivedHousehold(){ return idb("readwrite", store => store.delete(RECOVERY_COPY)); }
async function folderRecord(){
  if(!folderBackupSupported()) return null;
  const saved = await idb("readonly", s => s.get(KEY)).catch(() => null);
  // Older versions saved the directory handle by itself.
  return saved?.handle ? saved : saved ? { handle: saved } : null;
}

export async function savedFolder(){
  return (await folderRecord())?.handle || null;
}

export async function folderBackupStatus(){
  const record = await folderRecord();
  if(!record) return null;
  const mode = record.mode === "plain" || record.mode === "encrypted" ? record.mode : "setup";
  return { name: record.handle.name, revision: record.revision, mode,
    unlocked: mode === "encrypted" && !!folderSecret && record.revision === folderSecret.revision };
}

export async function chooseFolder(){
  const handle = await window.showDirectoryPicker({ mode: "readwrite", id: "wealth-planner-backups" });
  await idb("readwrite", s => s.put({ handle, revision: crypto.randomUUID() }, KEY));
  lockFolderBackups();
  return handle;
}

export async function forgetFolder(){
  await idb("readwrite", s => s.delete(KEY));
  lockFolderBackups();
}

export function lockFolderBackups(){
  folderSecret = null;
}

export async function configureFolderBackups(revision, mode, passphrase){
  if(mode !== "plain" && (mode !== "encrypted" || !passphrase?.trim())) return false;
  const record = await folderRecord();
  if(!record || record.revision !== revision) return false;
  const next = { handle: record.handle, revision: crypto.randomUUID(), mode };
  if(mode === "encrypted"){
    // Use the same salted, authenticated envelope as a downloaded backup to check future unlocks.
    const verifier = await makeBackupFile({ check: BACKUP_VERIFIER }, passphrase);
    next.verifier = JSON.parse(verifier.body);
  }
  let changed = false;
  await idb("readwrite", s => {
    const current = s.get(KEY);
    current.onsuccess = () => {
      // A folder change in another tab is independent of this prompt.
      if(!current.result || current.result.revision !== record.revision) return;
      s.put(next, KEY);
      changed = true;
    };
  });
  if(changed) folderSecret = mode === "encrypted" ? { revision: next.revision, passphrase } : null;
  return changed;
}

export async function unlockFolderBackups(revision, passphrase){
  const record = await folderRecord();
  if(record?.mode !== "encrypted" || record.revision !== revision || !record.verifier || !passphrase) return false;
  try{
    const verifier = JSON.parse(await decryptBackup(record.verifier, passphrase));
    if(verifier.check !== BACKUP_VERIFIER || (await folderRecord())?.revision !== record.revision) return false;
    folderSecret = { revision: record.revision, passphrase };
    return true;
  } catch { return false; }
}

function availablePassphrase(record){
  if(record.mode === "plain") return "";
  if(record.mode === "encrypted" && folderSecret && record.revision === folderSecret.revision) return folderSecret.passphrase;
  return null;
}

// Writes today's backup into the folder. An interactive call can ask for filesystem permission.
async function writeFolderBackup(interactive){
  const record = await folderRecord();
  if(!record) return { ok: false, reason: "no-folder" };
  const { handle } = record;
  const passphrase = availablePassphrase(record);
  if(passphrase === null) return { ok: false, reason: record.mode === "encrypted" ? "locked" : "setup", folder: handle.name };
  const opts = { mode: "readwrite" };
  let permission = await handle.queryPermission(opts);
  if(permission !== "granted" && interactive) permission = await handle.requestPermission(opts);
  if(permission !== "granted") return { ok: false, reason: "permission", folder: handle.name };

  const now = new Date();
  const today = localDateStr(now);
  const stamp = today + "-" + String(now.getHours()).padStart(2, "0") + String(now.getMinutes()).padStart(2, "0");
  const device = deviceId();
  const snapshot = { ...state, lastBackupDate: today, lastFolderBackup: today, savedAt: state.savedAt || now.toISOString(), savedBy: device };
  const backup = await makeBackupFile(snapshot, passphrase);
  const current = await folderRecord();
  if(current?.revision !== record.revision || availablePassphrase(record) !== passphrase){
    return { ok: false, reason: "changed", folder: handle.name };
  }
  // A manual backup or passphrase change in the same minute still produces a separate file.
  const name = "wealth-planner-backup-" + stamp + "-" + crypto.randomUUID().slice(0, 8) + "-" + device.slice(-4) + backup.extension;
  const handleForBackup = await handle.getFileHandle(name, { create: true });
  const writer = await handleForBackup.createWritable();
  try{
    await writer.write(backup.body);
    await writer.close();
  } catch(err){
    await writer.abort().catch(() => {});
    throw err;
  }
  state.lastBackupDate = today;
  state.lastFolderBackup = today;
  persist(interactive ? undefined : { background: true });
  return { ok: true, name, folder: handle.name, missing: backup.missing, encrypted: !!passphrase };
}

export function backupToFolder(interactive){
  if(!folderWrite) folderWrite = writeFolderBackup(interactive).finally(() => { folderWrite = null; });
  return folderWrite;
}

export function folderBackupDue(today = localDateStr()){
  const last = state.lastFolderBackup;
  const age = Math.round((Date.parse(today) - Date.parse(last)) / 86400000);
  return !Number.isFinite(age) || age >= WEEK;
}

// On load or when the tab is reopened: a weekly backup while the folder is available.
export function maybeAutoBackup(today, interactive){
  if(!folderBackupDue(today)) return Promise.resolve({ ok: false, reason: "recent" });
  return backupToFolder(interactive).catch(() => ({ ok: false, reason: "error" }));
}

// ---------------- Passcode ----------------
function hex(buf){ return Array.prototype.map.call(new Uint8Array(buf), function(b){ return b.toString(16).padStart(2, "0"); }).join(""); }
const PASSCODE_VERSION = 2;
const PASSCODE_ITERATIONS = 600000;
const PASSCODE_MESSAGE = new TextEncoder().encode("Wealth Planner device passcode v2");

function unhex(encoded){
  return Uint8Array.from(encoded.match(/../g), byte => parseInt(byte, 16));
}

async function passcodeKey(code, salt){
  const input = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name:"PBKDF2", hash:"SHA-256", salt, iterations:PASSCODE_ITERATIONS },
    input, { name:"HMAC", hash:"SHA-256", length:256 }, false, ["sign", "verify"]);
}

async function passcodeRecord(code){
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await passcodeKey(code, salt);
  const hash = await crypto.subtle.sign("HMAC", key, PASSCODE_MESSAGE);
  return JSON.stringify({ v:PASSCODE_VERSION, salt:hex(salt), hash:hex(hash) });
}

function readPass(){ try { return localStorage.getItem(PASS_KEY); } catch(e){ return null; } }
export function passcodeSet(){ return readPass() !== null; }
export async function setPasscode(code){
  localStorage.setItem(PASS_KEY, await passcodeRecord(code));
}
export function clearPasscode(){ try { localStorage.removeItem(PASS_KEY); } catch(e){} }
export async function checkPasscode(code){
  const stored = readPass();
  if(stored === null) return true;
  let record;
  try { record = JSON.parse(stored); } catch { return false; }
  if(typeof record?.salt !== "string" || !/^[0-9a-f]{32}$/.test(record.salt) ||
     typeof record?.hash !== "string" || !/^[0-9a-f]{64}$/.test(record.hash)) return false;
  const expected = unhex(record.hash);
  if(record.v === PASSCODE_VERSION){
    const key = await passcodeKey(code, unhex(record.salt));
    const valid = await crypto.subtle.verify("HMAC", key, expected, PASSCODE_MESSAGE);
    return valid && readPass() === stored;
  }
  if(record.v !== undefined) return false;
  const actual = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(record.salt + ":" + code)));
  let mismatch = 0;
  for(let i = 0; i < expected.length; i++) mismatch |= expected[i] ^ actual[i];
  if(mismatch || readPass() !== stored) return false;
  try {
    const upgraded = await passcodeRecord(code);
    if(readPass() !== stored) return false;
    localStorage.setItem(PASS_KEY, upgraded);
    return true;
  } catch {
    // Let a verified legacy code unlock if the upgrade cannot be saved. Retry on the next unlock.
    return readPass() === stored;
  }
}

// ---------------- Restoring from the folder (v3.71.0) ----------------
// The newest backup in the chosen folder, read: { name, savedAt, savedBy, file, fromThisDevice,
// newerThanHere }. "Newest" is by the savedAt inside the file (when that copy last changed), falling
// back to the file's own modified time for backups made before savedAt existed.
export function newestFolderBackup(interactive){
  return savedFolder().then(function(handle){
    if(!handle) return null;
    var opts = { mode: "read" };
    return handle.queryPermission(opts).then(function(p){ return p === "granted" ? p : (interactive ? handle.requestPermission(opts) : p); }).then(function(p){
      if(p !== "granted") return { permission: false, folder: handle.name };
      var files = [];
      var it = handle.values();
      function next(){
        return it.next().then(function(r){
          if(r.done) return files;
          var e = r.value;
        if(e.kind === "file" && /^wealth-planner-backup-.*\.(json|zip|wpbackup)$/i.test(e.name)) files.push(e);
          return next();
        });
      }
      return next().then(function(list){
        return Promise.all(list.map(function(fh){ return fh.getFile().then(function(f){ return { handle: fh, file: f }; }); }));
      }).then(function(all){
        if(!all.length) return { folder: handle.name, none: true };
        all.sort(function(a, b){ return b.file.lastModified - a.file.lastModified; });
        // Read the few most recent and pick by savedAt.
        return Promise.all(all.slice(0, 5).map(async function({file}){
          const meta = await backupFileMetadata(file).catch(() => ({}));
          return { name:file.name, file, savedAt:meta.savedAt || new Date(file.lastModified).toISOString(),
            savedBy:meta.savedBy || "", encrypted:!!meta.encrypted };
        })).then(function(read){
          read.sort(function(a, b){ return a.savedAt < b.savedAt ? 1 : -1; });
          var best = read[0];
          const device = deviceId();
          // Encrypted files intentionally hide savedBy. The filename already has the device suffix.
          const fromThisDevice = best.savedBy === device ||
            (best.encrypted && (best.name.endsWith("-" + device.slice(-4) + "-encrypted.json") ||
              best.name.endsWith("-" + device.slice(-4) + "-encrypted.wpbackup")));
          return Object.assign(best, { folder: handle.name, fromThisDevice,
            newerThanHere: !state.savedAt || best.savedAt > state.savedAt });
        });
      });
    });
  });
}
// Which of two copies is newer, in words, for the confirm before a restore replaces this one.
export function compareCopies(incomingSavedAt){
  if(!incomingSavedAt || !state.savedAt) return "unknown";
  return incomingSavedAt > state.savedAt ? "incoming" : incomingSavedAt < state.savedAt ? "here" : "same";
}
