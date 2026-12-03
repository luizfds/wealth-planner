# PDF.js

`pdf.min.mjs` and `pdf.worker.min.mjs` come from `pdfjs-dist@6.2.108`
under `legacy/build/`. Use both files from the same release. This build
includes the compatibility code needed when reading or rendering scanned
receipts on browsers without newer APIs such as `Map.getOrInsertComputed`.
