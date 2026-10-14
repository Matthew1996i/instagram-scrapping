'use client';
import { ErrorState } from '@/components/feedback/error-state';
import { useOperationError } from '@/components/layout/use-operation-error';
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useOperationError(error, 'Não foi possível carregar esta página. Tente novamente.');
  return <ErrorState fullPage onRetry={reset} />;
}
