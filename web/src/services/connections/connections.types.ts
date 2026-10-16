export type InstagramConnection = { monitoringAuthorized?: boolean; imageUrl?: string | null; _id: string; instagramId: string; username: string; name: string; pageId: string; pageName: string;
  connectedAt: string; updatedAt: string; status: 'connected' | 'disconnected' };
export type ConnectionsResult = { configured: boolean; connections: InstagramConnection[] };
export type ProfilePreview = { username: string; name: string; biography: string; followers: number | null; posts: number | null;
  imageUrl: string | null; fetchedAt: string; provider: 'meta' };

export type ConnectedProfile = { monitoringAuthorized?: boolean; connectionId: string; instagramId: string; username: string; name: string;
  connectedAt: string; updatedAt: string; imageUrl: string | null; followers: number | null; posts: number | null;
  fetchedAt: string | null; available: boolean; error: string | null };
export type ConnectedProfileDetails = { connectionId?: string; username: string; name: string; biography: string; imageUrl: string | null;
  followers: number | null; following: number | null; posts: number | null; fetchedAt: string;
  publications: Array<{ id: string; type: string | null; caption: string; publishedAt: string | null;
    likes: number | null; comments: number | null; imageUrl: string | null }> };
export type AccountInsights = { limitation?: 'outside_retention' | 'unique_totals_unavailable'; range?: { from: string; to: string }; dailyGrowth: Array<{ at: string; follows: number | null; unfollows: number | null; net: number | null }>; growth: { follows: number | null; unfollows: number | null; net: number | null }; status: 'available' | 'permission_required' | 'unavailable'; fetchedAt: string;
  totals: Record<'views' | 'reach' | 'total_interactions' | 'accounts_engaged' | 'likes' | 'comments' | 'saves' | 'shares' | 'profile_links_taps', number | null>;
  reach: Array<{ at: string; value: number }> };
