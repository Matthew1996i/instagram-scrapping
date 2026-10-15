# Permissões por ação do produto

O vínculo usuário → grupo → perfil de acesso determina as permissões. Os perfis de Instagram do grupo limitam os dados consultáveis. Não existe concessão adicional de perfis diretamente no usuário.

| Área | Ação real | Permissão | Escopo |
|---|---|---|---|
| Seus perfis | Consultar perfil, métricas, publicações, comentários e imagens | `profiles:view` | Perfis do grupo |
| Seus perfis | Cadastrar um perfil | `profiles:create` | Perfis do grupo |
| Seus perfis | Corrigir o identificador ou alterar monitoramento | `profiles:update` | Perfil afetado |
| Seus perfis | Remover o perfil do workspace | `profiles:delete` | Perfil afetado |
| Análises | Solicitar análise de perfil ou período | `analysis:run` | Perfil afetado |
| Minha marca | Entrar na página e consultar análises/configurações | `brand:view` | Workspace |
| Minha marca | Criar configuração nomeada de perfis | `brand:create` | Workspace; todos os perfis precisam ser acessíveis |
| Minha marca | Editar a configuração selecionada | `brand:update` | Workspace; todos os perfis precisam ser acessíveis |
| Minha marca | Alternar a configuração selecionada | `brand:select` | Workspace; seleção individual do usuário |
| Minha marca | Excluir configuração, preservando perfis e dados | `brand:delete` | Workspace |
| Grupos | Consultar/criar/editar/excluir grupos | `configuration:groups:read/write/update/delete` | Workspace |
| Perfis de acesso | Consultar/criar/editar/excluir conjuntos de permissões | `configuration:access-profiles:read/write/update/delete` | Workspace |
| Usuários | Consultar pessoas e convites | `configuration:users:read` | Workspace |
| Usuários | Convidar uma pessoa | `configuration:users:write` | Workspace |
| Usuários | Alterar grupos de uma pessoa, inclusive pelo formulário do grupo | `configuration:users:update` | Workspace |
| Usuários | Remover acesso ou revogar convite | `configuration:users:delete` | Workspace |
| Workspace | Alterar nome | `configuration:workspace:update` | Workspace |
| Workspace | Excluir workspace | Proprietário | Workspace; workspace pessoal não pode ser excluído |
| Conta | Editar nome, telefone, avatar e senha | Sessão da própria pessoa | Conta; não concede acesso a dados de outros usuários |

Permissões administrativas e de marca usam concessões de workspace inteiro (`profiles: null`). A leitura de perfil não concede acesso à marca. O catálogo é retornado pelo IAM para a árvore de permissões; os controles do frontend e as rotas da API verificam as mesmas ações. A ausência da permissão bloqueia a requisição mesmo quando o botão não está visível.

`brand:manage` é a concessão anterior. Na inicialização do IAM, ela é substituída por consultar, criar, editar e alternar configurações. A exclusão exige `brand:delete` explicitamente. A API aceita temporariamente a concessão anterior nas ações não destrutivas. Proprietários recebem o catálogo completo.

Configurações salvas pertencem ao workspace. A seleção ativa pertence a cada usuário. Excluir uma configuração remove somente essa configuração e limpa as seleções que apontavam para ela. A configuração anterior é preservada na criação da primeira configuração adicional.

Feeds operacionais globais, coleções e credenciais do provedor não são ações do produto disponíveis às contas de workspace. Essas rotas permanecem bloqueadas para sessões de usuário.

Validação: `api/test/identity-guard.test.ts` verifica a separação entre acesso ao perfil e acesso à marca, a independência das ações da marca e o bloqueio dos feeds operacionais. `api/test/brand-configurations.test.ts` verifica persistência, alternância individual, isolamento entre workspaces, preservação da configuração anterior e exclusão sem remoção de perfis.
