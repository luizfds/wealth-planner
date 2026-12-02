import { receiptRefs } from "../calc/receipts.js";

const zipTools = () => import("../../vendor/zipjs/zip-native.min.mjs");
const MANIFEST = "household.json";
const manifestLimit = 32 * 1024 * 1024;
const options = { useWebWorkers:false, checkSignature:true };

function attachmentPath(name, index){
  const safeName = String(name || "Receipt").replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").trim().slice(-120);
  return "attachments/" + (index + 1) + "-" + (safeName || "Receipt");
}

export async function writeBackupArchive(household, files){
  const { ZipWriter, BlobWriter, BlobReader, TextReader } = await zipTools();
  const attachments = files.map((file, index) => ({
    id:file.id, path:attachmentPath(file.name, index), size:file.blob.size
  }));
  const writer = new ZipWriter(new BlobWriter("application/zip"), options);
  const manifest = { wealthPlannerArchive:1, household, attachments };
  await writer.add(MANIFEST, new TextReader(JSON.stringify(manifest)));
  for(const [index, file] of files.entries()){
    // Keep the original bytes for PDF and photo files, which commonly already use compression.
    await writer.add(attachments[index].path, new BlobReader(file.blob), { level:0 });
  }
  return writer.close();
}

function invalidArchive(){ return new Error("That file doesn't look like a valid Wealth Planner ZIP backup."); }

function mimeType(type){
  return /^(application\/pdf|image\/(?:png|jpeg|gif|webp|heic|heif|avif|bmp|tiff))$/i.test(type || "") ? type : "application/octet-stream";
}

// Check the decompressed size as data arrives, even if the ZIP entry lies about it.
async function readEntry(entry, limit, type){
  const parts = [];
  let size = 0;
  await entry.getData(new WritableStream({
    write(chunk){
      size += chunk.byteLength;
      if(size > limit) throw invalidArchive();
      parts.push(chunk.slice());
    }
  }), options);
  if(size !== entry.uncompressedSize) throw invalidArchive();
  return new Blob(parts, { type });
}

export async function readBackupArchive(blob, metadataOnly = false){
  const { ZipReader, BlobReader } = await zipTools();
  const reader = new ZipReader(new BlobReader(blob), options);
  try{
    const entries = new Map();
    for(const entry of await reader.getEntries()){
      if(entry.directory) continue;
      if(entries.has(entry.filename)) throw invalidArchive();
      entries.set(entry.filename, entry);
    }
    const manifest = entries.get(MANIFEST);
    if(!manifest?.getData || manifest.uncompressedSize > manifestLimit) throw invalidArchive();
    const { wealthPlannerArchive, household, attachments } = JSON.parse(await (await readEntry(manifest, manifestLimit)).text());
    if(wealthPlannerArchive !== 1 || !household || !Array.isArray(attachments)) throw invalidArchive();
    if(metadataOnly) return { parsed:household };
    const refs = new Map(receiptRefs(household).map(ref => [ref.id, ref]));
    const receipts = [];
    const seen = new Set();
    entries.delete(MANIFEST);
    for(const record of attachments){
      const ref = refs.get(record?.id);
      const entry = entries.get(record?.path);
      if(!ref || seen.has(ref.id) || !entry?.getData || !/^attachments\/[^/\\]+$/.test(record.path) ||
        !Number.isSafeInteger(record.size) || record.size < 0 || record.size !== entry.uncompressedSize ||
        entry.compressionMethod !== 0 || entry.compressedSize !== record.size) throw invalidArchive();
      entries.delete(record.path);
      seen.add(ref.id);
      receipts.push({ ...ref, blob:await readEntry(entry, record.size, mimeType(ref.type)) });
    }
    if(entries.size) throw invalidArchive();
    return { parsed:household, receipts, missing:refs.size - receipts.length };
  } finally { await reader.close(); }
}
