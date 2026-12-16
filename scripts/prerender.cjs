#!/usr/bin/env node
/**
 * prerender.cjs — Build-time Static Pre-render for Al Zaydan International
 * ─────────────────────────────────────────────────────────────────────────────
 * Runs AFTER `vite build` and BEFORE `generate-sitemap.cjs`.
 * Fetches live products, categories, blogs, settings, and redirects from Firestore
 * (with resilient fallback to initialState.json) and generates full HTML inside
 * `<div id="root">...</div>` for:
 *   - dist/index.html (Homepage)
 *   - dist/category/[slug]/index.html (12 Categories)
 *   - dist/product/[slug]/index.html (~896 Products)
 *   - dist/blog/[slug]/index.html (Published Blog Posts)
 *   - Static pages (/about/, /contact/, /rfq/, /blog/, /solutions/, /categories/, /legal/, SEO landing pages, /search/ noindex)
 *   - dist/_redirects
 *   - dist/.prerender-manifest.json (consumed by generate-sitemap.cjs)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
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

const initialData = JSON.parse(fs.readFileSync(INITIAL_DATA, 'utf-8'));
const initialMtime = fs.statSync(INITIAL_DATA).mtime.toISOString().split('T')[0];

let products = initialData.products || [];
let usingFallbackProducts = true;
let categories = [...seoConfig.categories];
let categoryDetailsMap = {};
let categoryImagesMap = {};
let settings = initialData.settings || {};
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

function httpsGetJson(url) {
  return new Promise((resolve) => {
    https.get(url, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return resolve({ ok: false, status: res.statusCode, data: null });
        }
        try {
          return resolve({ ok: true, status: 200, data: JSON.parse(raw) });
        } catch (err) {
          return resolve({ ok: false, status: 500, data: null });
        }
      });
    }).on('error', () => resolve({ ok: false, status: 0, data: null }));
  });
}

async function fetchFirestoreCollection(collectionName, pageSize = 200) {
  let all = [];
  let pageToken = '';
  do {
    const qs = [`pageSize=${pageSize}`];
    if (pageToken) qs.push(`pageToken=${encodeURIComponent(pageToken)}`);
    if (API_KEY) qs.push(`key=${encodeURIComponent(API_KEY)}`);
    const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collectionName}?${qs.join('&')}`;
    const res = await httpsGetJson(url);
    if (!res.ok || !res.data) return [];
    if (res.data.documents) {
      all = all.concat(res.data.documents.map(mapFirestoreDoc));
    }
    pageToken = res.data.nextPageToken || '';
  } while (pageToken);
  return all;
}

async function fetchFirestoreDoc(docPath) {
  const qs = API_KEY ? `?key=${encodeURIComponent(API_KEY)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${docPath}${qs}`;
  const res = await httpsGetJson(url);
  if (!res.ok || !res.data) return null;
  return mapFirestoreDoc(res.data);
}

// ── String / URL / Price Helpers ─────────────────────────────────────────────

const templateHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf-8');

function esc(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slug(title) {
  return String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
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

function formatPriceText(p) {
  if (p.priceType === 'range' && Number(p.priceMin) > 0 && Number(p.priceMax) > 0) {
    return `AED ${Number(p.priceMin).toFixed(2)} - ${Number(p.priceMax).toFixed(2)}`;
  }
  const val = resolveProductPrice(p);
  return val > 0 ? `AED ${val.toFixed(2)}` : 'Request Wholesale Quote';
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

/**
 * Patches the built index.html template with page-specific meta tags, JSON-LD,
 * and pre-rendered HTML directly inside `<div id="root">...</div>`.
 */
function buildPage({ title, description, canonical, ogTitle, ogDesc, ogImage, ogType = 'website', robots = 'index, follow', bodyHtml, schemaJson }) {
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

  // Replace homepage static JSON-LD cleanly with this page's JSON-LD
  const jsonLdTag = schemaJson
    ? `<script id="static-jsonld" type="application/ld+json">${JSON.stringify(schemaJson)}</script>`
    : '';
  html = html.replace(/<script id="static-jsonld" type="application\/ld\+json">[\s\S]*?<\/script>/, jsonLdTag);

  // Inject visible pre-rendered HTML directly inside #root (React createRoot replaces it cleanly on hydration/mount)
  if (bodyHtml) {
    html = html.replace(
      '<div id="root"></div>',
      `<div id="root"><main class="prerender-shell" style="max-width:1200px;margin:0 auto;padding:2rem 1.25rem;font-family:system-ui,sans-serif;color:#0f172a;line-height:1.6;">\n${bodyHtml}\n</main></div>`
    );
  }

  return html;
}

function buildCategoryNavHtml() {
  return `
    <nav aria-label="Product categories">
      <h2>Product Categories</h2>
      <ul>
${categories.map(c => `        <li><a href="/category/${encodeURIComponent(getCategorySlug(c))}/">${esc(c)}</a></li>`).join('\n')}
      </ul>
    </nav>
    <nav aria-label="Site navigation">
      <a href="/">Home</a> |
      <a href="/categories/">All Categories</a> |
      <a href="/about/">About Us</a> |
      <a href="/solutions/">Solutions</a> |
      <a href="/blog/">Blog</a> |
      <a href="/rfq/">Request a Quote</a> |
      <a href="/contact/">Contact</a>
    </nav>`;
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
// MAIN PRE-RENDER RUNNER
// ═══════════════════════════════════════════════════════════════════════════════
async function main() {
  console.log('📡 Fetching latest data from Firestore...');

  const [fsProducts, fsCatsDoc, fsGeneralDoc, fsBlogs, fsRedirects] = await Promise.all([
    fetchFirestoreCollection('products', 300),
    fetchFirestoreDoc('settings/categories'),
    fetchFirestoreDoc('settings/general'),
    fetchFirestoreCollection('blogs', 100),
    fetchFirestoreCollection('redirects', 200),
  ]);

  if (fsGeneralDoc) {
    settings = { ...settings, ...fsGeneralDoc };
  }

  if (fsCatsDoc && Array.isArray(fsCatsDoc.list) && fsCatsDoc.list.length > 0) {
    categories = fsCatsDoc.list.filter(Boolean);
    categoryDetailsMap = fsCatsDoc.details || {};
    categoryImagesMap = fsCatsDoc.images || {};
    console.log(`  ✅ Loaded ${categories.length} categories from Firestore`);
  } else {
    console.log(`  ⚠️ Using ${categories.length} configured categories from seoCatalogConfig.json`);
  }

  if (fsProducts && fsProducts.length > 0) {
    products = fsProducts;
    usingFallbackProducts = false;
    console.log(`  ✅ Loaded ${products.length} products from Firestore`);
  } else {
    console.log(`  ⚠️ Firestore unavailable — remapping ${products.length} fallback products to 12 canonical categories`);
    products = products.map(p => ({
      ...p,
      category: seoConfig.oldToNewCategoryNames[p.category] || p.category,
    }));
  }

  // Only keep categories that match Admin list (and drop empty legacy ones if any extra slipped in)
  categories = categories.filter(c => !categoryDetailsMap[c]?.noIndex);
  const categoryNavHtml = buildCategoryNavHtml();

  if (fsBlogs && fsBlogs.length > 0) {
    blogs = fsBlogs.filter(b => b.published && b.slug);
    console.log(`  ✅ Loaded ${blogs.length} published blog posts from Firestore`);
  }

  const manifest = {
    generatedAt: new Date().toISOString().split('T')[0],
    products: [],
    categories: [],
    blogs: [],
  };

  // ── 1. Pre-render Homepage (dist/index.html) ───────────────────────────────
  console.log('\n🏗  Pre-rendering Homepage (dist/index.html)…');
  const featuredProds = products.filter(p => !p.noIndex).slice(0, 12);
  const homeBodyHtml = `
    <h1>Industrial Supplies, Traffic Safety Equipment &amp; Reflective Materials Supplier in UAE</h1>
    <p>
      Welcome to Al Zaydan International FZE, your Ajman Free Zone B2B sourcing and wholesale distribution partner
      serving contractors, manufacturers, and government procurement across the UAE and GCC.
    </p>
    <h2>Browse All ${categories.length} Product Categories</h2>
    <ul>
${categories.map(c => {
  const cSlug = getCategorySlug(c);
  const count = products.filter(p => p.category === c).length;
  return `      <li><a href="/category/${encodeURIComponent(cSlug)}/">${esc(c)}</a> (${count} products)</li>`;
}).join('\n')}
    </ul>
    <h2>Featured Industrial Products</h2>
    <ul>
${featuredProds.map(p => {
  const pSlug = p.slug || slug(p.name) || p.id;
  const priceTxt = formatPriceText(p);
  const imgTag = p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" width="240" height="240" /> ` : '';
  return `      <li>${imgTag}<a href="/product/${encodeURIComponent(pSlug)}/">${esc(p.name)}</a> — ${esc(priceTxt)}</li>`;
}).join('\n')}
    </ul>
    <h2>Frequently Asked Questions</h2>
    <dl>
${seoConfig.homepageFaqs.map(f => `      <dt><strong>${esc(f.question)}</strong></dt>\n      <dd>${esc(f.answer)}</dd>`).join('\n')}
    </dl>
    ${categoryNavHtml}`;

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
    title: seoConfig.homepageTitle,
    description: seoConfig.homepageDescription,
    canonical: `${BASE_URL}/`,
    ogTitle: seoConfig.homepageTitle,
    ogDesc: seoConfig.homepageDescription,
    ogImage: `${BASE_URL}/images/og-banner.jpg`,
    bodyHtml: homeBodyHtml,
    schemaJson: homeSchema,
  }));
  console.log('  ✅  index.html');

  // ── 2. Pre-render Product Pages ────────────────────────────────────────────
  console.log(`\n🏗  Pre-rendering ${products.length} product pages…`);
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

    const generatedDesc = `Buy ${p.name} from Al Zaydan International. UAE wholesale supplier for ${pCat}. Request a bulk quote today.`;
    const truncate = (str, max) => str.length <= max ? str : str.substring(0, max).replace(/\s+\S*$/, '') + '...';
    const productDesc = p.metaDescription || (p.description ? truncate(String(p.description), 155) : generatedDesc);
    const canonicalUrl = normalizeUrl(p.canonicalUrl || `/product/${pSlug}/`);
    const priceText = formatPriceText(p);
    const resolvedPrice = resolveProductPrice(p);
    const primaryImage = p.image || (p.images && p.images[0]) || `${BASE_URL}/images/og-banner.jpg`;

    const specsHtml = (Array.isArray(p.specifications) && p.specifications.length > 0)
      ? `<h2>Specifications</h2>
      <table>
        <thead><tr><th>Specification</th><th>Value</th></tr></thead>
        <tbody>
          ${p.specifications.map(s => `<tr><td>${esc(s.key)}</td><td>${esc(s.value)}</td></tr>`).join('\n          ')}
        </tbody>
      </table>`
      : '';

    const related = products.filter(r => r.id !== p.id && r.category === p.category).slice(0, 6);
    const relatedHtml = related.length > 0
      ? `<h2>Related Products in ${esc(pCat)}</h2>
      <ul>
        ${related.map(r => `<li><a href="/product/${encodeURIComponent(r.slug || slug(r.name) || r.id)}/">${esc(r.name)}</a> — ${esc(formatPriceText(r))}</li>`).join('\n        ')}
      </ul>`
      : '';

    const schemas = [
      getOrganizationSchema(),
      getBreadcrumbSchema([
        { name: 'Home', url: '/' },
        { name: pCat, url: `/category/${cSlug}/` },
        { name: p.name, url: canonicalUrl },
      ]),
    ];

    // Requirement 6: Only emit Product schema when valid Offer (price > 0) exists
    if (resolvedPrice > 0) {
      const pSchema = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: p.name,
        description: p.description || `${p.name} — industrial supply available in UAE`,
        url: canonicalUrl,
        image: (p.images && p.images.length > 0) ? p.images : [primaryImage],
        sku: p.sku || p.id,
        brand: { '@type': 'Brand', name: pBrand },
        category: pCat,
        offers: {
          '@type': 'Offer',
          url: canonicalUrl,
          price: resolvedPrice.toFixed(2),
          priceCurrency: 'AED',
          availability: p.inStock !== false ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          seller: { '@type': 'Organization', name: ORG_NAME },
        },
      };
      if (p.rating && p.reviews && Number(p.reviews) > 0) {
        pSchema.aggregateRating = {
          '@type': 'AggregateRating',
          ratingValue: String(p.rating),
          reviewCount: String(p.reviews),
        };
      }
      schemas.push(pSchema);
    }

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

    const bodyHtml = `
      <nav aria-label="Breadcrumb">
        <a href="/">Home</a> &gt; <a href="/category/${encodeURIComponent(cSlug)}/">${esc(pCat)}</a> &gt; <span>${esc(p.name)}</span>
      </nav>
      <h1>${esc(p.name)}</h1>
      <img src="${esc(primaryImage)}" alt="${esc(p.name)}" width="400" height="400" />
      <p><strong>Price:</strong> ${esc(priceText)}</p>
      ${p.brand ? `<p><strong>Brand:</strong> ${esc(p.brand)}</p>` : ''}
      <p><strong>Availability:</strong> ${p.inStock !== false ? 'In Stock' : 'Out of Stock'}</p>
      ${p.description ? `<p>${esc(p.description)}</p>` : ''}
      ${specsHtml}
      <p><a href="/rfq/">Request a Quote for ${esc(p.name)}</a></p>
      ${relatedHtml}
      ${categoryNavHtml}`;

    const robotsDirective = `${p.noIndex ? 'noindex' : 'index'}, ${p.noFollow ? 'nofollow' : 'follow'}`;
    const html = buildPage({
      title: productTitle,
      description: productDesc,
      canonical: canonicalUrl,
      ogTitle: p.ogTitle || productTitle,
      ogDesc: p.ogDescription || productDesc,
      ogImage: primaryImage,
      robots: robotsDirective,
      bodyHtml,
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
  console.log(`  ✅  Written ${productCount} product HTML files → dist/product/`);

  // ── 3. Pre-render 12 Category Pages ────────────────────────────────────────
  console.log(`\n🏗  Pre-rendering ${categories.length} category pages…`);
  let categoryCount = 0;

  for (const c of categories) {
    const cSlug = getCategorySlug(c);
    const seo = categoryDetailsMap[c] || {};
    const catTitle = seo.seoTitle || `${c} Supplier UAE | Al Zaydan International`;
    const catDesc = seo.metaDescription || `Browse all ${c} products from Al Zaydan International FZE. Wholesale pricing and fast shipping across UAE and GCC.`;
    const canonicalUrl = normalizeUrl(`/category/${cSlug}/`);

    const catProducts = products.filter(p => p.category === c && !p.noIndex);
    const prodListHtml = catProducts.length > 0
      ? `<ul>
${catProducts.map(p => {
  const pSlug = p.slug || slug(p.name) || p.id;
  const priceTxt = formatPriceText(p);
  const imgTag = p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" width="200" height="200" /> ` : '';
  return `        <li>${imgTag}<a href="/product/${encodeURIComponent(pSlug)}/">${esc(p.name)}</a> — ${esc(priceTxt)}</li>`;
}).join('\n')}
      </ul>`
      : '<p>Browse our B2B wholesale catalog or contact us for custom sourcing in this category.</p>';

    const bodyHtml = `
      <nav aria-label="Breadcrumb">
        <a href="/">Home</a> &gt; <span>${esc(c)}</span>
      </nav>
      <h1>${esc(c)} Products UAE</h1>
      <p>Al Zaydan International FZE supplies wholesale ${esc(c)} products to businesses across Dubai, Abu Dhabi, Sharjah, Ajman, and the GCC. Sourced from verified manufacturers with competitive bulk pricing.</p>
      <h2>Available Products (${catProducts.length})</h2>
      ${prodListHtml}
      <p><a href="/rfq/">Request a Bulk Quote for ${esc(c)}</a></p>
      ${categoryNavHtml}`;

    const itemListSchema = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: c,
      url: canonicalUrl,
      numberOfItems: catProducts.length,
      itemListElement: catProducts.map((p, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: p.name,
        url: normalizeUrl(`/product/${p.slug || slug(p.name) || p.id}/`),
      })),
    };

    const html = buildPage({
      title: catTitle,
      description: catDesc,
      canonical: canonicalUrl,
      ogTitle: catTitle,
      ogDesc: catDesc,
      ogImage: getCategoryImage(c),
      bodyHtml,
      schemaJson: [
        getOrganizationSchema(),
        getBreadcrumbSchema([
          { name: 'Home', url: '/' },
          { name: c, url: canonicalUrl },
        ]),
        itemListSchema,
      ],
    });

    writeFile(path.join(DIST, 'category', cSlug, 'index.html'), html);
    categoryCount++;
    manifest.categories.push({ slug: cSlug, lastmod: manifest.generatedAt });
    console.log(`  ✅  category/${cSlug}/index.html (${catProducts.length} products)`);
  }

  // ── 4. Pre-render Published Blog Posts ─────────────────────────────────────
  if (blogs.length > 0) {
    console.log(`\n🏗  Pre-rendering ${blogs.length} blog post(s)…`);
    for (const b of blogs) {
      const bSlug = b.slug;
      const canonicalUrl = normalizeUrl(`/blog/${bSlug}/`);
      const title = b.metaTitle || `${b.title} | Al Zaydan International`;
      const desc = b.metaDescription || b.excerpt || `${b.title} — industrial insights from Al Zaydan International UAE.`;
      const cover = b.coverImage || `${BASE_URL}/images/og-banner.jpg`;
      const lastmod = extractLastmod(b, manifest.generatedAt);

      const bodyHtml = `
        <nav aria-label="Breadcrumb">
          <a href="/">Home</a> &gt; <a href="/blog/">Blog</a> &gt; <span>${esc(b.title)}</span>
        </nav>
        <h1>${esc(b.title)}</h1>
        ${b.coverImage ? `<img src="${esc(b.coverImage)}" alt="${esc(b.title)}" width="800" height="420" />` : ''}
        ${b.excerpt ? `<p><strong>${esc(b.excerpt)}</strong></p>` : ''}
        ${b.content ? `<article>${String(b.content)}</article>` : ''}
        <p><a href="/blog/">Back to All Articles</a></p>
        ${categoryNavHtml}`;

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
        title,
        description: desc,
        canonical: canonicalUrl,
        ogTitle: title,
        ogDesc: desc,
        ogImage: cover,
        ogType: 'article',
        bodyHtml,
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

  // ── 5. Pre-render Static Pages ─────────────────────────────────────────────
  const STATIC_PAGES = [
    {
      route: 'about',
      crumb: 'About Us',
      title: 'About Al Zaydan International | UAE B2B Supplier',
      description: 'Learn about Al Zaydan International FZE — an Ajman Free Zone company supplying industrial, safety and packaging materials across the UAE and GCC.',
      bodyHtml: `
        <h1>About Al Zaydan International</h1>
        <p>Al Zaydan International FZE is a UAE-based B2B industrial materials trading and distribution company licensed in the Ajman Free Zone, supplying businesses across the UAE and GCC.</p>
        <h2>What We Supply</h2>
        <ul>${categories.map(c => `<li><a href="/category/${encodeURIComponent(getCategorySlug(c))}/">${esc(c)}</a></li>`).join('')}</ul>
        ${categoryNavHtml}`,
    },
    {
      route: 'contact',
      crumb: 'Contact',
      title: 'Contact Al Zaydan International | B2B Industrial Supplies UAE',
      description: 'Contact Al Zaydan International FZE for B2B industrial materials sourcing enquiries. Ajman Free Zone, UAE. Available via WhatsApp, email & phone.',
      bodyHtml: `
        <h1>Contact Al Zaydan International</h1>
        <p>Contact our team for B2B industrial materials sourcing, wholesale pricing, and bulk procurement inquiries across the UAE and GCC.</p>
        <address>
          <p><strong>Al Zaydan International FZE</strong></p>
          <p>Ajman Free Zone, C1 Building, Ajman, United Arab Emirates</p>
          <p>Email: <a href="mailto:info@alzaydanintl.com">info@alzaydanintl.com</a></p>
          <p>Phone: <a href="tel:+971551551329">+971 55 155 1329</a></p>
        </address>
        ${categoryNavHtml}`,
    },
    {
      route: 'rfq',
      crumb: 'Request for Quote',
      title: 'Request a Bulk Quote | Al Zaydan International UAE',
      description: 'Submit a Request for Quotation to Al Zaydan International. Get competitive wholesale pricing on traffic safety, packaging & industrial supplies in the UAE.',
      bodyHtml: `
        <h1>Request for Quote — Bulk Industrial Materials UAE</h1>
        <p>Submit a Request for Quote (RFQ) for bulk industrial materials from Al Zaydan International FZE. Our sales team responds with formal wholesale pricing within 24 hours.</p>
        ${categoryNavHtml}`,
    },
    {
      route: 'blog',
      crumb: 'Blog',
      title: 'Safety Guides & Industry Blog | Al Zaydan International UAE',
      description: 'Industry insights from Al Zaydan International — market trends, material prices, and updates on UAE industrial and construction sectors.',
      bodyHtml: `
        <h1>Safety Guides &amp; Industry Insights — UAE</h1>
        <p>Expert resources on site compliance, equipment selection, and industrial sourcing across the UAE and GCC.</p>
        ${blogs.length > 0 ? `<ul>${blogs.map(b => `<li><a href="/blog/${encodeURIComponent(b.slug)}/">${esc(b.title)}</a></li>`).join('')}</ul>` : ''}
        ${categoryNavHtml}`,
    },
    {
      route: 'solutions',
      crumb: 'Solutions',
      title: 'Industrial Supply Divisions UAE | Al Zaydan International',
      description: 'Four B2B supply divisions: packaging & adhesives, LED signage, reflective safety materials, and printing consumables across the UAE & GCC.',
      bodyHtml: `
        <h1>B2B Industrial Procurement Solutions — UAE</h1>
        <p>Al Zaydan International FZE provides end-to-end B2B industrial procurement solutions for businesses across the UAE and GCC.</p>
        ${categoryNavHtml}`,
    },
    {
      route: 'categories',
      crumb: 'All Categories',
      title: 'All Product Categories | Al Zaydan International UAE',
      description: 'Browse all 12 B2B industrial product categories from Al Zaydan International FZE across the UAE and GCC.',
      bodyHtml: `
        <h1>All Product Categories — Al Zaydan International UAE</h1>
        <ul>
          ${categories.map(c => `<li><a href="/category/${encodeURIComponent(getCategorySlug(c))}/">${esc(c)}</a> (${products.filter(p => p.category === c).length} products)</li>`).join('\n          ')}
        </ul>`,
    },
    {
      route: 'legal',
      crumb: 'Legal & Policies',
      title: 'Legal & Privacy Policy | Al Zaydan International UAE',
      description: 'Terms of Sale, Privacy Policy & Cookie Preferences for Al Zaydan International FZE — UAE B2B industrial materials supplier.',
      bodyHtml: `
        <h1>Terms of Sale, Privacy Policy &amp; Cookie Preferences</h1>
        <p>Review the legal terms, privacy policy, and B2B terms of sale for Al Zaydan International FZE, Ajman Free Zone, UAE.</p>
        ${categoryNavHtml}`,
    },
    {
      route: 'search',
      crumb: 'Search',
      robots: 'noindex, follow',
      title: 'Search Industrial Products | Al Zaydan International UAE',
      description: 'Search industrial supplies, traffic safety equipment, and packaging materials from Al Zaydan International.',
      bodyHtml: `
        <h1>Search Industrial Products</h1>
        <p>Filter and search our B2B wholesale catalog by product name, brand, or category.</p>
        ${categoryNavHtml}`,
    },
    {
      route: 'traffic-safety-equipment-uae',
      crumb: 'Traffic Safety Equipment UAE',
      title: 'Traffic Safety Equipment Supplier UAE | Al Zaydan International',
      description: 'Leading supplier of traffic safety equipment in UAE. Cones, barriers, reflective signs, road delineators and more — wholesale B2B pricing from Ajman.',
      bodyHtml: `
        <h1>Traffic Safety Equipment Supplier UAE</h1>
        <p>Al Zaydan International FZE supplies certified traffic cones, road barriers, delineators, speed humps, and warning signs across the UAE and GCC.</p>
        <ul>${products.filter(p => p.category === 'Road Safety, Traffic & Solar').slice(0, 20).map(p => `<li><a href="/product/${encodeURIComponent(p.slug || slug(p.name) || p.id)}/">${esc(p.name)}</a> — ${esc(formatPriceText(p))}</li>`).join('')}</ul>
        ${categoryNavHtml}`,
    },
    {
      route: 'road-safety-products-uae',
      crumb: 'Road Safety Products UAE',
      title: 'Road Safety Products UAE | Wholesale B2B Supplier — Al Zaydan',
      description: 'Wholesale road safety products in UAE and GCC. Al Zaydan International supplies road markers, guardrails, safety signs and traffic control equipment.',
      bodyHtml: `
        <h1>Road Safety Products Supplier UAE</h1>
        <p>Wholesale road safety products for highway contractors and infrastructure projects across the UAE and GCC.</p>
        ${categoryNavHtml}`,
    },
    {
      route: 'reflective-sheeting-uae',
      crumb: 'Reflective Sheeting UAE',
      title: 'Reflective Sheeting Supplier UAE | Al Zaydan International FZE',
      description: 'Buy reflective sheeting in UAE — Type I, Type II, and high-intensity grades. Al Zaydan International supplies reflective materials for road signs and markings.',
      bodyHtml: `
        <h1>Reflective Sheeting Supplier UAE</h1>
        <p>Diamond Grade, High Intensity Prismatic, DOT-C2, ECE-104, and SOLAS retroreflective sheeting and tapes in bulk across the UAE and GCC.</p>
        ${categoryNavHtml}`,
    },
    {
      route: 'packaging-materials-supplier-uae',
      crumb: 'Packaging Materials UAE',
      title: 'Packaging Materials Supplier UAE | Bulk B2B — Al Zaydan',
      description: 'Bulk packaging materials supplier in UAE. Stretch film, strapping, tape, bubble wrap and industrial packaging solutions from Al Zaydan International, Ajman.',
      bodyHtml: `
        <h1>Packaging Materials Supplier UAE</h1>
        <p>Wholesale BOPP packing tapes, hot melt adhesives, foam tapes, and industrial packaging supplies across the UAE and GCC.</p>
        <ul>${products.filter(p => p.category === 'Packaging, Tapes & Adhesives').slice(0, 20).map(p => `<li><a href="/product/${encodeURIComponent(p.slug || slug(p.name) || p.id)}/">${esc(p.name)}</a> — ${esc(formatPriceText(p))}</li>`).join('')}</ul>
        ${categoryNavHtml}`,
    },
  ];

  console.log(`\n🏗  Pre-rendering ${STATIC_PAGES.length} static pages…`);
  let staticCount = 0;

  for (const page of STATIC_PAGES) {
    const canonicalUrl = normalizeUrl(`/${page.route}/`);
    const html = buildPage({
      title: page.title,
      description: page.description,
      canonical: canonicalUrl,
      ogTitle: page.title,
      ogDesc: page.description,
      ogImage: `${BASE_URL}/images/og-banner.jpg`,
      robots: page.robots || 'index, follow',
      bodyHtml: page.bodyHtml,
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

  // Write manifest for generate-sitemap.cjs
  fs.writeFileSync(path.join(DIST, '.prerender-manifest.json'), JSON.stringify(manifest), 'utf-8');

  const totalPages = 1 + productCount + staticCount + categoryCount + blogs.length;
  console.log(`\n🎉  Pre-render complete! Total pages: ${totalPages} (products: ${productCount}, categories: ${categoryCount}, blogs: ${blogs.length}, static: ${staticCount})`);
}

main().catch((err) => {
  console.error('❌ Pre-render failed:', err);
  process.exit(1);
});
