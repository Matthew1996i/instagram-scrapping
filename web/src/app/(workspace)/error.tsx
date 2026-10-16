'use client';
import { ErrorState } from '@/components/feedback/error-state';
import { useOperationError } from '@/components/layout/use-operation-error';
export default function WorkspaceError({ error, reset }: { error: Error; reset: () => void }) {
  useOperationError(error, 'Não foi possível carregar esta página. Tente novamente.');
  return <ErrorState onRetry={reset} />;
}
