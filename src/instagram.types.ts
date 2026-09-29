export interface Profile {
  username: string;
  url: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  links: Array<{ shortcode: string; type: 'post' | 'reel'; url: string }>;
  fetchedAt: string;
}

export interface Media {
  shortcode: string;
  type: 'post' | 'reel';
  url: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  videoUrl: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  mediaId?: string | null;
  caption?: string | null;
  owner?: Account | null;
  location?: Location | null;
  metrics?: Metrics;
  assets?: MediaAsset[];
  hashtags?: string[];
  mentions?: string[];
  accessibilityCaption?: string | null;
  commentsDisabled?: boolean | null;
  likeCountHidden?: boolean | null;
  isPaidPartnership?: boolean | null;
  detailsAvailable?: boolean;
}

export interface Comment {
  id: string;
  username: string;
  url: string | null;
  postUrl: string | null;
  profileUrl: string | null;
  text: string;
  createdAt: string | null;
  likeCount: number | null;
  author?: Account | null;
  parentId?: string | null;
  replyCount?: number | null;
}

export interface Account {
  instagramId: string | null;
  username: string;
  url: string;
  fullName: string | null;
  profilePictureUrl: string | null;
  isVerified: boolean | null;
  isPrivate: boolean | null;
}

export interface Location {
  id: string;
  url: string;
  name: string | null;
  latitude: number | null;
  longitude: number | null;
  countryCode: string | null;
  countrySource: 'instagram' | 'coordinates' | 'unconfirmed';
}

export interface Metrics {
  likeCount: number | null;
  commentCount: number | null;
  shareCount: number | null;
  repostCount: number | null;
  viewCount: number | null;
  playCount: number | null;
  saveCount: number | null;
}

export interface MediaAsset {
  position: number;
  mediaId: string | null;
  type: 'image' | 'video';
  imageUrl: string | null;
  videoUrl: string | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  accessibilityCaption: string | null;
}

export interface CollectionCoverage {
  status: 'complete' | 'partial' | 'unavailable';
  collected: number;
  nextCursor: string | null;
  reason: string | null;
}

export interface CommentsResult {
  shortcode: string;
  comments: Comment[];
  coverage: CollectionCoverage;
  repliesCoverage: CollectionCoverage;
  partial: boolean;
}

export interface LikesResult {
  shortcode: string;
  users: Account[];
  coverage: CollectionCoverage;
  partial: boolean;
}

export interface MediaAnalysis {
  media: Media;
  comments: CommentsResult;
  likes: LikesResult;
}
