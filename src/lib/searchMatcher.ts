/**
 * Normalizes product text and search queries (collapses repeated spaces,
 * strips trademark symbols and separators) for partial multi-word matching.
 */
export function normalizeSearchText(input?: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[®™©]/g, '')
    .replace(/[-_/\\|.,:;()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesProductSearch(product: any, rawQuery: string): boolean {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (!normalizedQuery) return true;

  const tokens = normalizedQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return true;

  const specsText = Array.isArray(product?.specifications)
    ? product.specifications.map((s: any) => `${s?.key || ''} ${s?.value || ''}`).join(' ')
    : Array.isArray(product?.specs)
      ? product.specs.join(' ')
      : '';

  const haystack = normalizeSearchText([
    product?.name,
    product?.brand,
    product?.category,
    product?.slug,
    product?.sku,
    product?.description,
    specsText,
  ].join(' '));

  return tokens.every(token => haystack.includes(token));
}
