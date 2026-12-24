export const AVATAR_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export const AVATAR_MAX_SIZE = 2 * 1024 * 1024;

/** Tenant files v2: single upload limit (buffered in memory, so keep it small). */
export const FILES_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Detected content types accepted for tenant files, mapped to the storage key extension. */
export const FILE_EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
};

export const FILE_ALLOWED_CONTENT_TYPES = Object.keys(FILE_EXTENSION_BY_CONTENT_TYPE);

export const FILE_SIGNED_URL_TTL_SECONDS = 10 * 60;

/** Direct upload intentions hold quota and their signed PUT URL for this long. */
export const FILE_UPLOAD_INTENT_TTL_SECONDS = 10 * 60;

/** Flat avatar keys kept publicly readable by the legacy `GET /files/:key` route. */
export const PUBLIC_FLAT_KEY_RE = /^[0-9a-f-]{36}\.(png|jpg|jpeg|webp)$/;

export const TENANT_FILE_FILENAME_RE = /^[0-9a-f-]{36}\.(png|jpg|jpeg|webp|heic)$/;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;