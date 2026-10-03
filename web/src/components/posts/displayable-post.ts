import type { Post } from '@/services/profiles/profiles.types';

export function isDisplayablePost(post: Post): boolean {
  return post.readyForDisplay === true;
}
