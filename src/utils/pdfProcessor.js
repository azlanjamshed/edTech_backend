const { PDFDocument, StandardFonts, rgb, degrees } = require('pdf-lib');

/**
 * Check magic bytes to confirm a buffer is a real PDF (not a renamed file).
 */
const isValidPdfBuffer = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('latin1');
  return headerSlice.includes('%PDF-');
};

/**
 * Check magic bytes for JPEG, PNG, or WebP images.
 */
const isValidImageBuffer = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
};

/**
 * Sanitize text to WinAnsi-safe ASCII for standard Helvetica PDF fonts.
 */
const toPdfSafeText = (value = '') =>
  String(value)
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();

/**
 * Inspect a PDF buffer and return its exact page count.
 */
const inspectPdf = async (buffer) => {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  return {
    pageCount: doc.getPageCount(),
  };
};

/**
 * Auto-generate a watermarked 2-3 page public sample preview PDF from the full master PDF.
 */
const generateSamplePreviewPdf = async (masterBuffer, { maxPages = 3, title = 'Course Sample' } = {}) => {
  const sourceDoc = await PDFDocument.load(masterBuffer, { ignoreEncryption: true });
  const totalPages = sourceDoc.getPageCount();
  const sampleCount = Math.min(Math.max(1, maxPages), totalPages);

  const previewDoc = await PDFDocument.create();
  const indices = Array.from({ length: sampleCount }, (_, i) => i);
  const copiedPages = await previewDoc.copyPages(sourceDoc, indices);

  const fontBold = await previewDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await previewDoc.embedFont(StandardFonts.Helvetica);

  copiedPages.forEach((page, idx) => {
    previewDoc.addPage(page);
    const { width, height } = page.getSize();

    // Diagonal preview watermark across the page
    page.drawText('FREE SAMPLE PREVIEW  •  NOTESFORGE', {
      x: Math.max(40, width * 0.14),
      y: height * 0.42,
      size: Math.min(34, Math.max(20, width * 0.048)),
      font: fontBold,
      color: rgb(0.55, 0.58, 0.65),
      opacity: 0.22,
      rotate: degrees(32),
    });

    // Bottom footer notice
    const footerText = toPdfSafeText(
      `Free Preview (${idx + 1} of ${sampleCount} sample pages • Full edition has ${totalPages} pages) — Unlock full PDF at NotesForge`
    );
    page.drawText(footerText.slice(0, 115), {
      x: 24,
      y: 12,
      size: 8,
      font: fontRegular,
      color: rgb(0.35, 0.39, 0.46),
      opacity: 0.85,
    });
  });

  previewDoc.setTitle(`${toPdfSafeText(title)} (Free Sample Preview)`);
  previewDoc.setProducer('NotesForge Studio');
  previewDoc.setCreator('NotesForge Preview Engine');

  const bytes = await previewDoc.save();
  return Buffer.from(bytes);
};

/**
 * Stamp a buyer's identity (Name, Email, Order Reference) visibly and in invisible PDF metadata
 * onto every page of the master PDF before serving via a 60-second signed URL.
 */
const watermarkPdfForBuyer = async (
  masterBuffer,
  { userName, userEmail, orderId, courseTitle }
) => {
  const pdfDoc = await PDFDocument.load(masterBuffer, { ignoreEncryption: true });
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const safeName = toPdfSafeText(userName || 'Student').slice(0, 40);
  const safeEmail = toPdfSafeText(userEmail || '').slice(0, 60);
  const shortRef = toPdfSafeText(orderId ? String(orderId).slice(0, 8).toUpperCase() : 'ENROLLED');
  const stampDate = new Date().toISOString().slice(0, 10);

  const footerStamp = `Licensed to ${safeName} (${safeEmail}) | Ref: ${shortRef} | ${stampDate} | Personal use only`;
  const diagonalStamp = `${safeEmail || safeName}  •  ${shortRef}`;

  const pages = pdfDoc.getPages();
  pages.forEach((page) => {
    const { width, height } = page.getSize();

    // Subtle diagonal watermark (traceable without blocking readability)
    page.drawText(diagonalStamp, {
      x: Math.max(48, width * 0.16),
      y: height * 0.36,
      size: Math.min(26, Math.max(16, width * 0.036)),
      font: fontBold,
      color: rgb(0.45, 0.49, 0.56),
      opacity: 0.11,
      rotate: degrees(34),
    });

    // Crisp footer stamp on every page
    page.drawText(footerStamp.slice(0, 120), {
      x: 20,
      y: 10,
      size: 7.5,
      font: fontRegular,
      color: rgb(0.35, 0.39, 0.45),
      opacity: 0.78,
    });
  });

  // Embed buyer traceability into PDF document metadata as well
  if (courseTitle) pdfDoc.setTitle(toPdfSafeText(courseTitle));
  pdfDoc.setAuthor('NotesForge');
  pdfDoc.setSubject(`Licensed copy for ${safeEmail || safeName} (Ref: ${shortRef})`);
  pdfDoc.setKeywords(['NotesForge', safeEmail, shortRef, stampDate].filter(Boolean));
  pdfDoc.setProducer('NotesForge Secure Delivery');

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
};

module.exports = {
  isValidPdfBuffer,
  isValidImageBuffer,
  inspectPdf,
  generateSamplePreviewPdf,
  watermarkPdfForBuyer,
};
