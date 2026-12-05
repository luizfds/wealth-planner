// Populate the untracked, same-origin model bundle for a WebLLM preview.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

const manifest = JSON.parse(await readFile(new URL("./pip-webllm-assets.json", import.meta.url), "utf8"));
const destination = new URL("../vendor/pip-webllm/v1/", import.meta.url);

async function checksum(path){
  const hash = createHash("sha256");
  for await(const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function stage(name, { url, sha256 }){
  const target = fileURLToPath(new URL(name, destination));
  if(await checksum(target).catch(()=>null) === sha256) return;
  await mkdir(dirname(target), { recursive:true });
  const temp = target + "." + randomUUID() + ".partial";
  try{
    const response = await fetch(url, { signal:AbortSignal.timeout(180000) });
    if(!response.ok || !response.body) throw new Error("HTTP " + response.status);
    await pipeline(response.body, createWriteStream(temp));
    if(await checksum(temp) !== sha256) throw new Error("SHA-256 mismatch");
    await rename(temp,target);
    console.log("Staged " + name);
  }catch(error){
    throw new Error("Could not stage " + name + " (" + url + ")", { cause:error });
  }finally{
    await rm(temp, { force:true });
  }
}

const marker = new URL("ready.json", destination);
await rm(marker, { force:true });
for(const [name,asset] of Object.entries(manifest)) await stage(name,asset);
await writeFile(marker, JSON.stringify({ version:1 }) + "\n");
console.log("Pip WebLLM assets are ready.");
