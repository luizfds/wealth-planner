import { test } from "node:test";
import assert from "node:assert/strict";
import { readBackupArchive, writeBackupArchive } from "../src/lib/backuparchive.js";
import { BlobReader, ZipReader } from "../vendor/zipjs/zip-native.min.mjs";

const ref = { id:"sample-pdf", name:"Sample invoice.pdf", type:"application/pdf" };
const bytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 200, 255, 0]);
const householdWith = receipts => ({ transactions:[{ receipts }], savedAt:"2026-11-12T10:00:00.000Z" });
const file = { ...ref, blob:new Blob([bytes], { type:ref.type }) };

test("the ZIP has a readable household manifest and original binary attachments", async () => {
  const household = householdWith([ref]);
  const zip = await writeBackupArchive(household, [file]);
  const reader = new ZipReader(new BlobReader(zip), {useWebWorkers:false});
  const entries = await reader.getEntries();
  assert.deepEqual(entries.map(e => e.filename), ["household.json", "attachments/1-Sample invoice.pdf"]);
  assert.equal(entries[1].compressedSize, bytes.length);
  await reader.close();
  const restored = await readBackupArchive(zip);
  assert.deepEqual(restored.parsed, household);
  assert.equal(restored.missing, 0);
  assert.equal(restored.receipts[0].blob.type, "application/pdf");
  assert.deepEqual(new Uint8Array(await restored.receipts[0].blob.arrayBuffer()), bytes);
  assert.deepEqual(await readBackupArchive(zip, true), { parsed:household });
});

test("unavailable files are reported and attachment filenames cannot create paths", async () => {
  const unusual = { ...ref, name:"../../Example.pdf" };
  const household = householdWith([unusual, { id:"missing", name:"Another invoice.pdf" }]);
  const archive = await writeBackupArchive(household, [{ ...file, name:unusual.name }]);
  const reader = new ZipReader(new BlobReader(archive), {useWebWorkers:false});
  assert.match((await reader.getEntries())[1].filename, /^attachments\/1-[^/\\]+$/);
  await reader.close();
  const restored = await readBackupArchive(archive);
  assert.equal(restored.missing, 1);
  assert.equal(restored.receipts[0].name, unusual.name);
});

test("a damaged attachment or a file that isn't linked in the manifest rejects the whole archive", async () => {
  const zip = await writeBackupArchive(householdWith([ref]), [file]);
  const buffer = Buffer.from(await zip.arrayBuffer());
  const start = buffer.indexOf(bytes);
  assert.ok(start >= 0);
  buffer[start + bytes.length - 2] ^= 1;
  await assert.rejects(readBackupArchive(new Blob([buffer])));
  const unlinked = await writeBackupArchive(householdWith([]), [file]);
  await assert.rejects(readBackupArchive(unlinked));
});
