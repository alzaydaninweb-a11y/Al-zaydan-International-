import { generateSlug } from './blogService';
import { BASE_URL, ORG_NAME, normalizeCanonicalUrl } from './seoUrl';

export interface SchemaProduct {
  id: string;
  slug?: string;
  name: string;
  description?: string;
  image?: string;
  images?: string[];
  brand?: string;
  category?: string;
  price?: number;
  priceMin?: number;
  priceMax?: number;
  priceType?: string;
  priceTable?: {
    columns: string[];
    rows: Array<{ price?: number; isCardDisplayPrice?: boolean }>;
  };
  priceTiers?: Array<{ price: number; isCardDisplayPrice?: boolean }>;
  inStock?: boolean;
  rating?: number;
  reviews?: number;
  sku?: string;
  faqs?: { question: string; answer: string }[];
  [key: string]: any;
}

/** Resolves a positive numeric price from fixed, range, table, or tiered pricing. */
export function resolveProductSchemaPrice(product: SchemaProduct): number {
  if (product.priceType === 'hidden') return 0;
  if (product.price != null && Number(product.price) > 0) return Number(product.price);
  if (product.priceMin != null && Number(product.priceMin) > 0) return Number(product.priceMin);
  if (product.priceTable?.rows?.length) {
    const displayRow = product.priceTable.rows.find(r => r.isCardDisplayPrice && Number(r.price) > 0);
    if (displayRow?.price) return Number(displayRow.price);
    const positivePrices = product.priceTable.rows.map(r => Number(r.price)).filter(v => v > 0);
    if (positivePrices.length) return Math.min(...positivePrices);
  }
  if (product.priceTiers?.length) {
    const displayTier = product.priceTiers.find(t => t.isCardDisplayPrice && Number(t.price) > 0);
    if (displayTier?.price) return Number(displayTier.price);
    const positivePrices = product.priceTiers.map(t => Number(t.price)).filter(v => v > 0);
    if (positivePrices.length) return Math.min(...positivePrices);
  }
  return 0;
}

export const generateOrganizationSchema = (sameAsUrls?: string[]) => ({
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
      telephone: '+971-55-155-1329',
      email: 'info@alzaydanintl.com',
      availableLanguage: ['English', 'Arabic'],
    },
  ],
  sameAs: sameAsUrls && sameAsUrls.length > 0
    ? sameAsUrls
    : ['https://www.linkedin.com/company/alzaydan-international'],
});

export const generateBreadcrumbSchema = (items: { name: string; url: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((item, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: item.name,
    item: normalizeCanonicalUrl(item.url),
  })),
});

/**
 * Generates Product schema with required Offer (price, AED, availability, url, seller).
 * Returns null if no valid numeric price exists ("No Product schema without offers").
 */
export const generateProductSchema = (product: SchemaProduct, url: string) => {
  const resolvedPrice = resolveProductSchemaPrice(product);
  if (resolvedPrice <= 0) {
    return null;
  }

  const productUrl = normalizeCanonicalUrl(url);
  const images = (product.images && product.images.length > 0)
    ? product.images
    : product.image
      ? [product.image]
      : [`${BASE_URL}/images/og-banner.jpg`];

  const schema: any = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description || `${product.name} — available at ${ORG_NAME}`,
    url: productUrl,
    image: images,
    sku: product.sku || product.id,
    brand: {
      '@type': 'Brand',
      name: product.brand || 'Al Zaydan',
    },
    offers: {
      '@type': 'Offer',
      url: productUrl,
      price: resolvedPrice.toFixed(2),
      priceCurrency: 'AED',
      availability: product.inStock !== false ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      seller: {
        '@type': 'Organization',
        name: ORG_NAME,
      },
    },
  };

  if (product.category) {
    schema.category = product.category;
  }

  if (product.rating && product.reviews && product.reviews > 0) {
    schema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: product.rating.toString(),
      reviewCount: product.reviews.toString(),
    };
  }

  return schema;
};

export const generateItemListSchema = (listName: string, products: SchemaProduct[], url: string) => ({
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  name: listName,
  url: normalizeCanonicalUrl(url),
  numberOfItems: products.length,
  itemListElement: products.map((product, index) => {
    const pSlug = product.slug || generateSlug(product.name) || product.id;
    return {
      '@type': 'ListItem',
      position: index + 1,
      name: product.name,
      url: normalizeCanonicalUrl(`/product/${pSlug}/`),
    };
  }),
});

export const generateFaqSchema = (faqs: { question: string; answer: string }[]) => {
  if (!faqs || faqs.length === 0) return null;

  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(faq => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };
};
