# Instagram Scrapping — API de monitoramento

API NestJS com coleta contínua do feed, monitoramento adicional de contas e termos, análise de posts, fila Redis/BullMQ, PostgreSQL e logs locais com Pino, Loki, Alloy e Grafana.

**Repositório privado.** Código e documentação não incluem credenciais, sessões, HARs ou dados coletados. Para instalar em outra máquina ou VPS, siga [Instalação e operação](docs/INSTALL.md). Requer Docker Engine/Desktop com Compose v2; Node.js 22+ é necessário apenas para desenvolvimento fora do container.

## Executar

1. Configure `.env` a partir de `.env.example`: `EMAIL`, `SENHA`, `API_KEY`, `POSTGRES_PASSWORD` e `GRAFANA_ADMIN_PASSWORD`. Use aspas na senha se houver `#` ou espaços.
2. Execute `sh scripts/docker-up.sh` (ou `npm run docker:up`). O script limpa os arquivos auxiliares `._*` do macOS antes de enviar o contexto de build ao Docker.
3. API: `http://127.0.0.1:3000`. Logs: `http://127.0.0.1:3001/d/instagram-api`.

Clone: `git clone git@github.com:Matthew1996i/instagram-scrapping.git`. Entre na pasta clonada antes dos comandos. Em Linux, crie `data/` e conceda escrita ao UID 1000 antes da primeira subida, conforme o guia.

O Compose inicia PostgreSQL, Redis, o transcritor local de CAPTCHA, Loki, Alloy e Grafana. O navegador roda com Patchright e Xvfb dentro do container, sem precisar de uma tela na VPS. No Linux, a pasta `data/` deve ser gravável pelo UID 1000 do container.

### Autenticação

O serviço usa as credenciais do `.env` quando não há autenticação válida. No Docker, o perfil criado pelo próprio serviço fica no volume `browser_profile`, montado em `/app/browser-profile`; o estado confirmado é salvo em `data/instagram-auth.json`. O volume Linux permite os locks e links simbólicos usados pelo Chromium mesmo quando o disco externo é ExFAT. Fora do Docker, o diretório padrão do perfil é `data/automation-profile`. Sessão expirada e redirecionamento para login provocam uma nova autenticação e a repetição da operação interrompida.

O fluxo trata a tela **Use another profile** que aparece após logout. O CAPTCHA de áudio é transcrito no serviço local Vosk; não exige serviço pago. Tentativas têm limite, intervalo crescente e estado persistente. Confirmação de identidade/2FA e desafios não aceitos ficam identificados no estado da sessão, sem repetição infinita.

Foi validado em Docker local: login começando com zero cookies, acesso a cinco posts do feed, logout real e relogin automático. Um CAPTCHA foi resolvido localmente no teste. Isso não demonstra que o Instagram aceitará todo desafio futuro ou o IP de uma VPS diferente.

## Usar a API

Exceto `/health`, as rotas exigem `x-api-key` com o valor de `API_KEY`. As rotas de coleta retornam **202** e `{ id, state, statusUrl }`: consulte `/jobs/:id` até concluir. O resultado fica em `result`.

| Rota | Função |
|---|---|
| `GET /health` | Saúde do banco e processo |
| `GET /session` | Estado de autenticação, tentativas e motivo de bloqueio |
| `POST /session/reload` | Recarrega e revalida a autenticação |
| `GET /feed?limit=50` | Coleta do feed autenticado, com scroll |
| `GET /profiles/:username?limit=50` | Coleta do perfil, com scroll |
| `GET /posts/:shortcode?limit=200` | Análise: mídia, comentários, respostas e perfis que curtiram |
| `GET /reels/:shortcode?limit=200` | Mesma análise para reels |
| `GET /posts/:shortcode/comments?limit=200` | Comentários e respostas com paginação |
| `GET /posts/:shortcode/likes?limit=200` | Perfis que curtiram, conforme disponibilidade |
| `GET /stored/posts/:shortcode` | Dados já persistidos e relacionados; não gera nova coleta |
| `GET /jobs` | Últimos trabalhos, estados e erros |
| `GET /jobs/:id` | Resultado de um trabalho |
| `POST /jobs/:id/retry` | Cria uma nova tentativa de um trabalho que falhou |
| `GET /collections` | Última coleta de cada perfil |

O limite de descoberta do feed/perfis é 200. Para comentários/curtidas, até 1000 por operação, com até 50 páginas. Tudo que chegou em uma página é preservado mesmo quando o limite solicitado já foi atingido. O resultado informa `coverage`, cursor e motivo quando a coleta é parcial.

## Monitoramentos adicionais

A coleta geral do feed continua ao cadastrar contas e termos. Posts descobertos pelo feed e pelos perfis monitorados ganham trabalhos de análise detalhada na fila. Os dados anteriores não são apagados ao desativar um monitoramento.

| Rota | Uso |
|---|---|
| `GET/POST /monitors/accounts` | Listar/salvar contas monitoradas |
| `DELETE /monitors/accounts/:id` | Desativar a conta monitorada |
| `GET/POST /monitors/terms` | Listar/salvar termos |
| `DELETE /monitors/terms/:id` | Desativar um termo |
| `GET /monitors/terms/:id/posts` | Posts relacionados ao termo |
| `GET/POST /monitors/feed` | Consultar/configurar a coleta geral |

Conta:

```json
{"username":"conta_desejada","intervalSeconds":3600,"limit":50,"enabled":true}
```

Termo:

```json
{"term":"produto novo","intervalSeconds":3600,"limit":50,"enabled":true}
```

Feed:

```json
{"enabled":true,"intervalSeconds":3600,"limit":50}
```

Cada termo ganha uma busca periódica na página de busca de publicações do Instagram e também é comparado com as legendas do feed, das contas monitoradas e dos dados já existentes. A comparação normaliza maiúsculas/minúsculas e espaços. Publicações descobertas pela busca também entram na análise detalhada. `last_search_status` e `last_search_error` identificam quando a busca não está disponível ou retorna resultados limitados; isso não interrompe o feed. Resultados ranqueados e conteúdo não exposto pelo Instagram impedem prometer cobertura global de todas as publicações.

`MONITOR_PROFILES` serve para o cadastro inicial de contas; os cadastros e intervalos ficam no PostgreSQL. `MONITOR_FEED` define o estado inicial do feed. A API permite alterá-lo depois.

## Dados e relações

```mermaid
erDiagram
  accounts ||--o{ media : autor
  accounts ||--o{ comments : autor
  accounts ||--o{ post_likes : curtiu
  captured_posts ||--o| media : detalhes
  captured_posts ||--o{ comments : comentarios
  comments o|--o{ comments : respostas
  captured_posts ||--o{ post_likes : curtidas
  captured_posts ||--o{ media_metrics : historico
  captured_posts ||--o{ media_assets : imagens_videos
  captured_posts ||--o{ post_sources : origem
  captured_posts ||--o{ feed_items : feed
  profiles ||--o{ profile_posts : publicacoes
  captured_posts ||--o{ profile_posts : perfil
  monitored_terms ||--o{ term_posts : mencoes
  captured_posts ||--o{ term_posts : termos
  accounts ||--o{ monitored_accounts : monitoramento
  locations ||--o{ media : localizacao
  hashtags ||--o{ post_hashtags : hashtags
  captured_posts ||--o{ post_hashtags : marcacao
  accounts ||--o{ post_mentions : mencoes
  captured_posts ||--o{ post_mentions : marcacao
  capture_events ||--o{ media_metrics : captura
```

São usadas chaves estrangeiras, índices e chaves únicas. IDs de Instagram ficam como texto para não perder precisão. Comentários e curtidas usam upsert; uma página parcial não apaga resultados anteriores. A lista de perfis que curtiram registra quem foi observado, sem presumir que alguém descurtiu porque deixou de aparecer.

Metadados incluem autor, legenda, datas, localização, hashtags, menções, imagens/vídeos de carrossel, dimensões, duração e acessibilidade, quando expostos. Métricas incluem curtidas, comentários, compartilhamentos, reposts, visualizações, reproduções e salvamentos. Dados ausentes ficam `null`, não zero. Compartilhamentos e salvamentos de posts de terceiros podem não ser fornecidos pelo Instagram.

## Persistência

1. Cada captura normalizada passa por um arquivo com `fsync` em `data/capture-spool/`.
2. Evento e projeções relacionais são confirmados juntos em uma transação PostgreSQL.
3. O arquivo só sai da fila local após o commit. O início do serviço e a rotina periódica retomam arquivos pendentes.
4. Trabalhos são aceitos primeiro no PostgreSQL e enviados ao BullMQ/Redis. Se Redis perder a fila, o dispatcher a recompõe com os trabalhos pendentes.
5. Redis usa AOF, `appendfsync always` e `noeviction`. Trabalhos interrompidos têm lease e heartbeat; as tentativas são limitadas.

Volumes: `postgres_data`, `redis_data`, `browser_profile`, `loki_data`, `alloy_data` e `grafana_data`. `data/` contém estado de sessão, journal, logs e backups. Não use `docker compose down -v` para reiniciar a aplicação.

No Mac desta instalação, o Docker usa `/Volumes/DockerPortatil/data/Docker.raw`, com limite de **100 GB**, 4 GB de RAM e 4 CPUs. `DockerPortatil` é um volume **APFS** montado a partir de `/Volumes/Portatil/DockerDesktop/DockerStorage.sparsebundle`. Todos os bytes ficam no Portátil; a imagem APFS ocupa espaço conforme os dados são gravados. O limite lógico da imagem APFS é 128 GB, incluindo margem para seus metadados; o limite do disco Docker é 100 GB.

O disco físico Portátil continua em ExFAT e seus arquivos existentes foram mantidos. Os volumes dos bancos ficam no sistema Linux do Docker, dentro do APFS. O projeto e `data/` também estão no Portátil. Conforme solicitado, o Docker foi iniciado vazio: containers, imagens e volumes antigos não foram importados.

A rotina `local.docker.portatil.mount`, instalada nos LaunchAgents do usuário do Mac, monta a imagem existente ao entrar na sessão ou conectar o Portátil. Ela não formata discos nem inicia containers. Para montar manualmente, use `hdiutil attach /Volumes/Portatil/DockerDesktop/DockerStorage.sparsebundle -noautoopen` antes de abrir o Docker. O Portátil precisa estar conectado para os containers funcionarem.

Backup antes da migração: `data/backups/before-storage-move.dump`. A imagem original do Docker permanece disponível para recuperação. Backups precisam ser copiados para outro dispositivo para proteger contra perda física do Portátil.

## Logs locais

- **Pino**: JSON com nível, horário, componente, evento, ID da requisição, ID do trabalho e duração.
- **Alloy**: lê os arquivos, mantém posição de leitura e WAL em volume, envia ao Loki.
- **Loki**: histórico de logs por 30 dias em volume persistente.
- **Grafana**: painel provisionado com filtros por nível e trabalho/requisição.

O WAL do Alloy 1.20 exige `--stability.level=experimental`, habilitado no Compose conforme a [documentação do componente](https://grafana.com/docs/alloy/latest/reference/components/loki/loki.write/#wal). Falhas temporárias de envio ao Loki continuam sendo tentadas.

Abra http://localhost:3001/d/instagram-api e entre com usuário `admin`, senha em `GRAFANA_ADMIN_PASSWORD` no `.env`. O login é necessário: a lista de favoritos do Grafana 13.2 fica carregando indefinidamente no acesso anônimo ao receber 401 em `/api/user/stars`. As portas da API, banco e painel estão vinculadas a `127.0.0.1`; na VPS use túnel SSH ou configure acesso autenticado conforme sua infraestrutura.

### Como identificar sucesso

| Evento | Significado |
|---|---|
| `capture_committed` (`info`) | A transação de captura e seus relacionamentos foi confirmada no PostgreSQL; inclui `captureId`, `kind`, `itemCount` e `deduplicated` |
| `job_completed` (`info`) | Trabalho terminou depois da persistência; inclui `jobId`, `kind`, `durationMs` e `partial` |
| `job_retry_scheduled` (`warn`) | Trabalho permaneceu salvo para tentativa posterior |
| `job_failed` (`error`) | Trabalho falhou definitivamente ou esgotou tentativas |
| `authentication_failed` (`warn`) | Sessão entrou em espera ou bloqueio; consulte `reason` e `/session` |

`itemCount` conta itens da observação, incluindo os já conhecidos; não representa novas linhas únicas. `partial=true` indica cobertura parcial. Uma coleta indisponível pode terminar com resultado parcial e zero itens: confira a cobertura em `/jobs/:id`.

No Grafana Explore, use `{service="instagram-api"} | json | event="capture_committed"` para gravações e `{service="instagram-api"} | json | event="job_completed"` para trabalhos concluídos. **Eventos por nível conta logs, não requisições ao Instagram.**

## Ritmo de coleta e pausas

- Um worker e uma sessão serializam a coleta. Execute uma única réplica da API por conta e volume de navegador.
- `REQUEST_DELAY_MS=10000`: intervalo mínimo compartilhado entre navegação, scroll e chamadas explícitas de dados, incluindo páginas de comentários/respostas/curtidas. Recursos carregados automaticamente pela própria página não são contados nesse limite.
- `COLLECTION_JOB_INTERVAL_MS=60000`: Redis/BullMQ limita o início de trabalhos a um por minuto. Uma análise longa pode demorar mais; não existe compensação acelerada do atraso.
- `RATE_LIMIT_COOLDOWN_SECONDS=3600`: HTTP 429, HTTP 403 em requisições explícitas de conteúdo e `feedback_required` interrompem a coleta com espera crescente. `Retry-After` maior é respeitado. A pausa da sessão persiste em disco e `session/reload` não a cancela.
- Durante a pausa, trabalhos continuam no PostgreSQL/Redis e não gastam novas tentativas. Após falhas repetidas, a sessão fica `blocked`, exigindo revisão do motivo.
- Os monitores conservam seus intervalos individuais; uma fila acumulada pode atrasar a execução. O feed continua ativo junto dos perfis, termos e hashtags.

Esses valores são escolhas conservadoras do projeto, não limites publicados ou garantia contra soft ban. Não aumente a frequência para compensar pausas do Instagram.

## Links em campos separados

Perfis, autores, quem curtiu, menções e contas monitoradas incluem `url`, além de seus IDs e nomes de usuário. Comentários coletados retornam `url` (comentário), `postUrl` (postagem) e `profileUrl` (autor). Na consulta `GET /stored/posts/:shortcode` e no PostgreSQL, os campos correspondentes são `url`, `post_url` e `profile_url`; o autor completo permanece em `author`.

As colunas de URL são persistidas no PostgreSQL e preenchidas automaticamente para registros existentes. Não é necessário recapturar comentários para obter os links. Respostas incluem o comentário pai no endereço. A visibilidade do conteúdo continua dependendo da sessão e da disponibilidade no Instagram.

`sources` diferencia `source_type` (`feed`, `profile`, `term` ou `media`). Origens de perfil incluem `profile_account_id`, `monitor_account_id`, `profile_username` e `profile_url`; origens de termo incluem `term_id`, `term` e `term_url`. Todos apontam para a postagem por chave estrangeira e retornam `post_url`. Um mesmo post pode ter várias origens, preservadas separadamente. Contas monitoradas já recebem `account_id` e URL ao cadastrar, antes da primeira coleta. Termos têm URL própria de busca.

`terms` informa `matched_by_search` e `matched_by_caption`. A rota de posts de um termo retorna `match_types`, distinguindo descoberta pela busca e ocorrência na legenda. Metadados que o Instagram não expõe continuam nulos, com cobertura e motivo de indisponibilidade; não são preenchidos com dados inventados.

O container mantém um bloqueio exclusivo do diretório do navegador, remove apenas arquivos de bloqueio obsoletos do Chromium na inicialização e encaminha o encerramento à API antes de fechar o Xvfb. Cookies e dados do navegador são preservados em reinicializações.

## Comentários por monitor e hashtags cadastradas

| Rota | Consulta |
|---|---|
| `GET /monitors/accounts/:id/posts` | Postagens do perfil monitorado |
| `GET /monitors/accounts/:id/comments?limit=100&offset=0` | Comentários das postagens do perfil |
| `GET /monitors/terms/:id/comments?limit=100&offset=0` | Comentários relacionados ao termo |
| `GET/POST /monitors/hashtags` | Listar/cadastrar hashtags (`{"hashtag":"blefaroplastia"}`) |
| `DELETE /monitors/hashtags/:id` | Desativar hashtag |
| `GET /monitors/hashtags/:id/posts` | Postagens da hashtag |
| `GET /monitors/hashtags/:id/comments?limit=100&offset=0` | Comentários da hashtag |
| `GET /monitors/geography` | Países permitidos e tratamento de localização desconhecida |

As consultas de comentários retornam `monitor`, `items` e `nextOffset`. Cada item inclui texto, autor, curtidas, pai/respostas, datas, `comment_url`, `post_url`, `author_url`, legenda/métricas da postagem e situação geográfica. `limit` aceita até 1000; siga `nextOffset` para continuar. A fila prioriza os monitores e suas análises. A análise automática tenta até `MONITOR_ENGAGEMENT_LIMIT` comentários/curtidas (padrão 1000, máximo 1000 por operação), com paginação limitada e cobertura explícita.

`hashtags` contém etiquetas observadas no conteúdo coletado. A view **`monitored_hashtags`** mostra os cadastros de monitoramento. Exemplo no DBeaver: `SELECT * FROM public.monitored_hashtags WHERE enabled;`. A consulta completa de comentários por perfil está em `scripts/monitored-comments.sql`.

Para listar somente hashtags cadastradas, suas postagens e comentários com links, execute [scripts/monitored-hashtags.sql](scripts/monitored-hashtags.sql). `GET /monitors/hashtags` retorna somente cadastros de hashtag, incluindo desativados com `enabled=false`.

## Filtro geográfico das novas coletas

Brasil (`BR`) e EUA (`US`) estão permitidos; outros países identificados, incluindo Índia (`IN`), ficam excluídos das listas filtradas e da coleta de comentários/curtidas. Conteúdo sem localização continua sendo coletado com `geographic_status='unconfirmed'`, conforme configurado em `geographic_settings.collect_unconfirmed`.

O país vem do código publicado pelo Instagram ou de coordenadas publicadas, classificadas localmente com os [limites do Natural Earth](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_0_countries.geojson). Limites são aproximados; nomes de pessoas, idioma e nacionalidade não são usados. `locations` tem URL e FK para `countries`.

O filtro vale a partir de `geographic_settings.applies_from`. Registros anteriores ficam `legacy`. Descobertas excluídas preservam ID, link, metadados já recebidos e motivo para auditoria; não são apagadas. Consulte `captured_posts.geographic_status`, `country_code` e `geographic_reason`. Resultados de descoberta ainda sem metadados podem ficar `pending` até a análise.

## Deduplicação

Postagens e comentários usam os IDs do Instagram como chaves; curtidas e origens têm chaves compostas. Contas provisórias por username são consolidadas no ID definitivo preservando FKs, primeiras/últimas observações e vínculos. Identidades com IDs definitivos distintos nunca são fundidas só por compartilharem um nome.

Capturas idênticas usam SHA-256 do conteúdo normalizado, sem horário da recaptura nem variação na ordem dos resultados. O banco impõe unicidade por tipo, origem e hash. Repetições atualizam a última observação; alterações reais preservam seu histórico. Migrações consolidam duplicatas antigas antes de iniciar o worker.

Senhas, cookies, tokens, cabeçalhos, corpos de requisição e respostas brutas não entram nos logs. Logs locais rotacionam a cada dia ou 10 MB, mantendo 14 arquivos. Logs de testes são isolados do painel operacional.

## Testes

```sh
npm test
npm run test:browser
npm run build
sh scripts/docker-up.sh --wait --wait-timeout 180
npm run test:integration
```

Os testes de integração usam banco e fila exclusivos, validam FKs, deduplicação, retomada do journal após falha de conexão e recomposição de trabalhos após remoção da fila de teste. Não apagam os dados da aplicação.

Evidências dos testes reais de autenticação ficam em `data/login-production-proof.json` e `data/relogin-fixed-proof.json`. O primeiro registra login limpo e logout; o segundo registra o relogin após a correção da tela de perfis. Esses relatórios não contêm credenciais ou cookies.

Para repetir a coleta real de cinco posts e a análise do primeiro, com PostgreSQL, Redis e o transcritor já ligados:

```sh
docker compose stop instagram-api
docker compose run --rm --no-deps -T -v ./scripts:/checks:ro instagram-api xvfb-run -a node /checks/verify-live.cjs
docker compose up -d instagram-api
```

O processo normal é parado para evitar dois navegadores usando o mesmo perfil. O resumo da coleta fica em `data/live-data-proof.json` e informa também a cobertura dos comentários e das curtidas.
