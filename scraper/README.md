# Microserviço de scraping

Projeto independente NestJS/TypeScript executado como application context,
sem servidor HTTP, rotas ou autenticação de acesso. Usa MongoDB, Redis/BullMQ,
Chromium e o serviço CAPTCHA de áudio. Não depende da API nem do frontend.

```sh
npm ci
cp .env.example .env
# Configure MongoDB, Redis, CAPTCHA e as contas do Instagram.
npm run build
npm start
# Desenvolvimento: npm run dev
# Docker independente: docker compose up -d --build
```

Para execução local, configure endereços locais no `.env`. Para Docker, configure
endereços alcançáveis pelo container. Cadastros existentes em `registered_profiles`
e `monitors` são mantidos; `MONITOR_PROFILES` define alvos adicionais.
`MONITOR_FEED` controla a coleta do feed. Somente o scraper cria índices e
reprocessa o journal de capturas antes de gravar no MongoDB.

`API_KEY` não é necessária. Para ler credenciais JEV previamente criptografadas,
configure `JEV_KEY_ENCRYPTION_SECRET` com o segredo usado anteriormente.
Logs usam `service=instagram-scraper` e `data/logs/scraper.log`.
No Compose da raiz, aparecem no painel específico do Grafana.

Os perfis do navegador, sessões e o journal precisam ser persistidos. Não execute
dois coletores sobre o mesmo volume de navegador. Pare o scraper antes de usar
`npm run login:remote -- 3` para recuperar uma conta localmente.
Consulte os detalhes em [coleta](../docs/scraping.md) e
[recuperação de sessão](../docs/remote-login.md).

```sh
npm test
npm run test:browser
```

## Coleta das publicações

O job `profile` salva apenas os dados do perfil, sem enumerar publicações, e
enfileira `profile_posts`. O ID numérico é reutilizado quando conhecido; para
um username novo, é resolvido pela API HTTP de perfil. Os dados são consultados
por GraphQL com a sessão salva, sem abrir navegador.
O job `profile_posts` descobre as publicações por GraphQL; cada página salva
links, previews e metadados de publicações ainda não mapeadas no MongoDB.
A fila `discovery` retoma o `end_cursor` salvo e termina em `has_next_page=false`.
A fila `collection` consome os IDs persistidos e coleta os comentários e respostas
por GraphQL, em lotes de até 20 publicações com teto de 20 requisições simultâneas.
Há 10 segundos entre lotes; a paginação interna não tem pausa artificial.
Sessões indisponíveis pausam a descoberta sem recorrer ao navegador.

`GRAPHQL_MAX_PAGES_PER_POST` define o orçamento de páginas por rodada (padrão e teto: 8).
`INSTAGRAM_POST_GRAPHQL_DOC_ID` permite atualizar a operação de metadados se
o Instagram alterar seu ID. Consulte [coleta](../docs/scraping.md#consultas-graphql-por-publicação).
`INSTAGRAM_PROFILE_POSTS_GRAPHQL_DOC_ID` e `INSTAGRAM_PROFILE_GRAPHQL_DOC_ID`
configuram as operações de publicações e dados do perfil.

## Eventos de coleta

A API publica cadastro/exclusão em `instagram.profile.events`. O scraper consome
e inicia o perfil sem aguardar a fila de comentários. O scraper publica transições
em `instagram.scraping.events`: perfil mapeado, página descoberta, continuação de
descoberta, comentários pendentes/concluídos e atualização periódica.
Use `KAFKA_BROKERS=127.0.0.1:9094` localmente ou `kafka:9092` na rede Docker.
Outbox, deduplicação e leases por etapa/publicação preservam o trabalho em reinícios.
A concorrência HTTP é adaptativa, com teto 20 e orçamento por conta/transporte.
O painel Grafana “Instagram — eventos e controle da coleta” reúne os eventos.

## Prioridade das métricas

As contas têm preferências independentes: `LOGIN_METADATA_INDEX=1` para dados do
perfil/métricas, `LOGIN_DISCOVERY_INDEX=2` para publicações e `LOGIN_COMMENTS_INDEX=3`
para comentários. Uma conta disponível pode assumir a tarefa de outra indisponível.
As métricas usam contexto HTTP e fila próprios, recebem prioridade no controlador
HTTP e reservam seis requisições por janela. Um lote de comentários cede a sessão
entre páginas quando há métricas aguardando; os cursores preservam seu progresso.

Falhas temporárias das métricas não esgotam o limite de tentativas: o job permanece
persistido com recuo até uma hora, respeitando o prazo de restrição informado.
Leases expirados são retomados após reinícios. Os eventos `profile_metric_collected`
e `profile_metric_delayed` mostram coleta e atraso no Grafana. Restrições do Instagram
podem impedir novas leituras; o sistema preserva a última medição e o trabalho pendente.
