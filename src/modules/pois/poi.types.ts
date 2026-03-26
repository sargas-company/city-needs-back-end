import { PoiType } from '@prisma/client';

export interface GeoapifyPlace {
  place_id: string;
  name?: string;
  categories?: string[];
  datasource?: {
    sourcename?: string;
    raw?: Record<string, unknown>;
  };
  lon: number;
  lat: number;
  formatted?: string;
  address_line1?: string;
  address_line2?: string;
  street?: string;
  housenumber?: string;
  postcode?: string;
  city?: string;
  county?: string;
  state?: string;
  country?: string;
  country_code?: string;
  district?: string;
  suburb?: string;
  website?: string;
  phone?: string;
  description?: string;
}

export interface GeoapifyPlacesResponse {
  type: string;
  features: Array<{
    type: string;
    properties: GeoapifyPlace;
    geometry: {
      type: string;
      coordinates: [number, number];
    };
  }>;
}

export interface CityConfig {
  name: string;
  province: string;
  country: string;
  placeId?: string;
  bbox: {
    minLon: number;
    minLat: number;
    maxLon: number;
    maxLat: number;
  };
}

export interface ImportStats {
  city: string;
  category: string;
  fetched: number;
  created: number;
  updated: number;
  merged: number;
  errors: number;
}

export interface ImportSummary {
  totalFetched: number;
  totalCreated: number;
  totalUpdated: number;
  totalMerged: number;
  totalErrors: number;
  byCity: Record<string, ImportStats[]>;
  duration: number;
}

export interface DedupeCandidate {
  id: string;
  normalizedName: string;
  latitude: number;
  longitude: number;
  type: PoiType;
  categoriesRaw: string[];
}

export interface PoiCreateInput {
  source: string;
  sourceId: string;
  city: string;
  province: string;
  country: string;
  name: string;
  normalizedName: string;
  latitude: number;
  longitude: number;
  type: PoiType;
  subtype: string | null;
  description: string | null;
  address: string | null;
  postalCode: string | null;
  district: string | null;
  website: string | null;
  phone: string | null;
  categoriesRaw: string[];
  raw: Record<string, unknown> | null;
  dedupeKey: string;
  importBatchId: string | null;
}
