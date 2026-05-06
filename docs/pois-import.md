# POI (Points of Interest) Import

This document describes the ETL process for importing attractions data for Saskatchewan cities.

## Overview

The POI import system fetches attractions data from **Geoapify Places API** and stores it in our PostgreSQL database. It currently supports two cities:

- **Saskatoon, Saskatchewan**
- **Regina, Saskatchewan**

## Data Source

**Geoapify Places API** - https://www.geoapify.com/places-api/

The import uses the following categories:

### Attractions & Entertainment
- Museums (entertainment.museum)
- Galleries (entertainment.culture.gallery)
- Theatres (entertainment.culture.theatre)
- Arts Centres (entertainment.culture.arts_centre)
- Cinemas (entertainment.cinema)
- Zoos (entertainment.zoo)
- Aquariums (entertainment.aquarium)
- Tourist Sights (tourism.sights)
- Monuments (tourism.sights.monument)
- Memorials (tourism.sights.memorial)
- Heritage Sites (heritage, building.historic)
- Parks (leisure.park, national_park)

### Public Services
- Libraries (education.library)
- Hospitals (healthcare.hospital)
- Police Stations (service.police)
- Government Offices (office.government, office.government.public_service)

## Prerequisites

1. Ensure PostgreSQL is running
2. Set the `GEOAPIFY_API_KEY` environment variable

```bash
# Add to .env file
GEOAPIFY_API_KEY=your_api_key_here
```

## Running the Import

### Full Import (Both Cities)

```bash
# Generate Prisma client first (if not done)
npx prisma generate

# Run migrations
npx prisma migrate deploy

# Run the import
npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts
```

### Dry Run (Preview Only)

```bash
npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts --dry-run
```

### Single City Import

```bash
# Import only Saskatoon
npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts --city=Saskatoon

# Import only Regina
npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/import-saskatchewan-attractions.ts --city=Regina
```

## Deduplication

The import system handles deduplication at multiple levels:

### 1. Source ID Match
If a POI with the same `source` + `sourceId` already exists, the record is **updated** with new data.

### 2. Fuzzy Duplicate Detection
For new source IDs, the system checks for potential duplicates based on:
- Same city
- Same normalized POI type
- Similar name (normalized comparison with 85% Levenshtein similarity threshold)
- Geographic proximity within 75 meters

When a duplicate is detected, the existing record is **enriched** with any new data (description, website, phone, etc.) and categories are merged.

### 3. Name Normalization
Names are normalized by:
- Converting to lowercase
- Removing extra whitespace
- Removing punctuation
- Removing common suffixes (museum, gallery, centre, park, etc.)
- Removing common prefixes (the, a)

## Database Schema

The POI data is stored in the `pois` table with the following key fields:

| Field | Type | Description |
|-------|------|-------------|
| id | UUID | Primary key |
| source | String | Data source identifier (e.g., "geoapify") |
| sourceId | String | External ID from source |
| city | String | City name |
| province | String | Province/state |
| country | String | Country (default: "Canada") |
| name | String | POI name |
| normalizedName | String | Normalized name for deduplication |
| latitude | Float | Latitude coordinate |
| longitude | Float | Longitude coordinate |
| type | Enum | Normalized POI type |
| subtype | String? | More specific type if available |
| description | String? | Description text |
| address | String? | Formatted address |
| website | String? | Website URL |
| phone | String? | Phone number |
| categoriesRaw | String[] | Original categories from source |
| raw | JSON? | Full raw payload from source |
| dedupeKey | String | Computed deduplication key |
| isActive | Boolean | Whether POI is active |
| createdAt | DateTime | Creation timestamp |
| updatedAt | DateTime | Last update timestamp |

### POI Types

The system normalizes external categories to these internal types:

#### Culture & Entertainment
- `MUSEUM` - Museums of all kinds
- `GALLERY` - Art galleries
- `MONUMENT` - Monuments
- `MEMORIAL` - Memorials
- `THEATRE` - Theatres, opera houses
- `CINEMA` - Movie theaters
- `ARTS_CENTRE` - Cultural/arts centers
- `HERITAGE_SITE` - Historic buildings, UNESCO sites
- `PUBLIC_ART` - Artwork, sculptures
- `VIEWPOINT` - Observation points, towers
- `ATTRACTION` - General tourist attractions
- `PARK` - Notable parks
- `ZOO` - Zoos
- `AQUARIUM` - Aquariums

#### Public Services
- `LIBRARY` - Public libraries
- `HOSPITAL` - Hospitals and medical centers
- `POLICE_STATION` - Police stations and RCMP offices
- `GOVERNMENT_OFFICE` - Government offices (Service Canada, etc.)

#### Other
- `OTHER` - Uncategorized

## Read API

The imported data is available through the following endpoints:

### List POIs

```
GET /pois
```

Query Parameters:
- `city` - Filter by city name (case-insensitive)
- `type` - Filter by POI type (e.g., MUSEUM, GALLERY)
- `search` - Search by name or description
- `limit` - Number of results (1-100, default: 20)
- `offset` - Pagination offset (default: 0)

Example:
```bash
curl "http://localhost:3000/pois?city=Saskatoon&type=MUSEUM&limit=10"
curl "http://localhost:3000/pois?city=Regina&type=LIBRARY"
curl "http://localhost:3000/pois?city=Saskatoon&type=HOSPITAL"
curl "http://localhost:3000/pois?type=GOVERNMENT_OFFICE"
```

Response:
```json
{
  "code": 200,
  "data": [
    {
      "id": "uuid",
      "name": "Western Development Museum",
      "city": "Saskatoon",
      "lat": 52.1234,
      "lon": -106.5678,
      "type": "MUSEUM",
      "subtype": "history museum",
      "description": "...",
      "address": "2610 Lorne Ave, Saskatoon, SK",
      "website": "https://wdm.ca"
    }
  ],
  "total": 15,
  "offset": 0,
  "limit": 10,
  "message": "POIs retrieved successfully"
}
```

### Get Single POI

```
GET /pois/:id
```

Returns full POI details including `categoriesRaw`, `phone`, `postalCode`, etc.

## Re-running the Import

The import is **idempotent** and safe to run multiple times:

1. Existing records (by source + sourceId) are updated
2. Duplicates are detected and merged
3. No duplicate records are created

This allows you to:
- Run the import periodically to get updated data
- Re-run after fixing issues
- Incrementally add new categories

## Import Statistics

Latest import results (March 26, 2026):

| Type | Count | Examples |
|------|-------|----------|
| Libraries | 21 | Frances Morrison Central Library, Connaught Branch |
| Hospitals | 10 | Royal University Hospital, Pasqua Hospital |
| Police Stations | 5 | Saskatoon Police Services, Regina Police Service |
| Government Offices | 32 | Service Canada, Federal Building, Government of Canada offices |
| Museums | 12 | Western Development Museum, RCMP Heritage Centre |
| Parks | 548 | Various city parks and green spaces |
| Galleries | 13 | Art galleries |
| Theatres | 15 | Live performance venues |
| Cinemas | 13 | Movie theaters |

**Total POIs in database: ~737**

## Rate Limiting

The Geoapify API has rate limits. The import script:
- Waits 250ms between pagination requests
- Groups related categories to reduce API calls
- Logs progress for monitoring

## Troubleshooting

### "GEOAPIFY_API_KEY environment variable is not set"
Ensure your `.env` file has the `GEOAPIFY_API_KEY` variable set.

### Import fails with timeout
The Geoapify API may be slow. The script has built-in retries, but you can also run individual cities separately.

### Duplicate records appearing
Check the deduplication logs. If POIs have significantly different coordinates (>75m) or very different names, they won't be merged. This is intentional to avoid false positives.

## Future Improvements

- Add more cities (other Saskatchewan cities, Alberta, etc.)
- Add image/photo fetching from sources
- Add opening hours data
- Add reviews/ratings integration
- Add real-time sync via webhooks

## Utility Scripts

### Check Import Statistics

```bash
npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/check-poi-stats.ts
```

Shows count of POIs by type and sample records.

### View Public Service Examples

```bash
npx ts-node -r tsconfig-paths/register src/modules/pois/scripts/show-public-services.ts
```

Displays detailed examples of all public service POIs (libraries, hospitals, police, government offices, transit).
