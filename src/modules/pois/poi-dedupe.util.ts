import { PoiType } from '@prisma/client';

import { DEDUPE_DISTANCE_THRESHOLD_METERS, EARTH_RADIUS_METERS } from './poi.constants';
import type { DedupeCandidate } from './poi.types';

/**
 * Normalizes a name for comparison:
 * - lowercase
 * - removes extra whitespace
 * - removes common punctuation
 * - removes common suffixes/prefixes
 */
export function normalizeName(name: string): string {
  let normalized = name.toLowerCase().trim();

  // Remove extra whitespace
  normalized = normalized.replace(/\s+/g, ' ');

  // Remove common punctuation but keep essential chars
  normalized = normalized.replace(/['".,;:!?()[\]{}]/g, '');

  // Remove common suffixes (with word boundary)
  const suffixes = [
    ' museum',
    ' gallery',
    ' centre',
    ' center',
    ' park',
    ' theatre',
    ' theater',
    ' inc',
    ' ltd',
    ' llc',
    ' co',
  ];
  for (const suffix of suffixes) {
    if (normalized.endsWith(suffix)) {
      normalized = normalized.slice(0, -suffix.length);
    }
  }

  // Remove common prefixes
  const prefixes = ['the ', 'a '];
  for (const prefix of prefixes) {
    if (normalized.startsWith(prefix)) {
      normalized = normalized.slice(prefix.length);
    }
  }

  return normalized.trim();
}

/**
 * Calculates haversine distance between two points in meters.
 */
export function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_METERS * c;
}

/**
 * Generates a dedupe key from normalized name, type, and approximate location.
 * This key is used for quick initial matching.
 */
export function generateDedupeKey(
  normalizedName: string,
  type: PoiType,
  lat: number,
  lon: number,
): string {
  // Round coordinates to ~1km precision for initial grouping
  const latRounded = Math.round(lat * 100) / 100;
  const lonRounded = Math.round(lon * 100) / 100;

  return `${normalizedName}:${type}:${latRounded}:${lonRounded}`;
}

/**
 * Checks if two names are similar enough for deduplication.
 * Uses normalized comparison and Levenshtein distance for fuzzy matching.
 */
export function areNamesSimilar(name1: string, name2: string): boolean {
  const norm1 = normalizeName(name1);
  const norm2 = normalizeName(name2);

  // Exact match after normalization
  if (norm1 === norm2) {
    return true;
  }

  // One contains the other
  if (norm1.includes(norm2) || norm2.includes(norm1)) {
    return true;
  }

  // Short names must be exact
  if (norm1.length < 5 || norm2.length < 5) {
    return false;
  }

  // Levenshtein distance for similar names
  const distance = levenshteinDistance(norm1, norm2);
  const maxLen = Math.max(norm1.length, norm2.length);
  const similarity = 1 - distance / maxLen;

  // Require 85% similarity for longer names
  return similarity >= 0.85;
}

/**
 * Calculates Levenshtein edit distance between two strings.
 */
function levenshteinDistance(str1: string, str2: string): number {
  const m = str1.length;
  const n = str2.length;

  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array.from({ length: n + 1 }, () => 0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = str1[i - 1] === str2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }

  return dp[m][n];
}

/**
 * Finds a potential duplicate from existing POIs.
 * Returns the matching POI if found, null otherwise.
 */
export function findDuplicateCandidate(
  normalizedName: string,
  type: PoiType,
  lat: number,
  lon: number,
  candidates: DedupeCandidate[],
): DedupeCandidate | null {
  for (const candidate of candidates) {
    // Must be same type
    if (candidate.type !== type) {
      continue;
    }

    // Check spatial proximity
    const distance = haversineDistance(lat, lon, candidate.latitude, candidate.longitude);
    if (distance > DEDUPE_DISTANCE_THRESHOLD_METERS) {
      continue;
    }

    // Check name similarity
    if (areNamesSimilar(normalizedName, candidate.normalizedName)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Merges categories arrays without duplicates.
 */
export function mergeCategories(existing: string[], incoming: string[]): string[] {
  const merged = new Set([...existing, ...incoming]);
  return Array.from(merged).sort();
}
