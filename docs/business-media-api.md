# Business Media API

All endpoints require `Authorization: Bearer <token>`.

---

## Photos

### Get photos
```
GET /business/me/photos
```
Returns the list of business photos. Use this to populate the photo editing screen.

**Response**
```json
{
  "data": {
    "photos": [
      {
        "id": "uuid",
        "url": "https://cdn.example.com/public/business/photos/photo.webp",
        "createdAt": "2026-04-23T10:00:00.000Z"
      }
    ]
  }
}
```

---

### Add photo
```
POST /business/me/photos
Content-Type: multipart/form-data
```

| Field | Type | Notes |
|-------|------|-------|
| `file` | binary | JPEG, PNG, WebP, HEIC/HEIF. Max 15 MB. |

Constraints: max **15 photos** total. Server converts to WebP (1600×1600 max).

**Response `201`**
```json
{
  "data": {
    "id": "uuid",
    "url": "https://cdn.example.com/public/business/photos/photo.webp"
  }
}
```

**Errors**
- `400` — invalid file type / size / max 15 photos reached
- `403` — business not found

---

### Delete photo
```
DELETE /business/me/photos/:fileId
```

Constraints: cannot delete the **last** photo (minimum 1 required).

**Response `200`**
```json
{ "data": { "deleted": true } }
```

**Errors**
- `400` — cannot delete the last photo
- `404` — photo not found or doesn't belong to this business

---

## Video

### Get my video
```
GET /business/me/video
```
Returns the current video with its status. Returns `null` if no video uploaded yet.

**Response**
```json
{
  "data": {
    "video": {
      "id": "uuid",
      "processingStatus": "READY",
      "status": "APPROVED",
      "processedUrl": "https://cdn.example.com/public/business/video/processed.mp4",
      "thumbnailUrl": "https://cdn.example.com/public/business/video/thumbnail.jpg",
      "durationSeconds": 30,
      "width": 1920,
      "height": 1080,
      "rejectionReason": null,
      "resubmissionReason": null,
      "submittedAt": "2026-04-23T10:00:00.000Z",
      "reviewedAt": "2026-04-23T12:00:00.000Z",
      "createdAt": "2026-04-23T10:00:00.000Z",
      "updatedAt": "2026-04-23T12:00:00.000Z"
    }
  }
}
```

#### Status combinations to handle on the screen

| `processingStatus` | `status` | What to show |
|--------------------|----------|--------------|
| `UPLOADED` / `PROCESSING` | `PENDING` | Spinner — video is being processed |
| `READY` | `PENDING` | "Under review" — waiting for admin |
| `READY` | `APPROVED` | Video player with `processedUrl` |
| `READY` | `REJECTED` | Error state + `rejectionReason` |
| `READY` | `RESUBMISSION` | "Changes requested" + `resubmissionReason` |
| `FAILED` | any | Processing failed — suggest re-upload |
| `null` | — | No video — show upload button |

---

### Upload / replace video
```
POST /business/me/video
Content-Type: multipart/form-data
```

| Field | Type | Notes |
|-------|------|-------|
| `file` | binary | mp4, mov. Max **100 MB**, max **60 seconds**. |

If a video already exists it is automatically replaced.
Blocked with `409` if the current video is still processing (`UPLOADED` or `PROCESSING`).

After upload the video goes through:
1. FFmpeg processing (async, minutes) → `processingStatus: READY`
2. Admin review → `status: APPROVED` / `REJECTED` / `RESUBMISSION`

**Response `201`**
```json
{
  "data": {
    "id": "uuid",
    "processingStatus": "UPLOADED"
  }
}
```

**Errors**
- `400` — invalid file type / size / duration exceeds 60s
- `403` — business not found
- `409` — current video is still being processed

---

### Delete video
```
DELETE /business/me/video
```

Deletes the video and all associated files from storage.

**Response `200`**
```json
{ "data": { "deleted": true } }
```

**Errors**
- `404` — no video found
- `403` — business not found
