/**
 * netlify/functions/sitemap.js
 *
 * Fallback XML Sitemap generator for alzaydaninternational.com (non-www + trailing `/`).
 * Static pre-built sitemaps in dist/ are served directly by Netlify first.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL   = 'https://alzaydaninternational.com';
const PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID || 'al-zaydan-international';
const TODAY      = new Date().toISOString().split('T')[0];

const STATIC_PAGES = [
  { path: '/',                                  changefreq: 'daily',   priority: '1.0' },
  { path: '/about/',                            changefreq: 'monthly', priority: '0.8' },
  { path: '/solutions/',                        changefreq: 'monthly', priority: '0.8' },
  { path: '/contact/',                          changefreq: 'monthly', priority: '0.8' },
  { path: '/rfq/',                              changefreq: 'monthly', priority: '0.8' },
  { path: '/categories/',                       changefreq: 'weekly',  priority: '0.8' },
  { path: '/blog/',                             changefreq: 'weekly',  priority: '0.7' },
  { path: '/legal/',                            changefreq: 'yearly',  priority: '0.3' },
  { path: '/traffic-safety-equipment-uae/',     changefreq: 'monthly', priority: '0.8' },
  { path: '/road-safety-products-uae/',         changefreq: 'monthly', priority: '0.8' },
  { path: '/reflective-sheeting-uae/',          changefreq: 'monthly', priority: '0.8' },
  { path: '/packaging-materials-supplier-uae/', changefreq: 'monthly', priority: '0.8' },
];

const FALLBACK_CATEGORIES = [
  'Packaging, Tapes & Adhesives',
  'Road Safety, Traffic & Solar',
  'Chocolates, Food & Beverages',
  'Industrial Blades & Machine Components',
  'Label Printers & Consumables',
  'Perfume Bottles & Custom Packaging',
  'Automotive Spare Parts',
  'Home Improvement & Household Solutions',
  'Printing, Filtration & Engraving',
  'Mobile, Electronics & Data Accessories',
  'Foodservice, Bakery & Kitchen Supplies',
  'Signage, LED & Electrical',
];

function getProductSlugsFromFilesystem() {
  const candidates = [
    path.join(__dirname, '..', '..', 'product'),
    path.join(process.cwd(), 'product'),
    '/opt/buildhome/repo/dist/product',
  ];

  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir)) {
        const slugs = fs.readdirSync(dir).filter(name => {
          try { return fs.statSync(path.join(dir, name)).isDirectory(); } catch { return false; }
        });
        if (slugs.length > 0) return slugs;
      }
    } catch (_) {}
  }
  return [];
}

function firestoreUrl(docPath) {
  const apiKey = process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY;
  const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/${docPath}`;
  return apiKey ? `${base}?key=${apiKey}` : base;
}

async function fetchProducts() {
  const url = firestoreUrl('documents:runQuery');
  const body = JSON.stringify({
    structuredQuery: {
      from: [{ collectionId: 'products' }],
      select: {
        fields: [
          { fieldPath: 'slug' },
          { fieldPath: 'name' },
          { fieldPath: 'noIndex' },
          { fieldPath: 'updatedAt' },
        ],
      },
    },
  });

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    const data = await res.json();

    const products = data
      .filter(item => item.document?.fields && item.document.fields.noIndex?.booleanValue !== true)
      .map(item => {
        const f = item.document.fields;
        const name = f.name?.stringValue || '';
        const slugVal = f.slug?.stringValue || '';
        const updatedAt = (f.updatedAt?.stringValue || item.document?.updateTime || TODAY).split('T')[0];
        return { slug: slugVal, name, updatedAt };
      })
      .filter(p => p.slug || p.name);

    if (products.length > 0) return products;
    throw new Error('0 products');
  } catch (_) {
    return getProductSlugsFromFilesystem().map(s => ({ slug: s, name: '', updatedAt: TODAY }));
  }
}

async function fetchCategoryDetails() {
  const url = firestoreUrl('documents/settings/categories');
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    const data = await res.json();

    const list = [];
    const details = {};

    if (data.fields?.list?.arrayValue?.values) {
      for (const v of data.fields.list.arrayValue.values) {
        if (v.stringValue) list.push(v.stringValue);
      }
    }

    if (data.fields?.details?.mapValue?.fields) {
      const fields = data.fields.details.mapValue.fields;
      for (const key of Object.keys(fields)) {
        const f = fields[key]?.mapValue?.fields;
        if (f) {
          details[key] = {
            slug: f.slug?.stringValue || '',
            name: f.name?.stringValue || key,
            noIndex: f.noIndex?.booleanValue === true,
          };
        }
      }
    }

    const filtered = list.filter(c => !details[c]?.noIndex);
    if (filtered.length === 0) throw new Error('empty categories');
    return { list: filtered, details };
  } catch (_) {
    return { list: FALLBACK_CATEGORIES, details: {} };
  }
}

async function fetchPublishedBlogSlugs() {
  const url = firestoreUrl('documents:runQuery');
  const body = JSON.stringify({
    structuredQuery: {
      from: [{ collectionId: 'blogs' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'published' },
          op: 'EQUAL',
          value: { booleanValue: true },
        },
      },
      select: {
        fields: [
          { fieldPath: 'slug' },
          { fieldPath: 'updatedAt' },
          { fieldPath: 'publishedAt' },
        ],
      },
    },
  });

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    const data = await res.json();

    return data
      .filter(item => item.document?.fields?.slug?.stringValue)
      .map(item => {
        const f = item.document.fields;
        const rawDate = f.updatedAt?.stringValue || f.publishedAt?.stringValue || item.document?.updateTime || TODAY;
        return { slug: f.slug.stringValue, lastmod: rawDate.split('T')[0] };
      });
  } catch (_) {
    return [];
  }
}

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

function buildSitemapIndex() {
  return `<?xml version="1.0" encoding="UTF-8"?>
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
    <lastmod>${TODAY}</lastmod>
  </sitemap>
</sitemapindex>`;
}

function buildPagesSitemap() {
  const entries = STATIC_PAGES
    .map(p => urlEntry({
      loc: `${BASE_URL}${p.path}`,
      lastmod: TODAY,
      changefreq: p.changefreq,
      priority: p.priority,
    }))
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}
</urlset>`;
}

function buildCategoriesSitemap(list, details) {
  const entries = list.map(c => {
    const det = details[c] || {};
    const cSlug = det.slug || slugify(c);
    return urlEntry({
      loc: `${BASE_URL}/category/${encodeURIComponent(cSlug)}/`,
      lastmod: TODAY,
      changefreq: 'weekly',
      priority: '0.8',
    });
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}
</urlset>`;
}

function buildBlogsSitemap(blogs) {
  const entries = blogs.map(b => urlEntry({
    loc: `${BASE_URL}/blog/${encodeURIComponent(b.slug)}/`,
    lastmod: b.lastmod,
    changefreq: 'monthly',
    priority: '0.6',
  })).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}
</urlset>`;
}

function buildProductsSitemap(products) {
  const entries = products.map(p => {
    const pSlug = p.slug || slugify(p.name);
    return urlEntry({
      loc: `${BASE_URL}/product/${encodeURIComponent(pSlug)}/`,
      lastmod: p.updatedAt || TODAY,
      changefreq: 'weekly',
      priority: '0.9',
    });
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}
</urlset>`;
}

export const handler = async (event) => {
  const params = event.queryStringParameters || {};
  const type   = params.type || 'index';

  let body = '';

  try {
    if (type === 'index') {
      body = buildSitemapIndex();
    } else if (type === 'pages') {
      body = buildPagesSitemap();
    } else if (type === 'categories') {
      const { list, details } = await fetchCategoryDetails();
      body = buildCategoriesSitemap(list, details);
    } else if (type === 'blogs') {
      const blogs = await fetchPublishedBlogSlugs();
      body = buildBlogsSitemap(blogs);
    } else if (type === 'products') {
      const products = await fetchProducts();
      body = buildProductsSitemap(products);
    } else {
      return { statusCode: 404, body: 'Not Found' };
    }
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'text/plain' },
      body: 'Sitemap generation failed.',
    };
  }

  return {
    statusCode: 200,
    headers: {
      'Content-Type':  'application/xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'X-Robots-Tag':  'noindex',
      'X-Sitemap-Type': type,
    },
    body: body.trim(),
  };
};
