import { Product } from '../context/StoreContext';
import { generateSlug } from './blogService';
import { BASE_URL, normalizeCanonicalUrl } from './seoUrl';

export interface GeneratedSEO {
  title: string;
  description: string;
  canonical: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  twitterTitle: string;
  twitterDescription: string;
  twitterImage: string;
  focusKeyword: string;
  noIndex: boolean;
  noFollow: boolean;
}

const FALLBACK_IMAGE = `${BASE_URL}/images/og-banner.jpg`;

/**
 * Cleanly trims a string to maxLength on a word boundary WITHOUT appending "...".
 */
export function trimAtWordBoundary(text: string, maxLength: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength + 1);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxLength * 0.4)) {
    return slice.slice(0, lastSpace).replace(/[,:;.\-–—]+$/, '').trim();
  }
  return clean.slice(0, maxLength).trim();
}

/**
 * Builds clean image alt text without "| Al Zaydan":
 * - Primary image (index === 0): "{Product Name}" + first spec if available
 * - Additional images (index > 0): "{Product Name} – view {index + 1}"
 */
export function buildProductImageAlt(
  product: { name?: string; specifications?: Array<{ key?: string; value?: string }>; specs?: string[] },
  index = 0,
  customAlt?: string
): string {
  const cleanedCustom = (customAlt || '').replace(/\s*\|\s*Al Zaydan.*$/i, '').trim();
  if (cleanedCustom) return cleanedCustom;

  const baseName = (product?.name || 'Product').replace(/\s*\|\s*Al Zaydan.*$/i, '').trim();
  if (index > 0) {
    return `${baseName} – view ${index + 1}`;
  }

  let firstSpec = '';
  if (Array.isArray(product?.specifications) && product.specifications.length > 0) {
    const spec = product.specifications.find(s => s && s.value && String(s.value).trim());
    if (spec) {
      firstSpec = String(spec.value).replace(/\s+/g, ' ').trim();
    }
  } else if (Array.isArray(product?.specs) && product.specs.length > 0) {
    firstSpec = String(product.specs[0] || '').trim();
  }

  if (firstSpec && !baseName.toLowerCase().includes(firstSpec.toLowerCase())) {
    return `${baseName} (${firstSpec})`;
  }
  return baseName;
}

/**
 * Builds product meta description (max 155 chars, never cut off mid-word with "...").
 */
export function buildProductMetaDescription(product: { name?: string; metaDescription?: string }): string {
  const existing = (product.metaDescription || '').replace(/\s+/g, ' ').trim();
  if (existing) {
    return existing.length <= 155 ? existing : trimAtWordBoundary(existing, 155);
  }

  const name = (product.name || 'Industrial Product').replace(/\s+/g, ' ').trim();
  const candidates = [
    `Buy ${name} in UAE from Al Zaydan International. Wholesale prices, bulk supply and fast delivery across the UAE. Request a quote today.`,
    `Buy ${name} in UAE from Al Zaydan International. Wholesale prices, bulk supply and fast delivery across the UAE.`,
    `Buy ${name} in UAE from Al Zaydan International. Wholesale prices and bulk supply across the UAE.`,
    `Buy ${name} in UAE from Al Zaydan International.`,
  ];

  for (const candidate of candidates) {
    if (candidate.length <= 155) return candidate;
  }

  const prefix = 'Buy ';
  const suffix = ' from Al Zaydan International UAE.';
  const maxNameLen = Math.max(12, 155 - prefix.length - suffix.length);
  return `${prefix}${trimAtWordBoundary(name, maxNameLen)}${suffix}`;
}

export function generateProductSEO(product: Partial<Product>): GeneratedSEO {
  const name = product.name || 'Product';
  const brand = product.brand || 'Al Zaydan';
  const slug = product.slug || generateSlug(name) || 'product';

  const canonicalUrl = normalizeCanonicalUrl(`${BASE_URL}/product/${slug}/`);
  const primaryImage = product.image || (product.images && product.images[0]) || FALLBACK_IMAGE;

  let generatedTitle = `${name} Supplier UAE | ${brand}`;
  if (generatedTitle.length > 60) {
    generatedTitle = `${name} | Al Zaydan International`;
  }
  const title = product.seoTitle || generatedTitle;

  const description = buildProductMetaDescription(product);

  const generatedKeyword = `${name} supplier uae`;
  const focusKeyword = product.focusKeyword || generatedKeyword;

  const ogTitle = product.ogTitle || title;
  const ogDescription = product.ogDescription || description;
  const ogImage = product.ogImage || primaryImage;

  const twitterTitle = product.twitterTitle || ogTitle;
  const twitterDescription = product.twitterDescription || ogDescription;
  const twitterImage = product.twitterImage || ogImage;

  return {
    title,
    description,
    canonical: product.canonicalUrl ? normalizeCanonicalUrl(product.canonicalUrl) : canonicalUrl,
    ogTitle,
    ogDescription,
    ogImage,
    twitterTitle,
    twitterDescription,
    twitterImage,
    focusKeyword,
    noIndex: product.noIndex || false,
    noFollow: product.noFollow || false,
  };
}

export function generateCategorySEO(
  categoryName: string,
  categorySlug: string,
  customDetails?: { seoTitle?: string; metaDescription?: string; noIndex?: boolean; noFollow?: boolean; page?: number; }
): GeneratedSEO {
  const isSearch = categorySlug === 'search';
  const page = customDetails?.page && customDetails.page > 1 ? customDetails.page : 1;
  const canonicalUrl = normalizeCanonicalUrl(
    isSearch
      ? `${BASE_URL}/search/`
      : page > 1
        ? `${BASE_URL}/category/${categorySlug}/page/${page}/`
        : `${BASE_URL}/category/${categorySlug}/`
  );

  const baseTitle = customDetails?.seoTitle || `${categoryName} Supplier UAE | Bulk Procurement`;
  const title = page > 1 ? `${categoryName} - Page ${page} | Al Zaydan International` : baseTitle;

  const generatedDesc = `Browse all ${categoryName} products from Al Zaydan International. Wholesale pricing and bulk supply across the UAE and GCC.`;
  const description = trimAtWordBoundary(customDetails?.metaDescription || generatedDesc, 155);

  return {
    title,
    description,
    canonical: canonicalUrl,
    ogTitle: title,
    ogDescription: description,
    ogImage: FALLBACK_IMAGE,
    twitterTitle: title,
    twitterDescription: description,
    twitterImage: FALLBACK_IMAGE,
    focusKeyword: `${categoryName} uae`,
    noIndex: customDetails?.noIndex || isSearch,
    noFollow: customDetails?.noFollow || false,
  };
}
