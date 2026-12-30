const express = require('express');
const { query } = require('../../config/db');
const { env } = require('../../config/env');
const { asyncHandler } = require('../../utils/apiResponse');

const router = express.Router();

const escapeXml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const formatIsoDate = (date) => {
  try {
    return new Date(date).toISOString().split('T')[0];
  } catch {
    return new Date().toISOString().split('T')[0];
  }
};

/**
 * Dynamic XML Sitemap listing the storefront homepage, legal trust pages,
 * and every published, non-archived study pack from PostgreSQL.
 */
router.get(
  '/sitemap.xml',
  asyncHandler(async (_req, res) => {
    const siteUrl = env.CLIENT_URL.replace(/\/$/, '');
    const today = formatIsoDate(new Date());

    const coursesRes = await query(
      `SELECT slug, updated_at, created_at
       FROM pdf_products
       WHERE is_published = TRUE AND is_archived = FALSE
       ORDER BY updated_at DESC`
    );

    const staticUrls = [
      { loc: `${siteUrl}/`, lastmod: today, changefreq: 'daily', priority: '1.0' },
      { loc: `${siteUrl}/privacy-policy`, lastmod: today, changefreq: 'monthly', priority: '0.3' },
      {
        loc: `${siteUrl}/terms-and-conditions`,
        lastmod: today,
        changefreq: 'monthly',
        priority: '0.3',
      },
    ];

    const courseUrls = coursesRes.rows.map((row) => ({
      loc: `${siteUrl}/course/${encodeURIComponent(row.slug)}`,
      lastmod: formatIsoDate(row.updated_at || row.created_at),
      changefreq: 'weekly',
      priority: '0.9',
    }));

    const allUrls = [...staticUrls, ...courseUrls];

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allUrls
  .map(
    (u) => `  <url>
    <loc>${escapeXml(u.loc)}</loc>
    <lastmod>${escapeXml(u.lastmod)}</lastmod>
    <changefreq>${escapeXml(u.changefreq)}</changefreq>
    <priority>${escapeXml(u.priority)}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(xml);
  })
);

router.get('/robots.txt', (_req, res) => {
  const siteUrl = env.CLIENT_URL.replace(/\/$/, '');
  const content = [
    'User-agent: *',
    'Allow: /',
    'Allow: /course/',
    'Allow: /privacy-policy',
    'Allow: /terms-and-conditions',
    'Disallow: /admin',
    'Disallow: /my-courses',
    'Disallow: /profile',
    'Disallow: /reader',
    'Disallow: /payment',
    'Disallow: /login',
    'Disallow: /register',
    `Sitemap: ${siteUrl}/sitemap.xml`,
  ].join('\n');

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.status(200).send(content);
});

module.exports = router;
