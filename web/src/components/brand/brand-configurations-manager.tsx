'use client';
import { useState } from 'react';
import { useAppMutation, useAppQuery } from '@/core/query/use-app-query';
import { App, Button, Input } from 'antd';
import { Plus, Search, Pencil, Trash2 } from 'lucide-react';
import { DataTable } from '@/components/table/data-table';
import { TableAction } from '@/components/table/table-action';
import { ConfirmTableAction } from '@/components/table/confirm-table-action';
import { TableEmptyState } from '@/components/feedback/table-empty-state';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { canBrandAction } from '@/services/workspaces/workspaces.types';
import { readBrandConfigurations, removeConfiguration } from '@/services/brand/brand.actions';
import type { BrandConfiguration as Configuration } from '@/services/brand/brand.types';
import type { Registration } from '@/services/profiles/profiles.types';
import { BrandConfiguration } from './brand-configuration';
import './brand-configurations.css';

export function BrandConfigurationsManager({ initialConfigurations, profiles }: {
  initialConfigurations: Configuration[]; profiles: Registration[];
}) {
  const { context } = useWorkspace(), { message } = App.useApp();
  const can = (action: 'create' | 'update' | 'select' | 'delete') => canBrandAction(context?.workspace, action);
  const configurationsQuery = useAppQuery('brand', ['configurations'], readBrandConfigurations, { initialData: initialConfigurations });
  const configurations = configurationsQuery.data ?? initialConfigurations;
  const deleteMutation = useAppMutation('brand', removeConfiguration);
  const [editor, setEditor] = useState<Configuration | 'new' | null>(null), [search, setSearch] = useState('');
  const rows = configurations.filter(configuration => `${configuration.name} ${configuration.usernames.join(' ')}`.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')));
  return <section className="shell profilesShell workspace-settings"><div className="workspace-table-section">
    <div className="profiles-toolbar"><div className="brand-configurations-toolbar">
      <Input value={search} onChange={event => setSearch(event.target.value)} prefix={<Search size={15} />} placeholder="Buscar perfil de análise…" allowClear aria-label="Buscar perfil de análise" />
      {can('create') && <Button type="primary" icon={<Plus size={15} />} onClick={() => setEditor('new')}>Novo perfil</Button>}
    </div></div>
    <DataTable<Configuration> rows={rows} rowKey="_id" resetKey={search} rowLabel="perfis de análise" scrollWidth={700}
      onRow={configuration => can('update') ? {
        tabIndex: 0, className: 'brand-configuration-editable-row', 'aria-label': `Editar ${configuration.name}`,
        onClick: event => { if (!(event.target as HTMLElement).closest('button, a, input, [role="dialog"]')) setEditor(configuration); },
        onKeyDown: event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setEditor(configuration); } },
      } : {}}
      emptyText={<TableEmptyState filtered={!!search.trim()} title={search.trim() ? 'Nenhum perfil de análise encontrado' : 'Nenhum perfil de análise cadastrado'}
        description={search.trim() ? 'Tente outro nome ou limpe a busca.' : 'Crie um agrupamento de perfis para acompanhar sua marca.'} actionLabel={search.trim() ? 'Limpar busca' : 'Novo perfil'}
        onAction={search.trim() ? () => setSearch('') : can('create') ? () => setEditor('new') : undefined} />}
      columns={[
        { title: 'Nome', key: 'name', dataIndex: 'name', width: 250 },
        { title: 'Perfis de Instagram', render: (_, configuration) => configuration.usernames.map(username => `@${profiles.find(profile => profile.username === username)?.instagram_username || username}`).join(', ') },
        { title: 'Ações', key: 'actions', className: 'table-actions-column', width: 88, render: (_, configuration) => <div className="workspace-row-actions">
          {can('update') && <TableAction label={`Editar ${configuration.name}`} icon={<Pencil size={15} />} onClick={() => setEditor(configuration)} />}
          {can('delete') && <ConfirmTableAction label={`Excluir ${configuration.name}`} title="Excluir este perfil de análise?" description="Somente o agrupamento será excluído. Os perfis de Instagram e os dados coletados serão preservados."
            icon={<Trash2 size={15} />} onConfirm={async () => { try { await deleteMutation.mutateAsync(configuration._id); message.success('Perfil de análise excluído.'); } catch (error) { message.error(error instanceof Error ? error.message : 'Não foi possível excluir.'); } }} />}
        </div> },
      ]} />
  </div>{editor && <BrandConfiguration key={editor === 'new' ? 'new' : editor._id} configuration={editor === 'new' ? null : editor} profiles={profiles}
    onClose={() => setEditor(null)} onSave={() => setEditor(null)} />}</section>;
}
