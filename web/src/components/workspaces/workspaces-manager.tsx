'use client';
import { useState } from 'react';
import { Button } from 'antd';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { TableAction } from '@/components/table/table-action';
import { WorkspaceTable } from './workspace-table';
import { TableToolbar } from '@/components/layout/table-toolbar';
import { TableEmptyState } from '@/components/feedback/table-empty-state';
import { WorkspaceNameDrawer } from '@/components/layout/workspace-name-drawer';
import { DeleteWorkspaceDrawer } from './delete-workspace-drawer';
import type { WorkspaceListItem } from '@/services/workspaces/workspaces.types';
import { useAppQuery } from '@/core/query/use-app-query';
import { readWorkspaces } from '@/services/workspaces/workspaces.actions';
import { useOperationError } from '@/components/layout/use-operation-error';
export const WorkspacesManager = ({ workspaces: initialWorkspaces, userId, activeId }: { workspaces: WorkspaceListItem[]; userId: string; activeId: string }) => {
  const query = useAppQuery('workspaces', ['list'], readWorkspaces, { initialData: initialWorkspaces });
  const workspaces = query.data ?? initialWorkspaces;
  useOperationError(query.error?.message);
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all');
  const [editor, setEditor] = useState<WorkspaceListItem | 'create'>(), [deleting, setDeleting] = useState<WorkspaceListItem>();
  const filtered = !!search.trim() || filter !== 'all';
  const rows = workspaces.filter(workspace => workspace.name.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')) && (filter === 'all' || (filter === 'owned' ? workspace.ownerId === userId : workspace.ownerId !== userId)));
  const clear = () => { setSearch(''); setFilter('all'); };
  return <section className="shell profilesShell workspace-settings"><div className="workspace-table-section">
    <div className="profiles-toolbar"><TableToolbar search={search} onSearch={setSearch} placeholder="Buscar workspace…" filter={filter} onFilter={setFilter} filterLabel="Filtrar workspaces"
      options={[{ value: 'all', label: 'Todos os workspaces' }, { value: 'owned', label: 'Meus workspaces' }, { value: 'shared', label: 'Compartilhados comigo' }]}
      action={<Button type="primary" icon={<Plus size={15} />} onClick={() => setEditor('create')}>Criar workspace</Button>} /></div>
    <WorkspaceTable<WorkspaceListItem> rowKey="_id" resetKey={`${search}:${filter}`} rows={rows} rowLabel="workspaces" emptyText={<TableEmptyState filtered={filtered} title={filtered ? 'Nenhum workspace encontrado' : 'Crie seu primeiro workspace'} description={filtered ? 'Limpe os filtros ou busque por outro nome.' : 'Organize os perfis e os acessos da sua equipe em um espaço próprio.'} actionLabel={filtered ? 'Limpar filtros' : 'Criar workspace'} onAction={filtered ? clear : () => setEditor('create')} />}
      columns={[
        { title: 'Workspace', dataIndex: 'name', render: (name, workspace) => <span>{name}{workspace._id === userId && <small className="workspace-list-badge">Pessoal</small>}</span> },
        { title: 'Seu acesso', render: (_, workspace) => workspace.ownerId === userId ? 'Proprietário' : 'Membro' },
        { title: 'Em uso', width: 120, render: (_, workspace) => workspace._id === activeId ? 'Workspace atual' : '—' },
        { title: 'Ações', key: 'actions', className: 'table-actions-column', width: 88, render: (_, workspace) => <div className="workspace-row-actions">
          {workspace.canEdit && <TableAction label="Editar workspace" aria-label={`Editar workspace ${workspace.name}`} icon={<Pencil size={15} />} onClick={() => setEditor(workspace)} />}
          {workspace.ownerId === userId && <TableAction label="Excluir workspace" aria-label={`Excluir workspace ${workspace.name}`} hint={workspace._id === userId ? 'O workspace pessoal é o espaço padrão da sua conta.' : undefined} icon={<Trash2 size={15} />} danger disabled={!workspace.canDelete} onClick={() => setDeleting(workspace)} />}
        </div> },
      ]} />
  </div>{editor && <WorkspaceNameDrawer mode={editor === 'create' ? 'create' : 'edit'} workspaceId={editor === 'create' ? undefined : editor._id} initialName={editor === 'create' ? '' : editor.name} navigateAfterCreate={false} onClose={() => setEditor(undefined)} />}
    {deleting && <DeleteWorkspaceDrawer workspace={deleting} onClose={() => setDeleting(undefined)} />}
  </section>;
};
