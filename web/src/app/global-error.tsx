'use client';
import { ErrorState } from '@/components/feedback/error-state';
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <html lang="pt-BR"><body style={{ margin: 0 }}><ErrorState fullPage onRetry={reset} /></body></html>;
}
