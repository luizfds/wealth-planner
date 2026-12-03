These files are served from the app and loaded the first time a receipt needs OCR.

- `worker.min.js` and its notices are from [tesseract.js 7.0.0](https://www.npmjs.com/package/tesseract.js/v/7.0.0).
- `tesseract-core-lstm.js` and `tesseract-core-lstm.wasm` are the [tesseract.js-core 7.0.0](https://www.npmjs.com/package/tesseract.js-core/v/7.0.0) portable LSTM build.
- `eng.traineddata.gz` is the English `4.0.0_best_int` model from [@tesseract.js-data/eng 1.0.0](https://www.npmjs.com/package/@tesseract.js-data/eng/v/1.0.0). The [upstream trained data](https://github.com/tesseract-ocr/tessdata_best) uses Apache 2.0.

The reader supplies local paths for both the core and the language data. PDFs with selectable text still use the existing PDF.js reader.
