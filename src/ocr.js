const os = require('node:os');
const { recognize } = require('tesseract.js');

// pdfjs-dist directly, not pdf-parse: pdf-parse v2 unconditionally requires
// @napi-rs/canvas (a native binary) just to expose a getText() we never
// needed the canvas features of, and that native module doesn't reliably
// survive Vercel's serverless function bundling -> FUNCTION_INVOCATION_FAILED
// at cold start. pdf-parse v1 avoids that but its bundled parser is too old
// to read PDFs from current pdfkit (confirmed: "bad XRef entry"). pdfjs-dist
// tolerates a missing canvas package for pure text extraction (only page
// rendering needs it, which this app never does) -- verified: `npm install`
// pulls it in as an optionalDependency, but requiring pdfjs-dist without it
// present just logs warnings, doesn't throw.
//
// pdfjs-dist only ships an ESM build, loaded here via dynamic import() rather
// than require() -- require()-ing an ESM file only works on newer Node
// versions with require(esm) support, and a serverless platform's actual
// runtime Node version isn't guaranteed to be the one used in local dev.
// import() works from CJS on every Node version this app supports.
let pdfjsLibPromise;
function loadPdfjs() {
  if (!pdfjsLibPromise) pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsLibPromise;
}

const MIN_PDF_TEXT_LENGTH = 20;

// No standardFontDataUrl: it's only needed for precise glyph metrics on
// non-embedded standard fonts, which doesn't affect getTextContent()'s output
// for our purposes (confirmed) -- and resolving pdfjs-dist's package.json to
// build that path is exactly the kind of require.resolve() Vercel's function
// bundler doesn't reliably trace/include (confirmed via runtime logs:
// "Cannot find module 'pdfjs-dist/package.json'" crashed every invocation).
async function extractPdfText(buffer) {
  const pdfjsLib = await loadPdfjs();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  let text = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map((item) => item.str).join(' ') + '\n';
  }
  return text.trim();
}

// ponytail: scanned/image-only PDFs aren't rasterized+OCR'd here (would need a
// pdf-to-image renderer). Text-based PDFs (the common case for emailed
// statements) and photo/screenshot uploads are the two supported paths.
async function extractText(buffer, mimetype) {
  if (mimetype === 'application/pdf') {
    const text = await extractPdfText(buffer);
    if (text.length < MIN_PDF_TEXT_LENGTH) {
      return {
        text,
        method: 'pdf-text',
        warning: 'This PDF has little to no extractable text (likely a scanned image). Please fill the fields in manually below, or upload a screenshot instead.',
      };
    }
    return { text, method: 'pdf-text', warning: null };
  }

  if (mimetype.startsWith('image/')) {
    // cachePath: tesseract.js defaults its traineddata cache to cwd, which is
    // read-only on serverless (write fails silently -> a full CDN re-download
    // of eng.traineddata on EVERY upload). The OS temp dir is writable
    // everywhere and persists across warm serverless invocations.
    const { data } = await recognize(buffer, 'eng', { cachePath: os.tmpdir() });
    return { text: (data.text || '').trim(), method: 'tesseract-ocr', warning: null };
  }

  return { text: '', method: 'unsupported', warning: `Unsupported file type: ${mimetype}. Upload a PNG/JPG screenshot or a PDF statement.` };
}

module.exports = { extractText };
