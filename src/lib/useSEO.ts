import { useEffect } from 'react';
import { BASE_URL, normalizeCanonicalUrl } from './seoUrl';

interface SEOProps {
  title: string;
  description: string;
  canonical?: string;
  ogImage?: string;
  ogType?: 'website' | 'article';
  schema?: object | object[];
  noIndex?: boolean;
  noFollow?: boolean;
  skip?: boolean;
  ogTitle?: string;
  ogDescription?: string;
  twitterTitle?: string;
  twitterDescription?: string;
  twitterImage?: string;
}

const NOINDEX_PATH_PREFIXES = ['/search', '/cart', '/admin', '/dm', '/checkout', '/order-success', '/login'];

function shouldForceNoIndex(): boolean {
  if (typeof window === 'undefined') return false;
  const { pathname, search } = window.location;
  const lowerPath = pathname.toLowerCase();

  if (NOINDEX_PATH_PREFIXES.some(p => lowerPath === p || lowerPath.startsWith(`${p}/`))) {
    return true;
  }

  const params = new URLSearchParams(search);
  if ((lowerPath === '/contact' || lowerPath.startsWith('/contact/')) && params.has('inquiry')) {
    return true;
  }

  // Only query-string filter/sort params trigger noindex; clean /category/:slug/ and /product/:slug/ stay indexable
  if (
    params.has('filter') ||
    params.has('sort') ||
    params.has('q') ||
    params.has('brand') ||
    params.has('category') ||
    params.has('page')
  ) {
    return true;
  }
  return false;
}

/**
 * useSEO — sets page-level <title>, <meta description>, <link rel="canonical">
 * og:* Open Graph, twitter:* Card, robots, and injects/removes JSON-LD structured data.
 */
export function useSEO({
  title,
  description,
  canonical,
  ogImage,
  ogType = 'website',
  schema,
  noIndex,
  noFollow,
  skip,
  ogTitle,
  ogDescription,
  twitterTitle,
  twitterDescription,
  twitterImage,
}: SEOProps) {
  useEffect(() => {
    if (skip) return;

    const resolvedImage = (ogImage || `${BASE_URL}/images/og-banner.jpg`)
      .replace(/^https?:\/\/www\.alzaydaninternational\.com/i, BASE_URL);

    const safeInputCanonical = canonical && !/\/category\/\/$|\/product\/\/$/i.test(canonical.trim())
      ? canonical
      : `${BASE_URL}${window.location.pathname}`;

    const resolvedCanonical = normalizeCanonicalUrl(safeInputCanonical);

    // ── Title ──────────────────────────────────────────────────────────────
    document.title = title;

    // ── Meta description ───────────────────────────────────────────────────
    let metaDesc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!metaDesc) {
      metaDesc = document.createElement('meta');
      metaDesc.name = 'description';
      document.head.appendChild(metaDesc);
    }
    metaDesc.content = description;

    // ── Canonical ──────────────────────────────────────────────────────────
    let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.rel = 'canonical';
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.href = resolvedCanonical;

    // ── Robots Index/Follow Directives ─────────────────────────────────────
    let robotsEl = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robotsEl) {
      robotsEl = document.createElement('meta');
      robotsEl.name = 'robots';
      document.head.appendChild(robotsEl);
    }
    const effectiveNoIndex = Boolean(noIndex) || shouldForceNoIndex();
    const indexPart = effectiveNoIndex ? 'noindex' : 'index';
    const followPart = noFollow ? 'nofollow' : 'follow';
    robotsEl.content = `${indexPart}, ${followPart}`;

    // ── Remove any hreflang links (single en-AE site, no translated URLs) ───
    document.querySelectorAll('link[rel="alternate"][hreflang]').forEach(el => el.remove());

    // ── Open Graph ─────────────────────────────────────────────────────────
    const setMeta = (property: string, content: string) => {
      let el = document.querySelector<HTMLMetaElement>(`meta[property="${property}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute('property', property);
        document.head.appendChild(el);
      }
      el.content = content;
    };
    setMeta('og:title',       ogTitle || title);
    setMeta('og:description', ogDescription || description);
    setMeta('og:url',         resolvedCanonical);
    setMeta('og:type',        ogType);
    setMeta('og:site_name',   'Al Zaydan International');
    setMeta('og:image',       resolvedImage);
    setMeta('og:image:width',  '1200');
    setMeta('og:image:height', '630');
    setMeta('og:locale',      'en_AE');

    // ── Twitter / X Card ───────────────────────────────────────────────────
    const setName = (name: string, content: string) => {
      let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.name = name;
        document.head.appendChild(el);
      }
      el.content = content;
    };
    setName('twitter:card',        'summary_large_image');
    setName('twitter:site',        '@alzaydanintl');
    setName('twitter:url',         resolvedCanonical);
    setName('twitter:title',       twitterTitle || title);
    setName('twitter:description', twitterDescription || description);
    setName('twitter:image',       (twitterImage || resolvedImage).replace(/^https?:\/\/www\.alzaydaninternational\.com/i, BASE_URL));

    // ── JSON-LD Structured Data ─────────────────────────────────────────────
    const SCHEMA_ID = 'static-jsonld';
    document.getElementById('page-jsonld')?.remove();
    let scriptEl = document.getElementById(SCHEMA_ID) as HTMLScriptElement | null;
    if (schema) {
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.id = SCHEMA_ID;
        scriptEl.type = 'application/ld+json';
        document.head.appendChild(scriptEl);
      }
      scriptEl.textContent = JSON.stringify(schema);
    } else if (scriptEl) {
      scriptEl.remove();
    }

    return () => {
      // Keep static-jsonld intact until next page updates it
    };
  }, [
    title,
    description,
    canonical,
    ogImage,
    ogType,
    schema,
    noIndex,
    noFollow,
    ogTitle,
    ogDescription,
    twitterTitle,
    twitterDescription,
    twitterImage,
  ]);
}
