'use client';
import { connectionFailureMessage } from '@/shared/connection-feedback';
import { useEffect, useRef } from 'react';
import { App } from 'antd';
import { useSearchParams } from 'next/navigation';
import { useAppMutation } from '@/core/query/use-app-query';
import { connectInstagram, disconnectInstagram, removeMonitoringAuthorization, enableMonitoring } from '@/services/connections/connections.actions';

export function useInstagramConnections() {
  const { message } = App.useApp(), parameters = useSearchParams(), notified = useRef('');
  const connect = useAppMutation('connections', connectInstagram, ['connections', 'profiles']);
  const monitoring = useAppMutation('connections', enableMonitoring, ['connections', 'profiles']);
  const disconnect = useAppMutation('connections', disconnectInstagram, ['connections', 'profiles']);
  const disable = useAppMutation('connections', removeMonitoringAuthorization, ['connections', 'profiles']);
  const outcome = parameters.get('connection');
  useEffect(() => {
    if (!outcome || notified.current === outcome) return;
    notified.current = outcome;
    if (outcome === 'monitoring') void message.success('Monitoramento habilitado pela Meta.');
    else if (outcome === 'success') void message.success('Conta do Instagram conectada com sucesso.');
    else void message.error(connectionFailureMessage(parameters.get('reason')));
    const address = new URL(window.location.href); address.searchParams.delete('connection'); address.searchParams.delete('reason'); address.hash = '';
    window.history.replaceState(window.history.state, '', address);
  }, [outcome, message, parameters]);
  return {
    connecting: connect.isPending || monitoring.isPending, disconnecting: disconnect.isPending || disable.isPending,
    start: async (id?: string) => {
      try { const result = await connect.mutateAsync(id); window.location.assign(result.authorizationUrl); }
      catch (error) { void message.error(error instanceof Error ? error.message : 'Não foi possível iniciar a conexão.'); }
    },
    enableMonitoring: async (id: string) => {
      try { const result = await monitoring.mutateAsync(id); window.location.assign(result.authorizationUrl); }
      catch (error) { void message.error(error instanceof Error ? error.message : 'Não foi possível habilitar o Monitoramento.'); }
    },
    disableMonitoring: async (id: string) => {
      try { await disable.mutateAsync(id); void message.success('Autorização de Monitoramento removida.'); }
      catch (error) { void message.error(error instanceof Error ? error.message : 'Não foi possível remover a autorização.'); }
    },
    disconnect: async (id: string) => {
      try { await disconnect.mutateAsync(id); void message.success('Conta desconectada.'); }
      catch (error) { void message.error(error instanceof Error ? error.message : 'Não foi possível desconectar.'); }
    },
  };
}
