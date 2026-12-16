/**
 * netlify/functions/trigger-rebuild.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Triggers a Netlify Build Hook when admin saves products, categories,
 * redirects, or SEO fields — debounced to at most once every 10 minutes.
 *
 * Configure `NETLIFY_BUILD_HOOK_URL` in Netlify Site Configuration -> Env Vars.
 */

const DEBOUNCE_MS = 10 * 60 * 1000; // 10 minutes
let memoryLastTriggeredMs = 0;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

async function verifyAdminToken(authHeader, apiKey) {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !apiKey) return { valid: false, idToken: '' };
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return { valid: false, idToken: '' };
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!res.ok) return { valid: false, idToken: '' };
    const data = await res.json();
    const user = data?.users?.[0];
    return { valid: Boolean(user?.email), idToken, email: user?.email || '' };
  } catch {
    return { valid: false, idToken: '' };
  }
}

async function getFirestoreLastTrigger(projectId, apiKey) {
  try {
    const qs = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/settings/build_hook${qs}`;
    const res = await fetch(url);
    if (!res.ok) return 0;
    const doc = await res.json();
    const msStr = doc?.fields?.lastTriggeredMs?.integerValue || doc?.fields?.lastTriggeredMs?.doubleValue;
    return msStr ? Number(msStr) : 0;
  } catch {
    return 0;
  }
}

async function saveFirestoreLastTrigger(projectId, apiKey, idToken, nowMs, reason) {
  try {
    const qs = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/settings/build_hook${qs}`;
    const headers = { 'Content-Type': 'application/json' };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        fields: {
          lastTriggeredMs: { integerValue: String(nowMs) },
          lastTriggeredAt: { stringValue: new Date(nowMs).toISOString() },
          lastReason: { stringValue: String(reason || 'admin_update') },
        },
      }),
    });
  } catch {
    // Non-fatal: in-memory debounce still protects this warm container
  }
}

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: corsHeaders, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  const hookUrl = process.env.NETLIFY_BUILD_HOOK_URL;
  if (!hookUrl) {
    return {
      statusCode: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: false,
        configured: false,
        triggered: false,
        message: 'NETLIFY_BUILD_HOOK_URL is not configured in Netlify environment variables.',
      }),
    };
  }

  const apiKey = process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY || '';
  const projectId = process.env.VITE_FIREBASE_PROJECT_ID || 'al-zaydan-international';
  const authHeader = event.headers.authorization || event.headers.Authorization || '';
  const verified = await verifyAdminToken(authHeader, apiKey);

  if (!verified.valid) {
    return {
      statusCode: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'Unauthorized: Valid Firebase Admin ID token required.' }),
    };
  }

  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch {}
  const reason = body.reason || 'admin_update';
  const force = Boolean(body.force);

  const nowMs = Date.now();
  const remoteLastMs = await getFirestoreLastTrigger(projectId, apiKey);
  const lastMs = Math.max(memoryLastTriggeredMs, remoteLastMs);
  const elapsed = nowMs - lastMs;

  if (!force && lastMs > 0 && elapsed < DEBOUNCE_MS) {
    const retryAfterSeconds = Math.ceil((DEBOUNCE_MS - elapsed) / 1000);
    return {
      statusCode: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        triggered: false,
        reason: 'debounced',
        retryAfterSeconds,
        lastTriggeredAt: new Date(lastMs).toISOString(),
      }),
    };
  }

  try {
    const hookRes = await fetch(hookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trigger_title: `Admin SEO/Catalog update (${reason})` }),
    });

    if (!hookRes.ok) {
      return {
        statusCode: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: false, triggered: false, status: hookRes.status }),
      };
    }

    memoryLastTriggeredMs = nowMs;
    await saveFirestoreLastTrigger(projectId, apiKey, verified.idToken, nowMs, reason);

    return {
      statusCode: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        triggered: true,
        reason,
        triggeredAt: new Date(nowMs).toISOString(),
      }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Rebuild trigger failed' }),
    };
  }
};
