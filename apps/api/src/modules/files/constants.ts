export const FILES_ALLOWED_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/heic',
  'application/pdf',
];

export const AVATAR_ALLOWED_CONTENT_TYPES = FILES_ALLOWED_CONTENT_TYPES.filter((type) =>
  type.startsWith('image/'),
);

export const FILES_MAX_SIZE = 5 * 1024 * 1024;
export const AVATAR_MAX_SIZE = 2 * 1024 * 1024;
