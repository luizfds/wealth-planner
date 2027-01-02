import { linesOf } from "./pdftext.js";

const ASSETS = new URL("../../vendor/tesseract/", import.meta.url);
const asset = name => new URL(name, ASSETS).href;
const MIN_WORD_CONFIDENCE = 65;

// The pinned Tesseract.js worker runs these jobs in order. Holding the native
// worker here lets us stop it even if the core or language data is still loading.
function runJob(worker, signal, action, payload, transfer = []){
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = (error, data) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if(error) reject(error);
      else resolve(data);
    };
    const abort = () => finish(signal.reason);
    const timer = setTimeout(() => finish(new Error("OCR timed out")), 45000);
    signal.addEventListener("abort", abort, { once:true });
    worker.onerror = event => {
      event.preventDefault();
      finish(new Error("Could not start the OCR worker"));
    };
    worker.onmessageerror = () => finish(new Error("Could not read the OCR result"));
    worker.onmessage = ({ data }) => {
      if(data.action !== action || data.status === "progress") return;
      if(data.status === "resolve") finish(null, data.data);
      else finish(new Error("OCR could not complete " + action));
    };
    try{
      worker.postMessage({ workerId:"receipt", jobId:action, action, payload }, transfer);
    }catch(error){ finish(error); }
  });
}

export function receiptOcrLines(blocks, width, height, page){
  const scale = 760 / Math.max(width, height);
  const items = [];
  for(const block of blocks || []){
    for(const paragraph of block.paragraphs || []){
      for(const line of paragraph.lines || []){
        const words = line.words || [];
        // Dropping just one doubtful word can turn a subtotal into a total or
        // change its currency. Keep only complete, sufficiently clear lines.
        if(!words.length || words.some(word => !(word.confidence >= MIN_WORD_CONFIDENCE))) continue;
        const y = -line.bbox.y1 * scale;
        const gap = (line.bbox.y1 - line.bbox.y0) * .65;
        let cell;
        for(const word of words){
          const { x0, x1 } = word.bbox;
          if(cell && x0 - cell.end <= gap){
            cell.str += " " + word.text;
            cell.end = x1;
            cell.width = x1 * scale - cell.transform[4];
          }else{
            cell = { str:word.text, width:(x1 - x0) * scale, end:x1, transform:[1, 0, 0, 1, x0 * scale, y] };
            items.push(cell);
          }
        }
      }
    }
  }
  return linesOf(items, page);
}

// Sparse OCR can emit the location column before the shop or on a
// separate line. Reconstruct screen rows before parsing notifications.
function notificationRows(blocks){
  const parts=[];
  for(const block of blocks || []) for(const paragraph of block.paragraphs || []){
    for(const line of paragraph.lines || []){
      for(const word of line.words || []){
        const {x0,x1,y0,y1}=word.bbox;
        parts.push({x0,x1,y:(y0+y1)/2,h:y1-y0,text:word.text});
      }
    }
  }
  const rows=[];
  for(const part of parts.sort((a,b)=>a.y-b.y)){
    let row=rows.at(-1);
    if(!row || part.y-row[0].y>Math.max(row[0].h,part.h)*.55){
      row=[];
      rows.push(row);
    }
    row.push(part);
  }
  return rows.map(row=>row.sort((a,b)=>a.x0-b.x0).map((part,i)=>{
    if(!i) return part.text;
    const prev=row[i-1];
    const gap=part.x0-prev.x1;
    return (gap>1.45*Math.max(prev.h,part.h)?"    ":" ")+part.text;
  }).join("")).join("\n");
}

export function createReceiptOcr(signal, screenshotProgress = null){
  signal.throwIfAborted();
  const worker = new Worker(asset("worker.min.js"));
  const run = (action, payload, transfer) => runJob(worker, signal, action, payload, transfer);
  const ready = async () => {
    await run("load", { options:{ lstmOnly:true, corePath:asset("tesseract-core-lstm.js"), logging:false } });
    screenshotProgress?.("Loading the English text reader…");
    await run("loadLanguage", { langs:["eng"], options:{ langPath:ASSETS.href, lstmOnly:true, cacheMethod:"none" } });
    screenshotProgress?.("Preparing the text reader…");
    await run("initialize", { langs:["eng"], oem:1, config:{} });
    await run("setParameters", { params:{ tessedit_pageseg_mode:screenshotProgress ? "11" : "3", user_defined_dpi:"300" } });
  };
  const initialized = ready();
  return {
    async read(canvas, page){
      await initialized;
      signal.throwIfAborted();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      if(!blob) throw new Error("Could not prepare the receipt image");
      const bytes = await blob.arrayBuffer();
      // Keep uncertain notification words editable, without dropping a whole row.
      if(screenshotProgress){
        screenshotProgress("Reading payment details on this device…");
        const result = await run("recognize", { image:new Uint8Array(bytes), options:{}, output:{ text:true, blocks:true } }, [bytes]);
        return notificationRows(result.blocks) || result.text || "";
      }
      const result = await run("recognize", { image:new Uint8Array(bytes), options:{}, output:{ text:false, blocks:true } }, [bytes]);
      return receiptOcrLines(result.blocks, canvas.width, canvas.height, page);
    },
    close(){ worker.terminate(); }
  };
}

export async function notificationText(file,signal,progress=()=>{}){
  if(!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size>12*1024*1024) throw new Error("Unsupported image");
  const bitmap=await createImageBitmap(file);
  const canvas=document.createElement("canvas");
  let reader;
  try{
    signal.throwIfAborted();
    const scale=Math.min(2,2000/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.round(bitmap.width*scale);
    canvas.height=Math.round(bitmap.height*scale);
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="white";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    // Normalise dark-mode captures before OCR. Sample a grid so a small
    // light icon or a black status bar cannot decide the entire image.
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const data=pixels.data;
    let dark=0,total=0;
    for(let i=0;i<data.length;i+=4*101){
      if(data[i]+data[i+1]+data[i+2]<384) dark++;
      total++;
    }
    if(dark>total/2){
      for(let i=0;i<data.length;i+=4){
        data[i]=255-data[i];data[i+1]=255-data[i+1];data[i+2]=255-data[i+2];
      }
      ctx.putImageData(pixels,0,0);
    }
    progress("Starting the on-device reader…");
    reader=createReceiptOcr(signal,progress);
    return await reader.read(canvas,1);
  }finally{
    bitmap.close();
    reader?.close();
    canvas.width=canvas.height=0;
  }
}
