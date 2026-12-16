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

function truncateToLength(text: string, maxLength: number): string {
  if (!text) return '';
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength).replace(/\s+\S*$/, '') + '...';
}

export function generateProductSEO(product: Partial<Product>): GeneratedSEO {
  const name = product.name || 'Product';
  const brand = product.brand || 'Al Zaydan';
  const category = product.category || 'Industrial Supplies';
  const slug = product.slug || generateSlug(name) || 'product';

  const canonicalUrl = normalizeCanonicalUrl(`${BASE_URL}/product/${slug}/`);
  const primaryImage = product.image || (product.images && product.images[0]) || FALLBACK_IMAGE;

  let generatedTitle = `${name} Supplier UAE | ${brand}`;
  if (generatedTitle.length > 60) {
    generatedTitle = `${name} | Al Zaydan International`;
  }
  const title = product.seoTitle || generatedTitle;

  const generatedDesc = `Buy premium ${name} from Al Zaydan International. UAE supplier for ${category} and safety solutions. Request a bulk quote today.`;
  const description = product.metaDescription || (product.description ? truncateToLength(product.description, 155) : generatedDesc);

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
  customDetails?: { seoTitle?: string; metaDescription?: string; noIndex?: boolean; noFollow?: boolean; }
): GeneratedSEO {
  const isSearch = categorySlug === 'search';
  const canonicalUrl = normalizeCanonicalUrl(
    isSearch ? `${BASE_URL}/search/` : `${BASE_URL}/category/${categorySlug}/`
  );

  const generatedTitle = `${categoryName} Supplier UAE | Bulk Procurement`;
  const title = customDetails?.seoTitle || generatedTitle;

  const generatedDesc = `Browse all ${categoryName} products from Al Zaydan International. Wholesale pricing and bulk supply across the UAE and GCC.`;
  const description = customDetails?.metaDescription || generatedDesc;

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
