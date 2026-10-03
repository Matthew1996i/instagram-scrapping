'use client';

import type { ReactNode } from 'react';

export function OpenInstagramProfile({ username, children, className, label }: {
  username: string; children: ReactNode; className?: string; label: string;
}) {
  return <button type="button" className={className} aria-label={label}
    onClick={() => window.open(`https://www.instagram.com/${encodeURIComponent(username)}/`, '_blank', 'noopener,noreferrer')}>
    {children}
  </button>;
}
