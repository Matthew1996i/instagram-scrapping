import Link from 'next/link';
import { configureJev, removeJev } from '@/app/actions';
import { getJevSettings } from '@/services/settings/settings.service';
import { date } from '@/shared/format';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const settings = await getJevSettings();
  return <div className="shell"><Link href="/" className="back">← Voltar ao painel</Link><section className="hero"><p className="eyebrow">CONFIGURAÇÕES</p><h1>Chave do JEV AI</h1><p>Use sua chave TypeSafe para analisar os perfis coletados.</p></section>
    <section className="card settingsCard"><div className="sectionHead"><h2>Conexão JEV</h2><span className={settings.configured ? 'configured' : 'unconfigured'}>{settings.configured ? '● Configurada' : '○ Não configurada'}</span></div><p className="muted">{settings.source === 'dashboard' ? `Salva pelo painel em ${date(settings.updatedAt)}` : settings.source === 'environment' ? 'Configurada no ambiente do servidor' : 'A análise ficará disponível após salvar uma chave.'}</p><form action={configureJev} className="keyForm"><label>Chave da API JEV<input name="key" type="password" minLength={12} maxLength={512} autoComplete="off" placeholder="Cole sua chave JEV" required /></label><button type="submit">Salvar chave</button></form><p className="hint">A chave é enviada ao servidor, armazenada criptografada e nunca exibida aqui.</p>{settings.source === 'dashboard' && <form action={removeJev}><button type="submit" className="secondary">Remover chave salva</button></form>}</section></div>;
}
