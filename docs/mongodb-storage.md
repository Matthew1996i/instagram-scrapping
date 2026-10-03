# Armazenamento MongoDB

O banco `instagram` é a única origem de verdade da API. O Compose mantém MongoDB no volume `mongo_data`, dentro do Docker armazenado em `/Volumes/Portatil/Docker`. O PostgreSQL antigo foi desligado após o replay de 236 eventos e o backup final em `/Users/mr_robot/Portatil-Migration-Backup/instagram-postgres-final.dump`. O banco temporário `instagram_migration_test` foi removido após a comparação.

| Coleção | Chave e conteúdo | Consulta principal |
| --- | --- | --- |
| `posts` | `_id` = shortcode; mídia atual, histórico limitado a 100 métricas, geografia, cobertura e origens `sourceKeys` | Post individual e listas por origem |
| `comments` | `_id` = ID do comentário; post, autor resumido e `sourceKeys` | Comentários por post ou monitor |
| `likes` | `_id` = shortcode + conta; primeira e última observação | Curtidas por post |
| `profiles` | `_id` = username; última captura do perfil | Coleções de perfis |
| `accounts` | ID do Instagram quando disponível, senão username | Autores e contas relacionadas |
| `monitors` | Configuração de feed, perfil, termo e hashtag | Agendamento e filtros |
| `jobs` | UUID, estado, lease, prioridade, tentativas e resultado | Fila durável e status da API |
| `capture_receipts` | Tipo, origem, hash e datas de captura; sem payload completo | Rastreabilidade de replay |
| `social_edges` | Perfil, direção (`followers`/`following`) e conta observada | Listas e interseções entre perfis |
| `social_snapshots` | Último total informado, quantidade observada, data e cobertura por perfil/direção | Estado atual |
| `social_snapshot_history` | Uma captura por documento, com nomes/IDs observados, total informado, data e cobertura | Comparar capturas futuras |
| `settings` | Política geográfica | Filtragem |

`posts.sourceKeys` contém `feed`, `profile:<username>` e/ou `term:<id>`. O mesmo post pode ter várias origens sem duplicação. Comentários, curtidas e relações sociais ficam separados, pois podem crescer sem limite. As consultas por monitor usam índices nessas origens; os detalhes de um post exigem consultas adicionais apenas às coleções de engajamento. Capturas passam pelo journal em `data/capture-spool/` antes de entrar no MongoDB; o arquivo só é removido após a projeção. Redis/BullMQ executa os trabalhos, mas a fila durável fica em `jobs`.

Consultas no MongoDB Compass, banco `instagram`:

```javascript
db.posts.find({ sourceKeys: 'profile:ipr.blefaroplastia' }).sort({ lastSeen: -1 })
db.comments.find({ sourceKeys: 'profile:ipr.blefaroplastia', isPlaceholder: false }).sort({ createdAt: -1 })
db.posts.find({ sourceKeys: 'feed' }).sort({ lastSeen: -1 })
```

Para assuntos, consulte `monitors` por `kind: 'term'` e use o `id` do termo em `posts.sourceKeys: 'term:<id>'`. A associação por legenda também aparece em `posts.termMatches.id`.

Listas de seguidores/seguidos dependem do que o Instagram expõe à sessão. O monitor de perfil usa `observeFollowers: true` para habilitar essa coleta; o padrão é `false`, evitando varrer perfis de notícias/fofocas. `social_snapshots.reportedCount` é o total informado pelo perfil; `observedCount` é a quantidade de nomes efetivamente capturada. `social_snapshot_history.members` preserva os nomes e IDs observados a cada rodada. Interseções e diferenças entre snapshots usam somente nomes observados e não representam a relação completa quando a cobertura for `partial` ou `unavailable`.
