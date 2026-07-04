const { recognize } = require('tesseract.js');
const { PDFParse } = require('pdf-parse');

const MIN_PDF_TEXT_LENGTH = 20;

// ponytail: scanned/image-only PDFs aren't rasterized+OCR'd here (would need a
// pdf-to-image renderer). Text-based PDFs (the common case for emailed
// statements) and photo/screenshot uploads are the two supported paths.
async function extractText(buffer, mimetype) {
  if (mimetype === 'application/pdf') {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const text = (result.text || '').trim();
      if (text.length < MIN_PDF_TEXT_LENGTH) {
        return {
          text,
          method: 'pdf-text',
          warning: 'This PDF has little to no extractable text (likely a scanned image). Please fill the fields in manually below, or upload a screenshot instead.',
        };
      }
      return { text, method: 'pdf-text', warning: null };
    } finally {
      await parser.destroy();
    }
  }

  if (mimetype.startsWith('image/')) {
    const { data } = await recognize(buffer, 'eng');
    return { text: (data.text || '').trim(), method: 'tesseract-ocr', warning: null };
  }

  return { text: '', method: 'unsupported', warning: `Unsupported file type: ${mimetype}. Upload a PNG/JPG screenshot or a PDF statement.` };
}

module.exports = { extractText };
