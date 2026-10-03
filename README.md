# Instagram API — monitoramento

O microserviço local para testar números públicos e ler SMS está documentado em [docs/sms-service.md](docs/sms-service.md).

## Painel de métricas

O painel Next.js fica em `http://127.0.0.1:3002`. Suba somente a infraestrutura com
`docker compose up -d mongo redis captcha-audio`, depois rode `npm run dev:local` na raiz
para a API e `npm run dev:local` dentro de `web/` para o painel. API e painel rodam
localmente; MongoDB, Redis e CAPTCHA de áudio ficam no Docker.
Cadastre um perfil com o `@` exato e fonte Instagram. O cadastro
fica em `registered_profiles`, separado das capturas em `profiles` e `posts`.
O cadastro captura e mostra primeiro a foto, os dados públicos e a biografia do perfil.
Perfis, descoberta, métricas, publicações, comentários, respostas e curtidas são lidos
por HTTP, usando a sessão persistida; o navegador é usado para login/renovação de sessão.
A descoberta salva o cursor em `profile_discovery_progress` e retoma da página seguinte.
Os contadores de seguidores e seguidos dos perfis ativos são medidos a cada 3600 segundos
por uma fila própria. A descoberta começa pelo topo do perfil e prossegue em rodadas.
Em outra execução, a fila processa uma publicação por vez, da mais recente para a mais antiga,
incluindo as páginas disponíveis de comentários e respostas.
A publicação é concluída quando termina a paginação dos comentários e de todas as
respostas, mesmo que o total informado pelo Instagram seja diferente. O painel mostra
o total de comentários e respostas efetivamente salvos, incluindo os preservados por
soft delete. O contador informado pelo Instagram continua guardado no snapshot.
Limites de lote, falhas e paginações interrompidas mantêm a publicação pendente;
os cursores das respostas são persistidos para continuar da próxima página.
As filas e as gravações de perfis diferentes avançam em paralelo. Gravações da mesma
publicação são ordenadas para preservar comentários e fontes compartilhadas.
Respostas de limitação do Instagram causam pausas progressivas de 15, 45, 60 e 180 minutos, respeitando também
um `Retry-After` maior. A API controla o alcance da descoberta
(`PROFILE_DISCOVERY_LIMIT`, padrão 2000) e o intervalo HTTP por conta
(`HTTP_REQUEST_DELAY_MS`, padrão 1000 ms). Não há pausa fixa entre trabalhos; as
requisições continuam serializadas por conta e respeitam o cooldown persistido.
`REQUEST_DELAY_MS` controla apenas as operações que ainda usam navegação (login,
pesquisa e relações sociais). Os logs `instagram_http_request` separam `waitMs` e
`durationMs`, sem incluir cookies, cabeçalhos ou cursores. O painel não expõe esses limites.
A captura do perfil grava um ponto em
`profile_metric_history` com data, seguidores e seguidos; valores não expostos pelo Instagram
permanecem nulos. A descoberta de posts prepara trabalhos de coleta detalhada de posts/reels,
incluindo comentários, curtidas, cobertura e histórico das métricas disponíveis.

Após a coleta do perfil, é criado um trabalho `analysis` em uma fila BullMQ própria. O
processador consulta dados salvos no MongoDB e classifica nicho, tom, público aparente,
intenção comercial, valor educativo e potencial de parceria via JEV AI. Configure
`TYPESAFE_API_KEY` no ambiente ou salve a chave na tela `/settings` do painel;
sem a chave, o trabalho retorna `not_configured`. A chave salva pelo painel é criptografada
no MongoDB. O resultado e a versão do modelo ficam
em `profile_analysis`. O modelo padrão é `jev-1.13.0`; `JEV_MODEL` permite alterá-lo.
O painel consulta o banco via API no servidor e atualiza a tela a cada minuto.

| Rota | Função |
| --- | --- |
| `GET/POST /registered-profiles` | Listar e cadastrar/configurar perfis |
| `GET /registered-profiles/:username` | Perfil, histórico, posts e análise |
| `POST /registered-profiles/:username/analyze` | Enfileirar uma análise JEV |

API NestJS para descobrir posts e reels no feed autenticado, em perfis monitorados e em buscas por termos/hashtags. Usa MongoDB como única origem de verdade, Redis/BullMQ para executar trabalhos e Pino, Loki, Alloy, Prometheus e Grafana para observabilidade. O navegador Patchright roda no processo local da API.

## Executar

Configure `.env` com `EMAIL`, `SENHA`, `API_KEY`, `MONGO_PASSWORD` e `GRAFANA_ADMIN_PASSWORD`; mantenha o arquivo fora do versionamento. Use os comandos locais descritos acima e consulte `http://127.0.0.1:3000/health`. O MongoDB escuta somente em `127.0.0.1:27017`, para conexão local pelo MongoDB Compass. No Mac desta instalação, o Docker armazena sua imagem em `/Volumes/Portatil/Docker` no SSD APFS. Não use `docker compose down -v` para reiniciar: isso apaga volumes persistentes.

Todas as rotas, exceto `/health` e `/metrics`, exigem o cabeçalho `x-api-key`. Rotas de coleta retornam um ID de trabalho; consulte `GET /jobs/:id` até a conclusão. Há no mínimo 60 segundos entre inícios de trabalhos. Sessões bloqueadas ou limitadas pelo Instagram pausam a fila; os trabalhos permanecem no MongoDB.

| Rota | Função |
| --- | --- |
| `GET /health` | Saúde da API e do MongoDB |
| `GET /metrics` | Métricas agregadas para o Prometheus, sem nomes de contas nem credenciais |
| `GET /session` | Autenticação e pausa atual |
| `POST /session/reload` | Revalidar sessão |
| `GET /feed?limit=200` | Descoberta na página inicial autenticada |
| `GET /profiles/:username?limit=100` | Descoberta em um perfil |
| `GET /posts/:shortcode` e `GET /reels/:shortcode` | Análise detalhada de mídia e engajamento |
| `GET /stored/posts/:shortcode` | Dados já gravados, sem nova coleta |
| `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/retry` | Fila e resultados |
| `GET/POST /monitors/feed` | Configuração do feed |
| `GET/POST /monitors/accounts` | Perfis monitorados |
| `GET/POST /monitors/terms` | Palavras-chave e hashtags |
| `GET/POST /monitors/hashtags` | Atalho para hashtags |
| `GET /monitors/accounts/:id/posts` | Posts associados a um perfil |
| `GET /monitors/accounts/:id/comments` | Comentários dos posts do perfil |
| `GET /monitors/terms/:id/posts` | Posts associados a um assunto |
| `GET /monitors/terms/:id/comments` | Comentários associados ao assunto |

O feed é a página inicial personalizada da conta autenticada. Ele não representa todas as publicações do Instagram. Buscas por termos/hashtags dependem do que o Instagram disponibiliza e podem retornar resultados parciais ou indisponíveis; `last_search_status` e `last_search_error` registram isso. O limite por rodada e a frequência são configuráveis nos monitores. A fila prioriza descoberta de feed, perfis e assuntos antes das análises detalhadas de posts.

## Seguidores e contas seguidas

A coleta social é **opcional por perfil**. No cadastro de um monitor, use `observeFollowers: true` para ativar; o padrão é `false`. Assim, perfis grandes de notícias podem ter seus posts monitorados sem buscar suas listas de seguidores. A coleta social tem limite padrão de 200 nomes por direção e registra a cobertura explicitamente.

```json
{"username":"ipr.blefaroplastia","enabled":true,"intervalSeconds":86400,"limit":100,"observeFollowers":true}
```

| Rota | Função |
| --- | --- |
| `POST /monitors/accounts/:id/refresh-network` | Solicitar nova observação social do perfil habilitado |
| `GET /monitors/accounts/:id/relationships?direction=followers` | Lista atual observada e total informado |
| `GET /monitors/accounts/:id/relationships?direction=following` | Contas seguidas observadas |
| `GET /monitors/accounts/:id/common/:otherId?direction=followers` | Nomes em comum entre dois perfis |
| `GET /monitors/accounts/:id/relationship-snapshots?direction=followers` | Histórico com nomes observados em cada rodada |
| `GET /monitors/accounts/:id/relationship-snapshots/compare?direction=followers&from=UUID&to=UUID` | Diferenças entre duas rodadas |

`reportedCount` é o total exibido pelo Instagram; `observedCount` é a quantidade de identidades realmente obtida. Quando uma lista é parcial, a ausência de um nome em um snapshot posterior **não confirma** que a pessoa deixou de seguir. O campo `confirmedChanges` só é verdadeiro quando as duas capturas são completas.

## Dados no MongoDB

O banco é `instagram`. Cada publicação ocupa um documento em `posts`, identificado pelo `shortcode` da URL. `sourceKeys` guarda as origens `feed`, `profile:<username>` e `term:<id>`; um post visto em várias origens continua único. Comentários, curtidas e seguidores ficam em coleções próprias, para evitar documentos sem limite de tamanho. `capture_receipts` guarda apenas metadados de eventos processados; o payload normalizado é projetado nas coleções de destino. O journal `data/capture-spool/` retém uma captura até a gravação ser concluída.

No MongoDB Compass, em `instagram > posts`, use **Filter** `{"sourceKeys":"profile:ipr.blefaroplastia"}` e **Sort** `{"lastSeen":-1}`. Em `instagram > comments`, use **Filter** `{"sourceKeys":"profile:ipr.blefaroplastia","isPlaceholder":false}` e **Sort** `{"createdAt":-1}`. Veja [o modelo de armazenamento](docs/mongodb-storage.md) para coleções, índices e histórico social.

## Operação

Os ícones da interface (coração, comentário e compartilhar) são do [Flaticon](https://www.flaticon.com/br/icones-gratis/instagram): [coração](https://www.flaticon.com/br/icone-gratis/coracao_327592), [comentário](https://www.flaticon.com/br/icone-gratis/comentario_1230203) e [compartilhar](https://www.flaticon.com/free-icon/paper-plane_17738825).

`docker compose ps` mostra a saúde dos serviços e `docker compose logs --tail=100 instagram-api` mostra as capturas e o estado dos trabalhos. O Grafana local fica em `http://127.0.0.1:3001`. Veja [observabilidade](docs/observability.md) para painéis, sondas e alertas. Backups devem incluir o volume `mongo_data` e `data/capture-spool/`. O arquivo `instagram-postgres-final.dump` é apenas uma contingência histórica da migração; o PostgreSQL não faz parte do Compose atual e não recebe novas gravações.
