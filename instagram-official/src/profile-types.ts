export type OfficialMedia = { id: string; media_type?: string; media_url?: string; thumbnail_url?: string;
  permalink?: string; timestamp?: string; caption?: string; like_count?: number; comments_count?: number;
  children?: { data?: OfficialMedia[] } };
export type OfficialProfile = { id: string; username: string; name?: string; biography?: string; website?: string;
  profile_picture_url?: string; followers_count?: number; follows_count?: number; media_count?: number; media?: { data?: OfficialMedia[] } };
export type ProfilePreview = { username: string; name: string; biography: string; followers: number | null;
  posts: number | null; imageUrl: string | null; fetchedAt: string; provider: 'meta' };
