export const apiAssetUrl = (path: string): string =>
  `/api/assets${path}`;
export const imageUrl = (source?: string | null): string => source ? apiAssetUrl(`/images?src=${encodeURIComponent(source)}`) : '';
export const instagramProfileUrl = (username?: string | null): string | undefined =>
  username && /^[A-Za-z0-9._]{1,30}$/.test(username) ? `https://www.instagram.com/${username}/` : undefined;
