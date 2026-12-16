#!/usr/bin/env node
/**
 * scripts/generate-sitemap.cjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Build-time sitemap generator for alzaydaninternational.com (non-www + trailing `/`).
 * Runs AFTER `prerender.cjs` in `postbuild` and writes clean XML sitemaps to BOTH
 * `public/` and `dist/` so Netlify serves static 200-status sitemaps directly.
 *
 * Excludes all noindex/disallowed paths (/search, /cart, /admin, /checkout).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PUBLIC = path.join(ROOT, 'public');
const SEO_CONFIG_PATH = path.join(ROOT, 'src', 'data', 'seoCatalogConfig.json');
const MANIFEST_PATH = path.join(DIST, '.prerender-manifest.json');

try {
  require('dotenv').config({ path: path.join(ROOT, '.env.local') });
} catch (_) {}

const seoConfig = JSON.parse(fs.readFileSync(SEO_CONFIG_PATH, 'utf-8'));
const BASE_URL = seoConfig.baseUrl; // https://alzaydaninternational.com
const TODAY = new Date().toISOString().split('T')[0];

function fileLastmod(relPath) {
  try {
    return fs.statSync(path.join(ROOT, relPath)).mtime.toISOString().split('T')[0];
  } catch {
    return TODAY;
  }
}

// Only canonical, indexable, 200-status pages (NO /search, /cart, /admin)
const STATIC_URLS = [
  { path: '/',                                  src: 'src/pages/Home.tsx',                   changefreq: 'daily',   priority: '1.0' },
  { path: '/about/',                            src: 'src/pages/AboutPage.tsx',              changefreq: 'monthly', priority: '0.8' },
  { path: '/solutions/',                        src: 'src/pages/SolutionsPage.tsx',          changefreq: 'monthly', priority: '0.8' },
  { path: '/contact/',                          src: 'src/pages/ContactPage.tsx',            changefreq: 'monthly', priority: '0.8' },
  { path: '/rfq/',                              src: 'src/pages/RFQPage.tsx',                changefreq: 'monthly', priority: '0.8' },
  { path: '/categories/',                       src: 'src/pages/CategoriesMobilePage.tsx',   changefreq: 'weekly',  priority: '0.8' },
  { path: '/blog/',                             src: 'src/pages/BlogPage.tsx',               changefreq: 'weekly',  priority: '0.7' },
  { path: '/legal/',                            src: 'src/pages/LegalPage.tsx',              changefreq: 'yearly',  priority: '0.3' },
  { path: '/traffic-safety-equipment-uae/',     src: 'src/pages/TrafficSafetyPage.tsx',      changefreq: 'monthly', priority: '0.8' },
  { path: '/road-safety-products-uae/',         src: 'src/pages/RoadSafetyPage.tsx',         changefreq: 'monthly', priority: '0.8' },
  { path: '/reflective-sheeting-uae/',          src: 'src/pages/ReflectiveSheetingPage.tsx', changefreq: 'monthly', priority: '0.8' },
  { path: '/packaging-materials-supplier-uae/', src: 'src/pages/PackagingMaterialsPage.tsx', changefreq: 'monthly', priority: '0.8' },
];

function slugify(title) {
  return String(title || '')
    .toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

function urlEntry({ loc, lastmod, changefreq, priority }) {
  const lastmodTag = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : '';
  return `\n  <url>\n    <loc>${loc}</loc>${lastmodTag}\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
}

function writeSitemap(filename, xml) {
  fs.mkdirSync(PUBLIC, { recursive: true });
  fs.writeFileSync(path.join(PUBLIC, filename), xml, 'utf8');
  if (fs.existsSync(DIST)) {
    fs.writeFileSync(path.join(DIST, filename), xml, 'utf8');
  }
  console.log(`  ✅  Written → public/${filename} & dist/${filename}`);
}

function readDistDirSlugs(subDir) {
  const dir = path.join(DIST, subDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => {
    try { return fs.statSync(path.join(dir, name)).isDirectory(); } catch { return false; }
  });
}

async function main() {
  console.log('\n🗺  Generating all canonical sitemaps…\n');

  let manifest = null;
  if (fs.existsSync(MANIFEST_PATH)) {
    try {
      manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'));
    } catch (_) {}
  }

  const categoryEntries = (manifest && Array.isArray(manifest.categories) && manifest.categories.length > 0)
    ? manifest.categories
    : seoConfig.categories.map(c => ({ slug: slugify(c), lastmod: TODAY }));

  const productEntriesList = (manifest && Array.isArray(manifest.products) && manifest.products.length > 0)
    ? manifest.products
    : readDistDirSlugs('product').map(s => ({ slug: s, lastmod: TODAY }));

  const blogEntriesList = (manifest && Array.isArray(manifest.blogs))
    ? manifest.blogs
    : [];

  // ── 1. Sitemap Index ──────────────────────────────────────────────────────
  const latestBlogDate = blogEntriesList.length > 0
    ? blogEntriesList.map(b => b.lastmod).sort().reverse()[0]
    : TODAY;

  const sitemapIndexXml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${BASE_URL}/sitemap-pages.xml</loc>
    <lastmod>${TODAY}</lastmod>
  </sitemap>
  <sitemap>
    <loc>${BASE_URL}/sitemap-categories.xml</loc>
    <lastmod>${TODAY}</lastmod>
  </sitemap>
  <sitemap>
    <loc>${BASE_URL}/sitemap-products.xml</loc>
    <lastmod>${TODAY}</lastmod>
  </sitemap>
  <sitemap>
    <loc>${BASE_URL}/sitemap-blogs.xml</loc>
    <lastmod>${latestBlogDate}</lastmod>
  </sitemap>
</sitemapindex>`;
  writeSitemap('sitemap.xml', sitemapIndexXml);

  // ── 2. Pages Sitemap ──────────────────────────────────────────────────────
  const pagesXml = STATIC_URLS
    .map(u => urlEntry({
      loc: `${BASE_URL}${u.path}`,
      lastmod: fileLastmod(u.src),
      changefreq: u.changefreq,
      priority: u.priority,
    }))
    .join('');
  writeSitemap('sitemap-pages.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pagesXml}
</urlset>`);

  // ── 3. Categories Sitemap (12 canonical categories + paginated pages) ─────
  const catsXml = categoryEntries
    .map(c => urlEntry({
      loc: c.path ? `${BASE_URL}${c.path}` : `${BASE_URL}/category/${encodeURIComponent(c.slug)}/`,
      lastmod: c.lastmod || TODAY,
      changefreq: 'weekly',
      priority: c.page && c.page > 1 ? '0.6' : '0.8',
    }))
    .join('');
  writeSitemap('sitemap-categories.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${catsXml}
</urlset>`);

  // ── 4. Products Sitemap ───────────────────────────────────────────────────
  const prodsXml = productEntriesList
    .map(p => urlEntry({
      loc: `${BASE_URL}/product/${encodeURIComponent(p.slug)}/`,
      lastmod: p.lastmod || TODAY,
      changefreq: 'weekly',
      priority: '0.9',
    }))
    .join('');
  writeSitemap('sitemap-products.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${prodsXml}
</urlset>`);

  // ── 5. Blogs Sitemap ──────────────────────────────────────────────────────
  const blogsXml = blogEntriesList
    .map(b => urlEntry({
      loc: `${BASE_URL}/blog/${encodeURIComponent(b.slug)}/`,
      lastmod: b.lastmod || TODAY,
      changefreq: 'monthly',
      priority: '0.6',
    }))
    .join('');
  writeSitemap('sitemap-blogs.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${blogsXml}
</urlset>`);

  // Clean temporary build manifest so it isn't deployed publicly
  if (fs.existsSync(MANIFEST_PATH)) {
    fs.unlinkSync(MANIFEST_PATH);
  }

  console.log(`\n  ✅  Sitemap generation complete!`);
  console.log(`  📄  Static pages : ${STATIC_URLS.length}`);
  console.log(`  📁  Categories   : ${categoryEntries.length}`);
  console.log(`  📦  Products     : ${productEntriesList.length}`);
  console.log(`  📝  Blog posts   : ${blogEntriesList.length}\n`);
}

main().catch(err => {
  console.error('❌  Sitemap generation failed:', err);
  process.exit(1);
});
