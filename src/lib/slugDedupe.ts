import type { Product } from '../context/StoreContext';
import { generateSlug } from './blogService';
import { resolveProductSchemaPrice } from './schemaGenerator';

export interface DuplicateSlugChange {
  id: string;
  name: string;
  winnerId: string;
  winnerName: string;
  oldSlug: string;
  newSlug: string;
}

export function scoreProductCompleteness(p: Partial<Product>): number {
  let score = 0;
  if (p.description && String(p.description).trim().length > 20) score += 20;
  if (Array.isArray(p.specifications)) score += p.specifications.length * 5;
  if (Array.isArray(p.features)) score += p.features.length * 2;
  if (p.image) score += 10;
  if (Array.isArray(p.images)) score += p.images.length * 3;
  if (resolveProductSchemaPrice(p as any) > 0) score += 15;
  if (p.seoTitle) score += 8;
  if (p.metaDescription) score += 8;
  if (p.contentGenerated) score += 10;
  if ((p as any).sku) score += 4;
  return score;
}

function deriveVariantSuffix(p: Partial<Product>): string {
  const specs = Array.isArray(p.specifications) ? p.specifications : [];
  const preferred = specs.find(
    s => s && s.key && /size|dimension|width|length|thickness|capacity|model|variant|color|colour|grade/i.test(s.key) && s.value
  );
  const picked = preferred || specs.find(s => s && s.value);
  if (picked) {
    const token = generateSlug(String(picked.value)).slice(0, 28);
    if (token) return token;
  }
  if ((p as any).sku) {
    const token = generateSlug(String((p as any).sku)).slice(0, 20);
    if (token) return token;
  }
  return generateSlug(String(p.id || '')).slice(0, 8) || 'v2';
}

/**
 * Finds all products sharing the same slug, keeps the most complete product
 * on the original slug, and assigns deterministic unique variant slugs to others.
 */
export function computeDuplicateSlugPlan(products: Product[]): DuplicateSlugChange[] {
  const groups = new Map<string, Product[]>();
  const usedSlugs = new Set<string>();
  const changes: DuplicateSlugChange[] = [];

  for (const p of products) {
    if (!p.id || !p.name) continue;
    const baseSlug = (p.slug && String(p.slug).trim()) ? generateSlug(p.slug) : (generateSlug(p.name) || p.id);
    if (!groups.has(baseSlug)) groups.set(baseSlug, []);
    groups.get(baseSlug)!.push(p);
  }

  for (const [baseSlug, list] of groups.entries()) {
    if (list.length === 1) usedSlugs.add(baseSlug);
  }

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

  return changes;
}
