'use client';

import { useState } from 'react';
import { Button, ConfigProvider, Drawer, Input, Tag, theme } from 'antd';
import { deleteJevFromDrawer, readJevSettings, saveJevFromDrawer } from '@/app/actions';
import type { JevSettings } from '@/services/settings/settings.types';

export function JevSettingsDrawer() {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<JevSettings | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function show() {
    setOpen(true);
    setError('');
    try { setSettings(await readJevSettings()); }
    catch { setError('Não foi possível carregar as configurações.'); }
  }

  async function save() {
    setBusy(true);
    setError('');
    try { setSettings(await saveJevFromDrawer(key)); setKey(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar a chave.'); }
    finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try { setSettings(await deleteJevFromDrawer()); }
    catch { setError('Não foi possível remover a chave.'); }
    finally { setBusy(false); }
  }

  return <ConfigProvider theme={{ algorithm: theme.darkAlgorithm, token: {
    colorPrimary: '#a892ff', colorBgElevated: '#1b1e2b', colorBgContainer: '#1b1e2b',
    colorBorder: '#34394a', colorText: '#f5f6fa', borderRadius: 5,
  } }}>
    <Button className="settingsTrigger" onClick={show}>Configurações</Button>
    <Drawer title="Configurações" placement="right" size={420} open={open} onClose={() => setOpen(false)}
      className="jevSettingsDrawer" destroyOnHidden>
      <div className="flex flex-col gap-6 text-sm">
        <div>
          <div className="mb-3 text-[11px] font-semibold tracking-[.16em] text-[#a892ff]">INTEGRAÇÃO</div>
          <div className="text-xl font-semibold text-[#f5f6fa]">JEV AI</div>
          <p className="mb-0 mt-2 text-sm leading-6 text-[#a4aabb]">Insira sua chave para habilitar a análise dos perfis.</p>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-[5px] border border-[#34394a] p-3">
          <span className="text-xs text-[#a4aabb]">Estado da conexão</span>
          <Tag color={settings?.configured ? 'success' : 'default'} className="mr-0">
            {settings === null ? 'Carregando' : settings.configured ? 'Configurada' : 'Não configurada'}
          </Tag>
        </div>
        {settings?.source === 'environment' && <p className="m-0 text-xs leading-5 text-[#a4aabb]">A chave atual está configurada no servidor.</p>}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-[#d5d8e3]" htmlFor="jev-key">Chave da API</label>
          <Input.Password id="jev-key" value={key} onChange={event => setKey(event.target.value)}
            autoComplete="off" placeholder="Cole sua chave JEV AI" maxLength={512} />
          <p className="m-0 text-xs leading-5 text-[#a4aabb]">Armazenada criptografada. O valor salvo não é exibido.</p>
        </div>
        {error && <p className="m-0 text-xs text-[#ff9e9e]" role="alert">{error}</p>}
        <Button type="primary" block loading={busy} disabled={key.trim().length < 12} onClick={save}>Salvar chave</Button>
        {settings?.source === 'dashboard' && <Button danger type="text" block disabled={busy} onClick={remove}>Remover chave salva</Button>}
      </div>
    </Drawer>
  </ConfigProvider>;
}
