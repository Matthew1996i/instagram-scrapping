'use client';
import { TableEmptyState } from '@/components/feedback/table-empty-state';
import { WorkspaceTable } from './workspace-table';
import { TableToolbar } from '@/components/layout/table-toolbar';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { TableAction } from '@/components/table/table-action';
import { ConfirmTableAction } from '@/components/table/confirm-table-action';
import { useState } from 'react';
import { AppDrawer } from '@/components/drawer/app-drawer';
import { Button, Input, Tree } from 'antd';
import { canConfigure, type Management, type Role } from '@/services/workspaces/workspaces.types';
export const RoleManager = ({ data, save, busy }: { data: Management; busy: boolean; save: (resource: string, method: string, id: string | undefined, input: unknown) => Promise<boolean> }) => {
  const [item, setItem] = useState<Role>();
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all');
  const areas: Record<string, string> = { profiles: 'Perfis e métricas', analysis: 'Análises', brand: 'Marca', connections: 'Conexões do Instagram', configuration: 'Configurações' };
  const configurationAreas = { workspace: 'Workspace', groups: 'Grupos', 'access-profiles': 'Permissões', users: 'Usuários e convites' };
  const leaves = (prefix: string) => Object.entries(data.permissions).filter(([key]) => key.startsWith(prefix)).map(([key, description]) => ({ key, title: <span className="permission-tree-label">{description}</span> }));
  const tree = Object.entries(areas).map(([area, title]) => ({ key: `area:${area}`, title, children: area === 'configuration' ? Object.entries(configurationAreas).map(([category, label]) => ({ key: `category:${category}`, title: label, children: leaves(`configuration:${category}:`) })) : leaves(`${area}:`) }));
  const filtered = !!search.trim() || filter !== 'all';
  const openCreate = () => setItem({ _id: '', name: '', permissions: [] });
  const rows = data.roles.filter(role => role.name.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')) && (filter === 'all' || role.permissions.includes(filter)));
  return <><div className="workspace-table-section"><div className="profiles-toolbar"><TableToolbar search={search} onSearch={setSearch} placeholder="Buscar conjunto de permissões…" filter={filter} onFilter={setFilter} filterLabel="Filtrar por permissão" options={[{ value: 'all', label: 'Todas as permissões' }, ...Object.entries(data.permissions).map(([value, label]) => ({ value, label }))]} action={canConfigure(data.workspace, 'write', 'access-profiles') && <Button icon={<Plus size={15} />}  type="primary" onClick={openCreate}>Criar conjunto de permissões</Button>} /></div>
    <WorkspaceTable resetKey={`${search}:${filter}`} emptyText={<TableEmptyState filtered={filtered} title={filtered ? 'Nenhum resultado encontrado' : 'Nenhum conjunto de permissões criado'} description={filtered ? 'Tente outro termo ou limpe os filtros para ver todos os registros.' : 'Defina as permissões da equipe. Você pode associar os grupos depois.'} actionLabel={filtered ? 'Limpar filtros' : 'Criar conjunto de permissões'} onAction={filtered ? () => { setSearch(''); setFilter('all'); } : canConfigure(data.workspace, 'write', 'access-profiles') ? openCreate : undefined} />} rowKey="_id" rows={rows} columns={[{ title: 'Conjunto de permissões', dataIndex: 'name', width: 220 },
      { title: 'Permissões', render: (_, role: Role) => role.permissions.map(p => data.permissions[p]).join(', ') },
      { title: 'Ações', key: 'actions', className: 'table-actions-column', width: 88, render: (_, role: Role) => <div className="workspace-row-actions">{canConfigure(data.workspace, 'update', 'access-profiles') && <TableAction label="Editar conjunto de permissões" icon={<Pencil size={15} />} onClick={() => setItem({ ...role })} />}{canConfigure(data.workspace, 'delete', 'access-profiles') && <ConfirmTableAction label="Excluir conjunto de permissões" title="Excluir este conjunto de permissões?" description="Os grupos associados perderão as permissões deste conjunto." icon={<Trash2 size={15} />} onConfirm={() => save('roles', 'DELETE', role._id, {})} />}</div> }]} /></div>
    <AppDrawer rootClassName="workspace-drawer" size={480} title={item?._id ? 'Editar conjunto de permissões' : 'Criar conjunto de permissões'} open={!!item} onClose={() => setItem(undefined)} footer={<><Button onClick={() => setItem(undefined)}>Cancelar</Button><Button type="primary" loading={busy} onClick={async () => { if (item && await save('roles', item._id ? 'PUT' : 'POST', item._id || undefined, item)) setItem(undefined); }}>Salvar</Button></>}>
      {item && <div className="workspace-editor"><label>Nome<Input value={item.name} maxLength={100} onChange={e => setItem({ ...item, name: e.target.value })} /></label>
        <section className="permission-tree"><h3>Permissões</h3><p>Selecione uma área inteira ou apenas as ações necessárias.</p><Tree checkable blockNode selectable={false} defaultExpandAll checkedKeys={item.permissions} onCheck={keys => setItem({ ...item, permissions: (Array.isArray(keys) ? keys : keys.checked).map(String).filter(key => Object.hasOwn(data.permissions, key)) })} treeData={tree} /></section></div>}
    </AppDrawer></>;
};
