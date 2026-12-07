import { defaultState, startupStorageRecovery, damagedHouseholdCopy, saveRecoveredHousehold, storageWriteProblem,
  onStorageWriteProblem, retryHouseholdSave, setStatus } from "../state.js";
import { confirmDialog, textDialog } from "../lib/dialogs.js";
import { downloadBackupCopy, downloadDamagedHousehold, missingBackupFilesText, readBackupSource } from "../lib/backup.js";
import { archiveDamagedHousehold } from "../lib/safekeeping.js";
import { connectDropbox, dropboxConnected, finishDropboxRedirect } from "../lib/dropbox.js";
import { pauseSyncForRecovery, readDropboxRecovery, syncOn } from "../lib/foldersync.js";
import { restoreReceiptRecords, unpackReceipts } from "../lib/receipts.js";
import { householdSummary, readBackup, summaryText } from "../calc/restore.js";
import { takeReceiptFiles } from "../calc/receipts.js";
import { showPersistentToast, showToast } from "../lib/toast.js";

export function wireStorageWriteRecovery(){
  const banner = document.getElementById("storageWriteRecovery");
  const title = document.getElementById("storageWriteTitle");
  const help = document.getElementById("storageWriteHelp");
  let dismissNotice;
  function render(problem){
    dismissNotice?.();
    banner.hidden = !problem;
    if(!problem) return;
    title.textContent = problem === "full" ? "Browser storage is full" : "This browser couldn’t save changes";
    help.textContent = problem === "full"
      ? "Keep this tab open and download a copy of your changes. Remove records you no longer need, then retry saving."
      : "Keep this tab open and download a copy of your changes. Check that this site can use browser storage, then retry saving.";
    setStatus(false, "Not saved — " + title.textContent.toLowerCase());
    dismissNotice = showPersistentToast(title.textContent, "Recovery options", () => {
      banner.focus({ preventScroll:true });
      banner.scrollIntoView({ block:"start" });
    });
  }
  onStorageWriteProblem(render);
  render(storageWriteProblem);
  document.getElementById("downloadUnsavedHousehold").addEventListener("click", () => {
    downloadBackupCopy().catch(() => showToast("Couldn’t prepare the backup. Try downloading it again."));
  });
  document.getElementById("retryHouseholdSave").addEventListener("click", () => {
    if(retryHouseholdSave()) showToast("Changes saved");
    else if(storageWriteProblem) showToast("Still unable to save. Keep this tab open and download a copy.");
  });
  window.addEventListener("beforeunload", e => {
    if(!storageWriteProblem) return;
    e.preventDefault();
    e.returnValue = "";
  });
}

// Run before the household UI and its automatic writes are wired. Reload after an explicit restore.
export function wireStartupStorageRecovery(){
  const screen = document.getElementById("householdRecovery");
  const title = document.getElementById("householdRecoveryTitle");
  const help = document.getElementById("householdRecoveryHelp");
  const actions = document.getElementById("householdRecoveryActions");
  const status = document.getElementById("householdRecoveryStatus");
  const input = document.getElementById("householdRecoveryFile");
  const original = damagedHouseholdCopy();
  const buttons = actions.querySelectorAll("button");
  const dropbox = document.getElementById("restoreHouseholdDropbox");
  document.documentElement.classList.add("is-recovering");
  actions.hidden = original === null;
  help.textContent = startupStorageRecovery === "upgrade"
    ? "This version couldn’t finish upgrading your local copy. The original is still in this browser."
    : original !== null
      ? "This browser couldn’t read your saved household. The original is still here. Choose a backup to recover your data."
      : "This browser couldn’t open local storage. Allow this site to use storage, then try opening the app again.";

  function message(text){ status.textContent = text; status.hidden = !text; }
  async function work(task){
    if(actions.getAttribute("aria-busy") === "true") return;
    actions.setAttribute("aria-busy", "true");
    buttons.forEach(button => { button.disabled = true; });
    message("");
    try { await task(); }
    catch { message("The recovery couldn’t finish. Your original copy is still in this browser."); }
    finally {
      actions.removeAttribute("aria-busy");
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  async function restore(backup, empty = false){
    const files = takeReceiptFiles(backup.parsed);
    const read = readBackup(backup.parsed);
    if(!read.ok){ message(read.reason); return; }
    const details = ["Copy to load: " + summaryText(householdSummary(read.household)) + "."];
    if(backup.missing) details.push(missingBackupFilesText(backup.missing));
    if(syncOn()) details.push("Automatic sync will pause. You can turn it back on in Settings.");
    if(!await confirmDialog(empty ? "Open a new empty household on this device?" : "Use this copy to recover your household?", {
      title:empty ? "Start an empty household" : "Recover your household",
      accept:empty ? "Start empty" : "Restore household", danger:true, details
    })) return;
    try { await archiveDamagedHousehold(original); }
    catch {
      if(!await confirmDialog("This browser couldn’t keep the original separately. Download the original before replacing it.", {
        title:"Keep the original copy", accept:"Download and continue"
      }) || !await downloadDamagedHousehold(original)) return;
    }
    if(backup.restoreAttachments) await backup.restoreAttachments();
    else if(backup.receipts) await restoreReceiptRecords(backup.receipts);
    else await unpackReceipts(files);
    const resumeSync = pauseSyncForRecovery();
    const outcome = saveRecoveredHousehold(read.household);
    if(outcome === "saved"){ location.reload(); return; }
    resumeSync();
    message(outcome === "changed" ? "Another tab changed the local copy. Try opening again before restoring."
      : outcome === "full" ? "Browser storage is full. Make room in the browser, then choose the backup again."
        : "This browser couldn’t save the backup. The original is still here.");
  }

  document.getElementById("reloadHouseholdRecovery").addEventListener("click", () => location.reload());
  document.getElementById("openHouseholdBackup").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files[0];
    input.value = "";
    if(file) work(async () => {
      let backup;
      try { backup = await readBackupSource(file); }
      catch(err){ message(err.message); return; }
      if(backup) await restore(backup);
    });
  });
  dropbox.addEventListener("click", () => work(async () => {
    if(!dropboxConnected()){ await connectDropbox(); return; }
    message("Opening the Dropbox copy…");
    let copy = await readDropboxRecovery();
    if(copy.status === "passphrase"){
      const passphrase = await textDialog("Enter the passphrase you use to sync with Dropbox.", "", {
        title:"Unlock the Dropbox copy", label:"Passphrase", password:true, required:true, accept:"Unlock copy"
      });
      if(passphrase === null){ message(""); return; }
      copy = await readDropboxRecovery(passphrase);
    }
    if(copy.status === "ok"){ message(""); await restore(copy); }
    else message({ "not-connected":"Reconnect Dropbox and try again.", "no-copy":"Dropbox has no synced copy for this connection.",
      passphrase:"That passphrase couldn’t open the Dropbox copy." }[copy.status] || "Couldn’t open the Dropbox copy. Try again or choose a backup file.");
  }));
  document.getElementById("downloadDamagedHousehold").addEventListener("click", () => work(() => downloadDamagedHousehold(original)));
  document.getElementById("startEmptyHousehold").addEventListener("click", () => work(() => restore({ parsed:defaultState() }, true)));

  function open(){
    screen.hidden = false;
    title.focus();
    const url = new URL(location.href);
    if(url.searchParams.has("mock") || url.searchParams.has("start")){
      url.searchParams.delete("mock");
      url.searchParams.delete("start");
      history.replaceState(history.state, "", url);
    }
    finishDropboxRedirect().then(result => {
      if(result?.connected) message("Dropbox connected. Restore from Dropbox to open its saved copy.");
      else if(result) message("Couldn’t connect to Dropbox. Try again or choose a backup file.");
    }).catch(() => message("Couldn’t connect to Dropbox. Try again or choose a backup file."));
  }
  if(document.documentElement.classList.contains("is-locked")) window.addEventListener("wp-unlocked", open, { once:true });
  else open();
}
