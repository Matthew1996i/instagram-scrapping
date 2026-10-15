export const apiAssetUrl = (path: string): string =>
  `/api/assets${path}`;
export const imageUrl = (source?: string | null, width: 64 | 96 | 160 | 320 | 640 | 1080 = 640): string => source ? apiAssetUrl(`/images?src=${encodeURIComponent(source)}&width=${width}`) : '';
export const instagramProfileUrl = (username?: string | null): string | undefined =>
  username && /^[A-Za-z0-9._]{1,30}$/.test(username) ? `https://www.instagram.com/${username}/` : undefined;
