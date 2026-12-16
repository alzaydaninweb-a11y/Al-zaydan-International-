#!/usr/bin/env node
/**
 * prerender.cjs — Build-time Vite SSR Pre-render for Al Zaydan International
 * ─────────────────────────────────────────────────────────────────────────────
 * Runs AFTER `vite build && vite build --ssr src/entry-server.tsx --outDir dist/server`
 * and BEFORE `generate-sitemap.cjs`.
 *
 * Fetches full live products, categories, blogs, settings, pagesSeo, imagesSeo,
 * and redirects from Firestore (waiting for full pagination), deduplicates any
 * duplicate product slugs cleanly, and renders REAL styled React SSR HTML via
 * `dist/server/entry-server.js` directly into `<div id="root">...</div>` so
 * `hydrateRoot` hydrates with zero FOUC and full SEO/JSON-LD in view-source.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SERVER_ENTRY = path.join(DIST, 'server', 'entry-server.js');
const INITIAL_DATA = path.join(ROOT, 'src', 'data', 'initialState.json');
const SEO_CONFIG_PATH = path.join(ROOT, 'src', 'data', 'seoCatalogConfig.json');

try {
  require('dotenv').config({ path: path.join(ROOT, '.env.local') });
  require('dotenv').config({ path: path.join(ROOT, '.env') });
} catch (_) {}

const seoConfig = JSON.parse(fs.readFileSync(SEO_CONFIG_PATH, 'utf-8'));
const BASE_URL = seoConfig.baseUrl; // https://alzaydaninternational.com
const ORG_NAME = seoConfig.orgName;
const PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID || 'al-zaydan-international';
const API_KEY = process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY;
const CATEGORY_PAGE_SIZE = 48;

const initialData = JSON.parse(fs.readFileSync(INITIAL_DATA, 'utf-8'));
const initialMtime = fs.statSync(INITIAL_DATA).mtime.toISOString().split('T')[0];

let products = initialData.products || [];
let usingFallbackProducts = true;
let categories = [...seoConfig.categories];
let categoryDetailsMap = {};
let categoryImagesMap = {};
let settings = initialData.settings || {};
let pagesSeo = {};
let imagesSeo = {};
let blogs = [];

// ── Firestore REST Helpers ───────────────────────────────────────────────────

function valueFromFirestore(field) {
  if (!field) return undefined;
  if ('stringValue' in field) return field.stringValue;
  if ('booleanValue' in field) return field.booleanValue;
  if ('integerValue' in field) return parseInt(field.integerValue, 10);
  if ('doubleValue' in field) return parseFloat(field.doubleValue);
  if ('arrayValue' in field) return (field.arrayValue.values || []).map(valueFromFirestore);
  if ('mapValue' in field) {
    const fields = field.mapValue.fields || {};
    const res = {};
    for (const key of Object.keys(fields)) res[key] = valueFromFirestore(fields[key]);
    return res;
  }
  return undefined;
}

function mapFirestoreDoc(doc) {
  const fields = doc.fields || {};
  const res = {
    id: doc.name.split('/').pop(),
    _updateTime: doc.updateTime || '',
  };
  for (const key of Object.keys(fields)) {
    res[key] = valueFromFirestore(fields[key]);
  }
  return res;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function httpsGetJsonOnce(url) {
  return new Promise((resolve) => {
    https.get(url, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return resolve({ ok: false, status: res.statusCode, data: null, raw: raw.slice(0, 200) });
        }
        try {
          return resolve({ ok: true, status: 200, data: JSON.parse(raw) });
        } catch {
          return resolve({ ok: false, status: 500, data: null });
        }
      });
    }).on('error', (err) => resolve({ ok: false, status: 0, data: null, raw: err.message }));
  });
}

async function httpsGetJson(url, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await httpsGetJsonOnce(url);
    if (res.ok) return res;
    if (attempt < retries && (res.status === 429 || res.status >= 500 || res.status === 0)) {
      await sleep(500 * (attempt + 1));
      continue;
    }
    return res;
  }
  return { ok: false, status: 0, data: null };
}

async function fetchFirestoreCollection(collectionName, pageSize = 200) {
  let all = [];
  let pageToken = '';
  let pageIdx = 0;
  do {
    const qs = [`pageSize=${pageSize}`];
    if (pageToken) qs.push(`pageToken=${encodeURIComponent(pageToken)}`);
    if (API_KEY) qs.push(`key=${encodeURIComponent(API_KEY)}`);
    const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collectionName}?${qs.join('&')}`;
    const res = await httpsGetJson(url, 2);
    pageIdx++;
    if (!res.ok || !res.data) {
      console.warn(`  ⚠️ Firestore [${collectionName}] page ${pageIdx} returned HTTP ${res.status}${res.raw ? `: ${res.raw.replace(/\s+/g, ' ')}` : ''}`);
      return { ok: false, status: res.status, docs: [] };
    }
    if (res.data.documents) {
      all = all.concat(res.data.documents.map(mapFirestoreDoc));
    }
    pageToken = res.data.nextPageToken || '';
  } while (pageToken);
  return { ok: true, status: 200, docs: all };
}

async function fetchFirestoreDoc(docPath) {
  const qs = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${docPath}${qs}`;
  const res = await httpsGetJson(url, 2);
  if (!res.ok || !res.data) return null;
  return mapFirestoreDoc(res.data);
}

// ── String, SEO, Schema & Deduplication Helpers ──────────────────────────────

function slug(s) {
  return String(s || '')
    .toLowerCase().trim()
    .replace(/[/\\_()[\],.]+/g, '-')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeJsonForHtml(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function normalizeUrl(input) {
  if (!input) return `${BASE_URL}/`;
  let raw = String(input).trim();
  raw = raw.replace(/^https?:\/\/(www\.)?alzaydaninternational\.com/i, '');
  if (/^https?:\/\//i.test(raw)) return raw;
  const hashIdx = raw.indexOf('#');
  const hash = hashIdx >= 0 ? raw.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIdx = withoutHash.indexOf('?');
  const query = qIdx >= 0 ? withoutHash.slice(qIdx) : '';
  let p = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
  if (!p.startsWith('/')) p = `/${p}`;
  const isFile = /\.[a-z0-9]{2,5}$/i.test(p);
  if (!isFile && !p.endsWith('/')) p = `${p}/`;
  return `${BASE_URL}${p}${query}${hash}`;
}

function trimAtWordBoundary(text, maxLength) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength + 1);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxLength * 0.4)) {
    return slice.slice(0, lastSpace).replace(/[,:;.\-–—]+$/, '').trim();
  }
  return clean.slice(0, maxLength).trim();
}

function buildProductImageAlt(product, index = 0, customAlt = '') {
  const cleanedCustom = String(customAlt || '').replace(/\s*\|\s*Al Zaydan.*$/i, '').trim();
  if (cleanedCustom) return cleanedCustom;
  const baseName = String(product?.name || 'Product').replace(/\s*\|\s*Al Zaydan.*$/i, '').trim();
  if (index > 0) return `${baseName} – view ${index + 1}`;
  let firstSpec = '';
  if (Array.isArray(product?.specifications) && product.specifications.length > 0) {
    const spec = product.specifications.find(s => s && s.value && String(s.value).trim());
    if (spec) firstSpec = String(spec.value).replace(/\s+/g, ' ').trim();
  } else if (Array.isArray(product?.specs) && product.specs.length > 0) {
    firstSpec = String(product.specs[0] || '').trim();
  }
  if (firstSpec && !baseName.toLowerCase().includes(firstSpec.toLowerCase())) {
    return `${baseName} (${firstSpec})`;
  }
  return baseName;
}

function buildProductMetaDescription(product) {
  const existing = String(product.metaDescription || '').replace(/\s+/g, ' ').trim();
  if (existing) {
    return existing.length <= 155 ? existing : trimAtWordBoundary(existing, 155);
  }
  const name = String(product.name || 'Industrial Product').replace(/\s+/g, ' ').trim();
  const candidates = [
    `Buy ${name} in UAE from Al Zaydan International. Wholesale prices, bulk supply and fast delivery across the UAE. Request a quote today.`,
    `Buy ${name} in UAE from Al Zaydan International. Wholesale prices, bulk supply and fast delivery across the UAE.`,
    `Buy ${name} in UAE from Al Zaydan International. Wholesale prices and bulk supply across the UAE.`,
    `Buy ${name} in UAE from Al Zaydan International.`,
  ];
  for (const c of candidates) {
    if (c.length <= 155) return c;
  }
  const prefix = 'Buy ';
  const suffix = ' from Al Zaydan International UAE.';
  const maxNameLen = Math.max(12, 155 - prefix.length - suffix.length);
  return `${prefix}${trimAtWordBoundary(name, maxNameLen)}${suffix}`;
}

function scoreProductCompleteness(p) {
  let score = 0;
  if (p.description && String(p.description).trim().length > 20) score += 20;
  if (Array.isArray(p.specifications)) score += p.specifications.length * 5;
  if (Array.isArray(p.features)) score += p.features.length * 2;
  if (p.image) score += 10;
  if (Array.isArray(p.images)) score += p.images.length * 3;
  if (resolveProductPrice(p) > 0) score += 15;
  if (p.seoTitle) score += 8;
  if (p.metaDescription) score += 8;
  if (p.contentGenerated) score += 10;
  if (p.sku) score += 4;
  return score;
}

function deriveVariantSuffix(p) {
  const specs = Array.isArray(p.specifications) ? p.specifications : [];
  const preferred = specs.find(s => s && s.key && /size|dimension|width|length|thickness|capacity|model|variant|color|colour|grade/i.test(s.key) && s.value);
  const picked = preferred || specs.find(s => s && s.value);
  if (picked) {
    const token = slug(String(picked.value)).slice(0, 28);
    if (token) return token;
  }
  if (p.sku) {
    const token = slug(String(p.sku)).slice(0, 20);
    if (token) return token;
  }
  return slug(String(p.id || '')).slice(0, 8) || 'v2';
}

function deduplicateProductSlugs(rawProducts) {
  const groups = new Map();
  const usedSlugs = new Set();
  const duplicateRedirects = [];

  for (const p of rawProducts) {
    if (!p.id || !p.name) continue;
    const baseSlug = (p.slug && String(p.slug).trim()) ? slug(p.slug) : (slug(p.name) || p.id);
    if (!groups.has(baseSlug)) groups.set(baseSlug, []);
    groups.get(baseSlug).push(p);
  }

  // First pass: register all unique slugs
  for (const [baseSlug, list] of groups.entries()) {
    if (list.length === 1) {
      list[0].slug = baseSlug;
      usedSlugs.add(baseSlug);
    }
  }

  // Second pass: resolve collisions keeping the most complete product on baseSlug
  for (const [baseSlug, list] of groups.entries()) {
    if (list.length <= 1) continue;
    const sorted = [...list].sort((a, b) => {
      const diff = scoreProductCompleteness(b) - scoreProductCompleteness(a);
      return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
    });

    const winner = sorted[0];
    if (!usedSlugs.has(baseSlug)) {
      winner.slug = baseSlug;
      usedSlugs.add(baseSlug);
    }

    for (let i = 1; i < sorted.length; i++) {
      const item = sorted[i];
      const suffix = deriveVariantSuffix(item);
      const trimmedBase = baseSlug.length > 52 ? baseSlug.slice(0, 52).replace(/-[^-]*$/, '') : baseSlug;
      let candidate = `${trimmedBase || baseSlug}-${suffix}`;
      let counter = 2;
      while (usedSlugs.has(candidate)) {
        candidate = `${trimmedBase || baseSlug}-${suffix}-${counter++}`;
      }
      item.slug = candidate;
      usedSlugs.add(candidate);
      duplicateRedirects.push({
        id: item.id,
        name: item.name,
        oldSlug: baseSlug,
        newSlug: candidate,
      });
    }
  }

  return duplicateRedirects;
}

function writeFile(filePath, content) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, content, 'utf-8');
}

function resolveProductPrice(p) {
  if (p.priceType === 'hidden') return 0;
  if (p.price != null && Number(p.price) > 0) return Number(p.price);
  if (p.priceMin != null && Number(p.priceMin) > 0) return Number(p.priceMin);
  if (p.priceTable && Array.isArray(p.priceTable.rows) && p.priceTable.rows.length > 0) {
    const displayRow = p.priceTable.rows.find(r => r && r.isCardDisplayPrice && Number(r.price) > 0);
    if (displayRow) return Number(displayRow.price);
    const prices = p.priceTable.rows.map(r => Number(r && r.price)).filter(v => v > 0);
    if (prices.length > 0) return Math.min(...prices);
  }
  if (Array.isArray(p.priceTiers) && p.priceTiers.length > 0) {
    const displayTier = p.priceTiers.find(t => t && t.isCardDisplayPrice && Number(t.price) > 0);
    if (displayTier) return Number(displayTier.price);
    const prices = p.priceTiers.map(t => Number(t && t.price)).filter(v => v > 0);
    if (prices.length > 0) return Math.min(...prices);
  }
  return 0;
}

function getCategorySlug(catName) {
  const details = categoryDetailsMap[catName];
  if (details && details.slug) return details.slug;
  return slug(catName);
}

function getOrganizationSchema() {
  const sameAs = [
    settings.instagramUrl,
    settings.facebookUrl,
    settings.linkedinUrl,
    settings.youtubeUrl,
    settings.xUrl,
  ].filter(u => typeof u === 'string' && u.trim().length > 0);

  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${BASE_URL}/#organization`,
    name: ORG_NAME,
    url: `${BASE_URL}/`,
    logo: {
      '@type': 'ImageObject',
      url: `${BASE_URL}/android-chrome-512x512.png`,
      width: 512,
      height: 512,
    },
    address: {
      '@type': 'PostalAddress',
      streetAddress: 'Ajman Free Zone, C1 Building',
      addressLocality: 'Ajman',
      addressRegion: 'Ajman',
      addressCountry: 'AE',
    },
    contactPoint: [
      {
        '@type': 'ContactPoint',
        contactType: 'sales',
        telephone: settings.phoneNumber || '+971-55-155-1329',
        email: settings.email || 'info@alzaydanintl.com',
        availableLanguage: ['English', 'Arabic'],
      },
    ],
    sameAs: sameAs.length > 0 ? sameAs : ['https://www.linkedin.com/company/alzaydan-international'],
  };
}

function getBreadcrumbSchema(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: normalizeUrl(item.url),
    })),
  };
}

let templateHtml = '';
let renderApp = null;

/**
 * Patches the built dist/index.html template (keeping Vite's <link rel="stylesheet"> in <head>),
 * injects window.__INITIAL_STATE__ for seamless hydrateRoot, and renders full SSR HTML into #root.
 */
function buildPage({ routePath, title, description, canonical, ogTitle, ogDesc, ogImage, ogType = 'website', robots = 'index, follow', seedState, schemaJson, prevUrl = '', nextUrl = '' }) {
  let html = templateHtml;
  const resolvedCanonical = normalizeUrl(canonical);
  const resolvedImage = String(ogImage || `${BASE_URL}/images/og-banner.jpg`)
    .replace(/^https?:\/\/www\.alzaydaninternational\.com/i, BASE_URL);

  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  html = html.replace(/<meta name="description"[^>]*\/>/, `<meta name="description" content="${esc(description)}" />`);
  html = html.replace(/<meta name="robots"[^>]*\/>/, `<meta name="robots" content="${esc(robots)}" />`);
  html = html.replace(/<link rel="canonical"[^>]*\/>/, `<link rel="canonical" href="${esc(resolvedCanonical)}" />`);

  html = html.replace(/<meta property="og:title"[^>]*\/>/, `<meta property="og:title" content="${esc(ogTitle || title)}" />`);
  html = html.replace(/<meta property="og:description"[^>]*\/>/, `<meta property="og:description" content="${esc(ogDesc || description)}" />`);
  html = html.replace(/<meta property="og:image"[^>]*\/>/, `<meta property="og:image" content="${esc(resolvedImage)}" />`);
  html = html.replace(/<meta property="og:url"[^>]*\/>/, `<meta property="og:url" content="${esc(resolvedCanonical)}" />`);
  html = html.replace(/<meta property="og:type"[^>]*\/>/, `<meta property="og:type" content="${esc(ogType)}" />`);

  html = html.replace(/<meta name="twitter:url"[^>]*\/>/, `<meta name="twitter:url" content="${esc(resolvedCanonical)}" />`);
  html = html.replace(/<meta name="twitter:title"[^>]*\/>/, `<meta name="twitter:title" content="${esc(ogTitle || title)}" />`);
  html = html.replace(/<meta name="twitter:description"[^>]*\/>/, `<meta name="twitter:description" content="${esc(ogDesc || description)}" />`);
  html = html.replace(/<meta name="twitter:image"[^>]*\/>/, `<meta name="twitter:image" content="${esc(resolvedImage)}" />`);

  // Optional rel=prev / rel=next links for paginated categories
  const paginationLinks = [
    prevUrl ? `<link rel="prev" href="${esc(normalizeUrl(prevUrl))}" />` : '',
    nextUrl ? `<link rel="next" href="${esc(normalizeUrl(nextUrl))}" />` : '',
  ].filter(Boolean).join('\n  ');
  if (paginationLinks) {
    html = html.replace('</head>', `  ${paginationLinks}\n</head>`);
  }

  // Replace static JSON-LD cleanly with this page's JSON-LD
  const jsonLdTag = schemaJson
    ? `<script id="static-jsonld" type="application/ld+json">${safeJsonForHtml(schemaJson)}</script>`
    : '';
  html = html.replace(/<script id="static-jsonld" type="application\/ld\+json">[\s\S]*?<\/script>/, jsonLdTag);

  // Render full styled React SSR markup & embed seed state right before #root
  const ssrHtml = renderApp(routePath, seedState);
  const stateScript = `<script id="__INITIAL_STATE__" type="application/json">${safeJsonForHtml(seedState)}</script>`;
  html = html.replace('<div id="root"></div>', `${stateScript}\n  <div id="root">${ssrHtml}</div>`);

  return html;
}

function getCategoryImage(catName) {
  if (categoryImagesMap[catName]) return categoryImagesMap[catName];
  const prod = products.find(p => p.category === catName && p.image);
  if (prod && prod.image) return prod.image;
  return `${BASE_URL}/images/og-banner.jpg`;
}

function extractLastmod(item, fallbackDate) {
  const raw = item.updatedAt || item._updateTime || item.publishedAt || fallbackDate;
  return String(raw).split('T')[0];
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN SSR PRE-RENDER RUNNER
// ═══════════════════════════════════════════════════════════════════════════════
async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('dist/index.html missing — run `vite build` first.');
  }
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error('dist/server/entry-server.js missing — run `vite build --ssr src/entry-server.tsx --outDir dist/server` first.');
  }

  templateHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf-8');
  if (!/<link[^>]+rel="stylesheet"/i.test(templateHtml)) {
    console.warn('  ⚠️ No built <link rel="stylesheet"> detected in dist/index.html <head>.');
  }

  const ssrMod = await import(pathToFileURL(SERVER_ENTRY).href);
  renderApp = ssrMod.render;
  if (typeof renderApp !== 'function') {
    throw new Error('SSR entry did not export render(url, seedData).');
  }

  console.log('📡 Fetching full latest catalog & SEO data from Firestore...');

  const [fsProductsRes, fsCatsDoc, fsGeneralDoc, fsBlogsRes, fsRedirectsRes, fsPagesSeoDoc, fsImagesSeoRes] = await Promise.all([
    fetchFirestoreCollection('products', 300),
    fetchFirestoreDoc('settings/categories'),
    fetchFirestoreDoc('settings/general'),
    fetchFirestoreCollection('blogs', 100),
    fetchFirestoreCollection('redirects', 200),
    fetchFirestoreDoc('settings/pagesSeo'),
    fetchFirestoreCollection('images_seo', 300),
  ]);

  if (fsGeneralDoc) {
    settings = { ...settings, ...fsGeneralDoc };
  }
  if (fsPagesSeoDoc) {
    const { id: _id, _updateTime: _ut, ...rest } = fsPagesSeoDoc;
    pagesSeo = rest;
  }
  if (fsImagesSeoRes.ok && fsImagesSeoRes.docs.length > 0) {
    for (const imgDoc of fsImagesSeoRes.docs) {
      if (imgDoc.imageUrl) imagesSeo[imgDoc.imageUrl] = imgDoc;
    }
  }

  if (fsCatsDoc && Array.isArray(fsCatsDoc.list) && fsCatsDoc.list.length > 0) {
    categories = fsCatsDoc.list.filter(Boolean);
    categoryDetailsMap = fsCatsDoc.details || {};
    categoryImagesMap = fsCatsDoc.images || {};
    console.log(`  ✅ Loaded ${categories.length} categories from Firestore`);
  } else {
    console.log(`  ⚠️ Using ${categories.length} configured categories from seoCatalogConfig.json`);
  }

  // Ensure every active category has details populated
  for (const name of categories) {
    const cur = categoryDetailsMap[name] || {};
    categoryDetailsMap[name] = {
      ...cur,
      name,
      slug: cur.slug || slug(name),
    };
  }

  if (fsProductsRes.ok && fsProductsRes.docs.length > 0) {
    products = fsProductsRes.docs;
    usingFallbackProducts = false;
    console.log(`  ✅ Loaded ALL ${products.length} products from Firestore`);
  } else {
    console.warn(`  ⚠️ Firestore unavailable (HTTP ${fsProductsRes.status}) — falling back to ${products.length} snapshot products`);
    products = products.map(p => ({
      ...p,
      category: seoConfig.oldToNewCategoryNames[p.category] || p.category,
    }));
  }

  // Ensure every product slug is unique (keeps most complete on original slug, prepares 301s for duplicates)
  const duplicateRedirects = deduplicateProductSlugs(products);
  if (duplicateRedirects.length > 0) {
    console.log(`  ♻️ Deduplicated ${duplicateRedirects.length} duplicate product slug(s) for clean canonical URLs.`);
  }

  categories = categories.filter(c => !categoryDetailsMap[c]?.noIndex);

  if (fsBlogsRes.ok && fsBlogsRes.docs.length > 0) {
    blogs = fsBlogsRes.docs.filter(b => b.published && b.slug);
    console.log(`  ✅ Loaded ${blogs.length} published blog posts from Firestore`);
  }

  const fsRedirects = fsRedirectsRes.ok ? fsRedirectsRes.docs : [];
  const buildGeneratedAt = new Date().toISOString();
  const sharedBaseState = {
    categories,
    categoryImages: categoryImagesMap,
    categoryDetails: categoryDetailsMap,
    settings,
    redirects: fsRedirects,
    pagesSeo,
    imagesSeo,
    blogs,
    buildGeneratedAt,
  };

  // Write full static catalog snapshot for fast browser hydration (0 extra Firestore reads!)
  writeFile(path.join(DIST, 'catalog-snapshot.json'), JSON.stringify({
    ...sharedBaseState,
    products,
  }));
  console.log(`  ✅ Written dist/catalog-snapshot.json (${products.length} products)`);

  const manifest = {
    generatedAt: buildGeneratedAt.split('T')[0],
    products: [],
    categories: [],
    blogs: [],
  };

  // Build representative homepage product slice (~100 items covering Hero, Featured, Deals, and 4 per category)
  const homeProdMap = new Map();
  for (const p of products) {
    if (p.featured || p.topSelling || (p.discount && p.discount > 0)) homeProdMap.set(p.id, p);
  }
  for (const c of categories) {
    for (const p of products.filter(x => x.category === c).slice(0, 4)) {
      homeProdMap.set(p.id, p);
    }
  }
  for (const p of products.slice(0, 24)) {
    homeProdMap.set(p.id, p);
  }
  const homeProductsSlice = Array.from(homeProdMap.values());

  // ── 1. SSR Homepage (dist/index.html) ──────────────────────────────────────
  console.log('\n🏗  SSR Pre-rendering Homepage (dist/index.html)…');
  const homeSchema = {
    '@context': 'https://schema.org',
    '@graph': [
      getOrganizationSchema(),
      {
        '@type': 'WebSite',
        '@id': `${BASE_URL}/#website`,
        url: `${BASE_URL}/`,
        name: 'Al Zaydan International',
        publisher: { '@id': `${BASE_URL}/#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: { '@type': 'EntryPoint', urlTemplate: `${BASE_URL}/search/?q={search_term_string}` },
          'query-input': 'required name=search_term_string',
        },
      },
      getBreadcrumbSchema([{ name: 'Home', url: '/' }]),
      {
        '@type': 'FAQPage',
        '@id': `${BASE_URL}/#faq`,
        mainEntity: seoConfig.homepageFaqs.map(f => ({
          '@type': 'Question',
          name: f.question,
          acceptedAnswer: { '@type': 'Answer', text: f.answer },
        })),
      },
    ],
  };

  writeFile(path.join(DIST, 'index.html'), buildPage({
    routePath: '/',
    title: seoConfig.homepageTitle,
    description: seoConfig.homepageDescription,
    canonical: `${BASE_URL}/`,
    ogTitle: seoConfig.homepageTitle,
    ogDesc: seoConfig.homepageDescription,
    ogImage: `${BASE_URL}/images/og-banner.jpg`,
    seedState: { ...sharedBaseState, products: homeProductsSlice },
    schemaJson: homeSchema,
  }));
  console.log('  ✅  index.html (full SSR React UI)');

  // ── 2. SSR Product Pages ───────────────────────────────────────────────────
  console.log(`\n🏗  SSR Pre-rendering ${products.length} product pages…`);
  let productCount = 0;

  for (const p of products) {
    if (!p.id || !p.name) continue;
    const pSlug = p.slug || slug(p.name) || p.id;
    const pBrand = p.brand || 'Al Zaydan';
    const pCat = p.category || 'Industrial Supplies';
    const cSlug = getCategorySlug(pCat);

    let generatedTitle = `${p.name} Supplier UAE | ${pBrand}`;
    if (generatedTitle.length > 60) {
      generatedTitle = `${p.name} | Al Zaydan International`;
    }
    const productTitle = p.seoTitle || generatedTitle;
    const productDesc = buildProductMetaDescription(p);
    const canonicalUrl = normalizeUrl(`/product/${pSlug}/`);
    const resolvedPrice = resolveProductPrice(p);
    const primaryImage = p.image || (p.images && p.images[0]) || `${BASE_URL}/images/og-banner.jpg`;

    const sameCatRelated = products.filter(r => r.id !== p.id && r.category === p.category).slice(0, 15);
    const relatedProducts = sameCatRelated.length >= 15
      ? sameCatRelated
      : [...sameCatRelated, ...products.filter(r => r.id !== p.id && r.category !== p.category).slice(0, 15 - sameCatRelated.length)];

    const schemas = [
      getOrganizationSchema(),
      getBreadcrumbSchema([
        { name: 'Home', url: '/' },
        { name: pCat, url: `/category/${cSlug}/` },
        { name: p.name, url: canonicalUrl },
      ]),
    ];

    // Requirement 5: Always output Product schema; include `offers` ONLY when real price > 0
    const pSchema = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: p.name,
      description: p.description || productDesc,
      url: canonicalUrl,
      image: (p.images && p.images.length > 0) ? p.images : [primaryImage],
      sku: p.sku || p.id,
      brand: { '@type': 'Brand', name: pBrand },
      category: pCat,
    };
    if (resolvedPrice > 0) {
      pSchema.offers = {
        '@type': 'Offer',
        url: canonicalUrl,
        price: resolvedPrice.toFixed(2),
        priceCurrency: 'AED',
        availability: p.inStock !== false ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        seller: { '@type': 'Organization', name: ORG_NAME },
      };
    }
    if (p.rating && p.reviews && Number(p.reviews) > 0) {
      pSchema.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: String(p.rating),
        reviewCount: String(p.reviews),
      };
    }
    schemas.push(pSchema);

    if (Array.isArray(p.faqs) && p.faqs.length > 0) {
      schemas.push({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: p.faqs.map(f => ({
          '@type': 'Question',
          name: f.question,
          acceptedAnswer: { '@type': 'Answer', text: f.answer },
        })),
      });
    }

    const robotsDirective = `${p.noIndex ? 'noindex' : 'index'}, ${p.noFollow ? 'nofollow' : 'follow'}`;
    const routePath = `/product/${pSlug}/`;
    const html = buildPage({
      routePath,
      title: productTitle,
      description: productDesc,
      canonical: canonicalUrl,
      ogTitle: p.ogTitle || productTitle,
      ogDesc: p.ogDescription || productDesc,
      ogImage: primaryImage,
      robots: robotsDirective,
      seedState: { ...sharedBaseState, products: [p, ...relatedProducts] },
      schemaJson: schemas,
    });

    writeFile(path.join(DIST, 'product', pSlug, 'index.html'), html);
    productCount++;

    if (!p.noIndex) {
      manifest.products.push({
        slug: pSlug,
        lastmod: extractLastmod(p, usingFallbackProducts ? initialMtime : manifest.generatedAt),
      });
    }
  }
  console.log(`  ✅  Written ${productCount} SSR product HTML files → dist/product/`);

  // ── 3. SSR Category Pages (48 per page, crawlable /page/2/ URLs) ───────────
  console.log(`\n🏗  SSR Pre-rendering ${categories.length} categories (${CATEGORY_PAGE_SIZE}/page)…`);
  let categoryPageCount = 0;

  for (const c of categories) {
    const cSlug = getCategorySlug(c);
    const seo = categoryDetailsMap[c] || {};
    const baseTitle = seo.seoTitle || `${c} Supplier UAE | Al Zaydan International`;
    const baseDesc = trimAtWordBoundary(
      seo.metaDescription || `Browse all ${c} products from Al Zaydan International FZE. Wholesale pricing and fast shipping across UAE and GCC.`,
      155
    );

    const catProducts = products.filter(p => p.category === c && !p.noIndex);
    const totalPages = Math.max(1, Math.ceil(catProducts.length / CATEGORY_PAGE_SIZE));

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const start = (pageNum - 1) * CATEGORY_PAGE_SIZE;
      const pageProducts = catProducts.slice(start, start + CATEGORY_PAGE_SIZE);
      const routePath = pageNum === 1 ? `/category/${cSlug}/` : `/category/${cSlug}/page/${pageNum}/`;
      const canonicalUrl = normalizeUrl(routePath);
      const pageTitle = pageNum > 1 ? `${c} - Page ${pageNum} | Al Zaydan International` : baseTitle;
      const prevUrl = pageNum > 1 ? (pageNum === 2 ? `/category/${cSlug}/` : `/category/${cSlug}/page/${pageNum - 1}/`) : '';
      const nextUrl = pageNum < totalPages ? `/category/${cSlug}/page/${pageNum + 1}/` : '';

      const breadcrumbs = [
        { name: 'Home', url: '/' },
        { name: c, url: `/category/${cSlug}/` },
        ...(pageNum > 1 ? [{ name: `Page ${pageNum}`, url: canonicalUrl }] : []),
      ];

      const itemListSchema = {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: c,
        url: canonicalUrl,
        numberOfItems: pageProducts.length,
        itemListElement: pageProducts.map((p, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: p.name,
          url: normalizeUrl(`/product/${p.slug || slug(p.name) || p.id}/`),
        })),
      };

      const html = buildPage({
        routePath,
        title: pageTitle,
        description: baseDesc,
        canonical: canonicalUrl,
        ogTitle: pageTitle,
        ogDesc: baseDesc,
        ogImage: getCategoryImage(c),
        seedState: { ...sharedBaseState, products: catProducts },
        schemaJson: [
          getOrganizationSchema(),
          getBreadcrumbSchema(breadcrumbs),
          ...(pageProducts.length > 0 ? [itemListSchema] : []),
        ],
        prevUrl,
        nextUrl,
      });

      const outFile = pageNum === 1
        ? path.join(DIST, 'category', cSlug, 'index.html')
        : path.join(DIST, 'category', cSlug, 'page', String(pageNum), 'index.html');
      writeFile(outFile, html);
      categoryPageCount++;
      manifest.categories.push({ path: routePath, slug: cSlug, page: pageNum, lastmod: manifest.generatedAt });
    }
    console.log(`  ✅  category/${cSlug}/ (${catProducts.length} products, ${totalPages} page(s))`);
  }

  // ── 4. SSR Published Blog Posts ────────────────────────────────────────────
  if (blogs.length > 0) {
    console.log(`\n🏗  SSR Pre-rendering ${blogs.length} blog post(s)…`);
    for (const b of blogs) {
      const bSlug = b.slug;
      const routePath = `/blog/${bSlug}/`;
      const canonicalUrl = normalizeUrl(routePath);
      const title = b.metaTitle || `${b.title} | Al Zaydan International`;
      const desc = trimAtWordBoundary(b.metaDescription || b.excerpt || `${b.title} — industrial insights from Al Zaydan International UAE.`, 155);
      const cover = b.coverImage || `${BASE_URL}/images/og-banner.jpg`;
      const lastmod = extractLastmod(b, manifest.generatedAt);

      const relatedIds = new Set(Array.isArray(b.relatedProductIds) ? b.relatedProductIds : []);
      const blogProducts = relatedIds.size > 0
        ? products.filter(p => relatedIds.has(p.id))
        : homeProductsSlice.slice(0, 12);

      const articleSchema = {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: b.title,
        description: desc,
        image: cover,
        url: canonicalUrl,
        datePublished: b.publishedAt || lastmod,
        dateModified: b.updatedAt || lastmod,
        publisher: { '@id': `${BASE_URL}/#organization` },
      };

      writeFile(path.join(DIST, 'blog', bSlug, 'index.html'), buildPage({
        routePath,
        title,
        description: desc,
        canonical: canonicalUrl,
        ogTitle: title,
        ogDesc: desc,
        ogImage: cover,
        ogType: 'article',
        seedState: { ...sharedBaseState, products: blogProducts },
        schemaJson: [
          getOrganizationSchema(),
          getBreadcrumbSchema([
            { name: 'Home', url: '/' },
            { name: 'Blog', url: '/blog/' },
            { name: b.title, url: canonicalUrl },
          ]),
          articleSchema,
        ],
      }));

      manifest.blogs.push({ slug: bSlug, lastmod });
    }
  }

  // ── 5. SSR Static Pages ────────────────────────────────────────────────────
  const STATIC_PAGES = [
    {
      route: 'about',
      crumb: 'About Us',
      title: 'About Al Zaydan International | UAE B2B Supplier',
      description: 'Learn about Al Zaydan International FZE — an Ajman Free Zone company supplying industrial, safety and packaging materials across the UAE and GCC.',
    },
    {
      route: 'contact',
      crumb: 'Contact',
      title: 'Contact Al Zaydan International | B2B Industrial Supplies UAE',
      description: 'Contact Al Zaydan International FZE for B2B industrial materials sourcing enquiries. Ajman Free Zone, UAE. Available via WhatsApp, email & phone.',
    },
    {
      route: 'rfq',
      crumb: 'Request for Quote',
      title: 'Request a Bulk Quote | Al Zaydan International UAE',
      description: 'Submit a Request for Quotation to Al Zaydan International. Get competitive wholesale pricing on traffic safety, packaging & industrial supplies in the UAE.',
    },
    {
      route: 'blog',
      crumb: 'Blog',
      title: 'Safety Guides & Industry Blog | Al Zaydan International UAE',
      description: 'Industry insights from Al Zaydan International — market trends, material prices, and updates on UAE industrial and construction sectors.',
    },
    {
      route: 'solutions',
      crumb: 'Solutions',
      title: 'Industrial Supply Divisions UAE | Al Zaydan International',
      description: 'Four B2B supply divisions: packaging & adhesives, LED signage, reflective safety materials, and printing consumables across the UAE & GCC.',
    },
    {
      route: 'categories',
      crumb: 'All Categories',
      title: 'All Product Categories | Al Zaydan International UAE',
      description: 'Browse all 12 B2B industrial product categories from Al Zaydan International FZE across the UAE and GCC.',
    },
    {
      route: 'legal',
      crumb: 'Legal & Policies',
      title: 'Legal & Privacy Policy | Al Zaydan International UAE',
      description: 'Terms of Sale, Privacy Policy & Cookie Preferences for Al Zaydan International FZE — UAE B2B industrial materials supplier.',
    },
    {
      route: 'search',
      crumb: 'Search',
      robots: 'noindex, follow',
      title: 'Search Industrial Products | Al Zaydan International UAE',
      description: 'Search industrial supplies, traffic safety equipment, and packaging materials from Al Zaydan International.',
    },
    {
      route: 'traffic-safety-equipment-uae',
      crumb: 'Traffic Safety Equipment UAE',
      title: 'Traffic Safety Equipment Supplier UAE | Al Zaydan International',
      description: 'Leading supplier of traffic safety equipment in UAE. Cones, barriers, reflective signs, road delineators and more — wholesale B2B pricing from Ajman.',
    },
    {
      route: 'road-safety-products-uae',
      crumb: 'Road Safety Products UAE',
      title: 'Road Safety Products UAE | Wholesale B2B Supplier — Al Zaydan',
      description: 'Wholesale road safety products in UAE and GCC. Al Zaydan International supplies road markers, guardrails, safety signs and traffic control equipment.',
    },
    {
      route: 'reflective-sheeting-uae',
      crumb: 'Reflective Sheeting UAE',
      title: 'Reflective Sheeting Supplier UAE | Al Zaydan International FZE',
      description: 'Buy reflective sheeting in UAE — Type I, Type II, and high-intensity grades. Al Zaydan International supplies reflective materials for road signs and markings.',
    },
    {
      route: 'packaging-materials-supplier-uae',
      crumb: 'Packaging Materials UAE',
      title: 'Packaging Materials Supplier UAE | Bulk B2B — Al Zaydan',
      description: 'Bulk packaging materials supplier in UAE. Stretch film, strapping, tape, bubble wrap and industrial packaging solutions from Al Zaydan International, Ajman.',
    },
  ];

  console.log(`\n🏗  SSR Pre-rendering ${STATIC_PAGES.length} static pages…`);
  let staticCount = 0;

  for (const page of STATIC_PAGES) {
    const routePath = `/${page.route}/`;
    const canonicalUrl = normalizeUrl(routePath);
    const html = buildPage({
      routePath,
      title: page.title,
      description: page.description,
      canonical: canonicalUrl,
      ogTitle: page.title,
      ogDesc: page.description,
      ogImage: `${BASE_URL}/images/og-banner.jpg`,
      robots: page.robots || 'index, follow',
      seedState: { ...sharedBaseState, products: homeProductsSlice },
      schemaJson: [
        getOrganizationSchema(),
        getBreadcrumbSchema([
          { name: 'Home', url: '/' },
          { name: page.crumb, url: canonicalUrl },
        ]),
      ],
    });

    writeFile(path.join(DIST, page.route, 'index.html'), html);
    staticCount++;
    console.log(`  ✅  ${page.route}/index.html`);
  }

  // ── 6. Write Netlify _redirects ────────────────────────────────────────────
  console.log('\n🏗  Generating dist/_redirects…');
  const redirectLines = [
    '# API Function rewrites',
    '/api/sync-sheet-product       /.netlify/functions/sync-sheet-product       200!',
    '/api/add-product-to-sheet     /.netlify/functions/add-product-to-sheet     200!',
    '/api/generate-product-content /.netlify/functions/generate-product-content 200!',
    '/api/upload-to-r2             /.netlify/functions/upload-to-r2             200!',
    '/api/get-ip                   /.netlify/functions/get-ip                   200!',
    '/api/parse-product-ai         /.netlify/functions/parse-product-ai         200!',
    '/api/trigger-rebuild          /.netlify/functions/trigger-rebuild          200!',
    '',
  ];

  if (fsRedirects && fsRedirects.length > 0) {
    redirectLines.push('# Custom redirects from Admin CMS');
    for (const r of fsRedirects) {
      if (r.active === false || !r.oldUrl || !r.newUrl) continue;
      let fromUrl = String(r.oldUrl).trim();
      let toUrl = String(r.newUrl).trim();
      if (!fromUrl.startsWith('/') && !fromUrl.startsWith('http')) fromUrl = '/' + fromUrl;
      if (!toUrl.startsWith('/') && !toUrl.startsWith('http')) toUrl = '/' + toUrl;
      redirectLines.push(`${fromUrl}  ${toUrl}  ${r.type || '301'}!`);
    }
    redirectLines.push('');
  }

  redirectLines.push('# Legacy / extra category 301 redirects -> active 12 categories');
  for (const [oldSlug, targetSlug] of Object.entries(seoConfig.legacyCategoryRedirects)) {
    redirectLines.push(`/category/${oldSlug}   /category/${targetSlug}/  301!`);
    redirectLines.push(`/category/${oldSlug}/  /category/${targetSlug}/  301!`);
  }
  redirectLines.push('/category/bulk-deals   /search/  301!');
  redirectLines.push('/category/bulk-deals/  /search/  301!');
  redirectLines.push('/category/bulk-offers  /search/  301!');
  redirectLines.push('/category/bulk-offers/ /search/  301!');

  redirectLines.push('', '# Canonicalize /category/:slug/page/1/ -> /category/:slug/');
  for (const c of categories) {
    const cSlug = getCategorySlug(c);
    redirectLines.push(`/category/${cSlug}/page/1   /category/${cSlug}/  301!`);
    redirectLines.push(`/category/${cSlug}/page/1/  /category/${cSlug}/  301!`);
  }

  if (duplicateRedirects.length > 0) {
    redirectLines.push('', '# Deduplicated product slug 301 safety rules');
    for (const d of duplicateRedirects) {
      redirectLines.push(`# ${d.name} (kept winner at /product/${d.oldSlug}/; variant -> /product/${d.newSlug}/)`);
    }
  }

  redirectLines.push('', '# Removed / renamed legacy product slug 301 redirects');
  redirectLines.push('/product/tesa-4338-tape   /product/tesa-4338-high-performance-masking-tape-for-high-temperature-paint-masking/  301!');
  redirectLines.push('/product/tesa-4338-tape/  /product/tesa-4338-high-performance-masking-tape-for-high-temperature-paint-masking/  301!');

  redirectLines.push('', '# Redirect legacy product ID URLs to canonical product slug URLs');
  for (const p of products) {
    if (!p.id) continue;
    const pSlug = p.slug || slug(p.name) || p.id;
    redirectLines.push(`/product/${p.id}   /product/${pSlug}/  301`);
    redirectLines.push(`/product/${p.id}/  /product/${pSlug}/  301`);
  }

  redirectLines.push('', '# Redirect legacy search category query URLs to category slug URLs');
  for (const c of categories) {
    const cSlug = getCategorySlug(c);
    const encodedPlus = encodeURIComponent(c).replace(/%20/g, '+');
    redirectLines.push(`/search category=${encodeURIComponent(c)}  /category/${cSlug}/  301!`);
    if (encodedPlus !== encodeURIComponent(c)) {
      redirectLines.push(`/search category=${encodedPlus}  /category/${cSlug}/  301!`);
    }
  }

  redirectLines.push('', '# Explicit static HTML mappings for canonical trailing-slash category URLs');
  for (const c of categories) {
    const cSlug = getCategorySlug(c);
    redirectLines.push(`/category/${cSlug}/  /category/${cSlug}/index.html  200`);
  }

  redirectLines.push('', '# SPA catch-all fallback for React Router', '/*  /index.html  200');
  fs.writeFileSync(path.join(DIST, '_redirects'), redirectLines.join('\n'), 'utf-8');
  console.log('  ✅  Written dist/_redirects');

  // Clean up SSR bundle directory so Netlify only publishes static client assets & HTML
  fs.rmSync(path.join(DIST, 'server'), { recursive: true, force: true });

  // Write manifest for generate-sitemap.cjs
  fs.writeFileSync(path.join(DIST, '.prerender-manifest.json'), JSON.stringify(manifest), 'utf-8');

  const totalPages = 1 + productCount + staticCount + categoryPageCount + blogs.length;
  console.log(`\n🎉  SSR Pre-render complete! Total pages: ${totalPages} (products: ${productCount}, category pages: ${categoryPageCount}, blogs: ${blogs.length}, static: ${staticCount})`);
}

main().catch((err) => {
  console.error('❌ Pre-render failed:', err);
  process.exit(1);
});
