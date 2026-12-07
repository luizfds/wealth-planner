import { receiptRefsById, receiptPreviewType, takeReceiptFiles } from "../calc/receipts.js";
import { base64ToBuf } from "./base64.js";
import { downloadDropboxFile, ensureDropboxReceiptFolder, writeDropboxReceipt } from "./dropbox.js";
import { getReceiptFile, inlineReceiptBlob, localReceiptIds, putReceiptFile, unpackReceipts } from "./receipts.js";

const encoder = new TextEncoder();
const IV_BYTES = 12;
const binding = (salt, id) => encoder.encode(JSON.stringify(["wealth-planner-receipt-v1", salt, id]));

async function receiptPath(key, id){
  const bytes = await crypto.subtle.digest("SHA-256", binding(key.salt, id));
  const name = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  return "/Receipts/" + name + ".bin";
}

async function encryptReceipt(key, id, blob){
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = await crypto.subtle.encrypt({ name:"AES-GCM", iv, additionalData:binding(key.salt, id) }, key.key, await blob.arrayBuffer());
  return new Blob([iv, encrypted], { type:"application/octet-stream" });
}

async function downloadReceipt(key, ref, path){
  const file = await downloadDropboxFile(path, true);
  if(!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const data = await crypto.subtle.decrypt({ name:"AES-GCM", iv:bytes.subarray(0, IV_BYTES), additionalData:binding(key.salt, ref.id) },
    key.key, bytes.subarray(IV_BYTES));
  return new Blob([data], { type:ref.type || "" });
}

function attachmentIds(copy){
  return new Set(Array.isArray(copy.dropboxReceiptIds) ? copy.dropboxReceiptIds : []);
}

// Upload immutable attachments before writing the household revision. The encrypted
// household remembers which IDs are already present so routine saves skip them.
export async function packDropboxState(copy, key, previous){
  const known = attachmentIds(previous);
  const legacy = takeReceiptFiles(previous);
  const uploaded = [];
  let folderReady = false;
  for(const [id, ref] of receiptRefsById(copy)){
    if(known.has(id)){ uploaded.push(id); continue; }
    const file = await getReceiptFile(id);
    const inline = Object.hasOwn(legacy, id) ? legacy[id] : null;
    const path = await receiptPath(key, id);
    if(!file?.blob && !inline?.data){
      // A client that still writes inline attachments can omit the newer manifest.
      // An existing separate file can still be recovered by its stable ID.
      const recovered = await downloadReceipt(key, ref, path);
      if(recovered){ await putReceiptFile(ref, recovered); uploaded.push(id); }
      continue;
    }
    const blob = file?.blob || new Blob([base64ToBuf(inline.data)], { type:ref.type || inline.type || "" });
    if(!file?.blob) await putReceiptFile(ref, blob);
    if(!folderReady){ await ensureDropboxReceiptFolder(); folderReady = true; }
    try{
      await writeDropboxReceipt(path, await encryptReceipt(key, id, blob));
    } catch(err){
      // A retry or another device may have uploaded it before publishing the revision.
      if(err.message !== "conflict") throw err;
      const existing = await downloadReceipt(key, ref, path);
      if(!existing || existing.size !== blob.size) throw err;
      const ours = new Uint8Array(await blob.arrayBuffer());
      const theirs = new Uint8Array(await existing.arrayBuffer());
      if(!ours.every((byte, index) => byte === theirs[index])) throw err;
    }
    uploaded.push(id);
  }
  return { ...copy, dropboxReceiptIds:uploaded };
}

export async function unpackDropboxState(text, key){
  const copy = JSON.parse(text);
  const hasManifest = Array.isArray(copy.dropboxReceiptIds);
  const known = attachmentIds(copy);
  delete copy.dropboxReceiptIds;
  const refs = receiptRefsById(copy);
  if(!refs.size){ takeReceiptFiles(copy); return JSON.stringify(copy); }
  const inline = takeReceiptFiles(copy);
  await unpackReceipts(inline);
  const onDevice = new Set(await localReceiptIds());
  for(const [id, ref] of refs){
    if(hasManifest && !known.has(id)) continue;
    if(onDevice.has(id)) continue;
    const blob = await downloadReceipt(key, ref, await receiptPath(key, id));
    if(blob) await putReceiptFile(ref, blob);
    else if(known.has(id)) throw new Error("missing-attachment");
  }
  return JSON.stringify(copy);
}

// Use the current household's attachment IDs. A separate file can still be
// available when the latest sync copy no longer lists it or uses the old format.
export async function readDropboxAttachments(refs, key, cloudCopy){
  const inline = takeReceiptFiles(cloudCopy);
  const records = [];
  let unreadable = 0;
  for(const ref of refs){
    try{
      const file = Object.hasOwn(inline, ref.id) && inline[ref.id];
      const blob = file?.data ? inlineReceiptBlob(file, ref.type) : await downloadReceipt(key, ref, await receiptPath(key, ref.id));
      if(blob) records.push({ ...ref, blob:blob.slice(0, blob.size, receiptPreviewType(blob.type)) });
    } catch(err){
      if(err.message === "not-connected") return { status:"not-connected", records, unreadable };
      unreadable++;
    }
  }
  return { status:"ok", records, unreadable };
}
