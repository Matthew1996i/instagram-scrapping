import type { ReactNode } from 'react';

function Icon({ children }: { children: ReactNode }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

export const HeartIcon = () => <img className="flaticonIcon" src="/icons/heart.png" alt="" aria-hidden="true" />;
export const CommentIcon = () => <img className="flaticonIcon" src="/icons/comment.png" alt="" aria-hidden="true" />;
export const ShareIcon = () => <img className="flaticonIcon" src="/icons/share.png" alt="" aria-hidden="true" />;
export const RepostIcon = () => <Icon><path d="m16 3 4 4-4 4M20 7H7a3 3 0 0 0-3 3v1m4 10-4-4 4-4M4 17h13a3 3 0 0 0 3-3v-1" /></Icon>;
export const PlayIcon = () => <Icon><path d="m8 5 11 7-11 7V5Z" /></Icon>;
export const GridIcon = () => <Icon><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></Icon>;
export const ReelIcon = () => <Icon><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M8 3l4 6m4-6 4 6m-10 3 5 3-5 3v-6Z" /></Icon>;
export const PostIcon = () => <Icon><rect x="3" y="3" width="18" height="18" rx="2" /><path d="m6 17 4-4 3 3 3-5 2 3" /></Icon>;
