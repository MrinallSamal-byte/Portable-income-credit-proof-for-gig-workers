const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('pdfkit');
const { extractText } = require('../src/ocr');

function buildPdfBuffer(text) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument();
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.text(text);
    doc.end();
  });
}

test('extracts text from a text-based PDF', async () => {
  const buf = await buildPdfBuffer('Total Earnings: Rs 12,345 across 40 trips');
  const result = await extractText(buf, 'application/pdf');
  assert.equal(result.method, 'pdf-text');
  assert.match(result.text, /12,345/);
  assert.equal(result.warning, null);
});

test('warns when a PDF has too little extractable text (likely scanned)', async () => {
  const buf = await buildPdfBuffer('');
  const result = await extractText(buf, 'application/pdf');
  assert.match(result.warning, /scanned/);
});

test('rejects unsupported file types with a helpful message', async () => {
  const result = await extractText(Buffer.from('irrelevant'), 'text/plain');
  assert.equal(result.method, 'unsupported');
  assert.match(result.warning, /Unsupported file type/);
});

test('runs OCR on a real earnings-screenshot image via tesseract.js', async () => {
  const buf = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-earnings.png'));
  const result = await extractText(buf, 'image/png');
  assert.equal(result.method, 'tesseract-ocr');
  assert.match(result.text, /8540/);
  assert.match(result.text, /132/);
});
