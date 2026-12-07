import { keepUi } from "../lib/keepui.js";
import { state } from "../state.js";
import { folderBackupSupported, folderBackupStatus, hasArchivedHousehold, passcodeSet } from "../lib/safekeeping.js";
import { syncLocal, syncVia } from "../lib/foldersync.js";
import { appKey, dropboxConnected, keyIsBuiltIn, redirectUri } from "../lib/dropbox.js";
import { escapeAttr } from "../lib/html.js";
import { localDateStr, fmtDate, fmtDateTime } from "../lib/format.js";
import { storageUsedChars, storageLineText, receiptStorageSize } from "../lib/storageuse.js";
import { attachmentCheck } from "../lib/receipts.js";
import { errorLog, errorLogHtml } from "../lib/errorlog.js";
import { emptyStateHtml } from "../lib/empty.js";

export const attachmentRecoveryUi = { busy:false };
let latestDraw = 0;

function attachmentCheckHtml(check, dropbox){
  let content;
  if(!check) content = '<p class="ledger-note sk-attachment-note">Checking attachments…</p>';
  else if(check.error) content = '<p class="ledger-note sk-attachment-note">This browser could not check attachment storage.</p>';
  else if(!check.total) content = emptyStateHtml("No receipts or invoices attached yet.", { done:true, className:"sk-attachment-note" });
  else{
    const size = check.bytes ? receiptStorageSize(check.bytes) : "0 KB";
    const disabled = attachmentRecoveryUi.busy ? " disabled" : "";
    content = '<p class="ledger-note sk-attachment-note">' + check.available + ' of ' + check.total +
      ' available on this device · ' + escapeAttr(size) + '</p>';
    if(check.missing.length){
      content += '<details id="attachmentCheckMissing" class="sk-attachment-list"><summary>' + check.missing.length +
        (check.missing.length === 1 ? ' file missing from an export' : ' files missing from an export') + '</summary><ul>' +
        check.missing.map(ref => '<li>' + escapeAttr(ref.name || "Unnamed attachment") + '</li>').join("") + '</ul></details>' +
        '<div class="sk-attachment-actions">' +
        (dropbox ? '<button type="button" class="btn btn-sm" data-sk="recover-dropbox"' + disabled + '>Recover from Dropbox</button>' : '') +
        '<button type="button" class="btn btn-sm' + (dropbox ? ' btn-ghost' : '') + '" data-sk="recover-backup"' +
        disabled + '>Recover from a backup</button></div>';
    }
  }
  return '<div class="sk-block" id="attachmentCheck"><b id="attachmentCheckTitle" tabindex="-1">Attachments</b>' +
    content + '<p class="ledger-note sk-attachment-note" role="status" id="attachmentRecoveryStatus">' +
    (attachmentRecoveryUi.busy ? "Recovering attachments…" : "") + '</p></div>';
}

function folderBackupHtml(folder, syncEnabled){
  const heading = '<div class="sk-block"><b>Automatic backups to a folder</b>';
  if(!folderBackupSupported()){
    return heading + '<p class="ledger-note" style="margin:2px 0 0">Needs Chrome or Edge on a computer. Use Back up now instead.</p></div>';
  }
  if(!folder){
    return heading + '<p class="ledger-note" style="margin:2px 0 8px">Choose a folder for weekly backups and protect them with a passphrase. A synced folder keeps a copy off this computer.</p>' +
      '<button type="button" class="btn btn-sm" data-sk="folder-pick">Choose a folder</button></div>';
  }
  const button = (action, label, secondary) => '<button type="button" class="btn btn-sm' + (secondary ? ' btn-ghost' : '') + '" data-sk="' + action + '">' + label + '</button> ';
  const plain = folder.mode === "plain";
  let status, actions;
  if(folder.mode === "encrypted"){
    if(folder.unlocked){
      status = "Encrypted backups unlocked for this tab. A reload or restart will lock them again.";
      actions = button("folder-now", "Back up to the folder now") + button("folder-lock", "Lock backups", true);
    } else {
      status = "Encrypted backups paused. Unlock them with your backup passphrase.";
      actions = button("folder-unlock", "Unlock backups");
    }
    actions += button("folder-encrypt", "Change backup passphrase", true);
  } else if(plain){
    status = "Plain backups are on. Anyone with access to this folder can read the backup files, including attachments.";
    actions = button("folder-now", "Back up to the folder now") + button("folder-encrypt", "Encrypt future backups", true);
  } else {
    status = "Weekly backups are paused until you choose how to protect them.";
    actions = button("folder-encrypt", "Set a backup passphrase") + button("folder-plain", "Use plain backups", true);
  }
  const schedule = syncEnabled ? "Weekly backups pause while sync is on." :
    (plain || folder.unlocked) ? "Weekly backups run when the app is opened and the folder is available." : "";
  return heading + '<p class="ledger-note" style="margin:2px 0 8px">Folder <b>' + escapeAttr(folder.name) + '</b>' +
    (state.lastFolderBackup ? " · last backup " + escapeAttr(fmtDate(state.lastFolderBackup)) : "") + '</p>' +
    '<p class="ledger-note' + (plain ? ' warn' : '') + '" role="status" style="margin:0 0 8px">' + status + ' ' + schedule + '</p>' +
    actions + button("folder-open", "Open the newest from the folder", true) + button("folder-change", "Change folder", true) +
    button("folder-stop", "Stop", true) + '</div>';
}

// ---------------- Settings → Preferences → Keeping your data safe (v3.63.0) ----------------
export function safekeepingHtml(folderInfo, today, attachments, recoveryCopy = false){
  today = today || localDateStr();
  var sl = syncLocal(), via = syncVia();
  var folderName = folderInfo?.name;
  var last = state.lastBackupDate;
  var age = last ? Math.round((Date.parse(today) - Date.parse(last)) / 86400000) : null;
  var backup = '<div class="sk-block"><b>Backups</b>' +
    (last ? '<p class="ledger-note" style="margin:2px 0 8px">Last backup ' + escapeAttr(fmtDate(last)) + (age > 30 ? " — " + age + " days ago, worth making a new one." : ".") + '</p>'
      : emptyStateHtml("No backup yet. Everything lives only in this browser; a backup file is how it survives a cleared browser or a new device.", { beside: true })) +
    '<button type="button" class="btn btn-sm" data-sk="export">Back up now</button>' +
    (recoveryCopy ? '<p class="ledger-note">This browser kept the original local copy from the last recovery.</p><div class="sk-attachment-actions"><button type="button" class="btn btn-sm" data-sk="download-recovery">Download original copy</button><button type="button" class="btn btn-sm btn-danger" data-sk="remove-recovery">Remove recovery copy</button></div>' : '') + '</div>';
  var folder = folderBackupHtml(folderInfo, sl.on);
  var lock = '<div class="sk-block"><b>Passcode</b><p class="ledger-note" style="margin:2px 0 8px">' +
    (passcodeSet() ? "On — the app asks for it each time it's opened in a new tab or window, on this device." : "Off. A passcode asks before showing anything each time the app is opened on this device.") +
    ' The passcode locks the app screen. Household data in this browser is stored without encryption. You can use a passphrase to encrypt backups and sync copies.</p>' +
    (passcodeSet() ? '<button type="button" class="btn btn-sm btn-ghost" data-sk="pass-change">Change passcode</button> <button type="button" class="btn btn-sm btn-ghost" data-sk="pass-off">Turn off</button> <button type="button" class="btn btn-sm btn-ghost" data-sk="lock-now">Lock now</button>'
      : '<button type="button" class="btn btn-sm" data-sk="pass-set">Set a passcode</button>') + '</div>';
  // v3.71.0: two devices. A computer with the folder offers the newest copy in it (and says when
  // another device's is newer, on opening); a phone opens the file from its Files app, where a
  // synced Dropbox/OneDrive/iCloud folder shows up. Either way the newer copy is named before
  // anything is replaced.
  var twoDevices = '<div class="sk-block"><b>Using it on another device</b><p class="ledger-note" style="margin:2px 0 8px">Back up here, then open that backup on the other device — on a phone, from the Files app, where a synced folder shows up. ' +
    'Before replacing anything the app says which copy changed last' + (state.savedAt ? ' (this one: ' + escapeAttr(fmtDateTime(state.savedAt)) + ')' : '') + '.</p>' +
    '<button type="button" class="btn btn-sm btn-ghost" data-sk="file-open">Open a backup file</button></div>';
  // v3.134.0: keeping devices in step through the same folder (item 163, the first way).
  // v3.136.0: or through Dropbox (the second way), which works on a phone too.
  var when = sl.lastAt ? ' Last synced ' + escapeAttr(fmtDateTime(sl.lastAt)) + '.' : '';
  var dropboxStorage = '<p class="ledger-note" style="margin:0 0 8px">This browser stores Dropbox connection credentials in local storage without encryption so you stay connected after a restart.';
  var sync;
  if(sl.on){
    sync = '<div class="sk-block"><b>Keep your devices in sync</b><p class="ledger-note" style="margin:2px 0 8px">On — through <b>' + (via === "dropbox" ? "Dropbox" : escapeAttr(folderName || "the folder")) + '</b>. ' +
      'A few seconds after each change this device writes an encrypted copy there; opening the app on another device ' + (via === "dropbox" ? "connected to the same Dropbox" : "with the same folder") + ' loads it. If both changed since they last synced, the two are combined — you\'re only asked about something changed on both.' + when + '</p>' +
      (via === "dropbox" ? '<p class="ledger-note" style="margin:0 0 8px">Receipts and invoices sync separately as encrypted files. Use the latest version on each device to open them. Full backups include the attachments.</p>' : '') +
      (via === "dropbox" ? dropboxStorage + ' Turn off sync to remove them from this device.</p>' : '') +
      '<button type="button" class="btn btn-sm" data-sk="sync-now">Sync now</button> <button type="button" class="btn btn-sm btn-ghost" data-sk="sync-off">Turn off</button></div>';
  } else {
    var key = appKey(), connected = dropboxConnected();
    var dbx = '<div class="sk-way"><b>Through Dropbox</b> <small>— computers and phones</small><p class="ledger-note" style="margin:2px 0 8px">The app gets its own folder in your Dropbox (under Apps, named after the Dropbox app) and nothing else. What it stores there is encrypted with your passphrase.</p>' +
      dropboxStorage + (connected ? ' Disconnect Dropbox to remove them from this device.' : '') + '</p>' +
      (!key ? '<p class="ledger-note" style="margin:0 0 6px">This copy of the app has no Dropbox app key yet. Create one in the Dropbox App Console (Scoped access, App folder, permissions files.content.read and files.content.write, redirect URI <code>' + escapeAttr(redirectUri()) + '</code>) and paste its App key here:</p>' +
          '<label class="sk-key"><input class="field-control" type="text" data-dbx-key placeholder="App key" aria-label="Dropbox app key" autocomplete="off" spellcheck="false"> <button type="button" class="btn btn-sm" data-sk="dbx-key">Save key</button></label>'
        : connected ? '<button type="button" class="btn btn-sm" data-sk="dbx-pass">Set the passphrase and turn on</button> <button type="button" class="btn btn-sm btn-ghost" data-sk="dbx-disconnect">Disconnect Dropbox</button>'
        : '<button type="button" class="btn btn-sm" data-sk="dbx-connect">Connect Dropbox</button>' + (keyIsBuiltIn() ? '' : ' <button type="button" class="btn btn-sm btn-ghost" data-sk="dbx-key-forget">Change app key</button>')) + '</div>';
    var fld = folderBackupSupported() ? '<div class="sk-way"><b>Through a synced folder</b> <small>— computers only</small><p class="ledger-note" style="margin:2px 0 8px">Point the folder above at Dropbox, OneDrive or iCloud Drive on each computer and turn this on with the same passphrase on each.</p>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-sk="sync-on">' + (folderName ? 'Turn on sync through ' + escapeAttr(folderName) : 'Choose a folder and turn on sync') + '</button></div>' : '';
    sync = '<div class="sk-block"><b>Keep your devices in sync</b><p class="ledger-note" style="margin:2px 0 8px">One copy shared between your devices, encrypted with a passphrase you choose — the cloud only ever stores scrambled data, and the passphrase isn\'t stored anywhere. Use the same passphrase on each device.</p>' + dbx + fld + '</div>';
  }
  return backup + attachmentCheckHtml(attachments, sl.on && via === "dropbox") + folder + sync + twoDevices + lock;
}
export function renderSafekeeping(){
  var el = typeof document !== "undefined" && document.getElementById("safekeepingBody");
  if(!el) return Promise.resolve();
  // v3.138.0: and how full this browser's storage is.
  const draw = ++latestDraw;
  var storage = function(){
    var t = storageLineText(storageUsedChars(localStorage));
    return (t ? '<p class="ledger-note sk-storage" style="margin:12px 0 0">' + t + '</p>' : '') +
      // v3.202.0 (item 233): errors the app hit on this device, to copy into a bug report.
      errorLogHtml(errorLog(), escapeAttr);
  };
  if(!el.hasChildNodes()) keepUi(function(){ el.innerHTML = safekeepingHtml(null) + storage(); });
  return Promise.all([folderBackupStatus(), attachmentCheck(state).catch(() => ({ error:true })), hasArchivedHousehold()]).then(function([folder, check, recoveryCopy]){
    if(draw === latestDraw) keepUi(function(){ el.innerHTML = safekeepingHtml(folder, null, check, recoveryCopy) + storage(); });
  });
}
