/**
 * Lightweight pure-Node PDF generator that produces valid, multi-page PDF 1.4 documents
 * with zero external dependencies. Great for seeding sample handwritten notes & roadmaps.
 */
const escapePdfText = (text = '') =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

const wrapLines = (text = '', maxChars = 76) => {
  const words = text.split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
};

const createSamplePdfBuffer = ({ title, subtitle, category, pages = [], isPreview = false }) => {
  const objects = [];
  const addObject = (body) => {
    objects.push(body);
    return objects.length; // 1-indexed PDF object ID
  };

  const catalogId = addObject(''); // placeholder 1
  const pagesId = addObject(''); // placeholder 2
  const fontRegularId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds = [];

  pages.forEach((page, idx) => {
    const streamLines = [];
    // Subtle warm notebook header bar
    streamLines.push('0.98 0.97 0.94 rg 0 0 612 792 re f');
    streamLines.push('0.07 0.09 0.15 rg 0 712 612 80 re f');

    // Category pill text
    streamLines.push(`BT /F2 10 Tf 0.96 0.62 0.04 rg 48 756 Td (${escapePdfText(category.replace('_', ' '))}${isPreview ? '  |  FREE SAMPLE PREVIEW' : '  |  FULL EDITION'}) Tj ET`);
    // Title in header
    streamLines.push(`BT /F2 18 Tf 1 1 1 rg 48 730 Td (${escapePdfText(title.slice(0, 56))}) Tj ET`);

    // Subtle left margin notebook rule line
    streamLines.push('0.94 0.80 0.80 RG 0.8 w 42 40 m 42 700 l S');

    // Page heading
    streamLines.push(`BT /F2 16 Tf 0.07 0.09 0.15 rg 58 672 Td (${escapePdfText(page.heading)}) Tj ET`);
    if (idx === 0 && subtitle) {
      streamLines.push(`BT /F1 11 Tf 0.35 0.39 0.45 rg 58 650 Td (${escapePdfText(subtitle.slice(0, 82))}) Tj ET`);
    }

    // Horizontal rule
    streamLines.push('0.86 0.88 0.91 RG 0.7 w 58 638 m 564 638 l S');

    // Body bullets / paragraphs
    let y = 612;
    (page.bullets || []).forEach((bullet) => {
      const wrapped = wrapLines(bullet, 72);
      wrapped.forEach((line, lIdx) => {
        if (y < 76) return;
        const prefix = lIdx === 0 ? '- ' : '  ';
        streamLines.push(
          `BT /F1 11 Tf 0.15 0.19 0.25 rg 58 ${y} Td (${escapePdfText(prefix + line)}) Tj ET`
        );
        y -= 18;
      });
      y -= 8;
    });

    if (page.highlight) {
      const boxHeight = 46;
      const boxY = Math.max(78, y - boxHeight - 8);
      streamLines.push(`1 0.95 0.78 rg 58 ${boxY} 504 ${boxHeight} re f`);
      streamLines.push(`0.96 0.62 0.04 RG 1.2 w 58 ${boxY} 504 ${boxHeight} re S`);
      streamLines.push(
        `BT /F2 10 Tf 0.47 0.25 0.05 rg 72 ${boxY + 26} Td (KEY TAKEAWAY:) Tj ET`
      );
      streamLines.push(
        `BT /F1 10 Tf 0.22 0.25 0.32 rg 72 ${boxY + 11} Td (${escapePdfText(page.highlight.slice(0, 82))}) Tj ET`
      );
    }

    // Footer
    streamLines.push('0.86 0.88 0.91 RG 0.6 w 48 50 m 564 50 l S');
    streamLines.push(
      `BT /F1 9 Tf 0.45 0.48 0.54 rg 48 34 Td (NotesForge Platform  |  ${isPreview ? 'Watermarked Preview Sample' : 'Licensed Student Copy'}) Tj ET`
    );
    streamLines.push(
      `BT /F2 9 Tf 0.45 0.48 0.54 rg 508 34 Td (Page ${idx + 1} of ${pages.length}) Tj ET`
    );

    const contentStream = streamLines.join('\n');
    const contentId = addObject(
      `<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream`
    );

    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  });

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  // Assemble binary PDF with accurate xref byte offsets
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });

  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
};

const createCoverSvgBuffer = ({ title, subtitle, category, badge, accent, bgTop, bgBottom }) => {
  const esc = (s = '') =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const lines = [];
  const words = title.split(/\s+/);
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length <= 18) {
      cur = (cur + ' ' + w).trim();
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);

  const titleMarkup = lines
    .slice(0, 3)
    .map(
      (line, idx) =>
        `<text x="56" y="${210 + idx * 54}" fill="#0F172A" font-family="Georgia, serif" font-size="44" font-weight="700" letter-spacing="-0.8">${esc(line)}</text>`
    )
    .join('\n  ');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bgTop}" />
      <stop offset="100%" stop-color="${bgBottom}" />
    </linearGradient>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#0F172A" stroke-opacity="0.06" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="800" height="520" fill="url(#bg)" />
  <rect width="800" height="520" fill="url(#grid)" />
  <!-- Margin line like handwritten notebook -->
  <line x1="36" y1="0" x2="36" y2="520" stroke="${accent}" stroke-opacity="0.32" stroke-width="2" />
  <!-- Floating decorative sticky card -->
  <rect x="572" y="72" width="176" height="196" rx="14" fill="#FFFFFF" fill-opacity="0.9" stroke="#0F172A" stroke-opacity="0.09" transform="rotate(6 660 170)"/>
  <line x1="600" y1="118" x2="720" y2="118" stroke="${accent}" stroke-width="4" stroke-linecap="round" transform="rotate(6 660 170)"/>
  <line x1="600" y1="146" x2="704" y2="146" stroke="#94A3B8" stroke-width="3" stroke-linecap="round" transform="rotate(6 660 170)"/>
  <line x1="600" y1="168" x2="714" y2="168" stroke="#94A3B8" stroke-width="3" stroke-linecap="round" transform="rotate(6 660 170)"/>
  <line x1="600" y1="190" x2="684" y2="190" stroke="#94A3B8" stroke-width="3" stroke-linecap="round" transform="rotate(6 660 170)"/>
  <rect x="600" y="216" width="82" height="22" rx="11" fill="${accent}" fill-opacity="0.18" transform="rotate(6 660 170)"/>
  <!-- Category Badge -->
  <rect x="56" y="72" width="${category === 'ROADMAP' ? 148 : 210}" height="36" rx="18" fill="#0F172A"/>
  <text x="74" y="96" fill="#FFFFFF" font-family="system-ui, sans-serif" font-size="13" font-weight="700" letter-spacing="1.2">${esc(category === 'ROADMAP' ? 'CAREER ROADMAP' : 'HANDWRITTEN NOTES')}</text>
  <!-- Title -->
  ${titleMarkup}
  <!-- Highlight underline -->
  <rect x="56" y="${216 + Math.min(lines.length, 3) * 54 - 28}" width="210" height="10" rx="5" fill="${accent}" fill-opacity="0.45"/>
  <!-- Subtitle -->
  <text x="56" y="${248 + Math.min(lines.length, 3) * 54 - 16}" fill="#334155" font-family="system-ui, sans-serif" font-size="20" font-weight="500">${esc(subtitle.slice(0, 48))}</text>
  <!-- Bottom bar -->
  <rect x="56" y="438" width="160" height="36" rx="8" fill="#FFFFFF" fill-opacity="0.88" stroke="#0F172A" stroke-opacity="0.1"/>
  <text x="74" y="461" fill="#0F172A" font-family="system-ui, sans-serif" font-size="14" font-weight="700">${esc(badge)}</text>
  <text x="744" y="461" text-anchor="end" fill="#475569" font-family="system-ui, sans-serif" font-size="14" font-weight="600">NotesForge Studio</text>
</svg>`;
  return Buffer.from(svg, 'utf8');
};

module.exports = { createSamplePdfBuffer, createCoverSvgBuffer };
