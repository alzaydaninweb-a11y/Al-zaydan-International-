#!/usr/bin/env node
/**
 * scripts/fix-duplicate-slugs.cjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Audits all Firestore products for duplicate slugs, keeps the most complete
 * product on the original slug, assigns unique size/variant slugs to others,
 * and adds 301 redirect rules in Firestore.
 *
 * Usage:
 *   node scripts/fix-duplicate-slugs.cjs           # Dry-run audit (read-only)
 *   node scripts/fix-duplicate-slugs.cjs --apply   # Write updated slugs & 301s
 */

'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
try {
  require('dotenv').config({ path: path.join(ROOT, '.env.local') });
  require('dotenv').config({ path: path.join(ROOT, '.env') });
} catch (_) {}

const PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID || 'al-zaydan-international';
const API_KEY = process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY || '';
const BASE_URL = 'https://alzaydaninternational.com';
const APPLY = process.argv.includes('--apply');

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

function valueFromFirestore(field) {
  if (!field) return undefined;
  if ('stringValue' in field) return field.stringValue;
  if ('booleanValue' in field) return field.booleanValue;
  if ('integerValue' in field) return parseInt(field.integerValue, 10);
  if ('doubleValue' in field) return parseFloat(field.doubleValue);
  if ('arrayValue' in field) return (field.arrayValue.values || []).map(valueFromFirestore);
  if ('mapValue' in field) {
    const out = {};
    for (const [k, v] of Object.entries(field.mapValue.fields || {})) out[k] = valueFromFirestore(v);
    return out;
  }
  return undefined;
}

function mapDoc(doc) {
  const out = { id: doc.name.split('/').pop() };
  for (const [k, v] of Object.entries(doc.fields || {})) out[k] = valueFromFirestore(v);
  return out;
}

function requestJson(url, method = 'GET', body = null, headers = {}) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...headers,
      },
    }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(raw), raw: raw.slice(0, 300) });
        } catch {
          resolve({ status: res.statusCode, data: null, raw: raw.slice(0, 300) });
        }
      });
    });
    req.on('error', (err) => resolve({ status: 0, data: null, raw: err.message }));
    if (payload) req.write(payload);
    req.end();
  });
}

async function fetchAll(col, pageSize = 300) {
  let all = [];
  let token = '';
  do {
    const qs = [`pageSize=${pageSize}`];
    if (token) qs.push(`pageToken=${encodeURIComponent(token)}`);
    if (API_KEY) qs.push(`key=${encodeURIComponent(API_KEY)}`);
    const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${col}?${qs.join('&')}`;
    const res = await requestJson(url);
    if (res.status !== 200 || !res.data) {
      throw new Error(`Firestore GET ${col} failed (HTTP ${res.status}): ${res.raw}`);
    }
    if (res.data.documents) all = all.concat(res.data.documents.map(mapDoc));
    token = res.data.nextPageToken || '';
  } while (token);
  return all;
}

function scoreProductCompleteness(p) {
  let score = 0;
  if (p.description && String(p.description).trim().length > 20) score += 20;
  if (Array.isArray(p.specifications)) score += p.specifications.length * 5;
  if (Array.isArray(p.features)) score += p.features.length * 2;
  if (p.image) score += 10;
  if (Array.isArray(p.images)) score += p.images.length * 3;
  if (Number(p.price) > 0 || Number(p.priceMin) > 0 || (p.priceTable?.rows?.length) || (p.priceTiers?.length)) score += 15;
  if (p.seoTitle) score += 8;
  if (p.metaDescription) score += 8;
  if (p.contentGenerated) score += 10;
  if (p.sku) score += 4;
  return score;
}

function deriveVariantSuffix(p) {
  const specs = Array.isArray(p.specifications) ? p.specifications : [];
  const preferred = specs.find(
    s => s && s.key && /size|dimension|width|length|thickness|capacity|model|variant|color|colour|grade/i.test(s.key) && s.value
  );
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

async function signInAdmin() {
  const email = process.env.SYNC_ADMIN_EMAIL;
  const password = process.env.SYNC_ADMIN_PASSWORD;
  if (!email || !password || !API_KEY) return '';
  const res = await requestJson(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(API_KEY)}`,
    'POST',
    { email, password, returnSecureToken: true }
  );
  return res.status === 200 ? res.data?.idToken || '' : '';
}

(async () => {
  console.log(`🔍 Auditing products in Firestore project "${PROJECT_ID}"...`);
  const products = await fetchAll('products', 300);
  console.log(`📦 Loaded ${products.length} products.`);

  const groups = new Map();
  const usedSlugs = new Set();
  for (const p of products) {
    if (!p.id || !p.name) continue;
    const s = (p.slug && String(p.slug).trim()) ? slug(p.slug) : (slug(p.name) || p.id);
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(p);
  }
  for (const [s, list] of groups.entries()) {
    if (list.length === 1) usedSlugs.add(s);
  }

  const changes = [];
  for (const [baseSlug, list] of groups.entries()) {
    if (list.length <= 1) continue;
    const sorted = [...list].sort((a, b) => {
      const diff = scoreProductCompleteness(b) - scoreProductCompleteness(a);
      return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
    });
    const winner = sorted[0];
    usedSlugs.add(baseSlug);

    for (let i = 1; i < sorted.length; i++) {
      const item = sorted[i];
      const suffix = deriveVariantSuffix(item);
      const trimmedBase = baseSlug.length > 52 ? baseSlug.slice(0, 52).replace(/-[^-]*$/, '') : baseSlug;
      let candidate = `${trimmedBase || baseSlug}-${suffix}`;
      let counter = 2;
      while (usedSlugs.has(candidate)) {
        candidate = `${trimmedBase || baseSlug}-${suffix}-${counter++}`;
      }
      usedSlugs.add(candidate);
      changes.push({
        id: item.id,
        name: item.name,
        winnerId: winner.id,
        winnerName: winner.name,
        oldSlug: baseSlug,
        newSlug: candidate,
      });
    }
  }

  console.log(`\nDuplicate slug changes identified: ${changes.length}`);
  console.log(JSON.stringify(changes, null, 2));

  if (!APPLY || changes.length === 0) {
    if (!APPLY && changes.length > 0) {
      console.log('\nDry run complete. Re-run with `--apply` (with SYNC_ADMIN_EMAIL & SYNC_ADMIN_PASSWORD in env) to write changes.');
    }
    return;
  }

  const token = await signInAdmin();
  if (!token) {
    throw new Error('Cannot apply changes without SYNC_ADMIN_EMAIL & SYNC_ADMIN_PASSWORD for Firebase Auth.');
  }

  const authHeaders = { Authorization: `Bearer ${token}` };
  for (const ch of changes) {
    const patchUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/products/${encodeURIComponent(ch.id)}?updateMask.fieldPaths=slug&updateMask.fieldPaths=canonicalUrl&key=${encodeURIComponent(API_KEY)}`;
    const patchRes = await requestJson(patchUrl, 'PATCH', {
      fields: {
        slug: { stringValue: ch.newSlug },
        canonicalUrl: { stringValue: `${BASE_URL}/product/${ch.newSlug}/` },
      },
    }, authHeaders);
    if (patchRes.status !== 200) {
      console.error(`Failed updating product ${ch.id}:`, patchRes.status, patchRes.raw);
      continue;
    }

    const redirUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/redirects?key=${encodeURIComponent(API_KEY)}`;
    await requestJson(redirUrl, 'POST', {
      fields: {
        oldUrl: { stringValue: `/product/${ch.id}/` },
        newUrl: { stringValue: `/product/${ch.newSlug}/` },
        type: { stringValue: '301' },
        active: { booleanValue: true },
      },
    }, authHeaders);
    console.log(`✅ Updated ${ch.id}: /product/${ch.oldSlug}/ -> /product/${ch.newSlug}/`);
  }
})().catch((err) => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
