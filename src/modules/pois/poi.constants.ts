import { PoiType } from '@prisma/client';

import type { CityConfig } from './poi.types';

export const POI_SOURCE = 'geoapify';

// Geoapify rate limit: 5 requests per second on free plan
export const GEOAPIFY_RATE_LIMIT_DELAY_MS = 250;
export const GEOAPIFY_MAX_LIMIT = 500;
export const GEOAPIFY_DEFAULT_LIMIT = 100;

// Deduplication threshold in meters
export const DEDUPE_DISTANCE_THRESHOLD_METERS = 75;

// Earth radius in meters for haversine calculation
export const EARTH_RADIUS_METERS = 6371000;

// Geoapify categories for attractions
export const GEOAPIFY_ATTRACTION_CATEGORIES = [
  'entertainment.museum',
  'entertainment.culture',
  'entertainment.culture.theatre',
  'entertainment.culture.arts_centre',
  'entertainment.culture.gallery',
  'entertainment.cinema',
  'entertainment.zoo',
  'entertainment.aquarium',
  'tourism.sights',
  'tourism.sights.memorial',
  'tourism.sights.monument',
  'tourism.sights.tower',
  'tourism.sights.ruines',
  'tourism.attraction',
  'heritage',
  'heritage.unesco',
  'building.historic',
  'national_park',
  'leisure.park',
  'natural.water.hot_spring',
] as const;

// Geoapify categories for public services
export const GEOAPIFY_PUBLIC_SERVICE_CATEGORIES = [
  'education.library',
  'healthcare.hospital',
  'service.police',
  'office.government',
  'office.government.public_service',
] as const;

// City configurations for Saskatchewan
export const SASKATCHEWAN_CITIES: CityConfig[] = [
  {
    name: 'Saskatoon',
    province: 'Saskatchewan',
    country: 'Canada',
    // Bounding box for Saskatoon (slightly expanded for coverage)
    bbox: {
      minLon: -106.8000,
      minLat: 52.0500,
      maxLon: -106.5000,
      maxLat: 52.2300,
    },
  },
  {
    name: 'Regina',
    province: 'Saskatchewan',
    country: 'Canada',
    // Bounding box for Regina (slightly expanded for coverage)
    bbox: {
      minLon: -104.7000,
      minLat: 50.3800,
      maxLon: -104.5000,
      maxLat: 50.5200,
    },
  },
];

// Mapping from Geoapify categories to our normalized PoiType
export const CATEGORY_TYPE_MAP: Record<string, PoiType> = {
  // Museums
  'entertainment.museum': PoiType.MUSEUM,
  'entertainment.museum.history': PoiType.MUSEUM,
  'entertainment.museum.art': PoiType.MUSEUM,
  'entertainment.museum.science': PoiType.MUSEUM,
  'entertainment.museum.military': PoiType.MUSEUM,
  'entertainment.museum.local_history': PoiType.MUSEUM,
  'entertainment.museum.transport': PoiType.MUSEUM,
  'entertainment.museum.technology': PoiType.MUSEUM,
  'entertainment.museum.natural_history': PoiType.MUSEUM,
  'entertainment.museum.open_air': PoiType.MUSEUM,
  'entertainment.museum.children': PoiType.MUSEUM,

  // Galleries
  'entertainment.culture.gallery': PoiType.GALLERY,
  'entertainment.culture.gallery.art': PoiType.GALLERY,

  // Theatres
  'entertainment.culture.theatre': PoiType.THEATRE,
  'entertainment.culture.theatre.musical': PoiType.THEATRE,
  'entertainment.culture.theatre.opera': PoiType.THEATRE,

  // Arts centres
  'entertainment.culture.arts_centre': PoiType.ARTS_CENTRE,
  'entertainment.culture': PoiType.ARTS_CENTRE,

  // Cinema
  'entertainment.cinema': PoiType.CINEMA,
  'entertainment.cinema.imax': PoiType.CINEMA,
  'entertainment.cinema.3d': PoiType.CINEMA,

  // Zoo & Aquarium
  'entertainment.zoo': PoiType.ZOO,
  'entertainment.aquarium': PoiType.AQUARIUM,

  // Monuments
  'tourism.sights.monument': PoiType.MONUMENT,

  // Memorials
  'tourism.sights.memorial': PoiType.MEMORIAL,

  // Viewpoints
  'tourism.sights.tower': PoiType.VIEWPOINT,
  'tourism.sights.viewpoint': PoiType.VIEWPOINT,

  // Heritage sites
  'heritage': PoiType.HERITAGE_SITE,
  'heritage.unesco': PoiType.HERITAGE_SITE,
  'heritage.heritage': PoiType.HERITAGE_SITE,
  'building.historic': PoiType.HERITAGE_SITE,
  'tourism.sights.ruines': PoiType.HERITAGE_SITE,

  // General attractions
  'tourism.sights': PoiType.ATTRACTION,
  'tourism.attraction': PoiType.ATTRACTION,
  'tourism.sights.place_of_worship': PoiType.ATTRACTION,
  'tourism.sights.windmill': PoiType.ATTRACTION,
  'tourism.sights.watermill': PoiType.ATTRACTION,

  // Parks (notable/landmark parks)
  'leisure.park': PoiType.PARK,
  'national_park': PoiType.PARK,
  'natural.water.hot_spring': PoiType.ATTRACTION,

  // Public art
  'entertainment.culture.artwork': PoiType.PUBLIC_ART,
  'artwork': PoiType.PUBLIC_ART,

  // Public Services
  // Libraries
  'education.library': PoiType.LIBRARY,

  // Hospitals
  'healthcare.hospital': PoiType.HOSPITAL,
  'building.healthcare': PoiType.HOSPITAL,

  // Police stations
  'service.police': PoiType.POLICE_STATION,

  // Government offices
  'office.government': PoiType.GOVERNMENT_OFFICE,
  'office.government.public_service': PoiType.GOVERNMENT_OFFICE,
  'office.government.tax': PoiType.GOVERNMENT_OFFICE,
  'office.government.employment_agency': PoiType.GOVERNMENT_OFFICE,
  'office.government.social_services': PoiType.GOVERNMENT_OFFICE,
};

// Subtype extraction map - maps specific categories to readable subtypes
export const CATEGORY_SUBTYPE_MAP: Record<string, string> = {
  'entertainment.museum.history': 'history museum',
  'entertainment.museum.art': 'art museum',
  'entertainment.museum.science': 'science museum',
  'entertainment.museum.military': 'military museum',
  'entertainment.museum.local_history': 'local history museum',
  'entertainment.museum.transport': 'transport museum',
  'entertainment.museum.technology': 'technology museum',
  'entertainment.museum.natural_history': 'natural history museum',
  'entertainment.museum.open_air': 'open-air museum',
  'entertainment.museum.children': "children's museum",
  'entertainment.culture.theatre.musical': 'musical theatre',
  'entertainment.culture.theatre.opera': 'opera house',
  'entertainment.culture.gallery.art': 'art gallery',
  'entertainment.cinema.imax': 'IMAX cinema',
  'entertainment.cinema.3d': '3D cinema',
  'heritage.unesco': 'UNESCO World Heritage Site',
  'tourism.sights.place_of_worship': 'place of worship',
  'tourism.sights.windmill': 'windmill',
  'tourism.sights.watermill': 'watermill',
  'national_park': 'national park',

  // Public Services subtypes
  'office.government.public_service': 'public service office',
  'office.government.tax': 'tax office',
  'office.government.employment_agency': 'employment agency',
  'office.government.social_services': 'social services',
};
