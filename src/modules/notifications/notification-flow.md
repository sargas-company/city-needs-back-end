# Push Notifications Technical Flow

## Architecture Overview

Our system uses a **dual-path approach**:
- **iOS**: Native APNS tokens → Direct delivery via Apple Push Notification Service
- **Android**: FCM tokens → Delivery via Firebase Cloud Messaging

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                              YOUR SYSTEM                                                │
│                                                                                         │
│  ┌──────────┐    ┌───────────────────┐    ┌─────────────┐    ┌─────────────────────┐   │
│  │ Business │───▶│NotificationsService│───▶│ BullMQ Queue│───▶│NotificationsProcessor│  │
│  │  Logic   │    │   sendToUser()    │    │'notifications'│   │     process()       │   │
│  └──────────┘    └───────────────────┘    └─────────────┘    └──────────┬──────────┘   │
│                                                                          │              │
│                                                    ┌─────────────────────┴───────────┐  │
│                                                    │     Platform Router             │  │
│                                                    │  (split by device.platform)     │  │
│                                                    └─────────┬───────────┬───────────┘  │
│                                                              │           │              │
│                                              ┌───────────────┘           └────────────┐ │
│                                              ▼                                        ▼ │
│                                    ┌─────────────────┐                    ┌───────────────┐
│                                    │   ApnsService   │                    │FirebaseService│
│                                    │   (iOS direct)  │                    │ (Android FCM) │
│                                    └────────┬────────┘                    └───────┬───────┘
└─────────────────────────────────────────────┼─────────────────────────────────────┼───────┘
                                              │                                     │
                                              ▼                                     ▼
                                ┌──────────────────────────┐          ┌──────────────────────────┐
                                │      APPLE (APNS)        │          │  FIREBASE (FCM/GCM)      │
                                │                          │          │                          │
                                │  api.push.apple.com      │          │  fcm.googleapis.com      │
                                │  (or sandbox for dev)    │          │                          │
                                └────────────┬─────────────┘          └────────────┬─────────────┘
                                             │                                     │
                                             ▼                                     ▼
                                ┌──────────────────────────┐          ┌──────────────────────────┐
                                │      iOS DEVICE          │          │    ANDROID DEVICE        │
                                │                          │          │                          │
                                │  APNs daemon → App       │          │  GMS → Firebase SDK      │
                                │  (foreground/background) │          │  → onMessageReceived()   │
                                └──────────────────────────┘          └──────────────────────────┘
```

---

## 1. Device Registration Flow

### Phase 1: Token Registration

```
Mobile App                      Backend                       Database
    │                              │                              │
    │  Get native token:           │                              │
    │  - iOS: APNS token (64 hex)  │                              │
    │  - Android: FCM token        │                              │
    │                              │                              │
    │── POST /devices ────────────▶│                              │
    │   { token, platform }        │                              │
    │                              │── prisma.device.upsert() ───▶│
    │                              │   (store token as-is)        │
    │                              │                              │
    │◀── 200 OK ───────────────────│                              │
```

**Token formats:**
- **iOS (APNS)**: 64 hexadecimal characters (e.g., `05d4488be34ff9518b215ce714aa9811621e218b02eece15d4afe23662ed69c2`)
- **Android (FCM)**: ~163 characters, starts with various prefixes

**Key point**: We store tokens **as-is** without any conversion. The platform field determines the delivery path.

---

## 2. Notification Sending Flow

### Phase 2: Business Logic Triggers Notification

```typescript
// Example: booking.service.ts
await this.notificationsService.sendToUser({
  userId: booking.userId,
  type: 'BOOKING_CONFIRMED',
  data: { bookingId: booking.id }
});
```

### Phase 3: Queue Processing

```
NotificationsService                 BullMQ                  Redis
    │                               │                        │
    │── 1. NOTIFICATION_TEMPLATES   │                        │
    │      [type] lookup            │                        │
    │                               │                        │
    │── 2. prisma.notification      │                        │
    │      .create() (persist)      │                        │
    │                               │                        │
    │── 3. notificationQueue.add ──▶│                        │
    │      'send-push'              │                        │
    │      {                        │──── 4. LPUSH ─────────▶│
    │        userId,                │      notifications     │
    │        type,                  │                        │
    │        title,                 │                        │
    │        body,                  │                        │
    │        data,                  │                        │
    │        attempts: 3,           │                        │
    │        backoff: exponential   │                        │
    │      }                        │                        │
```

### Phase 4: Processor Handles Job

```
Redis                    NotificationsProcessor              Prisma
    │                              │                              │
    │◀─── BRPOP ──────────────────│                              │
    │     (blocking pop)          │                              │
    │                             │                              │
    │──── job payload ───────────▶│                              │
    │                             │                              │
    │                             │── prisma.device.findMany ───▶│
    │                             │   { where: { userId } }      │
    │                             │                              │
    │                             │◀── devices[] ────────────────│
    │                             │                              │
    │                             │   // Split by platform       │
    │                             │   iosDevices = filter(IOS)   │
    │                             │   androidDevices = filter(ANDROID)
```

### Phase 5: Platform-Specific Delivery

#### iOS → APNS (Direct)

```
NotificationsProcessor              ApnsService                   APNS
    │                                   │                           │
    │── apnsService.sendMulticast() ───▶│                           │
    │   (iosTokens, notification, data) │                           │
    │                                   │                           │
    │                                   │── HTTP/2 POST ───────────▶│
    │                                   │   api.push.apple.com      │
    │                                   │   /3/device/{apns_token}  │
    │                                   │                           │
    │                                   │   Headers:                │
    │                                   │   - authorization: bearer {JWT}
    │                                   │   - apns-topic: {bundle_id}
    │                                   │   - apns-push-type: alert │
    │                                   │                           │
    │                                   │   Payload:                │
    │                                   │   {                       │
    │                                   │     "aps": {              │
    │                                   │       "alert": {          │
    │                                   │         "title": "...",   │
    │                                   │         "body": "..."     │
    │                                   │       },                  │
    │                                   │       "sound": "default"  │
    │                                   │     },                    │
    │                                   │     "type": "BOOKING_...",│
    │                                   │     "bookingId": "..."    │
    │                                   │   }                       │
    │                                   │                           │
    │                                   │◀── 200 OK ────────────────│
    │                                   │                           │
    │◀── { successCount, failureCount, invalidTokens } ────────────│
```

**APNS Authentication:**
- Uses Apple Push Notification Auth Key (.p8 file)
- JWT token signed with ES256 algorithm
- Token cached for 50 minutes (valid for 1 hour)

**Environment:**
- `APNS_SANDBOX=true` → `api.sandbox.push.apple.com` (Debug/TestFlight builds from Xcode)
- `APNS_SANDBOX=false` → `api.push.apple.com` (TestFlight/App Store builds)

#### Android → FCM

```
NotificationsProcessor              FirebaseService                FCM
    │                                   │                           │
    │── firebaseService.getMessaging()  │                           │
    │   .sendEachForMulticast()        │                           │
    │   (tokens, notification, data)    │                           │
    │                                   │                           │
    │                                   │── HTTP/2 POST ───────────▶│
    │                                   │   fcm.googleapis.com      │
    │                                   │                           │
    │                                   │   {                       │
    │                                   │     "token": "fcm_token", │
    │                                   │     "notification": {     │
    │                                   │       "title": "...",     │
    │                                   │       "body": "..."       │
    │                                   │     },                    │
    │                                   │     "data": {             │
    │                                   │       "type": "...",      │
    │                                   │       "bookingId": "..."  │
    │                                   │     },                    │
    │                                   │     "android": {          │
    │                                   │       "notification": {   │
    │                                   │         "sound": "default"│
    │                                   │       }                   │
    │                                   │     }                     │
    │                                   │   }                       │
    │                                   │                           │
    │                                   │◀── BatchResponse ─────────│
    │                                   │                           │
    │◀── { successCount, failureCount, responses[] } ──────────────│
```

**FCM Authentication:**
- Uses Firebase Service Account credentials
- Automatic OAuth2 token management by Firebase Admin SDK

---

## 3. Error Handling & Token Cleanup

### APNS Error Codes

| Status | Reason | Action |
|--------|--------|--------|
| 200 | Success | ✅ |
| 400 | BadDeviceToken | Delete token from DB |
| 403 | Auth error | Check .p8 key configuration |
| 410 | Unregistered | Delete token from DB |
| 429 | TooManyRequests | Retry with backoff |

### FCM Error Codes

| Code | Reason | Action |
|------|--------|--------|
| `messaging/invalid-registration-token` | Token malformed | Delete token |
| `messaging/registration-token-not-registered` | App uninstalled / expired | Delete token |
| `messaging/invalid-argument` | Payload format error | Fix payload, don't retry |
| `messaging/message-rate-exceeded` | Too many messages | Exponential backoff |
| `messaging/internal-error` | FCM server error | Retry with backoff |

### Automatic Token Cleanup

```typescript
// notifications.processor.ts
if (allInvalidTokens.length > 0) {
  await this.prisma.device.deleteMany({
    where: { token: { in: allInvalidTokens } },
  });
}
```

---

## 4. BullMQ Retry Configuration

```typescript
// notifications.service.ts
{
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 3000  // 3s → 6s → 12s
  },
  removeOnComplete: true,
  removeOnFail: 1000,  // keep last 1000 failed jobs
}
```

**Retry timeline:**
```
Attempt 1: immediate
    ↓ (fail)
wait 3000ms
Attempt 2:
    ↓ (fail)
wait 6000ms
Attempt 3:
    ↓ (fail)
Job moved to "failed" state
```

---

## 5. Concurrency & Rate Limits

### Processor Concurrency

```typescript
@Processor('notifications', {
  concurrency: 5,  // Max 5 parallel jobs
})
```

### FCM Batching

```typescript
const FCM_MAX_TOKENS = 500;

for (let i = 0; i < allAndroidTokens.length; i += FCM_MAX_TOKENS) {
  const tokens = allAndroidTokens.slice(i, i + FCM_MAX_TOKENS);
  // Send batch...
}
```

### Rate Limits

**FCM:**
- Per message: 4KB data, 2KB notification
- Per project: 600k/min (can be increased)
- Per device: ~240 msgs/min

**APNS:**
- No official rate limit published
- Recommended: reasonable pacing for large batches

---

## 6. Data vs Notification Messages

Our implementation uses both types simultaneously:

```typescript
{
  notification: { title, body },  // ← Display message (system tray)
  data: pushData,                 // ← Data payload (app logic)
}
```

**Behavior by app state:**

| App State | iOS | Android |
|-----------|-----|---------|
| Foreground | `userNotificationCenter(_:willPresent:)` called, app decides | `onMessageReceived()` called, app shows notification |
| Background | System tray automatically, data available on tap | System tray automatically, `onMessageReceived()` NOT called |
| Killed | System tray, launch with data payload | System tray, launch with data in intent extras |

---

## 7. Device Logout Flow

When user logs out, device tokens must be removed **before** `Firebase signOut()` — afterwards
the bearer token is gone and the request would just 401.

```
Mobile App                          Backend                       Database
    │                                  │                              │
    │── DELETE /devices/by-device/:id ▶│                              │
    │   (preferred, stable deviceId)   │── prisma.device.deleteMany()▶│
    │                                  │                              │
    │◀── 200 OK { data: {success} } ───│                              │
    │                                  │                              │
    │  if data === null (no row matched, e.g. registered by an older   │
    │  client without deviceId) → fall back to the token:              │
    │                                  │                              │
    │── DELETE /devices/:token ───────▶│── prisma.device.deleteMany()▶│
    │       or                         │                              │
    │── DELETE /devices ──────────────▶│  (remove all user tokens)    │
    │                                  │                              │
    │── Firebase signOut() ────────────│                              │
```

**Why `by-device` is preferred:** APNS/FCM rotate push tokens. Deleting by the token the OS
reports *now* can miss the row that was actually registered, leaving it behind to push at a
signed-out device. `deviceId` is generated once by the client, stored in SecureStore, and sent
on every `POST /devices`, so it still matches after a rotation.

Both delete endpoints answer `200` whether or not a row matched — `data` is `{ success: true }`
on a hit and `null` on a miss. Clients must read `data` to distinguish the two.

---

## 8. Environment Configuration

```env
# iOS (APNS)
IOS_BUNDLE_ID=com.yourapp.bundle
APNS_KEY_ID=ABC123DEF4        # From Apple Developer Portal
APNS_TEAM_ID=XYZ789GHI0       # Your Apple Team ID
APNS_KEY_PATH=./apns-key.p8   # Path to Auth Key file
APNS_SANDBOX=false            # false for TestFlight/AppStore, true for Xcode debug

# Android (FCM)
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk@...
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n..."
```

---

## 9. Complete Sequence Diagram

```
┌─────────┐ ┌─────────────────┐ ┌───────┐ ┌──────────┐ ┌────────────┐ ┌──────────┐ ┌─────┐ ┌──────┐
│ Booking │ │NotificationsSvc │ │BullMQ │ │Processor │ │ ApnsService│ │FirebaseSvc│ │APNS │ │Device│
└────┬────┘ └────────┬────────┘ └───┬───┘ └────┬─────┘ └─────┬──────┘ └─────┬─────┘ └──┬──┘ └───┬──┘
     │               │              │          │             │              │          │        │
     │ sendToUser()  │              │          │             │              │          │        │
     │──────────────▶│              │          │             │              │          │        │
     │               │              │          │             │              │          │        │
     │               │ queue.add()  │          │             │              │          │        │
     │               │─────────────▶│          │             │              │          │        │
     │               │              │          │             │              │          │        │
     │               │              │ process()│             │              │          │        │
     │               │              │─────────▶│             │              │          │        │
     │               │              │          │             │              │          │        │
     │               │              │          │ getDevices()│              │          │        │
     │               │              │          │─────────────│              │          │        │
     │               │              │          │             │              │          │        │
     │               │              │          │ [iOS tokens]│              │          │        │
     │               │              │          │────────────▶│              │          │        │
     │               │              │          │             │   HTTP/2     │          │        │
     │               │              │          │             │─────────────────────────▶│        │
     │               │              │          │             │              │          │  Push  │
     │               │              │          │             │              │          │───────▶│
     │               │              │          │             │              │          │        │
     │               │              │          │ [Android tokens]           │          │        │
     │               │              │          │─────────────────────────────▶│         │        │
     │               │              │          │             │              │  HTTP/2  │        │
     │               │              │          │             │              │──────────▶│       │
     │               │              │          │             │              │          │  Push  │
     │               │              │          │             │              │          │───────▶│
     │               │              │          │             │              │          │        │
     │               │              │          │ cleanup invalid tokens     │          │        │
     │               │              │          │─────────────│              │          │        │
```

---

## 10. Testing

### Testing iOS (APNS)

Since we use native APNS tokens, Firebase Console **cannot** be used for iOS testing. Options:

1. **Via app actions** - Create a booking, receive notification
2. **Test endpoint** - `POST /notifications/test` (if implemented)
3. **Third-party tools** - Pusher, PushHero, or curl to APNS

### Testing Android (FCM)

Firebase Console works for Android:
1. Go to Firebase Console → Cloud Messaging → Compose notification
2. Enter FCM token (not APNS token!)
3. Send test message

### Verify token type:

```sql
SELECT token, platform FROM devices WHERE user_id = 'xxx';
```

- iOS token: 64 hex characters
- Android token: ~163 characters, various prefixes
