'use client';
import { TableEmptyState } from '@/components/feedback/table-empty-state';
import { WorkspaceTable } from './workspace-table';
import { TableToolbar } from '@/components/layout/table-toolbar';
import { Plus, Pencil, UserRoundMinus, Ban } from 'lucide-react';
import { TableAction } from '@/components/table/table-action';
import { ConfirmTableAction } from '@/components/table/confirm-table-action';
import { useState } from 'react';
import { AppDrawer } from '@/components/drawer/app-drawer';
import { Button, Input, Select, Tabs } from 'antd';
import { canConfigure, type Management, type Member } from '@/services/workspaces/workspaces.types';
import { ScopeFields } from './scope-fields';
type Draft = { userId?: string; email: string; groupIds: string[]; profiles: string[] | null };
export const MemberManager = ({ data, names, save, busy }: { data: Management; names: string[]; busy: boolean; save: (resource: string, method: string, id: string | undefined, input: unknown) => Promise<boolean> }) => {
  const [item, setItem] = useState<Draft>();
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all');
  const [inviteSearch, setInviteSearch] = useState(''), [inviteFilter, setInviteFilter] = useState('all');
  const filtered = !!search.trim() || filter !== 'all';
  const inviteFiltered = !!inviteSearch.trim() || inviteFilter !== 'all';
  const openInvite = () => setItem({ email: '', groupIds: [], profiles: null });
  const rows = data.members.filter(member => `${member.user?.name || ''} ${member.user?.email || ''}`.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')) && (filter === 'all' || (filter === 'owner' ? member.userId === data.workspace.ownerId : member.groupIds.includes(filter))));
  const invitations = data.invitations.filter(invite => invite.email.toLowerCase().includes(inviteSearch.trim().toLowerCase()) && (inviteFilter === 'all' || new Date(invite.expiresAt).getTime() - Date.now() < 86400_000));
  return <><Tabs className="workspace-paper-tabs" type="card" items={[
    { key: 'users', label: 'Usuários', children: <><div className="workspace-table-section"><div className="profiles-toolbar"><TableToolbar search={search} onSearch={setSearch} placeholder="Buscar por nome ou e-mail…" filter={filter} onFilter={setFilter} filterLabel="Filtrar usuários por grupo" options={[{ value: 'all', label: 'Todos os usuários' }, { value: 'owner', label: 'Dono do workspace' }, ...data.groups.map(group => ({ value: group._id, label: group.name }))]} action={canConfigure(data.workspace, 'write', 'users') && <Button icon={<Plus size={15} />}  type="primary" onClick={openInvite}>Convidar pessoa</Button>} /></div>
    <WorkspaceTable resetKey={`${search}:${filter}`} emptyText={<TableEmptyState filtered={filtered} title={filtered ? 'Nenhuma pessoa encontrada' : 'Sua equipe começa aqui'} description={filtered ? 'Tente buscar por outro nome ou e-mail, ou limpe os filtros.' : 'Convide pessoas para colaborar no workspace e defina os acessos depois.'} actionLabel={filtered ? 'Limpar filtros' : 'Convidar pessoa'} onAction={filtered ? () => { setSearch(''); setFilter('all'); } : canConfigure(data.workspace, 'write', 'users') ? openInvite : undefined} />} rowKey="userId" rows={rows} columns={[{ title: 'Pessoa', width: 220, render: (_, member: Member) => member.user?.name || member.userId },
      { title: 'E-mail', render: (_, member: Member) => member.user?.email },
      { title: 'Grupos', render: (_, member: Member) => member.userId === data.workspace.ownerId ? 'Dono do workspace' : data.groups.filter(g => member.groupIds.includes(g._id)).map(g => g.name).join(', ') || 'Sem acesso' },
      { title: 'Ações', render: (_, member: Member) => member.userId !== data.workspace.ownerId && <div className="workspace-row-actions">{canConfigure(data.workspace, 'update', 'users') && <TableAction label="Editar acesso" icon={<Pencil size={15} />} onClick={() => setItem({ ...member, email: member.user?.email || '' })} />}{canConfigure(data.workspace, 'delete', 'users') && <ConfirmTableAction label="Remover acesso" title="Remover acesso ao workspace?" description="Esta pessoa deixará de acessar os dados deste workspace." icon={<UserRoundMinus size={15} />} onConfirm={() => save('members', 'DELETE', member.userId, {})} />}</div> }]} />
</div></> },
    { key: 'invitations', label: `Convites pendentes (${data.invitations.length})`, children: <><div className="workspace-table-section"><div className="profiles-toolbar"><TableToolbar search={inviteSearch} onSearch={setInviteSearch} placeholder="Buscar convite por e-mail…" filter={inviteFilter} onFilter={setInviteFilter} filterLabel="Filtrar convites por validade" options={[{ value: 'all', label: 'Todos os convites' }, { value: 'soon', label: 'Expiram em 24 horas' }]} /></div><WorkspaceTable resetKey={`${inviteSearch}:${inviteFilter}`} emptyText={<TableEmptyState filtered={inviteFiltered} title={inviteFiltered ? 'Nenhum convite encontrado' : 'Nenhum convite pendente'} description={inviteFiltered ? 'Tente outro e-mail ou limpe os filtros para ver os convites.' : 'Envie um convite por e-mail para adicionar alguém ao workspace.'} actionLabel={inviteFiltered ? 'Limpar filtros' : 'Convidar pessoa'} onAction={inviteFiltered ? () => { setInviteSearch(''); setInviteFilter('all'); } : canConfigure(data.workspace, 'write', 'users') ? openInvite : undefined} />} rowKey="_id" rows={invitations} columns={[{ title: 'E-mail', dataIndex: 'email' }, { title: 'Expira em', render: (_, invite) => new Date(invite.expiresAt).toLocaleDateString('pt-BR') },
      { title: 'Ações', render: (_, invite) => canConfigure(data.workspace, 'delete', 'users') && <ConfirmTableAction label="Revogar convite" title="Revogar este convite?" description="O link enviado por e-mail deixará de funcionar." icon={<Ban size={15} />} onConfirm={() => save('invitations', 'DELETE', invite._id, {})} /> }]} /></div>
</> },
  ]} />
    <AppDrawer rootClassName="workspace-drawer" size={480} open={!!item} title={item?.userId ? 'Editar acesso' : 'Convidar pessoa'} onClose={() => setItem(undefined)} footer={<><Button onClick={() => setItem(undefined)}>Cancelar</Button><Button type="primary" loading={busy} onClick={async () => { if (item && await save(item.userId ? 'members' : 'invitations', item.userId ? 'PUT' : 'POST', item.userId, item)) setItem(undefined); }}>{item?.userId ? 'Salvar acesso' : 'Enviar convite'}</Button></>}>
      {item && <div className="workspace-editor"><label>E-mail<Input type="email" disabled={!!item.userId} value={item.email} onChange={e => setItem({ ...item, email: e.target.value })} /></label>
        <p className="workspace-field-help">Os grupos são opcionais. Você pode associá-los depois para conceder permissões.</p>
        <label>Grupos<Select placeholder="Selecione os grupos (opcional)" mode="multiple" value={item.groupIds} onChange={groupIds => setItem({ ...item, groupIds })} options={data.groups.map(g => ({ value: g._id, label: g.name }))} /></label>
        <ScopeFields names={names} value={item.profiles} onChange={profiles => setItem({ ...item, profiles })} />
        <p>Sem grupos com permissões, a pessoa não terá acesso aos dados do workspace.</p></div>}
    </AppDrawer></>;
};
