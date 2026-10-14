# Perfis compartilhados entre workspaces

## Contrato

Um perfil de Instagram normalizado possui uma única fonte global de dados e uma
agenda de scraping. O cadastro usa `registered_profiles._id = instagram:<username>`.
Capturas, publicações, comentários, métricas, análise e checkpoints continuam nas
coleções existentes, sem cópia por usuário ou workspace.

Cada workspace acompanha esse perfil por uma assinatura em `profile_subscriptions`:

| Campo | Responsabilidade |
| --- | --- |
| `_id` | `<workspace_id>:instagram:<username>`; identidade determinística |
| `workspace_id`, `owner_id`, `created_by` | Contexto autenticado do IAM |
| `username`, `source` | Identidade canônica; `source` é `instagram` |
| `enabled` | Se esse workspace demanda novas coletas |
| `instagram_username` | Espelho do usuário de coleta corrigido no canônico |
| `created_at`, `updated_at` | Datas da assinatura |
| `deleted_at` | Tombstone: vínculo removido, excluído das consultas de acesso |
| `lifecycle_revision` | Revisão que protege contra uma gravação antiga |

O índice único `{workspace_id: 1, username: 1}` impede vínculos duplicados, e
`{username: 1, enabled: 1}` atende à consulta de demanda. Várias pessoas no mesmo
workspace usam esse vínculo de acordo com seus grupos e escopos IAM.

## Inclusão, pausa e remoção

- `POST /registered-profiles` com `enabled: true` cria ou reativa o vínculo local.
  Exige `profiles:create`. O username é aparado, perde o `@` inicial e fica minúsculo.
- Outra assinatura de um canônico já habilitado reutiliza a agenda, a geração e
  os checkpoints existentes; não publica outra coleta inicial.
- `enabled: false` exige um vínculo local e `profiles:update`. Pausa somente esse
  vínculo e mantém a consulta aos dados existentes.
- `DELETE /registered-profiles/:username` exige `profiles:delete` e marca o vínculo
  com `deleted_at`. O workspace deixa de consultar esse perfil por esse vínculo.
- A última assinatura habilitada desabilita novas coletas globais. Cadastro,
  capturas, históricos e jobs já persistidos são preservados; workers verificam o
  estado canônico antes de executar trabalhos. Remoções não cancelam em massa os
  jobs de uma geração que pode ter acabado de ser reativada.
- Reativar um canônico pausado cria uma geração de execução nova e mantém
  `initial_mapping_state: complete` quando o mapeamento já terminou. Assim o
  scraper retoma sua agenda sem descartar os dados nem refazer a coleta inicial.

Compartilhar capturas não concede acesso automático. A API verifica a assinatura
do workspace selecionado e a permissão para o perfil em cada consulta. Perfis,
posts, imagens, monitores, jobs e coleções seguem a mesma visibilidade. Listas e
detalhes combinam os campos locais com uma seleção explícita de campos públicos
da agenda global; não retornam proprietários nem vínculos de outros workspaces.
Cache de metadados inclui o workspace e seus escopos. Configuração e consolidação
da marca continuam locais ao workspace.

`PATCH /registered-profiles/:username` corrige o usuário de coleta sem mudar os
identificadores históricos. A verificação e a gravação global usam o mesmo lease
e revisão das assinaturas. Quando existe vínculo não excluído de outro workspace,
a API recusa a correção com 409: um workspace não pode redirecionar a fonte dos
demais. A interface mostra esse motivo, em vez de afirmar que alterou a coleta.

## Concorrência e recuperação

Alterações usam um lease MongoDB por username, com aquisição de até cinco
segundos, validade de 30 segundos e renovação a cada dez segundos. Perda de posse
ou disputa não resolvida retorna 503, permitindo uma nova tentativa.

O canônico incrementa `subscription_revision` para cada operação. Atualizações do
estado global exigem essa revisão exata; assinaturas e monitores recusam revisões
mais antigas. Tombstones mantêm a revisão de uma remoção, evitando que uma
instância atrasada recrie acesso excluído. Esse mecanismo complementa o lease;
não depende de transações em replica set.

Antes de alterar um vínculo, a operação grava um reparo durável com identificador
e token próprios em `profile_subscription_repairs`. Só remove seu próprio token
após reconciliar a demanda. A API tenta reparos a cada 15 segundos. Se a operação
falhar, mantém ou renova sua intenção de reparo; outro processo pode reconciliar
o estado atual sem apagar a intenção de uma operação diferente.

Transições globais usam a outbox `profile_events`. O identificador do evento fica
no canônico, permitindo reconstruir a publicação após uma interrupção. A adição
de outro assinante não produz transição global nem reinicia mapeamento.

## Migração e somente leitura

Na inicialização gravável, a migração percorre canônicos legados com proprietário
e sem `subscription_managed: true`. Cria o vínculo usando `workspace_id` ou, se
ausente, `owner_id` para o workspace pessoal. Usa inserção idempotente, preserva
habilitação, datas e usuário corrigido e então marca o canônico como gerenciado.
Agenda, identificadores históricos e geração de coleta permanecem intactos.
Um registro com chave diferente de `instagram:<username normalizado>` exige
migração explícita e interrompe a migração automática.

O marcador impede recriar um vínculo removido em um restart. Canônicos sem
proprietário não são atribuídos automaticamente. Uma inclusão explícita pela API
pode criar um vínculo novo e reutilizar os dados globais já existentes.

Com `API_READ_ONLY=true`, não executam migração, reparo nem limpeza de workspaces.
Assinaturas existentes continuam autorizando consultas. Canônicos ainda não
gerenciados aceitam apenas o acesso legado de seu workspace, ou do proprietário
no workspace pessoal, sempre limitado pelos escopos IAM. Esse fallback não grava
vínculos e nunca vale para um canônico com `subscription_managed: true`.

## Exclusão de workspace

O IAM mantém o workspace excluído com `deletedAt` e rejeita seu uso imediatamente.
A API consulta `GET /internal/workspaces/deleted` na inicialização e a cada 30
segundos. O endpoint exige `x-internal-key`, validada contra `IAM_SERVICE_KEY`, e
retorna apenas IDs e datas, sem nomes ou dados de pessoas. O launcher e Compose
da raiz configuram essa chave a partir de `API_KEY` quando não há chave separada.

O feed ordena por `(deletedAt, _id)` e aceita `afterTime` e `afterId`. A API libera
os vínculos do workspace, reconciliando cada perfil pelo mesmo ciclo de vida, e
só então avança o cursor em `settings._id = workspace-subscription-cleanup`.
O cursor usa comparação atômica para múltiplas réplicas. Falhas não avançam o
workspace pendente; a próxima rodada repete a limpeza idempotente. Outros
assinantes e todas as capturas permanecem.

Antes da limpeza, a API grava um marcador permanente em
`deleted_workspace_subscriptions`. Inclusões verificam esse marcador antes e
depois de gravar o vínculo; reconciliações e reparos também excluem vínculos de
workspaces encerrados antes de calcular a demanda. O cleanup revisita marcadores
antigos em lotes, mesmo após avançar o cursor, cobrindo operações que já estavam
em andamento e uma interrupção após a gravação local.

## Verificação

Os testes da API cobrem assinantes simultâneos, uma geração por perfil, remoção
parcial e final, reativação, migração idempotente, tombstones, perda de lease,
revisões antigas, reparo, isolamento e compatibilidade somente leitura. Os testes
do IAM e de limpeza cobrem autenticação do feed, paginação e retomada do cursor.

`iam/scripts/verify-local.cjs` valida autenticação e RBAC com canônicos e vínculos
desabilitados. O script recusa requisições que habilitem coleta ou análise e
confere ausência de eventos e jobs de scraping para os fixtures. Não substitui
os testes de concorrência da API.
