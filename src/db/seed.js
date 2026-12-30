const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { pool, query, withTransaction } = require('../config/db');
const { uploadPublicFile, uploadPrivatePdf } = require('../config/storage');
const { createCoverSvgBuffer } = require('../utils/pdfGenerator');
const {
  isValidPdfBuffer,
  inspectPdf,
  generateSamplePreviewPdf,
} = require('../utils/pdfProcessor');
const { runMigrations } = require('./migrate');

// Legacy hardcoded sample slugs to clean up from the database
const LEGACY_HARDCODED_SLUGS = [
  'dsa-complete-handwritten-notes',
  'system-design-interview-notes',
  'full-stack-web-dev-roadmap-2026',
  'operating-systems-dbms-quick-notes',
  'ai-ml-engineering-roadmap',
  'react-tailwind-ui-mastery-notes',
];

const GATE_MATHS_PDF_PATH = path.resolve(
  __dirname,
  '../../../GATE_CSE_Engineering_Mathematics_100_PYQ_Questions.pdf'
);

const GATE_MATHS_SOLUTIONS_PDF_PATH = path.resolve(
  __dirname,
  '../../../GATE_CSE_Engineering_Mathematics_100_PYQ_Solutions.pdf'
);

const GATE_MATHS_COURSE = {
  title: 'GATE CSE Engineering Mathematics — 100 PYQs + Solutions Pack',
  slug: 'gate-cse-engineering-mathematics-100-pyqs',
  category: 'HANDWRITTEN_NOTES',
  short_desc:
    'Complete 2-PDF Pack: 100 high-frequency GATE CSE Engineering Mathematics PYQs (48 MCQ + 52 NAT, 149 Marks) plus the full 26-page step-by-step Solutions PDF.',
  full_desc:
    'Complete 2-PDF study bundle covering the 100 most repeating GATE CSE (CS) Engineering Mathematics PYQ patterns — includes BOTH the Questions Workbook PDF and the Complete Step-by-Step Solutions PDF with one purchase.\n\nIncluded in This Pack:\n• PDF 1 — Questions Workbook (19 Pages): 100 exam-style MCQ & NAT problems with 1M/2M weightage tags and timed-block guidelines\n• PDF 2 — Complete Solutions PDF (26 Pages): Full step-by-step derivations, formula shortcuts, and final answer keys for every single question\n\nTopic Distribution & Practice Blueprint:\n• Section 1: Discrete Mathematics (Q1–Q35 | 16 MCQ / 19 NAT | 55 Marks) — Propositional & First-Order Logic, Sets, Relations, Posets, Lattices, Groups, Combinatorics, Recurrences, and Graph Theory\n• Section 2: Linear Algebra (Q36–Q60 | 10 MCQ / 15 NAT | 39 Marks) — Rank, Determinants, Systems of Equations, Eigenvalues, Cayley-Hamilton, Diagonalization, Vector Spaces, LU Decomposition, and Positive Definite Matrices\n• Section 3: Calculus (Q61–Q80 | 10 MCQ / 10 NAT | 27 Marks) — Limits, Continuity, Differentiability, Mean Value Theorems, Maxima/Minima, Taylor Series, and Definite/Improper Integrals\n• Section 4: Probability & Statistics (Q81–Q100 | 12 MCQ / 8 NAT | 28 Marks) — Conditional Probability, Bayes Theorem, Random Variables, Expectation, Variance, and Standard Distributions\n\nSwitch seamlessly between Questions and Solutions inside our protected online reader with auto-saved page progress and personalized watermarking.',
  price_paise: 5500,
  cover: {
    subtitle: '2-PDF Pack • 100 PYQs + Full Solutions',
    accent: '#2E1E99',
    bgTop: '#F3F1FC',
    bgBottom: '#ECFCE2',
  },
};

const cleanupLegacyHardcodedCourses = async () => {
  await withTransaction(async (client) => {
    const existing = await client.query(
      'SELECT id, slug FROM pdf_products WHERE slug = ANY($1::text[])',
      [LEGACY_HARDCODED_SLUGS]
    );

    if (existing.rows.length === 0) {
      console.log('No legacy hardcoded sample courses found in database.');
      return;
    }

    const ids = existing.rows.map((r) => r.id);
    await client.query('DELETE FROM download_logs WHERE pdf_id = ANY($1::uuid[])', [ids]);
    await client.query('DELETE FROM enrollments WHERE pdf_id = ANY($1::uuid[])', [ids]);
    await client.query('DELETE FROM orders WHERE pdf_id = ANY($1::uuid[])', [ids]);
    await client.query('DELETE FROM pdf_products WHERE id = ANY($1::uuid[])', [ids]);

    console.log(
      `Removed ${existing.rows.length} legacy hardcoded sample course(s): ${existing.rows
        .map((r) => r.slug)
        .join(', ')}`
    );
  });
};

const seed = async () => {
  await runMigrations();

  // 1. Seed initial Admin user
  const adminName = process.env.SEED_ADMIN_NAME || 'Platform Admin';
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || 'admin@notesforge.dev').toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin@123456';

  const adminHash = await bcrypt.hash(adminPassword, 12);
  const adminRes = await query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'ADMIN')
     ON CONFLICT (email) DO UPDATE SET role = 'ADMIN'
     RETURNING id, email`,
    [adminName, adminEmail, adminHash]
  );
  const adminId = adminRes.rows[0].id;
  console.log(`Admin ready: ${adminEmail}`);

  // 2. Seed sample Student user
  const studentEmail = 'student@notesforge.dev';
  const studentPassword = 'Student@123456';
  const studentHash = await bcrypt.hash(studentPassword, 12);
  await query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ('Demo Student', $1, $2, 'STUDENT')
     ON CONFLICT (email) DO NOTHING`,
    [studentEmail, studentHash]
  );
  console.log(`Demo student ready: ${studentEmail}`);

  // 3. Remove all legacy hardcoded sample courses
  await cleanupLegacyHardcodedCourses();

  // 4. Upload & seed the real GATE CSE Engineering Mathematics Questions + Solutions Pack
  if (!fs.existsSync(GATE_MATHS_PDF_PATH)) {
    throw new Error(`GATE CSE Engineering Mathematics PDF not found at: ${GATE_MATHS_PDF_PATH}`);
  }

  const fullPdfBuffer = fs.readFileSync(GATE_MATHS_PDF_PATH);
  if (!isValidPdfBuffer(fullPdfBuffer)) {
    throw new Error('GATE CSE Engineering Mathematics Questions file is not a valid PDF.');
  }
  const { pageCount } = await inspectPdf(fullPdfBuffer);
  console.log(`Loaded Questions PDF (${pageCount} pages, ${fullPdfBuffer.length} bytes).`);

  let solutionStorageKey = null;
  let solutionPageCount = null;

  if (fs.existsSync(GATE_MATHS_SOLUTIONS_PDF_PATH)) {
    const solPdfBuffer = fs.readFileSync(GATE_MATHS_SOLUTIONS_PDF_PATH);
    if (!isValidPdfBuffer(solPdfBuffer)) {
      throw new Error('GATE CSE Engineering Mathematics Solutions file is not a valid PDF.');
    }
    const solInfo = await inspectPdf(solPdfBuffer);
    solutionPageCount = solInfo.pageCount;
    console.log(`Loaded Solutions PDF (${solutionPageCount} pages, ${solPdfBuffer.length} bytes).`);

    const solUpload = await uploadPrivatePdf({
      buffer: solPdfBuffer,
      originalName: 'GATE_CSE_Engineering_Mathematics_100_PYQ_Solutions.pdf',
      contentType: 'application/pdf',
    });
    solutionStorageKey = solUpload.key;
    console.log(`Uploaded private Solutions PDF -> ${solutionStorageKey}`);
  }

  const badgeText = solutionPageCount
    ? `${pageCount}p Qs + ${solutionPageCount}p Solutions`
    : `${pageCount} Pages • 149 Marks`;

  const coverBuffer = createCoverSvgBuffer({
    title: 'GATE CSE Engineering Maths',
    subtitle: GATE_MATHS_COURSE.cover.subtitle,
    category: GATE_MATHS_COURSE.category,
    badge: badgeText,
    accent: GATE_MATHS_COURSE.cover.accent,
    bgTop: GATE_MATHS_COURSE.cover.bgTop,
    bgBottom: GATE_MATHS_COURSE.cover.bgBottom,
  });

  const thumbUpload = await uploadPublicFile({
    buffer: coverBuffer,
    originalName: `${GATE_MATHS_COURSE.slug}.svg`,
    contentType: 'image/svg+xml',
    folder: 'thumbnails',
  });
  console.log(`Uploaded cover thumbnail -> ${thumbUpload.url}`);

  const previewBuffer = await generateSamplePreviewPdf(fullPdfBuffer, {
    maxPages: 3,
    title: GATE_MATHS_COURSE.title,
  });
  const previewUpload = await uploadPublicFile({
    buffer: previewBuffer,
    originalName: `${GATE_MATHS_COURSE.slug}-preview.pdf`,
    contentType: 'application/pdf',
    folder: 'previews',
  });
  console.log(`Uploaded 3-page watermarked sample preview -> ${previewUpload.url}`);

  const privatePdfUpload = await uploadPrivatePdf({
    buffer: fullPdfBuffer,
    originalName: 'GATE_CSE_Engineering_Mathematics_100_PYQ_Questions.pdf',
    contentType: 'application/pdf',
  });
  console.log(`Uploaded full private Questions PDF -> ${privatePdfUpload.key}`);

  const existingGate = await query('SELECT id FROM pdf_products WHERE slug = $1', [
    GATE_MATHS_COURSE.slug,
  ]);

  if (existingGate.rows.length > 0) {
    await query(
      `UPDATE pdf_products
       SET
         title = $1,
         category = $2,
         short_desc = $3,
         full_desc = $4,
         price_paise = $5,
         page_count = $6,
         thumbnail_url = $7,
         preview_url = $8,
         storage_key = $9,
         solution_storage_key = $10,
         solution_page_count = $11,
         is_published = TRUE,
         is_archived = FALSE,
         updated_at = NOW()
       WHERE slug = $12`,
      [
        GATE_MATHS_COURSE.title,
        GATE_MATHS_COURSE.category,
        GATE_MATHS_COURSE.short_desc,
        GATE_MATHS_COURSE.full_desc,
        GATE_MATHS_COURSE.price_paise,
        pageCount,
        thumbUpload.url,
        previewUpload.url,
        privatePdfUpload.key,
        solutionStorageKey,
        solutionPageCount,
        GATE_MATHS_COURSE.slug,
      ]
    );
    console.log(`Updated pack: ${GATE_MATHS_COURSE.title}`);
  } else {
    await query(
      `INSERT INTO pdf_products (
        title, slug, category, short_desc, full_desc,
        price_paise, page_count, thumbnail_url, preview_url,
        storage_key, solution_storage_key, solution_page_count, is_published, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,TRUE,$13)`,
      [
        GATE_MATHS_COURSE.title,
        GATE_MATHS_COURSE.slug,
        GATE_MATHS_COURSE.category,
        GATE_MATHS_COURSE.short_desc,
        GATE_MATHS_COURSE.full_desc,
        GATE_MATHS_COURSE.price_paise,
        pageCount,
        thumbUpload.url,
        previewUpload.url,
        privatePdfUpload.key,
        solutionStorageKey,
        solutionPageCount,
        adminId,
      ]
    );
    console.log(`Seeded pack: ${GATE_MATHS_COURSE.title}`);
  }

  console.log('Seed completed successfully.');
};

seed()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Seed failed:', err);
    await pool.end();
    process.exit(1);
  });
