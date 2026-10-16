export type ConnectedComment = { id: string; mediaId: string; shortcode: string | null; caption: string; text: string; username: string | null; createdAt: string; likes: number | null; parentId: string | null };
export type ConnectedComments = { status: 'available' | 'partial' | 'permission_required' | 'unavailable'; comments: ConnectedComment[]; publications: number; fetchedAt: string };
export type CommentSentiment = import('@/services/profiles/profiles.types').PeriodAnalysis & { coverage: 'available' | 'partial'; sourceTotal: number };
