'use client';
import { useEffect } from 'react';
import { App } from 'antd';
export function useOperationError(error: unknown, fallback = 'Não foi possível concluir a operação.') {
  const { message } = App.useApp();
  useEffect(() => { if (error) message.error({ content: typeof error === 'string' ? error : fallback, key: fallback }); }, [error, fallback, message]);
}
