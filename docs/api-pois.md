# POIs API

Base URL: `/pois`

## Endpoints

### GET /pois — Список POI

Возвращает список точек интереса с фильтрацией и пагинацией.

#### Query Parameters

| Параметр | Тип | Обязательный | Описание |
|----------|-----|--------------|----------|
| `city` | string | нет | Фильтр по городу (case-insensitive) |
| `type` | PoiType | нет | Фильтр по типу POI |
| `search` | string | нет | Поиск по названию/описанию (partial match) |
| `limit` | number | нет | Кол-во записей (default: 20, max: 100) |
| `offset` | number | нет | Смещение для пагинации (default: 0) |
| `minLat` | number | нет | Мин. широта (-90 to 90) |
| `maxLat` | number | нет | Макс. широта (-90 to 90) |
| `minLng` | number | нет | Мин. долгота (-180 to 180) |
| `maxLng` | number | нет | Макс. долгота (-180 to 180) |

**Bounding Box:** Для фильтрации по карте передавай все 4 координаты. Если передать меньше 4 — игнорируются. Максимальный размер области: 0.05° (~5.5km).

#### Response 200

```json
{
  "code": 200,
  "data": [
    {
      "id": "uuid",
      "name": "Western Development Museum",
      "city": "Saskatoon",
      "lat": 52.1234,
      "lon": -106.6789,
      "type": "MUSEUM",
      "subtype": "history_museum",
      "description": "Museum showcasing...",
      "address": "2610 Lorne Ave",
      "website": "https://wdm.ca",
      "imageUrl": "https://..."
    }
  ],
  "total": 42,
  "offset": 0,
  "limit": 20,
  "message": "POIs retrieved successfully",
  "path": "/pois",
  "timestamp": "2026-03-30T14:30:00.000Z"
}
```

#### Response 400

```json
{
  "statusCode": 400,
  "message": "Invalid bounds: min must be <= max"
}
```

или

```json
{
  "statusCode": 400,
  "message": "Bounding box too large (max delta: 0.05)"
}
```

---

### GET /pois/:id — Детали POI

Возвращает полную информацию о конкретной точке интереса.

#### Path Parameters

| Параметр | Тип | Описание |
|----------|-----|----------|
| `id` | string (uuid) | ID точки интереса |

#### Response 200

```json
{
  "code": 200,
  "data": {
    "id": "uuid",
    "name": "Western Development Museum",
    "city": "Saskatoon",
    "lat": 52.1234,
    "lon": -106.6789,
    "type": "MUSEUM",
    "subtype": "history_museum",
    "description": "Museum showcasing...",
    "address": "2610 Lorne Ave",
    "website": "https://wdm.ca",
    "imageUrl": "https://...",
    "province": "Saskatchewan",
    "country": "Canada",
    "postalCode": "S7J 0S6",
    "district": "Exhibition",
    "phone": "+1-306-931-1910",
    "categoriesRaw": ["tourism=museum", "museum=history"],
    "createdAt": "2026-03-25T10:00:00.000Z",
    "updatedAt": "2026-03-30T12:00:00.000Z"
  },
  "message": "POI retrieved successfully",
  "path": "/pois/uuid",
  "timestamp": "2026-03-30T14:30:00.000Z"
}
```

#### Response 404

```json
{
  "statusCode": 404,
  "message": "POI with id uuid not found"
}
```

---

## PoiType Enum

```typescript
type PoiType =
  // Culture & Entertainment
  | 'MUSEUM'
  | 'GALLERY'
  | 'MONUMENT'
  | 'MEMORIAL'
  | 'THEATRE'
  | 'CINEMA'
  | 'ARTS_CENTRE'
  | 'HERITAGE_SITE'
  | 'PUBLIC_ART'
  | 'VIEWPOINT'
  | 'ATTRACTION'
  | 'PARK'
  | 'ZOO'
  | 'AQUARIUM'
  // Public Services
  | 'LIBRARY'
  | 'HOSPITAL'
  | 'POLICE_STATION'
  | 'GOVERNMENT_OFFICE'
  // Default
  | 'OTHER';
```

---

## TypeScript Interfaces

```typescript
interface PoiListItem {
  id: string;
  name: string;
  city: string;
  lat: number;
  lon: number;
  type: PoiType;
  subtype: string | null;
  description: string | null;
  address: string | null;
  website: string | null;
  imageUrl: string | null;
}

interface PoiDetail extends PoiListItem {
  province: string;
  country: string;
  postalCode: string | null;
  district: string | null;
  phone: string | null;
  categoriesRaw: string[];
  createdAt: string; // ISO date
  updatedAt: string; // ISO date
}

interface PoisListResponse {
  code: number;
  data: PoiListItem[];
  total: number;
  offset: number;
  limit: number;
  message: string;
  path: string;
  timestamp: string;
}

interface PoiDetailResponse {
  code: number;
  data: PoiDetail;
  message: string;
  path: string;
  timestamp: string;
}
```

---

## Примеры запросов

```typescript
// Все POI (первые 20)
GET /pois

// POI в Saskatoon типа MUSEUM
GET /pois?city=Saskatoon&type=MUSEUM

// Поиск по названию
GET /pois?search=development

// POI в области карты (bounding box)
GET /pois?minLat=52.11&maxLat=52.14&minLng=-106.68&maxLng=-106.64

// Комбинация фильтров
GET /pois?city=Saskatoon&type=PARK&minLat=52.11&maxLat=52.14&minLng=-106.68&maxLng=-106.64&limit=50

// Детали конкретного POI
GET /pois/123e4567-e89b-12d3-a456-426614174000
```
