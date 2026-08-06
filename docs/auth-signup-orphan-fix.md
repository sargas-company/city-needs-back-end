# Sign-Up Orphan Fix — расследование и план реализации

**Статус:** план, к реализации
**Ветка (планируемая):** `aus-flow-fix` в `city-needs-back-end` и `city-needs-mobile`
**Дата:** 2026-08-06
**Репозитории:** `city-needs-back-end` (NestJS), `city-needs-mobile` (Expo / React Native)

---

## 1. Исходная проблема (как её описал заказчик)

> Пользователь регистрируется на платформе — в Firebase появляется запись. Есть страницы Sign-in и Sign-up.
> На Sign-up он вводит имя, телефон, email, пароль. Уходит запрос, пользователь регистрируется в Firebase,
> а затем где-то что-то падает — и в нашей базе данных он не создаётся.
> В итоге email становится «занятым»: при повторных попытках зарегистрироваться он получает ошибку,
> потому что в Firebase запись уже есть. Есть email пользователя в Firebase, а его записи в БД нет.

Далее в документе такие записи называются **«сироты» (orphans)** — Firebase-аккаунт без соответствующей строки в
таблице `users`.

---

## 2. Результаты расследования

### 2.1 Как устроен текущий флоу регистрации

Регистрация — **двухфазная и неатомарная**. Точка входа: `signUpThunk`
(`city-needs-mobile/store/features/auth/auth.thunks.ts:99-140`).

| # | Шаг | Где | Что происходит |
|---|-----|-----|----------------|
| 1 | `signUp(payload)` | `services/auth/auth.service.ts:25` → `services/auth/providers/firebase.provider.ts:42` | `createUserWithEmailAndPassword` — **запись в Firebase создана**. С этого момента email занят. Токены кладутся в SecureStore. |
| 2 | `POST /auth/sync` | `auth.thunks.ts:112` → `src/modules/auth/auth.controller.ts:27` → `AuthService.syncUser` (`src/modules/auth/auth.service.ts:315`) | **Только здесь создаётся строка в Postgres.** |
| 3 | `GET /auth/me` | `auth.thunks.ts:114` | Загрузка профиля. |
| 4 | `POST /auth/send-verification-email` | `auth.thunks.ts:123` | Soft-fail, обёрнут в свой try/catch — не блокирует. |

Между шагом 1 и шагом 2 есть **окно рассинхронизации**. Шаг 1 необратим со стороны клиента, если его явно не
откатить.

### 2.2 Корневая причина

`catch` в `signUpThunk` (`auth.thunks.ts:130-138`) выглядит так:

```ts
} catch (error) {
    const message = getFirebaseSignUpErrorMessage(error)

    dispatch(setLocationHydrated())
    dispatch(setAuthStatus('unauthenticated'))
    dispatch(setProfileStatus('error'))
    dispatch(setAuthError(message))
    return rejectWithValue(message)
}
```

Он **только записывает ошибку в стейт**. Он не удаляет созданного Firebase-пользователя и даже не делает
`firebaseSignOut()` / `clearTokens()`. Компенсирующего действия для шага 1 нет вообще.

> **Корневая причина: двухфазная транзакция без компенсации.** Любой сбой на шаге 2 оставляет Firebase-запись
> без строки в БД, а email — навсегда занятым.

Для сравнения: в `loginThunk` (`auth.thunks.ts:84`) `clearTokens()` при ошибке есть — там комментарий прямо
говорит `// Clear tokens to prevent orphaned Firebase session`. В `signUpThunk` этого нет.

### 2.3 Что конкретно роняет шаг 2 (векторы отказа)

**A. Конфликт телефона — самый вероятный сценарий.**
`src/modules/auth/auth.service.ts:347-350`:

```ts
if (normalizedPhone) {
  const phoneOwner = await this.prisma.user.findUnique({ where: { phone: normalizedPhone } });
  if (phoneOwner) throw new ConflictException('Phone already in use');
}
```

В `prisma/schema.prisma` поле объявлено как `phone String? @unique`. Если номер уже занят (родственник,
предыдущая учётка того же человека, тестовый номер) — прилетает **409**, а Firebase-аккаунт уже создан.

Особенно неприятно: пользователь думает «email занят» → пробует **другой email с тем же телефоном** → получает
ту же 409 → **каждая повторная попытка плодит нового сироту**.

**B. Коллизия email на уровне БД.**
`syncUser` ищет существующего пользователя **только по `authExternalId`** (`auth.service.ts:334-336`), а
`email String? @unique` в схеме. Если в БД уже есть строка с этим email под другим `uid` (ручное удаление в
Firebase Console, миграция, наш же скрипт `scripts/create-business-logins.ts`), то `prisma.user.create` кидает
Prisma **P2002** → не `HttpException` → `GlobalHttpExceptionFilter` → **500**. Сирота.

**C. Сетевые сбои и 401.**
`FirebaseAuthGuard` (`src/common/guards/firebase-auth.guard.ts`) вызывает `verifyIdToken(token, true)` с
`checkRevoked = true` — это дополнительный сетевой round-trip к Firebase на каждый запрос. Флап сети, cold start
бэкенда, таймаут axios (`store/api/baseApi.ts`, `apiConfig.timeout`), сворачивание/убийство приложения между
шагами 1 и 2 — тот же результат.

**D. Валидация DTO.**
`src/modules/auth/dto/auth-sync-request.dto.ts`:
- `username` — `@MaxLength(64)` → 400 при длинном имени;
- `phone` — `@Matches(/^\d{10,15}$/)`.

Фронтовая zod-схема (`app/(auth)/sign-up.tsx:27-32`) и бэкендовый regex сейчас согласованы (фронт стрипает
не-цифры: `values.phone.replace(/\D/g, '')`), но `username` на фронте ограничен только `min(2)` — верхней
границы нет. Рассинхрон валидаций = 400 = сирота.

### 2.4 Почему пользователь потом не может восстановиться

Механизм ре-синка **есть только в `bootstrapAuthThunk`** (`auth.thunks.ts:302-321`): он ловит 404
`User is not synced` от `/auth/me` и дёргает `/auth/sync`.

В `loginThunk` (`auth.thunks.ts:48-97`) этой ветки **нет**. Поэтому у пользователя-сироты:

- **Sign-up** → Firebase отдаёт `auth/email-already-in-use` → «This email is already registered»;
- **Sign-in** → Firebase логин проходит, но `/auth/me` отдаёт 404 → уходит в `catch` → `clearTokens()` →
  «Login failed. Please try again.»

Тупик. Самолечение произойдёт только при **холодном старте приложения** (когда отработает `bootstrapAuthThunk`),
о чём пользователь, естественно, не догадывается. Отсюда и ощущение, что аккаунт сломан навсегда.

> **Уточнение по факту реализации (2026-08-06).** Утверждение выше про «`/auth/me` отдаёт 404» было неверным, и
> именно поэтому фикс 1 в первой редакции не работал. До `AuthService.getMe` (где действительно есть
> `NotFoundException`) запрос не доходит: `DbUserAuthGuard` → `findUser` (`src/common/utils/find-user.utils.ts`)
> кидал `UnauthorizedException('User is not synced')` → **401**.
>
> На клиенте 401 перехватывает `axiosBaseQuery` раньше любой прикладной логики: refresh токена → повтор запроса
> → снова 401 → `emitSessionExpired()` → `logoutThunk` → `logout()` → `status = 'guest'` + purge + переход на
> sign-in. Пользователь-сирота молча оказывался в гостевом режиме, а `fetchMeWithSyncRecovery` не получал шанса
> отработать (в ошибке уже не оставалось ни 404, ни текста `User is not synced`).
>
> Исправлено:
> - `find-user.utils.ts` → `NotFoundException` (404). Токен валиден, отсутствует только строка в БД — это не
>   ошибка аутентификации. Побочный эффект положительный: несинхронизированный пользователь на любом защищённом
>   роуте больше не получает принудительный логаут.
> - `OptionalAuthGuard` — `NotFound` от `findUser` проглатывается, запрос обслуживается как анонимный.
> - `axiosBaseQuery` — при теле `message === 'User is not synced'` ветка refresh/session-expired пропускается
>   (страховка на случай, если на бэкенде окажется старая версия).

### 2.5 Почему пользователь видит бессмысленный текст ошибки

`services/auth/firebaseAuthError.ts:3-40`, функция `getFirebaseSignUpErrorMessage`, разбирает только:
1. `error.error.message` (формат Firebase REST),
2. `error.code` (формат Firebase SDK `FirebaseError`),
3. `error instanceof Error`.

Ошибка от RTK Query приходит в форме `{ status, data }` (см. `store/api/axiosBaseQuery.ts`, возвраты
`{ error: { status, data } }`) — это plain-объект, он не подходит ни под один из трёх случаев. В результате
срабатывает финальный `return 'Sign up failed. Please try again.'` (строка 39).

То есть настоящая причина («Phone already in use») **никогда не доходит до пользователя** — ни до него, ни до
поддержки.

### 2.6 Форматы тел ошибок бэкенда (важно для фикса №4)

| Тип исключения | HTTP | Тело ответа | Где искать текст |
|---|---|---|---|
| `ConflictException('Phone already in use')` и прочие Nest `HttpException` | 409 / 400 / 403 | `{ statusCode, message, error, path, timestamp }` | `data.message` |
| `ValidationPipe` (class-validator) | 400 | `{ statusCode, message: string[], error }` | `data.message[0]` |
| Не-`HttpException` (например Prisma P2002) | 500 | `{ code: 500, details: { name, message, stack }, path, timestamp }` | `data.details.message` — **содержит stack, пользователю не показывать** |
| `BusinessVerificationGuard` | 403 | `{ code, details: { errorCode: 'VERIFICATION_REQUIRED', ... } }` | `data.details.message` |

(Собрано из `src/common/http/global-http-exception.filter.ts` и `src/common/utils/response.util.ts:8-15`.)

### 2.7 Что в системе уже работает правильно

- `usersService.deleteMe` (`src/modules/users/users.service.ts:225-315`) удаляет Firebase-пользователя **до**
  удаления строки из БД (шаг 3, строки 287-296) и падает с `BadRequestException`, если удаление в Firebase не
  прошло. То есть удаление аккаунта сирот **не создаёт** — порядок операций там корректный.
- `bootstrapAuthThunk` уже содержит нужную логику восстановления — её надо просто переиспользовать.
- `BusinessVerificationGuard` при отсутствии `req.gate` возвращает `true`
  (`src/common/guards/business-verification.guard.ts:24`), поэтому новый публичный эндпоинт не потребует
  `@Public()` или `@SkipBusinessVerification()`.

---

## 3. Стратегия исправления

Работаем в три эшелона — каждый закрывает свой уровень:

| Эшелон | Цель | Пункты |
|---|---|---|
| **Предотвращение** | Не создавать Firebase-запись, если мы заранее знаем, что sync упадёт | Фикс 3 |
| **Компенсация** | Если всё-таки упало — откатить Firebase-запись | Фикс 2 |
| **Самолечение** | Уже существующие сироты чинятся сами при следующем логине | Фикс 1 |
| **Наблюдаемость** | Пользователь и поддержка видят настоящую причину | Фикс 4 |

Ни один эшелон не самодостаточен. Фикс 3 не покроет сетевые сбои; фикс 2 не сработает офлайн (удаление в
Firebase тоже требует сети); фикс 1 не спасёт, если пользователь ушёл после первой ошибки. Нужны все четыре.

**Порядок реализации:** 1 → 4 → 2 → 3. Фикс 1 самый дешёвый и лечит уже накопленных сирот, поэтому идёт первым.
Фикс 4 даёт диагностику для проверки остальных.

---

## 4. Фикс 1 — восстановление сироты при логине (mobile)

**Зачем.** Самое дешёвое изменение с самым большим эффектом: **все уже существующие сироты самозалечиваются**
при следующей попытке входа, без ручного вмешательства и без миграции.

**Файл:** `city-needs-mobile/store/features/auth/auth.thunks.ts`

**Что делаем.** Функция `isUserNotSyncedError` уже объявлена на строке 33 — она используется только в
`bootstrapAuthThunk`. Выносим блок «404 → sync → повторить me» в общий хелпер и применяем его и в `loginThunk`,
и в `bootstrapAuthThunk`.

Новый хелпер рядом с `applyMeLocation` (после строки 39):

```ts
// Загружает /auth/me, а при 404 "User is not synced" один раз досинкивает пользователя и повторяет запрос.
// Нужно для восстановления «сирот» — Firebase-аккаунтов, у которых по какой-то причине нет строки в БД
// (см. docs/auth-signup-orphan-fix.md). Без этого такой пользователь не может ни войти, ни зарегистрироваться.
const fetchMeWithSyncRecovery = async (dispatch: AppDispatch) => {
    try {
        return await dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true })).unwrap()
    } catch (error) {
        if (!isUserNotSyncedError(error)) throw error

        await dispatch(authApi.endpoints.authSync.initiate({})).unwrap()
        return await dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true })).unwrap()
    }
}
```

В `loginThunk` заменяем строку 59:

```ts
// было:
const meResult = await dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true })).unwrap()
// стало:
const meResult = await fetchMeWithSyncRecovery(dispatch)
```

В `bootstrapAuthThunk` (строки 293-321) заменяем весь вложенный try/catch с ручной обработкой
`isUserNotSyncedError` на вызов того же хелпера — логика идентична, дублирование уходит. Внешний `catch`
(строка 327), который делает `firebaseSignOut()` и `clearTokens()`, остаётся как был; внутрь него надо не
забыть добавить `dispatch(setLocationHydrated())`, который сейчас продублирован в двух местах (строки 315, 319).

**Важные нюансы:**

- Синк идёт с пустым телом `{}`. Ни `username`, ни `phone` при логине неизвестны — они не хранятся на клиенте.
  Восстановленная строка получит `email` из Firebase-токена, `username` из `firebaseUser.name` (если он есть,
  см. `auth.service.ts:328,356`), `phone = null`, `role = null`. Пользователь попадёт на экран выбора роли и
  далее в онбординг. Это заметно лучше, чем «Login failed. Please try again.» навсегда.
- В `loginThunk` уже есть проверка `meResult.user.role === 'ADMIN'` (строка 60) — она остаётся после хелпера
  и продолжает работать.
- Повторять синк более одного раза не надо: если он упал, это настоящая ошибка (юзер `SUSPENDED`/`DELETED`,
  см. `auth.service.ts:370-384`), и она должна дойти до пользователя.

---

## 5. Фикс 4 — показывать настоящую причину ошибки (mobile)

**Зачем.** Делаем это вторым, до фиксов 2 и 3: без него мы не сможем ни проверить их в QA, ни понять, что
именно ловят пользователи в проде. Сейчас все ошибки бэкенда схлопываются в один бесполезный текст.

**Файл:** `city-needs-mobile/services/auth/firebaseAuthError.ts`

**Что делаем.** Добавляем извлечение сообщения из ответа API **перед** ветками Firebase:

```ts
type ApiErrorLike = {
    status?: number
    data?: unknown
}

// Достаёт человекочитаемое сообщение из ответа бэкенда. Форматы тел описаны в
// docs/auth-signup-orphan-fix.md §2.6 — их три, поэтому проверяем все.
const extractApiMessage = (error: unknown): { status: number; message?: string } | null => {
    const apiError = error as ApiErrorLike
    if (typeof apiError?.status !== 'number') return null

    const data = apiError.data as any
    let message: string | undefined

    if (typeof data === 'string') message = data
    else if (typeof data?.message === 'string') message = data.message
    else if (Array.isArray(data?.message)) message = data.message[0]
    else if (typeof data?.details?.message === 'string') message = data.details.message

    return { status: apiError.status, message }
}
```

И в начало `getFirebaseSignUpErrorMessage` (перед текущей строкой 4):

```ts
const api = extractApiMessage(error)
if (api) {
    // 5xx-тела содержат raw message + stack (см. errorResponse в response.util.ts) — наружу не отдаём.
    if (api.status >= 500) return 'Something went wrong on our side. Please try again.'
    if (api.status === 409 && api.message?.toLowerCase().includes('phone')) {
        return 'This phone number is already registered. Use another number or sign in.'
    }
    if (api.message) return api.message
    return 'Sign up failed. Please try again.'
}
```

**Критично:** для `status >= 500` **нельзя** отдавать `data.details.message` — там лежит сырой текст
исключения вместе со stack trace (`response.util.ts:8-15`). Это и утечка внутренностей, и нечитаемо.

Аналогичный блок стоит добавить и в `getFirebaseLoginErrorMessage` — после фикса 1 логин почти перестанет
падать на 404, но остальные ошибки бэкенда (403 `User is suspended`) сейчас тоже показываются как
«Login failed. Please try again.».

---

## 6. Фикс 2 — компенсирующий откат Firebase-записи (mobile)

**Зачем.** Закрывает сам механизм появления сирот: если шаг 2 упал, шаг 1 откатывается, email освобождается,
и пользователь может просто попробовать снова.

**Файлы:**
- `city-needs-mobile/services/auth/auth.service.ts` (новая функция)
- `city-needs-mobile/store/features/auth/auth.thunks.ts` (`signUpThunk`)

### 6.1 Функция отката

В `services/auth/auth.service.ts` (рядом с `signUp`, строка 25):

```ts
/**
 * Компенсация для неудавшейся регистрации: удаляет только что созданного Firebase-пользователя,
 * чтобы email не остался занятым записью, для которой нет строки в нашей БД.
 * Вызывается ТОЛЬКО когда createUserWithEmailAndPassword прошёл, а /auth/sync — нет.
 *
 * Возвращает true, если пользователь действительно удалён. При false (нет сети, истёкшие креды)
 * запись в Firebase остаётся — её подхватит восстановление при следующем логине (fetchMeWithSyncRecovery).
 */
export const rollbackSignUp = async (): Promise<boolean> => {
    const user = firebaseAuth.currentUser
    let deleted = false

    if (user) {
        try {
            // Креды свежие (аккаунт создан секунды назад), поэтому реаутентификация не требуется.
            await user.delete()
            deleted = true
        } catch {
            // Удалить не вышло — как минимум не оставляем залогиненную «половинчатую» сессию.
            await firebaseSignOut().catch(() => {})
        }
    }

    await clearTokens()
    return deleted
}
```

`firebaseAuth` импортируется из `./firebase/firebase.config`, `firebaseSignOut` — из `./firebase/logout`
(последний уже импортирован в файле, строка 4).

### 6.2 Изменение `signUpThunk`

Ключевое требование: **откатывать только если упал именно sync**, а не любой шаг. Если sync прошёл, а упал
`/auth/me` — строка в БД уже есть, и удалять Firebase-аккаунт нельзя ни в коем случае.

```ts
export const signUpThunk = createAsyncThunk<void, SignUpPayload, { dispatch: AppDispatch; state: RootState }>(
    'auth/signUp',
    async (payload, { dispatch, rejectWithValue }) => {
        dispatch(setAuthStatus('loading'))
        dispatch(setProfileStatus('loading'))

        // Отслеживаем границу двухфазной операции: откат нужен строго в окне
        // «Firebase-пользователь создан, но строки в БД ещё нет» (docs/auth-signup-orphan-fix.md §2.2).
        let firebaseUserCreated = false
        let syncSucceeded = false

        try {
            await signUp(payload)
            firebaseUserCreated = true

            dispatch(baseApi.util.resetApiState())
            const { username, phone } = payload
            const syncPayload = {
                ...(username ? { username } : {}),
                ...(phone ? { phone } : {}),
            }
            await dispatch(authApi.endpoints.authSync.initiate(syncPayload)).unwrap()
            syncSucceeded = true

            dispatch(authApi.util.invalidateTags(['Me']))
            const meResult = await dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true })).unwrap()
            dispatch(setProfileUser(meResult))
            applyMeLocation(dispatch, meResult.location)
            dispatch(setAuthStatus('authenticated'))
            dispatch(initializePushNotificationsThunk())

            try {
                await dispatch(authApi.endpoints.sendVerificationEmail.initiate(undefined)).unwrap()
            } catch (verificationError) {
                if (__DEV__) console.warn('sendVerificationEmail failed', verificationError)
            }
        } catch (error) {
            let message = getFirebaseSignUpErrorMessage(error)

            if (firebaseUserCreated && !syncSucceeded) {
                const rolledBack = await rollbackSignUp()
                if (!rolledBack) {
                    message = `${message} Please try signing in with this email.`
                }
            }

            dispatch(setLocationHydrated())
            dispatch(setAuthStatus('unauthenticated'))
            dispatch(setProfileStatus('error'))
            dispatch(setAuthError(message))
            return rejectWithValue(message)
        }
    }
)
```

**Нюансы:**

- Если `rollbackSignUp` вернул `false` (типично для офлайна), сирота всё-таки остаётся — но фикс 1 вылечит её
  при следующем входе, и текст ошибки прямо подсказывает пользователю попробовать Sign-in. Эшелоны работают
  вместе.
- Если ошибка произошла **до** `signUp` (например `auth/email-already-in-use`), `firebaseUserCreated` остаётся
  `false` — мы не тронем чужой существующий аккаунт. Это самая важная защита в этом фиксе.

---

## 7. Фикс 3 — предотвращение на бэкенде (backend + mobile)

**Зачем.** Убирает основную причину падений шага 2 (конфликт телефона) до того, как в Firebase появится запись,
и делает `syncUser` устойчивым к остальным конфликтам.

### 7.1 Новый эндпоинт `POST /auth/check-availability`

**Файлы:**
- `src/modules/auth/dto/check-availability.dto.ts` (новый)
- `src/modules/auth/auth.controller.ts`
- `src/modules/auth/auth.service.ts`

DTO — переиспользуем те же правила, что в `auth-sync-request.dto.ts`, чтобы валидации не разъехались:

```ts
export class CheckAvailabilityDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: '14375556666' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{10,15}$/, {
    message: 'phone must contain 10-15 digits (digits only, no spaces or symbols)',
  })
  phone?: string;
}
```

Метод сервиса:

```ts
async checkAvailability(dto: CheckAvailabilityDto): Promise<{
  emailAvailable: boolean;
  phoneAvailable: boolean;
}> {
  let emailAvailable = true;
  let phoneAvailable = true;

  if (dto.phone) {
    const owner = await this.prisma.user.findUnique({ where: { phone: dto.phone } });
    phoneAvailable = !owner;
  }

  if (dto.email) {
    const normalized = dto.email.trim().toLowerCase();
    const dbOwner = await this.prisma.user.findUnique({ where: { email: normalized } });
    if (dbOwner) {
      emailAvailable = false;
    } else {
      // Firebase — источник правды по занятости email: там могут быть «сироты» без строки в БД.
      try {
        await admin.auth().getUserByEmail(normalized);
        emailAvailable = false;
      } catch (e: any) {
        if (e?.code !== 'auth/user-not-found') throw e;
      }
    }
  }

  return { emailAvailable, phoneAvailable };
}
```

Контроллер — **без** `@UseGuards`, эндпоинт публичный (как `reset-password-request`, `auth.controller.ts:68`),
но обязательно с троттлингом:

```ts
@Post('check-availability')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 10, ttl: 60_000 } })
@HttpCode(HttpStatus.OK)
async checkAvailability(@Body() dto: CheckAvailabilityDto) {
  const result = await this.authService.checkAvailability(dto);
  return successResponse({ data: result, message: 'Availability checked' });
}
```

Паттерн `@UseGuards(ThrottlerGuard) + @Throttle` уже применяется в проекте — см.
`src/modules/offers/offer.controller.ts:40-41`. `BusinessVerificationGuard` (глобальный `APP_GUARD`) пропустит
запрос, так как `req.gate` не будет установлен.

**Про enumeration-риск:** эндпоинт позволяет проверить, зарегистрирован ли email. Новой утечки он не создаёт —
Firebase и так возвращает `auth/email-already-in-use` при попытке регистрации, а `/auth/reset-password-request`
уже публичен. Лимит 10/мин с этим согласован. Если политика ужесточится, эндпоинт можно свести к проверке
только телефона.

### 7.2 `syncUser` не должен падать из-за телефона

**Файл:** `src/modules/auth/auth.service.ts:344-368`

Меняем поведение при **создании** пользователя: конфликт телефона больше не блокирует регистрацию. Создаём
пользователя без телефона и сообщаем об этом клиенту.

```ts
if (!existing) {
  this.logger.log(`Creating new user from Firebase uid=${uid}`, AuthService.name);

  // Конфликт телефона НЕ должен ронять создание: Firebase-запись на этот момент уже существует,
  // и 409 здесь оставляет «сироту» (docs/auth-signup-orphan-fix.md §2.3-A).
  // Клиент проверяет доступность заранее через POST /auth/check-availability; здесь — деградация.
  let phoneToSet = normalizedPhone;
  if (normalizedPhone) {
    const phoneOwner = await this.prisma.user.findUnique({ where: { phone: normalizedPhone } });
    if (phoneOwner) {
      this.logger.warn(
        `Phone ${normalizedPhone} already in use, creating uid=${uid} without phone`,
        AuthService.name,
      );
      phoneToSet = null;
    }
  }
  // ... далее create с phone: phoneToSet
}
```

Проверку в ветке **обновления** (`auth.service.ts:402-408`) оставляем как есть — там `ConflictException`
корректна: пользователь уже существует в БД, сироту это не создаёт, а сообщение доходит до UI профиля.

### 7.3 Идемпотентность и обработка P2002

Заменяем `prisma.user.create` (`auth.service.ts:362`) на `upsert` по `authExternalId` — это защищает от гонки
при двойном сабмите/ретрае:

```ts
const user = await this.prisma.user.upsert({
  where: { authExternalId: uid },
  create: data,
  update: {},
});
```

И оборачиваем в обработку P2002 по email:

```ts
try {
  // upsert ...
} catch (e) {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    const target = (e.meta?.target as string[] | undefined) ?? [];
    if (target.includes('email')) {
      this.logger.error(
        `Email ${email} already linked to another authExternalId (uid=${uid})`,
        AuthService.name,
      );
      throw new ConflictException(
        'This email is already linked to another account. Please contact support.',
      );
    }
    if (target.includes('phone')) {
      // Гонка: телефон заняли между проверкой и вставкой — пересоздаём без него.
      return this.prisma.user.create({ data: { ...data, phone: null } });
    }
  }
  throw e;
}
```

Смысл: **превращаем 500 в осмысленную 409**. После фикса 4 пользователь увидит внятный текст, а после фикса 2
Firebase-запись откатится — то есть сирота не появится даже в этом сценарии.

> **Сознательно отвергнутый вариант:** автоматически перепривязывать существующую строку с этим email к новому
> `authExternalId`. Это дало бы захват аккаунта: email на момент регистрации ещё не подтверждён
> (`emailVerified` приходит из токена, `auth.service.ts:329`), поэтому кто угодно мог бы зарегистрироваться на
> чужой адрес и получить чужую строку в БД. Такие случаи разбираем вручную.

### 7.4 Клиентская часть: pre-flight проверка

**Файлы:** `city-needs-mobile/store/features/auth/authApi.ts`, `auth.thunks.ts`

Новый эндпоинт (обязательно `skipAuth: true` — токена ещё нет, паттерн уже есть у `requestPasswordReset`):

```ts
checkAvailability: builder.mutation<
    { emailAvailable: boolean; phoneAvailable: boolean },
    { email?: string; phone?: string }
>({
    query: (body) => ({ url: '/auth/check-availability', method: 'POST', data: body, skipAuth: true }),
    transformResponse: (response: { data: { emailAvailable: boolean; phoneAvailable: boolean } }) => response.data,
}),
```

В `signUpThunk` — **до** `await signUp(payload)`, то есть до создания Firebase-записи:

```ts
// Pre-flight: проверяем занятость email/телефона ДО createUserWithEmailAndPassword,
// иначе конфликт оставит Firebase-запись без строки в БД (docs/auth-signup-orphan-fix.md §2.3-A).
const availability = await dispatch(
    authApi.endpoints.checkAvailability.initiate({ email: payload.email, phone: payload.phone })
).unwrap()

if (!availability.emailAvailable) {
    throw new Error('This email is already registered. Try signing in instead.')
}
if (!availability.phoneAvailable) {
    throw new Error('This phone number is already registered. Use another number.')
}
```

Так как этот блок стоит до `firebaseUserCreated = true`, откат из фикса 2 здесь корректно не сработает —
удалять нечего.

**Отдельно:** привести верхнюю границу `fullName` в zod-схеме `app/(auth)/sign-up.tsx:24` в соответствие с
бэкендовым `@MaxLength(64)` — `z.string().min(2, ...).max(64, 'Full name is too long')`. Иначе длинное имя
даёт 400 на синке (вектор D).

---

## 8. Сводная таблица изменений

### `city-needs-back-end`

| Файл | Изменение | Фикс |
|---|---|---|
| `src/modules/auth/dto/check-availability.dto.ts` | новый файл | 3 |
| `src/modules/auth/auth.controller.ts` | `POST /auth/check-availability` + throttle | 3 |
| `src/modules/auth/auth.service.ts` | метод `checkAvailability` | 3 |
| `src/modules/auth/auth.service.ts:344-368` | конфликт телефона при создании → деградация вместо 409 | 3 |
| `src/modules/auth/auth.service.ts:362` | `create` → `upsert` + обработка P2002 | 3 |
| `src/modules/auth/auth.swagger.ts` | описание нового эндпоинта | 3 |
| `docs/auth-signup-orphan-fix.md` | этот документ | — |

### `city-needs-mobile`

| Файл | Изменение | Фикс |
|---|---|---|
| `store/features/auth/auth.thunks.ts` | хелпер `fetchMeWithSyncRecovery`, применить в `loginThunk` и `bootstrapAuthThunk` | 1 |
| `services/auth/firebaseAuthError.ts` | `extractApiMessage` + разбор ошибок API в обеих функциях | 4 |
| `services/auth/auth.service.ts` | функция `rollbackSignUp` | 2 |
| `store/features/auth/auth.thunks.ts` | флаги `firebaseUserCreated` / `syncSucceeded` + откат в `signUpThunk` | 2 |
| `store/features/auth/authApi.ts` | эндпоинт `checkAvailability` | 3 |
| `store/features/auth/auth.thunks.ts` | pre-flight проверка в `signUpThunk` | 3 |
| `app/(auth)/sign-up.tsx:24` | `.max(64)` на `fullName` | 3 |

---

## 9. План проверки

### Юнит-тесты (backend, `test/`, паттерн `*.unit-spec.ts`)

- `syncUser`: телефон занят → пользователь создан с `phone = null`, исключения нет.
- `syncUser`: P2002 по `email` → `ConflictException`, а не 500.
- `syncUser`: повторный вызов с тем же `uid` (upsert) → идемпотентно, дубля нет.
- `syncUser`: существующий пользователь + занятый телефон → `ConflictException` (поведение не изменилось).
- `checkAvailability`: свободные email/телефон; занятый телефон; email есть в Firebase, но нет в БД (сирота)
  → `emailAvailable: false`.

### Ручные сценарии

| # | Сценарий | Ожидаемо |
|---|---|---|
| 1 | Регистрация с телефоном, который уже занят другим пользователем | Ошибка **до** создания в Firebase; текст про телефон; в Firebase Console записи нет |
| 2 | Регистрация при выключенном бэкенде (сеть есть, API 5xx) | Firebase-запись создана и **удалена**; повторная регистрация с тем же email проходит |
| 3 | Регистрация с включённым авиарежимом сразу после ввода | Внятная ошибка; при следующем логине аккаунт восстанавливается |
| 4 | Логин существующей сиротой (создать вручную: юзер в Firebase, строку из `users` удалить) | Вход проходит, строка создаётся, попадает на выбор роли |
| 5 | Обычная регистрация без конфликтов | Регресса нет, письмо-верификация уходит |
| 6 | Логин заблокированного пользователя (`status = SUSPENDED`) | «User is suspended», а не «Login failed. Please try again.» |
| 7 | Двойной быстрый тап по «Create an Account» | Один пользователь, дублей нет |

### Проверка логов после деплоя

Грепать по warn'ам, которые добавляются в 7.2/7.3 — это прямая метрика того, как часто конфликт телефона
реально случался:

```
Phone .* already in use, creating uid=
Email .* already linked to another authExternalId
```

---

## 10. Приложение: разбор уже накопленных сирот

Фикс 1 вылечит их автоматически при следующем входе, но полезно понимать масштаб. Одноразовый скрипт
(`scripts/find-orphan-firebase-users.ts`, по образцу существующего `scripts/create-business-logins.ts`):

```ts
// Сверяет Firebase Auth с таблицей users и печатает uid/email, у которых нет строки в БД.
const orphans: { uid: string; email?: string; createdAt: string }[] = [];
let pageToken: string | undefined;

do {
  const page = await admin.auth().listUsers(1000, pageToken);
  const uids = page.users.map((u) => u.uid);
  const known = await prisma.user.findMany({
    where: { authExternalId: { in: uids } },
    select: { authExternalId: true },
  });
  const knownSet = new Set(known.map((u) => u.authExternalId));

  for (const u of page.users) {
    if (!knownSet.has(u.uid)) {
      orphans.push({ uid: u.uid, email: u.email, createdAt: u.metadata.creationTime });
    }
  }
  pageToken = page.pageToken;
} while (pageToken);
```

**Скрипт должен только читать и печатать.** Массовое удаление запускать нельзя: в выборку попадут легитимные
случаи — пользователи в процессе регистрации прямо сейчас и служебные аккаунты из
`scripts/create-business-logins.ts`. Разбирать список глазами, ориентируясь на `createdAt`.
