import { PoiType } from '@prisma/client';

import { CATEGORY_SUBTYPE_MAP, CATEGORY_TYPE_MAP } from './poi.constants';

/**
 * Maps Geoapify categories to our normalized PoiType.
 * Returns the most specific matching type based on category hierarchy.
 */
export function mapCategoriesToPoiType(categories: string[]): PoiType {
  // Sort categories by specificity (longer = more specific)
  const sortedCategories = [...categories].sort((a, b) => b.length - a.length);

  // Try to find most specific match first
  for (const category of sortedCategories) {
    if (CATEGORY_TYPE_MAP[category]) {
      return CATEGORY_TYPE_MAP[category];
    }
  }

  // Try partial matches for hierarchical categories
  for (const category of sortedCategories) {
    for (const [key, type] of Object.entries(CATEGORY_TYPE_MAP)) {
      if (category.startsWith(key) || key.startsWith(category)) {
        return type;
      }
    }
  }

  return PoiType.OTHER;
}

/**
 * Extracts subtype from categories if available.
 * Returns the most specific subtype found.
 */
export function extractSubtype(categories: string[]): string | null {
  const sortedCategories = [...categories].sort((a, b) => b.length - a.length);

  for (const category of sortedCategories) {
    if (CATEGORY_SUBTYPE_MAP[category]) {
      return CATEGORY_SUBTYPE_MAP[category];
    }
  }

  // Extract last segment if it's specific enough
  for (const category of sortedCategories) {
    const parts = category.split('.');
    if (parts.length >= 3) {
      const lastPart = parts[parts.length - 1];
      // Convert snake_case to readable format
      return lastPart.replace(/_/g, ' ');
    }
  }

  return null;
}

/**
 * Checks if categories contain any attractions we care about.
 */
export function isRelevantAttraction(categories: string[]): boolean {
  const relevantPrefixes = [
    'entertainment.museum',
    'entertainment.culture',
    'entertainment.cinema',
    'entertainment.zoo',
    'entertainment.aquarium',
    'tourism.sights',
    'tourism.attraction',
    'heritage',
    'building.historic',
    'national_park',
    'leisure.park',
  ];

  return categories.some((cat) => relevantPrefixes.some((prefix) => cat.startsWith(prefix)));
}

/**
 * Filters out irrelevant categories that shouldn't be stored.
 */
export function filterRelevantCategories(categories: string[]): string[] {
  const irrelevantPatterns = [
    'accommodation',
    'commercial',
    'catering',
    'service',
    'office',
    'parking',
    'healthcare',
    'education',
    'amenity',
    'rental',
  ];

  return categories.filter(
    (cat) => !irrelevantPatterns.some((pattern) => cat.toLowerCase().includes(pattern)),
  );
}
