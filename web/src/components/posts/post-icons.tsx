import { Clapperboard, Heart, Image, LayoutGrid, MessageCircle, Play, Repeat2, Send } from 'lucide-react';

const iconProps = { size: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;

export const HeartIcon = () => <Heart {...iconProps} />;
export const CommentIcon = () => <MessageCircle {...iconProps} />;
export const ShareIcon = () => <Send {...iconProps} />;
export const RepostIcon = () => <Repeat2 {...iconProps} />;
export const PlayIcon = () => <Play {...iconProps} />;
export const GridIcon = () => <LayoutGrid {...iconProps} />;
export const ReelIcon = () => <Clapperboard {...iconProps} />;
export const PostIcon = () => <Image {...iconProps} />;
