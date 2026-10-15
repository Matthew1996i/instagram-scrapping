'use client';
import { TableEmptyState } from '@/components/feedback/table-empty-state';
import { WorkspaceTable } from './workspace-table';
import { TableToolbar } from '@/components/layout/table-toolbar';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { TableAction } from '@/components/table/table-action';
import { ConfirmTableAction } from '@/components/table/confirm-table-action';
import { useState } from 'react';
import { Button, Input, Modal, Select } from 'antd';
import { canConfigure, type Group, type Management } from '@/services/workspaces/workspaces.types';
import { ScopeFields } from './scope-fields';
export const GroupManager = ({ data, names, save, busy }: { data: Management; names: string[]; busy: boolean; save: (resource: string, method: string, id: string | undefined, input: unknown) => Promise<boolean> }) => {
  const [item, setItem] = useState<Group>();
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all');
  const filtered = !!search.trim() || filter !== 'all';
  const canEditMembers = canConfigure(data.workspace, 'read', 'users') && canConfigure(data.workspace, 'update', 'users');
  const openCreate = () => setItem({ _id: '', name: '', roleIds: [], profiles: null, ...(canEditMembers ? { userIds: [] } : {}) });
  const rows = data.groups.filter(group => group.name.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')) && (filter === 'all' || group.roleIds.includes(filter)));
  return <><div className="workspace-table-section"><div className="profiles-toolbar"><TableToolbar search={search} onSearch={setSearch} placeholder="Buscar grupo…" filter={filter} onFilter={setFilter} filterLabel="Filtrar por conjunto de permissões" options={[{ value: 'all', label: 'Todos os conjuntos de permissões' }, ...data.roles.map(role => ({ value: role._id, label: role.name }))]} action={canConfigure(data.workspace, 'write', 'groups') && <Button icon={<Plus size={15} />}  type="primary" onClick={openCreate}>Criar grupo</Button>} /></div>
    <WorkspaceTable resetKey={`${search}:${filter}`} emptyText={<TableEmptyState filtered={filtered} title={filtered ? 'Nenhum resultado encontrado' : 'Nenhum grupo criado'} description={filtered ? 'Tente outro termo ou limpe os filtros para ver todos os registros.' : 'Organize as pessoas da equipe em grupos e associe os acessos quando precisar.'} actionLabel={filtered ? 'Limpar filtros' : 'Criar grupo'} onAction={filtered ? () => { setSearch(''); setFilter('all'); } : canConfigure(data.workspace, 'write', 'groups') ? openCreate : undefined} />} rowKey="_id" rows={rows} columns={[{ title: 'Grupo', dataIndex: 'name', width: 220 },
      { title: 'Permissões', render: (_, group: Group) => data.roles.filter(r => group.roleIds.includes(r._id)).map(r => r.name).join(', ') || 'Sem permissões' },
      { title: 'Perfis de Instagram', render: (_, group: Group) => group.profiles === null ? 'Todos' : group.profiles.map(p => `@${p}`).join(', ') || 'Nenhum' },
      { title: 'Usuários', render: (_, group: Group) => (group.userIds || []).map(id => data.members.find(member => member.userId === id)?.user?.name || id).join(', ') || 'Nenhum' },
      { title: 'Ações', key: 'actions', className: 'table-actions-column', width: 88, render: (_, group: Group) => <div className="workspace-row-actions">{canConfigure(data.workspace, 'update', 'groups') && <TableAction label="Editar grupo" icon={<Pencil size={15} />} onClick={() => setItem({ ...group })} />}{canConfigure(data.workspace, 'delete', 'groups') && <ConfirmTableAction label="Excluir grupo" title="Excluir este grupo?" description="Seus membros perderão as permissões concedidas por este grupo." icon={<Trash2 size={15} />} onConfirm={() => save('groups', 'DELETE', group._id, {})} />}</div> }]} /></div>
    <Modal okText="Salvar" cancelText="Cancelar" open={!!item} title="Configurar grupo" onCancel={() => setItem(undefined)} confirmLoading={busy} onOk={async () => { if (item && await save('groups', item._id ? 'PUT' : 'POST', item._id || undefined, item)) setItem(undefined); }}>
      {item && <div className="workspace-editor"><label>Nome<Input value={item.name} maxLength={100} onChange={e => setItem({ ...item, name: e.target.value })} /></label>
        {canEditMembers && <label>Usuários<Select mode="multiple" value={item.userIds || []} onChange={userIds => setItem({ ...item, userIds })} options={data.members.filter(member => member.userId !== data.workspace.ownerId).map(member => ({ value: member.userId, label: member.user?.name || member.user?.email || member.userId }))} /></label>}
        <label>Permissões<Select mode="multiple" value={item.roleIds} onChange={roleIds => setItem({ ...item, roleIds })} options={data.roles.map(r => ({ value: r._id, label: r.name }))} /></label>
        <ScopeFields names={names} value={item.profiles} onChange={profiles => setItem({ ...item, profiles })} /></div>}
    </Modal></>;
};
