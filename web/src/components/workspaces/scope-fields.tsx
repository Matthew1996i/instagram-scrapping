'use client';
import { Select, Switch } from 'antd';
export function ScopeFields({ value, onChange, names }: { value: string[] | null; onChange: (value: string[] | null) => void; names: string[] }) {
  return <section className="workspace-scope"><div className="workspace-scope-toggle"><div><strong>Todos os perfis do workspace</strong><p>Aplicar o acesso concedido pelos grupos a todos os perfis.</p></div><Switch checked={value === null} onChange={all => onChange(all ? null : [])} /></div>
    {value !== null && <label>Perfis autorizados<Select mode="multiple" value={value} onChange={onChange} options={names.map(name => ({ value: name, label: `@${name}` }))} placeholder="Selecione os perfis" /><small>Sem seleção, nenhum perfil será disponibilizado.</small></label>}
  </section>;
}
