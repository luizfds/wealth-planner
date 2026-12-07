import { focusOnOpen } from "../lib/formfocus.js";
import { textDialog, confirmDialog, choiceDialog, whenDialogsClosed } from "../lib/dialogs.js";
// ---------------- Safekeeping and sync, wired (v3.206.1, item 237) ----------------
//
// The passcode, folder backups and sync through the folder or Dropbox.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { recalcComputedItems, totalNetWorthValue } from "../calc/engine.js";
import { recordNetWorth, isAutoPoint } from "../calc/nwauto.js";
import { thinPriceHistory } from "../calc/pricesheet.js";
import { receiptRefsById, takeReceiptFiles } from "../calc/receipts.js";
import { readBackup } from "../calc/restore.js";
import { mergeStates } from "../calc/syncmerge.js";
import { setAppKey, connectDropbox, finishDropboxRedirect, disconnectDropbox } from "../lib/dropbox.js";
import { syncOn, inspectSyncCopy, unlockSync, syncNow, pulled, merged as syncMerged, markChanged, stopSync, recoverDropboxAttachments } from "../lib/foldersync.js";
import { localDateStr, fmtDateTime } from "../lib/format.js";
import { attachmentCheck, inlineReceiptBlob, restoreReceiptRecords, unpackReceipts } from "../lib/receipts.js";
import { chooseFolder, backupToFolder, forgetFolder, maybeAutoBackup, setPasscode, clearPasscode, checkPasscode, newestFolderBackup, savedFolder,
  folderBackupStatus, folderBackupDue, configureFolderBackups, unlockFolderBackups, lockFolderBackups, archivedHousehold, clearArchivedHousehold } from "../lib/safekeeping.js";
import { showToast, showPersistentToast } from "../lib/toast.js";
import { state, setState, persist, migrateState, onSaved, storageWriteProblem } from "../state.js";
import { importBackup } from "./datawiring.js";
import { downloadDamagedHousehold, missingBackupFilesText, readBackupSource } from "../lib/backup.js";
import { renderHomeSummary } from "./home.js";
import { checkInbox } from "./importwiring.js";
import { showAccountsSubpage } from "./nav.js";
import { renderAll } from "./redraw.js";
import { attachmentRecoveryUi, renderSafekeeping } from "./safekeeping.js";
import { mergeDialogHtml } from "./syncmerge.js";

var lockScreen, syncTimer, mergeAskedAt, initialSync;
var syncInFlight = null;

function showLock(){
  lockFolderBackups();
  renderSafekeeping();
  document.documentElement.classList.add("is-locked");
  lockScreen.hidden = false;
  document.getElementById("lockError").hidden = true;
  var inp = document.getElementById("lockInput"); inp.value = "";
  setTimeout(function(){
    if(!lockScreen.hidden) focusOnOpen(inp, lockScreen.querySelector("button[type=submit]"));
  }, 30);
}
function unlock(){
  try{ sessionStorage.setItem("wealthPlanner.unlocked", "1"); }catch(e){}
  document.documentElement.classList.remove("is-locked");
  lockScreen.hidden = true;
  window.dispatchEvent(new Event("wp-unlocked"));
}
async function askNewPasscode(){
  var pass = await textDialog("Choose a passcode for this device. This hides the app on a shared screen; it does not encrypt browser storage.", "", {title:"Set device passcode",label:"Passcode",password:true,repeat:true,required:true,minLength:4,accept:"Set passcode"});
  if(pass === null) return false;
  await setPasscode(pass);
  try{ sessionStorage.setItem("wealthPlanner.unlocked", "1"); }catch(e){}
  return true;
}

let dismissFolderPause = null;
let reportedFolderPause = "";
function clearFolderPause(){
  dismissFolderPause?.();
  dismissFolderPause = null;
  reportedFolderPause = "";
}

function folderResult(r){
  if(r.ok) showToast((r.encrypted ? "Encrypted backup saved to " : "Plain backup saved to ") + r.folder + " (" + r.name + ")" +
    (r.missing ? ". " + missingBackupFilesText(r.missing) : ""));
  else if(r.reason === "permission") showToast("The browser didn't allow writing to " + r.folder);
  else if(r.reason === "changed") showToast("The folder or its protection changed. Check the settings and try again.");
  else if(r.reason === "locked" || r.reason === "setup") showToast("Unlock or set up folder backups first.");
  else if(r.reason !== "recent") showToast("Couldn't write the backup");
  renderSafekeeping(); renderHomeSummary();
}

async function setFolderProtection(mode){
  const folder = await folderBackupStatus();
  if(!folder) return;
  let passphrase;
  if(mode === "plain"){
    const ok = await confirmDialog("Anyone with access to this folder can read these backups, including receipts and invoices.",
      { title: "Use plain folder backups?", accept: "Allow plain backups" });
    if(!ok) return;
  } else {
    passphrase = await textDialog("Keep this passphrase so you can restore your files. The passphrase unlocks backups in this tab. Files already in the folder keep their original protection.", "",
      { title: "Set folder backup passphrase", label: "Passphrase", accept: "Encrypt backups", password: true, repeat: true, required: true });
    if(passphrase == null) return;
  }
  if(!await configureFolderBackups(folder.revision, mode, passphrase)) return folderResult({ reason: "changed" });
  clearFolderPause();
  folderResult(await backupToFolder(true));
}

async function unlockFolderBackup(){
  const folder = await folderBackupStatus();
  if(folder?.mode !== "encrypted") return;
  const passphrase = await textDialog("Enter your folder backup passphrase to resume encrypted backups in this tab.", "",
    { title: "Unlock folder backups", label: "Passphrase", accept: "Unlock backups", password: true, required: true });
  if(passphrase == null) return;
  if(!await unlockFolderBackups(folder.revision, passphrase)){
    showToast("Couldn't unlock backups. Check the passphrase and try again.");
    return;
  }
  clearFolderPause();
  await renderSafekeeping();
  if(!syncOn() && folderBackupDue()) await checkFolderBackups(true);
}

let offeredFolderCopy = "";
async function checkFolderBackups(interactive = false, onOpen = false){
  if(storageWriteProblem || syncOn() || document.documentElement.classList.contains("is-locked")) return;
  if(!onOpen && !folderBackupDue()) return;
  const r = await newestFolderBackup(false);
  if(r && r.newerThanHere && !r.fromThisDevice && !r.none && r.permission !== false){
    const offer = r.folder + "/" + r.name;
    if(offeredFolderCopy !== offer){
      offeredFolderCopy = offer;
      showPersistentToast("A newer backup file (" + fmtDateTime(r.savedAt) + ") is in " + r.folder + ".", "Open it", function(){ importBackup(r.file); });
    }
    return;
  }
  if(syncOn() || document.documentElement.classList.contains("is-locked")) return;
  const res = await maybeAutoBackup(undefined, interactive);
  if(res.ok || (interactive && res.reason !== "recent")){
    if(res.ok) clearFolderPause();
    folderResult(res);
  } else if(res.reason === "locked" || res.reason === "setup"){
    const pause = res.reason + "/" + res.folder;
    if(pause === reportedFolderPause) return;
    clearFolderPause();
    reportedFolderPause = pause;
    if(res.reason === "locked"){
      dismissFolderPause = showPersistentToast("The weekly folder backup is paused until you unlock it.", "Unlock", function(){
        unlockFolderBackup().catch(() => showToast("Couldn't unlock folder backups"));
      });
    } else {
      dismissFolderPause = showPersistentToast("The weekly folder backup needs a protection choice.", "Review", function(){
        showAccountsSubpage("preferences");
        renderSafekeeping();
      });
    }
  }
}

// ---------------- Sync through the folder (v3.134.0) — lib/foldersync.js ----------------
// v3.136.0: Dropbox's passphrase step, after connecting (or on a new device).
async function syncPassphrase(via){
  var copy;
  try{ copy = await inspectSyncCopy(true, via); }
  catch(e){ showToast("Couldn't read the synced copy. Check the connection and try again."); return null; }
  if(!copy.ok){ showToast("Couldn't open the synced copy. Check the connection or folder permission and try again."); return null; }
  var pass = await textDialog(copy.existing ? "Enter the passphrase for the existing synced copy." : "Choose a passphrase for the new synced copy. Keep it somewhere safe; it cannot be recovered.", "", {title:copy.existing ? "Unlock synced copy" : "Create synced copy",label:"Passphrase",accept:copy.existing ? "Unlock sync" : "Create synced copy",password:true,repeat:!copy.existing,required:true});
  return pass === null ? null : { pass:pass, existing:copy.existing };
}
async function dropboxPassphrase(){
  var answer = await syncPassphrase("dropbox");
  if(!answer) return;
  var pass = answer.pass;
  return unlockSync(pass, true, "dropbox", answer.existing).then(function(r){
    if(!r.ok){ showToast(r.reason === "wrong-passphrase" ? "That passphrase doesn't open the copy already in Dropbox" : r.reason === "not-connected" ? "Connect Dropbox first" : "Couldn't reach Dropbox"); return; }
    showToast(r.existing ? "Sync on — checking the copy in Dropbox" : "Sync on");
    renderSafekeeping();
    return runSync({ interactive: true });
  }).catch(function(){ showToast("Couldn't reach Dropbox"); });
}
function whenText(iso){ try{ return fmtDateTime(iso); }catch(e){ return iso || ""; } }
function runSync(opts){
  opts = opts || {};
  if(storageWriteProblem) return Promise.resolve();
  // Network work (especially a hidden-tab push) starts immediately with the original options.
  // Only applying its result waits for a question; never discard a requested pull or permission.
  if(syncInFlight) return syncInFlight.then(function(){ return runSync(opts); }, function(){ return runSync(opts); });
  var flight = syncNow(opts);
  syncInFlight = flight;
  return flight.finally(function(){ if(syncInFlight === flight) syncInFlight = null; }).then(async function(r){
    await whenDialogsClosed();
    if(storageWriteProblem) return r;
    if(r.status === "pull"){
      try { var pulledObj = JSON.parse(r.text); unpackReceipts(takeReceiptFiles(pulledObj)).catch(function(){}); setState(migrateState(pulledObj)); } catch(e){ showToast("The synced copy couldn't be read"); return r; }
      pulled(r.rev);
      recalcComputedItems(); renderAll(); persist();
      showToast("Loaded the newer copy from " + r.folder + " (" + whenText(r.savedAt) + ")");
    } else if(r.status === "pushed"){ if(opts.manual) showToast("Synced"); renderSafekeeping(); }
    else if(r.status === "same"){ if(opts.manual) showToast("Already in sync"); renderSafekeeping(); }
    else if(r.status === "attachment-sync-failed") showToast("Dropbox couldn't sync the attachments. Try Sync now again.");
    else if(r.status === "paused") showPersistentToast("Sync is paused until the browser is allowed to use " + r.folder + " again.", "Allow", function(){ runSync({ interactive: true }); });
    else if(r.status === "not-connected") showPersistentToast("Sync needs Dropbox connecting again on this device.", "Connect", function(){ connectDropbox(); });
    else if(r.status === "locked") showPersistentToast("Sync needs its passphrase on this computer.", "Type it", async function(){ var p = (await textDialog("Sync passphrase:", "", {"title":"Protect your data","label":"Passphrase","accept":"Unlock sync","password":true})); if(p) unlockSync(p, true).then(function(u){ if(u.ok) runSync({ interactive: true }); else showToast("That passphrase doesn't open the synced copy"); }); });
    else if(r.status === "other-key") showPersistentToast("The copy in " + r.folder + " was started again with a different passphrase (" + whenText(r.savedAt) + ").", "Type it", async function(){ var p = (await textDialog("That copy's passphrase:", "", {"title":"Protect your data","label":"Passphrase","accept":"Unlock sync","password":true})); if(p) unlockSync(p, true).then(function(u){ if(u.ok) runSync({ interactive: true }); else showToast("That passphrase doesn't open it"); }); });
    else if(r.status === "conflict" && r.text && r.base && !opts.force) mergeSync(r);
    else if(r.status === "conflict") showPersistentToast("This device and " + (r.fromThisDevice ? "an earlier session here" : "another one") + " both changed since they last synced (the copy in " + r.folder + ": " + whenText(r.savedAt) + ").", "Choose", async function(){
      var choice = await choiceDialog("The synced copy in " + r.folder + " was saved " + whenText(r.savedAt) + ". Both copies have changes. Loading the synced copy replaces this device's changes. Using this device's copy replaces the synced changes. Cancel leaves both copies untouched.", {title:"Choose which copy to keep",accept:"Load synced copy",alternative:"Use this device’s copy"});
      if(choice === null) return;
      runSync({ interactive: true, manual: true, force: choice === "accept" ? "pull" : "push" });
    });
    return r;
  }).catch(function(){ if(opts.manual) showToast("Sync couldn't reach the folder"); });
}
function mergeSync(r){
  var base, theirs;
  try {
    base = JSON.parse(r.base); takeReceiptFiles(base);
    var theirsObj = JSON.parse(r.text);
    unpackReceipts(takeReceiptFiles(theirsObj)).catch(function(){});
    theirs = migrateState(theirsObj);
  } catch(e){ showToast("The synced copy couldn't be read"); return; }
  var theirsText = JSON.stringify(theirs);
  // This device's copy as it is when combined — edits made while the question waited included.
  var ours = function(){ return JSON.parse(JSON.stringify(state)); };
  var apply = function(res){
    if(storageWriteProblem){ showToast("Save the changes in this tab before combining copies"); return; }
    mergeAskedAt = 0;
    try { setState(migrateState(res.merged)); } catch(e){ showToast("Couldn't combine the two copies"); return; }
    recalcComputedItems(); renderAll(); persist();
    syncMerged(r.rev, theirsText).then(function(){ runSync({}); });
    var n = res.fromTheirs;
    showToast("Combined with the copy in " + r.folder + (n ? " — " + n + " change" + (n === 1 ? "" : "s") + " from there" : ""));
  };
  var first = mergeStates(base, ours(), JSON.parse(theirsText));
  if(!first.conflicts.length){ apply(first); return; }
  // Asked already and not answered yet: the next save's sync doesn't ask again for a while.
  if(Date.now() - mergeAskedAt < 10 * 60 * 1000) return;
  mergeAskedAt = Date.now();
  // v3.171.0: the other copy says whose device it came from, inside the encrypted data.
  var otherWho = r.fromThisDevice ? "an earlier session here" : theirs.savedByName ? theirs.savedByName + "'s device" : "another one";
  showPersistentToast("This device and " + otherWho + " both changed " +
    (first.conflicts.length === 1 ? "the same thing" : first.conflicts.length + " of the same things") + ". Everything else combines by itself.", "Choose", function(){
    openMergeDialog(first.conflicts, r.folder, whenText(r.savedAt), theirs.savedByName, function(choices){
      apply(mergeStates(base, ours(), JSON.parse(theirsText), choices));
    });
  });
}
// The question itself: one choice per thing changed on both sides, and a way to keep one side for all of them.
// `onChoose(choices)` runs on Combine, with { id: "ours"|"theirs" }.
export function openMergeDialog(conflicts, folder, savedAt, who, onChoose){
  var d = document.getElementById("mergeDialog");
  if(!d){
    d = document.createElement("dialog"); d.id = "mergeDialog"; d.className = "shortcuts-dialog merge-dialog"; d.setAttribute("aria-label", "Combine two copies"); document.body.appendChild(d);
    // Keep all from one side: ticks that side for every choice, which can still be changed one by one.
    d.addEventListener("click", function(e){
      var all = e.target.closest("[data-merge-all]");
      if(!all) return;
      var side = all.getAttribute("data-merge-all");
      d.querySelectorAll('input[data-merge-id][value="' + side + '"]').forEach(function(i){ i.checked = true; });
      d.querySelectorAll("[data-merge-all]").forEach(function(btn){ btn.setAttribute("aria-pressed", String(btn === all)); });
    });
  }
  d.innerHTML = mergeDialogHtml(conflicts, folder, savedAt, who);
  d.onclose = function(){
    if(d.returnValue !== "ok") return;
    var choices = {};
    d.querySelectorAll("input[data-merge-id]:checked").forEach(function(i){ choices[i.getAttribute("data-merge-id")] = i.value; });
    onChoose(choices);
  };
  d.showModal();
}
// v3.139.0 (item 171): net worth keeps its own history — the day's figure as the app saves,
// thinned as it ages. Recorded after a save, so it rides along with the next one.
function keepNetWorthHistory(){
  if(!Array.isArray(state.netWorthLog)) state.netWorthLog = [];
  // Nothing owned or owed yet: no history of zeroes.
  if(!(state.assets || []).length && !(state.properties || []).length && !(state.debts || []).length) return false;
  var today = localDateStr();
  var changed = recordNetWorth(state.netWorthLog, totalNetWorthValue(), today);
  if(thinPriceHistory(state.netWorthLog, today, isAutoPoint)) changed = true;
  return changed;
}

async function readBackupAttachments(file, missing){
  const backup = await readBackupSource(file);
  if(!backup) return null;
  const inline = takeReceiptFiles(backup.parsed);
  const check = readBackup(backup.parsed);
  if(!check.ok) throw new Error(check.reason);
  const archived = new Map((backup.receipts || []).map(record => [record.id, record.blob]));
  const records = [];
  let unreadable = 0;
  for(const ref of missing){
    const legacy = Object.hasOwn(inline, ref.id) && inline[ref.id];
    try{
      const blob = archived.get(ref.id) || (legacy?.data ? inlineReceiptBlob(legacy, ref.type) : null);
      if(blob) records.push({ ...ref, blob });
    } catch { unreadable++; }
  }
  return { status:"ok", records, unreadable };
}

const dropboxRecoveryMessages = {
  "not-connected":"Reconnect Dropbox in Backup & sync to recover attachments.",
  locked:"Unlock Dropbox sync in Backup & sync to recover attachments.",
  "other-key":"The Dropbox copy uses a different sync passphrase.",
  "no-copy":"There is no synced copy in Dropbox yet.",
  failed:"The Dropbox copy could not be read. Try again."
};

function toggleRecoveryBusy(busy){
  attachmentRecoveryUi.busy = busy;
  const panel = document.getElementById("attachmentCheck");
  panel?.querySelectorAll(".sk-attachment-actions button").forEach(button => { button.disabled = busy; });
  const status = document.getElementById("attachmentRecoveryStatus");
  if(status) status.textContent = busy ? "Recovering attachments…" : "";
}

async function recoverAttachments(file){
  if(attachmentRecoveryUi.busy) return;
  const wasUsingControls = document.activeElement?.closest(".sk-attachment-actions");
  toggleRecoveryBusy(true);
  const source = file ? "that backup" : "Dropbox";
  try{
    const { missing } = await attachmentCheck(state);
    if(!missing.length){ showToast("All attachments are already on this device."); return; }
    let result;
    try{ result = file ? await readBackupAttachments(file, missing) : await recoverDropboxAttachments(missing); }
    catch(err){ showToast(err.message); return; }
    if(!result) return;
    const restored = await restoreReceiptRecords(result.records || [], () => receiptRefsById(state));
    const remaining = (await attachmentCheck(state)).missing.length;
    const problem = dropboxRecoveryMessages[result.status];
    const unreadable = result.unreadable ? " Some files could not be read." : "";
    if(restored){
      showToast("Recovered " + restored + (restored === 1 ? " attachment. " : " attachments. ") +
        (remaining ? remaining + " still missing." : "All attachments are on this device.") +
        (problem ? " " + problem : unreadable));
    } else if(!remaining) showToast("All attachments are on this device.");
    else if(problem) showToast(problem);
    else if(unreadable) showToast("No attachments recovered." + unreadable);
    else showToast("No missing attachments were found in " + source + ".");
  } catch{
    showToast("This browser could not check or store the attachments.");
  } finally{
    toggleRecoveryBusy(false);
    await renderSafekeeping();
    if(wasUsingControls && document.activeElement === document.body){
      document.getElementById("attachmentCheckTitle")?.focus({ preventScroll:true });
    }
  }
}

export function wireDevicePasscode(){
  lockScreen = document.getElementById("lockScreen");
  document.getElementById("lockForm").addEventListener("submit", function(e){
    e.preventDefault();
    checkPasscode(document.getElementById("lockInput").value).then(function(ok){
      if(ok) unlock(); else { document.getElementById("lockError").hidden = false; document.getElementById("lockInput").select(); }
    });
  });
  if(document.documentElement.classList.contains("is-locked")) showLock();
}

export function wireSafekeeping(){
  wireDevicePasscode();
  const recoveryInput = document.getElementById("attachmentRecoveryFile");
  recoveryInput.addEventListener("change", function(){
    const file = recoveryInput.files[0];
    recoveryInput.value = "";
    if(file) recoverAttachments(file);
  });
  document.getElementById("safekeepingBody").addEventListener("click", async function(e){
    var b = e.target.closest("[data-sk]");
    if(!b) return;
    var act = b.getAttribute("data-sk");
    if(act === "download-recovery"){
      try {
        const copy = await archivedHousehold();
        if(typeof copy === "string") await downloadDamagedHousehold(copy);
        else showToast("The recovery copy is no longer available");
      } catch { showToast("Couldn’t open the recovery copy"); }
      return;
    }
    if(act === "remove-recovery"){
      if(!await confirmDialog("Remove the original copy kept during recovery? Attachments used only by that copy may also be cleared.", {
        title:"Remove recovery copy", accept:"Remove copy", danger:true
      })) return;
      try { await clearArchivedHousehold(); await renderSafekeeping(); }
      catch { showToast("Couldn’t remove the recovery copy"); }
      return;
    }
    if(act === "export"){ document.getElementById("exportBtn").click(); setTimeout(renderSafekeeping, 400); return; }
    if(act === "folder-pick" || act === "folder-change"){
      try{
        await chooseFolder();
        clearFolderPause();
        await renderSafekeeping();
        await setFolderProtection("encrypted");
      } catch(err){ if(err?.name !== "AbortError") showToast("Couldn't set up backups for that folder"); }
      return;
    }
    if(act === "folder-encrypt" || act === "folder-plain"){
      try{ await setFolderProtection(act === "folder-plain" ? "plain" : "encrypted"); }
      catch { showToast("Couldn't set up folder backups"); await renderSafekeeping(); }
      return;
    }
    if(act === "folder-lock"){ lockFolderBackups(); renderSafekeeping(); return; }
    if(act === "folder-unlock"){ await unlockFolderBackup().catch(() => showToast("Couldn't unlock folder backups")); return; }
    if(act === "folder-now"){ backupToFolder(true).then(folderResult).catch(function(){ showToast("Couldn't write the backup"); }); return; }
    if(act === "folder-open"){
      newestFolderBackup(true).then(function(r){
        if(!r || r.permission === false){ showToast("The browser didn't allow reading the folder"); return; }
        if(r.none){ showToast("No backups in " + r.folder + " yet"); return; }
        importBackup(r.file);
      }).catch(function(){ showToast("Couldn't read the folder"); });
      return;
    }
    if(act === "file-open"){ document.getElementById("importFile").click(); return; }
    if(act === "recover-backup"){ recoveryInput.click(); return; }
    if(act === "recover-dropbox"){ recoverAttachments(); return; }
    // v3.134.0: sync through the folder.
    if(act === "sync-on"){
      savedFolder().then(function(h){ return h ? h : chooseFolder(); }).then(async function(){
        var answer = await syncPassphrase("folder");
        if(!answer) return;
        var pass = answer.pass;
        return unlockSync(pass, true, "folder", answer.existing).then(function(r){
          if(!r.ok){ showToast(r.reason === "wrong-passphrase" ? "That passphrase doesn't open the copy already in the folder" : "Couldn't use the folder"); return; }
          showToast(r.existing ? "Sync on — checking the copy in the folder" : "Sync on");
          renderSafekeeping();
          return runSync({ interactive: true });
        });
      }).catch(function(err){ if(err && err.name !== "AbortError") showToast("Couldn't turn on sync"); });
      return;
    }
    if(act === "sync-now"){ runSync({ interactive: true, manual: true }); return; }
    // v3.136.0: through Dropbox.
    if(act === "dbx-key"){ var ki = document.querySelector("[data-dbx-key]"); var kv = ki && ki.value.trim(); if(!kv){ showToast("Paste the app key first"); return; } setAppKey(kv); renderSafekeeping(); return; }
    if(act === "dbx-key-forget"){ setAppKey(""); renderSafekeeping(); return; }
    if(act === "dbx-connect"){ connectDropbox().catch(function(){ showToast("Couldn't start the Dropbox sign-in"); }); return; }
    if(act === "dbx-disconnect"){ disconnectDropbox().then(function(){ showToast("Dropbox disconnected"); renderSafekeeping(); }); return; }
    if(act === "dbx-pass"){ dropboxPassphrase(); return; }
    if(act === "sync-off"){ if((await confirmDialog("Stop syncing on this device? The synced copy stays where it is.", {"title":"Stop sync","accept":"Stop sync"}))) stopSync().then(function(){ showToast("Sync off on this device"); renderSafekeeping(); }); return; }
    if(act === "folder-stop"){ forgetFolder().then(function(){ clearFolderPause(); showToast("Stopped backing up to the folder"); renderSafekeeping(); }); return; }
    if(act === "pass-set" || act === "pass-change"){ askNewPasscode().then(function(done){ if(done){ showToast("Passcode set"); renderSafekeeping(); } }); return; }
    if(act === "pass-off"){
      var cur = (await textDialog("Current passcode:", "", {"title":"Turn off passcode","label":"Passcode","accept":"Turn off passcode","password":true}));
      if(cur == null) return;
      checkPasscode(cur).then(function(ok){ if(!ok){ showToast("That isn't the passcode"); return; } clearPasscode(); showToast("Passcode off"); renderSafekeeping(); });
      return;
    }
    if(act === "lock-now"){ try{ sessionStorage.removeItem("wealthPlanner.unlocked"); }catch(err){} showLock(); }
  });
  syncInFlight = null;
  syncTimer = null;  // v3.143.0 (item 182): both devices changed since they last synced — combine them. Everything
  // changed on one side only is taken from that side; only the same thing changed both ways is asked,
  // one choice each. Without the agreed copy (synced last on an older version) it's still a choice.
  mergeAskedAt = 0;
  onSaved(keepNetWorthHistory);
  onSaved(function(){
    if(!markChanged()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function(){ runSync({}); }, 8000);
  });
  document.addEventListener("visibilitychange", function(){ if(document.visibilityState === "hidden" && syncOn()){ clearTimeout(syncTimer); runSync({}); } });  // A quiet weekly backup into the chosen folder, if the browser still allows it.
  // v3.71.0: first, is there a newer copy from another device in the folder? Then offer it, and
  // don't back up over the top of it until the person has chosen.
  // With sync on, weekly folder backups are paused.
  // Before the day's price check (below), so a copy changed elsewhere is loaded before this device
  // makes changes of its own.
  // v3.136.0: back from Dropbox's sign-in first — then straight to the passphrase.
  initialSync = finishDropboxRedirect().then(function(r){
    if(r && r.connected){
      showAccountsSubpage("preferences"); renderSafekeeping();
      if(!syncOn()) showPersistentToast("Dropbox connected. Set the passphrase to start syncing.", "Set it", dropboxPassphrase);
      else return runSync({ interactive: true });
      return;
    }
    if(r && !r.connected) showToast(r.reason === "access_denied" ? "Dropbox wasn't connected" : "Couldn't connect Dropbox");
    return syncOn() ? runSync({}) : null;
  }).catch(function(){});  // v3.142.0 (item 181): then the statements waiting in the Statements folder.
  initialSync.then(function(){ return checkInbox(true); });
  checkFolderBackups(false, true).catch(function(){});
  document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible") checkFolderBackups().catch(function(){});
  });
  if(typeof window !== "undefined"){
    window.addEventListener("wp-unlocked", function(){ checkFolderBackups(false, true).catch(function(){}); });
  }
}

export { initialSync, keepNetWorthHistory, runSync };
