# Armazenamento MongoDB

O banco `instagram` é a única origem de verdade da API. O Compose mantém MongoDB no volume `mongo_data`, dentro do Docker armazenado em `/Volumes/Portatil/Docker`. O PostgreSQL antigo foi desligado após o replay de 236 eventos e o backup final em `/Users/mr_robot/Portatil-Migration-Backup/instagram-postgres-final.dump`. O banco temporário `instagram_migration_test` foi removido após a comparação.

| Coleção | Chave e conteúdo | Consulta principal |
| --- | --- | --- |
| `posts` | `_id` = shortcode; mídia atual, histórico limitado a 100 métricas, geografia, cobertura e origens `sourceKeys` | Post individual e listas por origem |
| `comments` | `_id` = ID do comentário; post, autor resumido e `sourceKeys` | Comentários por post ou monitor |
| `likes` | `_id` = shortcode + conta; primeira e última observação | Curtidas por post |
| `profiles` | `_id` = username; última captura do perfil | Coleções de perfis |
| `registered_profiles` | `_id` = `instagram:<username>`; cadastro canônico, estado e agenda globais, geração de coleta e revisão de assinaturas | Uma fonte e uma agenda por perfil, independentemente do número de workspaces |
| `profile_subscriptions` | `_id` = `<workspace_id>:instagram:<username>`; identidade local, habilitação, usuário corrigido e tombstone `deleted_at` | Visibilidade e demanda de coleta de cada workspace |
| `deleted_workspace_subscriptions` | `_id` = workspace excluído; data e última limpeza, sem TTL | Impedir e recuperar assinaturas tardias de um workspace encerrado |
| `profile_lifecycle_locks` | `_id` = username; token e prazo de lease | Serialização das alterações de assinaturas entre instâncias da API |
| `profile_subscription_repairs` | `_id` = operação; username, token e solicitação de reparo | Reconciliação durável após falha ou perda de lease |
| `profile_events` | `_id` = mensagem; outbox de ativação/desativação global | Reenvio idempotente de mudanças de demanda ao scraper |
| `accounts` | ID do Instagram quando disponível, senão username | Autores e contas relacionadas |
| `monitors` | Configuração de feed, perfil, termo e hashtag | Agendamento e filtros |
| `jobs` | UUID, estado, lease, prioridade, tentativas e resultado | Fila durável e status da API |
| `capture_receipts` | Tipo, origem, hash e datas de captura; sem payload completo | Rastreabilidade de replay |
| `social_edges` | Perfil, direção (`followers`/`following`) e conta observada | Listas e interseções entre perfis |
| `social_snapshots` | Último total informado, quantidade observada, data e cobertura por perfil/direção | Estado atual |
| `social_snapshot_history` | Uma captura por documento, com nomes/IDs observados, total informado, data e cobertura | Comparar capturas futuras |
| `settings` | Política geográfica, configuração do provedor e cursor de limpeza de workspaces | Filtragem, configuração e progresso durável da limpeza |

`posts.sourceKeys` contém `feed`, `profile:<username>` e/ou `term:<id>`. O mesmo post pode ter várias origens sem duplicação. Comentários, curtidas e relações sociais ficam separados, pois podem crescer sem limite. As consultas por monitor usam índices nessas origens; os detalhes de um post exigem consultas adicionais apenas às coleções de engajamento. Capturas passam pelo journal em `data/capture-spool/` antes de entrar no MongoDB; o arquivo só é removido após a projeção. Redis/BullMQ executa os trabalhos, mas a fila durável fica em `jobs`.

O vínculo de acesso fica em `profile_subscriptions`, com índice único em
`{workspace_id, username}` e índice de demanda em `{username, enabled}`.
`registered_profiles`, `profiles`, `posts`, comentários e métricas não são copiados
por usuário. Remover uma assinatura mantém seu tombstone para rejeitar gravações
antigas; as consultas de acesso excluem `deleted_at`. A coleta global é habilitada
quando há ao menos uma assinatura habilitada e desabilitada quando não há nenhuma.
Capturas e históricos permanecem após a última remoção.

A migração gravável cria vínculos legados e marca o canônico como gerenciado sem
refazer scraping. Revisões monotônicas e leases impedem que uma instância antiga
sobrescreva uma decisão mais recente; operações interrompidas permanecem na fila
de reparos. O feed interno do IAM permite limpar vínculos de workspaces excluídos
com cursor persistido em `settings._id = 'workspace-subscription-cleanup'`.
Veja [assinaturas compartilhadas](shared-profile-subscriptions.md) para o fluxo,
as garantias de reativação e a compatibilidade em modo somente leitura.

Consultas no MongoDB Compass, banco `instagram`:

```javascript
db.posts.find({ sourceKeys: 'profile:ipr.blefaroplastia' }).sort({ lastSeen: -1 })
db.comments.find({ sourceKeys: 'profile:ipr.blefaroplastia', isPlaceholder: false }).sort({ createdAt: -1 })
db.posts.find({ sourceKeys: 'feed' }).sort({ lastSeen: -1 })
```

Para assuntos, consulte `monitors` por `kind: 'term'` e use o `id` do termo em `posts.sourceKeys: 'term:<id>'`. A associação por legenda também aparece em `posts.termMatches.id`.

Listas de seguidores/seguidos dependem do que o Instagram expõe à sessão. O monitor de perfil usa `observeFollowers: true` para habilitar essa coleta; o padrão é `false`, evitando varrer perfis de notícias/fofocas. `social_snapshots.reportedCount` é o total informado pelo perfil; `observedCount` é a quantidade de nomes efetivamente capturada. `social_snapshot_history.members` preserva os nomes e IDs observados a cada rodada. Interseções e diferenças entre snapshots usam somente nomes observados e não representam a relação completa quando a cobertura for `partial` ou `unavailable`.
