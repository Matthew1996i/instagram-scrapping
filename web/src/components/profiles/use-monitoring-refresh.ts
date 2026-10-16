'use client';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useQueryScope } from '@/core/query/query-provider';
import { applyMonitoringProfileUpdate, type MonitoringProfileUpdate } from '@/shared/monitoring-profile-update';
import type { Registration } from '@/services/profiles/profiles.types';
import { queryKeys } from '@/core/query/query-client';
export function useMonitoringRefresh(enabled: boolean) {
  const client = useQueryClient(), scope = useQueryScope();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!enabled) return;
    const stream = new EventSource('/api/monitoring-live');
    const refresh = () => void client.invalidateQueries({ queryKey: queryKeys.resource(scope, 'profiles', ['list']) });
    stream.onmessage = event => {
      let payload: { state?: string; message?: string; profile?: MonitoringProfileUpdate };
      try { payload = JSON.parse(event.data); } catch { return; }
      if (payload.state === 'refreshing') setRefreshing(true);
      if (payload.state === 'updated' && payload.profile) client.setQueryData<Registration[]>(queryKeys.resource(scope, 'profiles', ['list']), rows => applyMonitoringProfileUpdate(rows, payload.profile!));
      if (payload.state === 'profile_error') setError(payload.message || 'Não foi possível atualizar este perfil pela Meta.');
      if (['complete', 'partial', 'read_only', 'unavailable'].includes(payload.state || '')) {
        stream.close(); setRefreshing(false); refresh();
        if (payload.state === 'unavailable') setError('Não foi possível iniciar a atualização dos perfis.');
      }
    };
    stream.onerror = () => { stream.close(); setRefreshing(false); setError('A atualização dos perfis foi interrompida.'); };
    return () => stream.close();
  }, [client, scope, enabled]);
  return { refreshing, error };
}
