'use client';
import { useOperationError } from '@/components/layout/use-operation-error';

import { Settings } from 'lucide-react';
import { useState } from 'react';
import { useAppMutation, useAppQuery } from '@/core/query/use-app-query';
import { AppDrawer } from '@/components/drawer/app-drawer';
import { Button, ConfigProvider, Input, Tag, theme } from 'antd';
import { deleteJevFromDrawer, readJevSettings, saveJevFromDrawer } from '@/app/actions';

export function JevSettingsDrawer() {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const query = useAppQuery('settings', ['jev'], readJevSettings, { enabled: open });
  const saveMutation = useAppMutation('settings', saveJevFromDrawer, ['settings', 'profiles', 'brand']);
  const deleteMutation = useAppMutation('settings', deleteJevFromDrawer, ['settings', 'profiles', 'brand']);
  const settings = query.data ?? null, busy = saveMutation.isPending || deleteMutation.isPending;
  useOperationError(query.error?.message || saveMutation.error?.message || deleteMutation.error?.message);
  const show = () => setOpen(true);
  const save = async () => { try { await saveMutation.mutateAsync(key); setKey(''); } catch { /* Error is displayed above. */ } };
  const remove = async () => { try { await deleteMutation.mutateAsync(); } catch { /* Error is displayed above. */ } };

  return <ConfigProvider theme={{ algorithm: theme.defaultAlgorithm, token: {
    colorBgElevated: '#ffffff', colorBgContainer: '#ffffff',
    colorBorder: '#ececea', colorText: '#111210', borderRadius: 8,
  } }}>
    <Button className="settingsTrigger" onClick={show} icon={<Settings size={16} strokeWidth={1.7} />} aria-label="Abrir configurações"><span>Configurações</span></Button>
    <AppDrawer title="Configurações" placement="right" size={420} open={open} onClose={() => setOpen(false)}
      className="jevSettingsDrawer" destroyOnHidden>
      <div className="flex flex-col gap-6 text-sm">
        <div>
          <div className="mb-3 text-[11px] font-semibold tracking-[.16em] text-[var(--accent)]">INTEGRAÇÃO</div>
          <div className="text-xl font-semibold text-[var(--text-primary)]">JEV AI</div>
          <p className="mb-0 mt-2 text-sm leading-6 text-[var(--text-secondary)]">Insira sua chave para habilitar a análise dos perfis.</p>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] p-3">
          <span className="text-xs text-[var(--text-secondary)]">Estado da conexão</span>
          <Tag color={settings?.configured ? 'success' : 'default'} className="mr-0">
            {settings === null ? 'Carregando' : settings.configured ? 'Configurada' : 'Não configurada'}
          </Tag>
        </div>
        {settings?.source === 'environment' && <p className="m-0 text-xs leading-5 text-[var(--text-secondary)]">A chave atual está configurada no servidor.</p>}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-[var(--text-primary)]" htmlFor="jev-key">Chave da API</label>
          <Input.Password id="jev-key" value={key} onChange={event => setKey(event.target.value)}
            autoComplete="off" placeholder="Cole sua chave JEV AI" maxLength={512} />
          <p className="m-0 text-xs leading-5 text-[var(--text-secondary)]">Armazenada criptografada. O valor salvo não é exibido.</p>
        </div>

        <Button type="primary" block loading={busy} disabled={key.trim().length < 12} onClick={save}>Salvar chave</Button>
        {settings?.source === 'dashboard' && <Button danger type="text" block disabled={busy} onClick={remove}>Remover chave salva</Button>}
      </div>
    </AppDrawer>
  </ConfigProvider>;
}
