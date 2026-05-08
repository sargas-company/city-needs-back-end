// ─── Image ───────────────────────────────────────────────────────────────────

export const CHAT_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export const CHAT_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);

// ─── File ─────────────────────────────────────────────────────────────────────

export const CHAT_FILE_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

export const CHAT_FILE_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.txt']);

// ─── Unified (public API — used by controller fileFilter & service validation) ─

export const CHAT_ATTACHMENT_ALLOWED_MIME_TYPES = new Set([
  ...CHAT_IMAGE_MIME_TYPES,
  ...CHAT_FILE_MIME_TYPES,
]);

export const CHAT_ATTACHMENT_ALLOWED_EXTENSIONS = new Set([
  ...CHAT_IMAGE_EXTENSIONS,
  ...CHAT_FILE_EXTENSIONS,
]);

// ─── Human-readable labels for validation error messages ─────────────────────

export const SUPPORTED_ATTACHMENT_TYPES_LABEL = 'jpeg, png, webp, heic, heif, pdf, doc, docx, txt';

export const SUPPORTED_ATTACHMENT_EXTENSIONS_LABEL =
  'jpg, jpeg, png, webp, heic, heif, pdf, doc, docx, txt';

// ─── Limits ───────────────────────────────────────────────────────────────────

export const CHAT_ATTACHMENT_MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

export const CHAT_ATTACHMENT_MAX_FILENAME_LENGTH = 255;

export const CHAT_UPLOAD_CLEANUP_CRON = '0 */6 * * *';
