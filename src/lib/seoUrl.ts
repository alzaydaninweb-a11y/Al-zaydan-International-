import seoCatalogConfig from '../data/seoCatalogConfig.json';

export const BASE_URL = seoCatalogConfig.baseUrl;
export const ORG_NAME = seoCatalogConfig.orgName;

/**
 * Normalizes any site path or URL to the canonical non-www HTTPS trailing-slash format.
 * Preserves query strings and hash fragments while ensuring the pathname ends with `/`.
 * Static asset/file extensions (like .xml, .txt, .png, .jpg) keep no trailing slash.
 */
export function normalizeCanonicalUrl(input: string): string {
  if (!input) return `${BASE_URL}/`;

  let raw = input.trim();
  // Strip protocol + www/non-www host if present
  raw = raw.replace(/^https?:\/\/(www\.)?alzaydaninternational\.com/i, '');

  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }

  const hashIdx = raw.indexOf('#');
  const hash = hashIdx >= 0 ? raw.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;

  const qIdx = withoutHash.indexOf('?');
  const query = qIdx >= 0 ? withoutHash.slice(qIdx) : '';
  let pathname = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;

  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  const isFile = /\.[a-z0-9]{2,5}$/i.test(pathname);
  if (!isFile && !pathname.endsWith('/')) {
    pathname = `${pathname}/`;
  }

  return `${BASE_URL}${pathname}${query}${hash}`;
}

/** Formats an internal router path with a trailing slash (preserving ?query and #hash). */
export function trailingPath(path: string): string {
  if (!path) return '/';
  const normalized = normalizeCanonicalUrl(path);
  return normalized.startsWith(BASE_URL) ? normalized.slice(BASE_URL.length) || '/' : path;
}
