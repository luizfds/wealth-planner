import { loadPdfJs, linesOf } from "./pdftext.js";

const MAX_SCAN_SIDE = 1800;

function receiptCanvas(width, height){
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  return canvas;
}

async function readPhoto(blob, signal, scan){
  const url = URL.createObjectURL(blob);
  try{
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const scale = Math.min(1, MAX_SCAN_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = receiptCanvas(image.naturalWidth * scale, image.naturalHeight * scale);
    const ctx = canvas.getContext("2d", { alpha:false });
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await scan(canvas, 1, 1);
  }finally{
    URL.revokeObjectURL(url);
  }
}

async function readPdf(blob, signal, scan){
  const pdfjs = await loadPdfJs();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ data:bytes, isEvalSupported:false });
  let destroying;
  const destroy = () => destroying ||= task.destroy().catch(() => {});
  signal.addEventListener("abort", destroy, { once:true });
  try{
    const doc = await task.promise;
    const result = [];
    const imageOps = new Set(Object.entries(pdfjs.OPS).filter(([name]) => /^paint.*Image/.test(name)).map(([, code]) => code));
    for(let number = 1; number <= doc.numPages; number++){
      signal.throwIfAborted();
      const page = await doc.getPage(number);
      const embedded = linesOf((await page.getTextContent()).items, number);
      if(embedded.length){
        result.push(...embedded);
      }else if((await page.getOperatorList()).fnArray.some(op => imageOps.has(op))){
        const original = page.getViewport({ scale:1 });
        const viewport = page.getViewport({ scale:MAX_SCAN_SIDE / Math.max(original.width, original.height) });
        const canvas = receiptCanvas(viewport.width, viewport.height);
        try{
          await page.render({ canvasContext:canvas.getContext("2d"), viewport }).promise;
          result.push(...await scan(canvas, number, doc.numPages));
        }finally{
          canvas.width = canvas.height = 0;
        }
      }
      page.cleanup();
    }
    return result;
  }finally{
    signal.removeEventListener("abort", destroy);
    await destroy();
  }
}

// Read PDFs through their text layer page by page. Load the OCR worker only if
// an image needs it, and reuse it while reading the same document.
export async function receiptDocumentLines(blob, { pdf, signal, onScan }){
  let ocr;
  async function scan(canvas, page, pages){
    signal.throwIfAborted();
    onScan(page, pages);
    if(!ocr){
      const { createReceiptOcr } = await import("./receiptocr.js");
      ocr = createReceiptOcr(signal);
    }
    return ocr.read(canvas, page);
  }
  try{
    return pdf ? await readPdf(blob, signal, scan) : await readPhoto(blob, signal, scan);
  }finally{
    ocr?.close();
  }
}
