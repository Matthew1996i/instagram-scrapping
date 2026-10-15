import { randomBytes, randomUUID } from 'node:crypto';
import type { Db, OptionalUnlessRequiredId } from 'mongodb';
import { IdentityError, tokenDigest } from './identity';
import { configurationAllowed, configurationCategories, intersectProfiles, permissions, type Permission, type WorkspaceAccess } from './workspace-policy';

type Workspace = { _id: string; name: string; ownerId: string; deletedAt?: Date };
type Member = { _id: string; workspaceId: string; userId: string; groupIds: string[] };
type Role = { _id: string; workspaceId: string; name: string; permissions: Permission[] };
type Group = { _id: string; workspaceId: string; name: string; roleIds: string[]; profiles: string[] | null };
type ManagedGroup = Group & { userIds: string[] };
type Invitation = { _id: string; workspaceId: string; email: string; digest: string; groupIds: string[]; expiresAt: Date; acceptedAt?: Date; createdBy: string };
export class WorkspaceService {
  constructor(private readonly db: Db, private readonly sendInvite?: (email: string, token: string, workspace: string) => Promise<void>) {}
  private collection<T extends { _id: string }>(name: string) { return this.db.collection<T>(name); }
  async initialize() {
    await this.db.collection('workspace_roles').updateMany({ permissions: 'brand:manage' }, [{ $set: { permissions: {
      $setDifference: [{ $setUnion: ['$permissions', ['brand:view', 'brand:create', 'brand:update', 'brand:select']] }, ['brand:manage']],
    } } }]);
    for (const action of ['read', 'write', 'update', 'delete']) {
      const old = [`configuration:${action}`, 'workspace:manage'];
      await this.db.collection('workspace_roles').updateMany({ permissions: { $in: old } }, [{ $set: { permissions: { $setUnion: ['$permissions', configurationCategories.map(category => `configuration:${category}:${action}`)] } } }]);
    }
    await this.db.collection('workspace_roles').updateMany({ permissions: { $in: ['workspace:manage', ...['read', 'write', 'update', 'delete'].map(action => `configuration:${action}`)] } }, [{ $set: { permissions: { $setDifference: ['$permissions', ['workspace:manage', ...['read', 'write', 'update', 'delete'].map(action => `configuration:${action}`)]] } } }]);
    await this.collection<Member>('workspace_members').createIndex({ workspaceId: 1, userId: 1 }, { unique: true });
    await this.collection<Invitation>('workspace_invitations').createIndex({ digest: 1 }, { unique: true });
    await this.collection<Invitation>('workspace_invitations').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.collection<Workspace>('workspaces').createIndex({ deletedAt: 1, _id: 1 });
  }
  /** Private service feed: no account details or workspace names leave IAM. */
  async deletedWorkspaces(afterTime?: string, afterId?: string) {
    if ((afterTime === undefined) !== (afterId === undefined) || afterTime !== undefined &&
      (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(afterTime) ||
        !Number.isFinite(Date.parse(afterTime)) || new Date(afterTime).toISOString() !== afterTime ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(afterId!)))
      throw new IdentityError(400, 'Cursor inválido.');
    const after = afterTime === undefined ? undefined : new Date(afterTime);
    const rows = await this.collection<Workspace>('workspaces').find({ deletedAt: { $type: 'date' },
      ...(after ? { $or: [{ deletedAt: { $gt: after } }, { deletedAt: after, _id: { $gt: afterId! } }] } : {}),
    }, { projection: { _id: 1, deletedAt: 1 } }).sort({ deletedAt: 1, _id: 1 }).limit(100).toArray();
    return { workspaces: rows.map(row => ({ id: row._id, deletedAt: row.deletedAt!.toISOString() })), limit: 100 };
  }
  async ensurePersonal(user: { id: string; name: string }) {
    const _id = user.id;
    await this.collection<Workspace>('workspaces').updateOne({ _id }, { $setOnInsert: { name: `Workspace de ${user.name}`, ownerId: user.id } }, { upsert: true });
    await this.collection<Member>('workspace_members').updateOne({ _id: `${_id}:${user.id}` }, { $setOnInsert: {
      workspaceId: _id, userId: user.id, groupIds: [] } }, { upsert: true });
    return _id;
  }
  async create(user: { id: string; name: string }, input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new IdentityError(400, 'Dados inválidos.');
    const workspace: Workspace = { _id: randomUUID(), name: this.name((input as Record<string, unknown>).name), ownerId: user.id };
    await this.collection<Workspace>('workspaces').insertOne(workspace);
    try { await this.collection<Member>('workspace_members').insertOne({ _id: `${workspace._id}:${user.id}`, workspaceId: workspace._id, userId: user.id, groupIds: [] }); }
    catch (error) { await this.collection<Workspace>('workspaces').deleteOne({ _id: workspace._id }); throw error; }
    return { message: 'Workspace criado.', workspaceId: workspace._id };
  }
  async rename(user: { id: string; name: string }, id: string, input: unknown) {
    const access = await this.context(user, id);
    if (access.ownerId !== user.id && !access.grants.some(grant => grant.profiles === null && grant.permissions.includes('configuration:workspace:update')))
      throw new IdentityError(403, 'Sem permissão para editar este workspace.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new IdentityError(400, 'Dados inválidos.');
    const name = this.name((input as Record<string, unknown>).name);
    const result = await this.collection<Workspace>('workspaces').updateOne({ _id: id, ownerId: access.ownerId, deletedAt: { $exists: false } }, { $set: { name } });
    if (!result.matchedCount) throw new IdentityError(404, 'Workspace não encontrado.');
    return { message: 'Workspace atualizado.', workspaceId: id, name };
  }
  async context(user: { id: string; name: string }, workspaceId?: string): Promise<WorkspaceAccess> {
    const id = workspaceId || await this.ensurePersonal(user);
    const workspace = await this.collection<Workspace>('workspaces').findOne({ _id: id, deletedAt: { $exists: false } });
    const member = await this.collection<Member>('workspace_members').findOne({ workspaceId: id, userId: user.id });
    if (!workspace || !member) throw new IdentityError(403, 'Você não participa deste workspace.');
    if (workspace.ownerId === user.id) return { id, name: workspace.name, ownerId: user.id, grants: [{ permissions: Object.keys(permissions) as Permission[], profiles: null }] };
    const groups = await this.collection<Group>('workspace_groups').find({ workspaceId: id, _id: { $in: member.groupIds } }).toArray();
    const roles = await this.collection<Role>('workspace_roles').find({ workspaceId: id, _id: { $in: [...new Set(groups.flatMap(group => group.roleIds))] } }).toArray();
    return { id, name: workspace.name, ownerId: workspace.ownerId, grants: groups.map(group => ({
      permissions: [...new Set(roles.filter(role => group.roleIds.includes(role._id)).flatMap(role => role.permissions))],
      profiles: group.profiles,
    })) };
  }
  private async manage(user: { id: string; name: string }, id: string, method = 'GET', resource = 'roles') {
    const access = await this.context(user, id);
    if (!configurationAllowed(access, method, resource))
      throw new IdentityError(403, 'Sem permissão para gerenciar este workspace.');
    return access;
  }
  async list(user: { id: string; name: string }) {
    await this.ensurePersonal(user);
    const memberships = await this.collection<Member>('workspace_members').find({ userId: user.id }).toArray();
    const rows = await this.collection<Workspace>('workspaces').find({ _id: { $in: memberships.map(member => member.workspaceId) }, deletedAt: { $exists: false } }, { projection: { name: 1, ownerId: 1 } }).toArray();
    return Promise.all(rows.map(async workspace => {
      const access = await this.context(user, workspace._id);
      return { ...workspace, canEdit: workspace.ownerId === user.id || access.grants.some(grant => grant.profiles === null && grant.permissions.includes('configuration:workspace:update')), canDelete: workspace.ownerId === user.id && workspace._id !== user.id };
    }));
  }
  async deleteWorkspace(user: { id: string; name: string }, id: string, input: unknown) {
    const access = await this.context(user, id);
    if (access.ownerId !== user.id) throw new IdentityError(403, 'Somente o proprietário pode excluir o workspace.');
    if (id === user.id) throw new IdentityError(400, 'Seu workspace pessoal não pode ser excluído.');
    if (!input || typeof input !== 'object' || Array.isArray(input) || (input as Record<string, unknown>).confirmationName !== access.name)
      throw new IdentityError(400, 'Digite o nome exato do workspace para confirmar a exclusão.');
    const result = await this.collection<Workspace>('workspaces').updateOne({ _id: id, ownerId: user.id, name: access.name, deletedAt: { $exists: false } }, { $set: { deletedAt: new Date() } });
    if (!result.matchedCount) throw new IdentityError(409, 'O workspace foi alterado. Atualize a página e tente novamente.');
    return { message: 'Workspace excluído.', workspaceId: id };
  }
  private name(value: unknown) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) throw new IdentityError(400, 'Informe um nome de até 100 caracteres.');
    return value.trim();
  }
  private ids(value: unknown) {
    if (!Array.isArray(value) || value.length > 100 || value.some(item => typeof item !== 'string' || !/^[a-f0-9-]{36}$/.test(item))) throw new IdentityError(400, 'Seleção inválida.');
    return [...new Set(value)] as string[];
  }
  private profiles(value: unknown): string[] | null {
    if (value === null) return null;
    if (!Array.isArray(value) || value.length > 500 || value.some(item => typeof item !== 'string' || !/^[a-z0-9._]{1,30}$/.test(item))) throw new IdentityError(400, 'Selecione perfis válidos.');
    return [...new Set(value)] as string[];
  }
  private async validIds(kind: 'workspace_roles' | 'workspace_groups', workspaceId: string, ids: string[]) {
    if (await this.collection<Group>(kind).countDocuments({ workspaceId, _id: { $in: ids } }) !== ids.length) throw new IdentityError(400, 'Seleção não pertence a este workspace.');
  }
  private mayDelegate(access: WorkspaceAccess, userId: string, delegated: { permissions: Permission[]; profiles: string[] | null }[]) {
    if (access.ownerId === userId) return;
    for (const grant of delegated) for (const permission of grant.permissions) {
      const own = access.grants.filter(own => own.permissions.includes(permission));
      const unbounded = own.some(own => own.profiles === null);
      const profiles = new Set(own.flatMap(own => own.profiles || []));
      if (!own.length || (!unbounded && (grant.profiles === null || grant.profiles.some(profile => !profiles.has(profile)))))
        throw new IdentityError(403, 'Você não pode conceder permissões além do seu próprio acesso.');
    }
  }
  private async delegatedGroups(access: WorkspaceAccess, userId: string, ids: string[], profiles: string[] | null) {
    const groups = await this.collection<Group>('workspace_groups').find({ workspaceId: access.id, _id: { $in: ids } }).toArray();
    const roles = await this.collection<Role>('workspace_roles').find({ workspaceId: access.id, _id: { $in: groups.flatMap(group => group.roleIds) } }).toArray();
    this.mayDelegate(access, userId, groups.map(group => ({ permissions: roles.filter(role => group.roleIds.includes(role._id)).flatMap(role => role.permissions), profiles: intersectProfiles(group.profiles, profiles) })));
  }
  async management(user: { id: string; name: string }, id: string, resource?: string) {
    const workspace = await this.manage(user, id, 'GET', resource || 'roles');
    if (!resource && !['roles', 'groups', 'members'].every(kind => configurationAllowed(workspace, 'GET', kind))) throw new IdentityError(403, 'Sem permissão para consultar todas as configurações.');
    const [roles, groups, members, invitations] = await Promise.all([
      this.collection<Role>('workspace_roles').find({ workspaceId: id }).toArray(),
      this.collection<Group>('workspace_groups').find({ workspaceId: id }).toArray(),
      this.collection<Member>('workspace_members').find({ workspaceId: id }).toArray(),
      this.collection<Invitation>('workspace_invitations').find({ workspaceId: id, acceptedAt: { $exists: false }, expiresAt: { $gt: new Date() } }, { projection: { digest: 0 } }).toArray(),
    ]);
    const users = await this.db.collection<{ _id: string; name: string; email: string }>('users').find({ _id: { $in: members.map(member => member.userId) } }, { projection: { name: 1, email: 1 } }).toArray();
    const all = !resource;
    const canReadMembers = all || resource === 'members' || configurationAllowed(workspace, 'GET', 'members');
    const visibleMembers = canReadMembers ? members : [];
    return { workspace, roles: all || resource === 'roles' ? roles : resource === 'groups' ? roles.map(role => ({ ...role, permissions: [] })) : [],
      groups: (all || resource === 'groups' ? groups : ['members', 'invitations'].includes(resource || '') ? groups.map(group => ({ ...group, roleIds: [], profiles: [] })) : [])
        .map(group => ({ ...group, ...(canReadMembers ? { userIds: members.filter(member => member.groupIds.includes(group._id)).map(member => member.userId) } : {}) })),
      invitations: all || ['members', 'invitations'].includes(resource || '') ? invitations : [], permissions,
      members: (all || ['members', 'invitations'].includes(resource || '') || resource === 'groups' && canReadMembers ? visibleMembers : [])
        .map(member => ({ ...member, user: users.find(user => user._id === member.userId) })) };

  }
  async mutate(user: { id: string; name: string; email: string }, id: string, resource: string, method: string, itemId: string | undefined, input: Record<string, unknown>) {
    if ((method === 'POST' && itemId) || (['PUT', 'DELETE'].includes(method) && !itemId)) throw new IdentityError(400, 'Operação inválida.');
    const access = await this.manage(user, id, method, resource);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new IdentityError(400, 'Dados inválidos.');
    if (resource === 'roles' && ['POST', 'PUT', 'DELETE'].includes(method)) {
      if (method === 'DELETE') return this.remove('workspace_roles', id, itemId);
      if (!Array.isArray(input.permissions) || input.permissions.some(value => typeof value !== 'string' || !Object.hasOwn(permissions, value))) throw new IdentityError(400, 'Permissões inválidas.');
      const value: Role = { _id: itemId || randomUUID(), workspaceId: id, name: this.name(input.name), permissions: [...new Set(input.permissions)] as Permission[] };
      this.mayDelegate(access, user.id, [{ permissions: value.permissions, profiles: null }]);
      return this.save('workspace_roles', id, itemId, value);
    }
    if (resource === 'groups' && ['POST', 'PUT', 'DELETE'].includes(method)) {
      if (method === 'DELETE') {
        const removed = await this.remove('workspace_groups', id, itemId);
        await this.collection<Member>('workspace_members').updateMany({ workspaceId: id }, { $pull: { groupIds: itemId } });
        return removed;
      }
      const roleIds = this.ids(input.roleIds); await this.validIds('workspace_roles', id, roleIds);
      const value: Group = { _id: itemId || randomUUID(), workspaceId: id, name: this.name(input.name), roleIds, profiles: this.profiles(input.profiles) };
      const roles = await this.collection<Role>('workspace_roles').find({ workspaceId: id, _id: { $in: roleIds } }).toArray();
      this.mayDelegate(access, user.id, [{ permissions: roles.flatMap(role => role.permissions), profiles: value.profiles }]);
      const canEditMembers = configurationAllowed(access, 'GET', 'members') && configurationAllowed(access, 'PUT', 'members');
      const selectedUserIds = input.userIds === undefined ? undefined : this.ids(input.userIds);
      if (selectedUserIds && !canEditMembers) throw new IdentityError(403, 'Sem permissão para alterar os membros do grupo.');
      if (selectedUserIds) {
        if (selectedUserIds.includes(access.ownerId)) throw new IdentityError(400, 'O dono já participa do workspace.');
        const selectedMembers = await this.collection<Member>('workspace_members').find({ workspaceId: id, userId: { $in: selectedUserIds } }).toArray();
        if (selectedMembers.length !== selectedUserIds.length) throw new IdentityError(400, 'Seleção de usuários inválida.');
      }
      if (!itemId) await this.collection<Group>('workspace_groups').insertOne(value);
      else if (!(await this.collection<Group>('workspace_groups').replaceOne({ _id: itemId, workspaceId: id }, value)).matchedCount) throw new IdentityError(404, 'Registro não encontrado.');
      if (selectedUserIds) {
        await this.collection<Member>('workspace_members').updateMany({ workspaceId: id, userId: { $nin: selectedUserIds } }, { $pull: { groupIds: value._id } });
        await this.collection<Member>('workspace_members').updateMany({ workspaceId: id, userId: { $in: selectedUserIds } }, { $addToSet: { groupIds: value._id } });
      }
      return { message: 'Alterações salvas.' };
    }
    if (resource === 'members' && itemId && ['PUT', 'DELETE'].includes(method)) {
      if (itemId === access.ownerId) throw new IdentityError(403, 'O acesso do dono não pode ser alterado.');
      const filter = { workspaceId: id, userId: itemId };
      if (method === 'DELETE') { await this.collection<Member>('workspace_members').deleteOne(filter); return { message: 'Acesso removido.' }; }
      const groupIds = this.ids(input.groupIds); await this.validIds('workspace_groups', id, groupIds);
      await this.delegatedGroups(access, user.id, groupIds, null);
      const result = await this.collection<Member>('workspace_members').updateOne(filter, { $set: { groupIds } });
      if (!result.matchedCount) throw new IdentityError(404, 'Pessoa não encontrada.');
      return { message: 'Acesso atualizado.' };
    }
    if (resource === 'invitations' && method === 'DELETE') return this.remove('workspace_invitations', id, itemId);
    if (resource === 'invitations' && method === 'POST') {
      if (!this.sendInvite) throw new IdentityError(503, 'Configure o envio de e-mails para convidar pessoas.');
      const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new IdentityError(400, 'Informe um e-mail válido.');
      const owner = await this.db.collection<{ _id: string; email: string }>('users').findOne({ _id: access.ownerId });
      if (email === owner?.email) throw new IdentityError(400, 'O dono já participa do workspace.');
      const groupIds = this.ids(input.groupIds);
      await this.validIds('workspace_groups', id, groupIds);
      await this.delegatedGroups(access, user.id, groupIds, null);
      const token = randomBytes(32).toString('base64url'), invitation: Invitation = { _id: randomUUID(), workspaceId: id, email, groupIds,
        digest: tokenDigest(token), expiresAt: new Date(Date.now() + 7 * 86400_000), createdBy: user.id };
      await this.collection<Invitation>('workspace_invitations').insertOne(invitation);
      try { await this.sendInvite(email, token, access.name); } catch { await this.collection<Invitation>('workspace_invitations').deleteOne({ _id: invitation._id }); throw new IdentityError(503, 'Não foi possível enviar o convite. Tente novamente.'); }
      return { message: 'Convite enviado. Ele expira em sete dias.' };
    }
    throw new IdentityError(404, 'Rota não encontrada.');
  }
  private async save<T extends { _id: string; workspaceId: string }>(kind: string, workspaceId: string, id: string | undefined, value: T) {
    if (!id) await this.collection<T>(kind).insertOne(value as OptionalUnlessRequiredId<T>);
    else if (!(await this.collection<T>(kind).replaceOne({ _id: id, workspaceId } as never, value)).matchedCount) throw new IdentityError(404, 'Registro não encontrado.');
    return { message: 'Alterações salvas.' };
  }
  private async remove(kind: string, workspaceId: string, id?: string) {
    if (!id || !(await this.db.collection<{ _id: string }>(kind).deleteOne({ _id: id, workspaceId })).deletedCount) throw new IdentityError(404, 'Registro não encontrado.');
    return { message: 'Registro removido.' };
  }
  async previewInvitation(token: unknown) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new IdentityError(400, 'Abra o link de convite recebido por e-mail.');
    const invitation = await this.collection<Invitation>('workspace_invitations').findOne({ digest: tokenDigest(token), acceptedAt: { $exists: false }, expiresAt: { $gt: new Date() } });
    if (!invitation) throw new IdentityError(400, 'Este convite expirou ou já foi utilizado.');
    const workspace = await this.collection<Workspace>('workspaces').findOne({ _id: invitation.workspaceId, deletedAt: { $exists: false } });
    if (!workspace) throw new IdentityError(400, 'Este workspace não está mais disponível.');
    const account = await this.db.collection('users').findOne({ email: invitation.email }, { projection: { _id: 1 } });
    return { email: invitation.email, workspaceName: workspace.name, expiresAt: invitation.expiresAt.toISOString(), hasAccount: !!account };
  }
  async accept(user: { id: string; email: string }, token: unknown) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new IdentityError(400, 'Convite inválido.');
    await this.previewInvitation(token);
    const pending = await this.collection<Invitation>('workspace_invitations').findOne({ digest: tokenDigest(token) });
    const target = pending && await this.collection<Workspace>('workspaces').findOne({ _id: pending.workspaceId, deletedAt: { $exists: false } });
    if (!target || target.ownerId === user.id) throw new IdentityError(400, 'Convite inválido.');
    const invitation = await this.collection<Invitation>('workspace_invitations').findOneAndUpdate({ digest: tokenDigest(token), email: user.email,
      acceptedAt: { $exists: false }, expiresAt: { $gt: new Date() } }, { $set: { acceptedAt: new Date() } }, { returnDocument: 'after' });
    if (!invitation) throw new IdentityError(400, 'Convite inválido, expirado ou destinado a outro e-mail.');
    const workspace = await this.collection<Workspace>('workspaces').findOne({ _id: invitation.workspaceId, deletedAt: { $exists: false } });
    if (!workspace || workspace.ownerId === user.id) throw new IdentityError(400, 'Convite inválido.');
    await this.collection<Member>('workspace_members').updateOne({ _id: `${workspace._id}:${user.id}` }, { $set: {
      workspaceId: workspace._id, userId: user.id, groupIds: invitation.groupIds } }, { upsert: true });
    return { message: 'Você entrou no workspace.', workspaceId: workspace._id };
  }
}
