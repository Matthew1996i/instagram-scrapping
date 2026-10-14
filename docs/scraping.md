# Instagram API — monitoramento

## Painel de métricas

O painel Next.js fica em `http://127.0.0.1:3002`. Suba somente a infraestrutura com
`docker compose --profile containerized-app up -d --build instagram-api instagram-scraper`,
depois rode `npm --prefix web run dev:local` para o painel local com Turbopack.
A API pode ficar no Docker. Para desenvolver o scraper fora do container, pare
`instagram-scraper` e rode `npm run dev:local:scraper` na raiz; o comando reutiliza
as sessões existentes e resolve os caminhos locais. MongoDB, Redis e CAPTCHA de áudio ficam no Docker.
O scraper usa os perfis cadastrados no banco e `MONITOR_PROFILES` no ambiente. O cadastro
fica em `registered_profiles`, separado das capturas em `profiles` e `posts`.
O cadastro captura e mostra primeiro a foto, os dados públicos e a biografia do perfil.
Perfis, descoberta e métricas do perfil continuam no navegador Patchright autenticado,
usando os dados carregados pela página e os contadores exatos expostos no DOM.
Cada publicação é consultada por GraphQL no cliente HTTP autenticado, reutilizando os
cookies da conta ativa, sem navegar até a publicação. Comentários e respostas seguem
os cursores GraphQL até o fim. A lista de pessoas que curtiram mantém a consulta HTTP
existente; a contagem de curtidas vem dos metadados GraphQL.
A descoberta preserva os links encontrados e percorre o perfil com rolagem; só marca
completude quando o total exato de publicações coincide com os links conhecidos.
Os contadores de seguidores e seguidos dos perfis ativos são medidos a cada 3600 segundos
por uma fila própria. A descoberta começa pelo topo do perfil e prossegue em rodadas.
Em outra execução, a fila processa uma publicação por vez, da mais recente para a mais antiga,
incluindo as páginas disponíveis de comentários e respostas.
A publicação é liberada quando termina a paginação disponível dos comentários e
de todas as respostas. Diferenças entre os contadores e os textos realmente
retornados ficam explícitas como coleta parcial (`graphql_comment_count_mismatch`),
sem bloquear a exibição se não houver mais páginas. `coverage.status=complete`
indica fim das conexões disponíveis, e `partial=true` preserva a divergência; não
é uma afirmação de acesso a comentários ocultos ou removidos. Nessa situação,
um snapshot não apaga comentários antigos que o Instagram deixou de retornar. O painel mostra
o total de comentários e respostas efetivamente salvos, incluindo os preservados por
soft delete. O contador informado pelo Instagram continua guardado no snapshot.
Limites de lote, falhas e paginações interrompidas mantêm a publicação pendente;
os cursores das respostas são persistidos para continuar da próxima página.
As filas e as gravações de perfis diferentes avançam em paralelo. Gravações da mesma
publicação são ordenadas para preservar comentários e fontes compartilhadas.
Respostas de limitação pausam o login no Redis, respeitando `Retry-After` e a espera
crescente descrita abaixo. `PROFILE_DISCOVERY_LIMIT` (padrão 2000) limita a descoberta.
`REQUEST_DELAY_MS` controla o intervalo entre ações explícitas do navegador;
`HTTP_REQUEST_DELAY_MS` controla também o intervalo global entre tarefas do login
(padrão 10000 ms). Dentro de uma publicação, as requisições GraphQL de metadados,
comentários e respostas não têm pausa artificial. O lote mantém o gate da conta ativo,
com cooldown e `Retry-After` preservados. Páginas podem carregar vários recursos internos por navegação.
O painel não expõe esses limites ou estados de autenticação.
A captura do perfil grava um ponto em
`profile_metric_history` com data, seguidores e seguidos; valores não expostos pelo Instagram
permanecem nulos. A descoberta de posts prepara trabalhos de coleta detalhada de posts/reels,
incluindo comentários, curtidas, cobertura e histórico das métricas disponíveis.

Após a coleta do perfil, é criado um trabalho `analysis` em uma fila BullMQ própria. O
processador consulta dados salvos no MongoDB e classifica nicho, tom, público aparente,
intenção comercial, valor educativo e potencial de parceria via JEV AI. Configure
`TYPESAFE_API_KEY` no ambiente do scraper;
sem a chave, o trabalho retorna `not_configured`. Chaves anteriormente salvas no MongoDB continuam criptografadas;
`JEV_KEY_ENCRYPTION_SECRET` usa o segredo anterior para preservar a leitura. O resultado e a versão do modelo ficam
em `profile_analysis`. O modelo padrão é `jev-1.13.0`; `JEV_MODEL` permite alterá-lo.
O painel consulta o banco via API no servidor e atualiza a tela a cada minuto.

| Rota | Função |
| --- | --- |
| `GET /registered-profiles` | Listar perfis cadastrados |
| `GET /registered-profiles/:username` | Perfil, histórico, posts e análise |
| `GET /registered-profiles/:username/analysis` | Consultar análise persistida |

API NestJS para descobrir posts e reels no feed autenticado, em perfis monitorados e em buscas por termos/hashtags. Usa MongoDB como única origem de verdade, Redis/BullMQ para executar trabalhos e Pino, Loki, Alloy, Prometheus e Grafana para observabilidade. O navegador Patchright roda exclusivamente no microserviço `instagram-scraper`.
A API tem uma conexão de leitura independente: não cria índices, importa dados nem reprocessa capturas.
O scraper inicia com `createApplicationContext`, sem servidor HTTP, rotas ou autenticação de acesso.
As credenciais do Instagram continuam necessárias para a coleta.
Opcionalmente, `API_MONGODB_URI` pode apontar para um usuário MongoDB com papel `read`;
`MONGODB_URI` é a conexão de gravação do scraper.
O painel utiliza somente a API HTTP. Não possui rotas API, conexão MongoDB,
Redis ou cliente Kafka. A API grava o cadastro e os eventos `profile_added` e
`profile_removed` em uma outbox durável, publicando no tópico
`instagram.profile.events` (chave: username, três partições). Se Kafka ficar
indisponível, as consultas continuam funcionando e a API retoma a publicação.
O Kafka executa no Docker local: `kafka:9092` dentro da rede Docker e
`127.0.0.1:9094` para o scraper local.

O scraper consome o cadastro e inicia o mapeamento inicial sem BullMQ, em paralelo
com os outros perfis. A reserva em `registered_profiles` impede duas primeiras
leituras do mesmo cadastro. Depois de salvar os dados, publica `profile.mapped`.

As transições da coleta usam o tópico `instagram.scraping.events`, com seis
partições e chave username:

- `profile.mapped`: libera a descoberta e a análise inicial.
- `posts.discovered`: cada página GraphQL salva libera seus IDs para comentários.
- `discovery.continued`: acorda o dispatcher para retomar o cursor persistido.
- `comments.requested`: retoma comentários/respostas parciais do cursor salvo.
- `comments.completed`: registra a conclusão da publicação.
- `profile.refresh_requested` e `metrics.requested`: leituras periódicas.

Os eventos internos são publicados pelo scraper através de `scraping_events`.
A entrega é pelo menos uma vez: o consumidor deduplica por messageId, registra
os trabalhos vinculados ao evento e rejeita eventos de cadastros removidos ou
substituídos. Os jobs permanecem no MongoDB e o BullMQ executa os trabalhos.
Kafka coordena as transições; leases em `scraping_reservations` protegem cada
publicação e as etapas metadata/discovery de cada perfil, inclusive entre processos.
A paginação do mesmo perfil/thread é sequencial; publicações diferentes são paralelas.
O dispatcher tem uma varredura de reconciliação para recuperar interrupções.

A descoberta cede a execução após duas páginas por rodada, preservando o cursor.
Atualizações de perfis já completos param após duas páginas consecutivas conhecidas.
Comentários cedem após até oito páginas, preservando cursores de comentários e respostas.
O controlador HTTP compartilha um teto de vinte requisições simultâneas por processo,
reduz concorrência diante de rate limit/latência e aumenta após respostas estáveis.
`HTTP_REQUESTS_PER_MINUTE` limita requisições reais por conta/transporte (padrão 30),
reservando orçamento para a primeira leitura. Vinte é um teto, não a concorrência fixa.

Sessões salvas evitam login por publicação. Quando todas as contas ficam limitadas,
o transporte TOR é validado com uma leitura autenticada. A pausa global só é retirada
se a operação que causou o bloqueio também responder corretamente, sem um bloqueio
mais recente; sucesso de metadata não prova liberação de comentários.
A API exclui/desativa o cadastro e publica a exclusão. O scraper checa a geração do
cadastro antes de cada requisição: trabalhos anteriores não continuam após exclusão
ou recadastro. Uma requisição de rede já enviada pode terminar; os dados anteriores
ficam preservados. Fotos e mídias passam pelo proxy HTTP da API sem salvar arquivos.
Disparo manual de análise não está disponível no painel.

## Executar

Configure `.env` com `EMAIL`, `SENHA`, `API_KEY`, `MONGO_PASSWORD` e `GRAFANA_ADMIN_PASSWORD`; mantenha o arquivo fora do versionamento. Use os comandos locais descritos acima e consulte `http://127.0.0.1:3000/health`. O MongoDB escuta somente em `127.0.0.1:27017`, para conexão local pelo MongoDB Compass. No Mac desta instalação, o Docker armazena sua imagem em `/Volumes/Portatil/Docker` no SSD APFS. Não use `docker compose down -v` para reiniciar: isso apaga volumes persistentes.

As consultas e mutações de cadastro exigem `x-api-key`. Saúde, métricas e entrega de imagens são públicas. A API não executa scraping: publica eventos para o serviço independente.
Dados ainda não capturados retornam 404. Consulte `GET /jobs/:id` para acompanhar trabalhos do scraper. As publicações são processadas em lotes de até vinte, com 10 segundos de pausa após cada lote. Sessões bloqueadas ou limitadas pelo Instagram pausam a fila; os trabalhos permanecem no MongoDB.

| Rota | Função |
| --- | --- |
| `GET /health` | Saúde da API e do MongoDB |
| `GET /metrics` | Métricas agregadas para o Prometheus, sem nomes de contas nem credenciais |
| `GET /feed?limit=200` | Posts persistidos do feed |
| `GET /profiles/:username?limit=100` | Snapshot persistido do perfil |
| `GET /posts/:shortcode` e `GET /reels/:shortcode` | Mídia e engajamento persistidos |
| `GET /stored/posts/:shortcode` | Dados já gravados, sem nova coleta |
| `GET /jobs`, `GET /jobs/:id` | Fila e resultados |
| `GET /monitors/feed` | Configuração do feed |
| `GET /monitors/accounts` | Perfis monitorados |
| `GET /monitors/terms` | Palavras-chave e hashtags |
| `GET /monitors/hashtags` | Atalho para hashtags |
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
| `GET /monitors/accounts/:id/relationships?direction=followers` | Lista atual observada e total informado |
| `GET /monitors/accounts/:id/relationships?direction=following` | Contas seguidas observadas |
| `GET /monitors/accounts/:id/common/:otherId?direction=followers` | Nomes em comum entre dois perfis |
| `GET /monitors/accounts/:id/relationship-snapshots?direction=followers` | Histórico com nomes observados em cada rodada |
| `GET /monitors/accounts/:id/relationship-snapshots/compare?direction=followers&from=UUID&to=UUID` | Diferenças entre duas rodadas |

`reportedCount` é o total exibido pelo Instagram; `observedCount` é a quantidade de identidades realmente obtida. Quando uma lista é parcial, a ausência de um nome em um snapshot posterior **não confirma** que a pessoa deixou de seguir. O campo `confirmedChanges` só é verdadeiro quando as duas capturas são completas.

## Dados no MongoDB

O banco é `instagram`. Cada publicação ocupa um documento em `posts`, identificado pelo `shortcode` da URL. `sourceKeys` guarda as origens `feed`, `profile:<username>` e `term:<id>`; um post visto em várias origens continua único. Comentários, curtidas e seguidores ficam em coleções próprias, para evitar documentos sem limite de tamanho. `capture_receipts` guarda apenas metadados de eventos processados; o payload normalizado é projetado nas coleções de destino. O journal `data/capture-spool/` retém uma captura até a gravação ser concluída.

No MongoDB Compass, em `instagram > posts`, use **Filter** `{"sourceKeys":"profile:ipr.blefaroplastia"}` e **Sort** `{"lastSeen":-1}`. Em `instagram > comments`, use **Filter** `{"sourceKeys":"profile:ipr.blefaroplastia","isPlaceholder":false}` e **Sort** `{"createdAt":-1}`. Veja [o modelo de armazenamento](mongodb-storage.md) para coleções, índices e histórico social.

## Operação

Os ícones da interface (coração, comentário e compartilhar) são do [Flaticon](https://www.flaticon.com/br/icones-gratis/instagram): [coração](https://www.flaticon.com/br/icone-gratis/coracao_327592), [comentário](https://www.flaticon.com/br/icone-gratis/comentario_1230203) e [compartilhar](https://www.flaticon.com/free-icon/paper-plane_17738825).

`docker compose ps` mostra a saúde dos serviços e `docker compose logs --tail=100 instagram-scraper` mostra as capturas e o estado dos trabalhos. O Grafana local fica em `http://127.0.0.1:3001`. Veja [observabilidade](observability.md) para painéis, sondas e alertas. Backups devem incluir o volume `mongo_data` e `data/capture-spool/`. O arquivo `instagram-postgres-final.dump` é apenas uma contingência histórica da migração; o PostgreSQL não faz parte do Compose atual e não recebe novas gravações.

### Limite compartilhado do login

Cada login configurado tem sua própria sessão e limites compartilhados entre os perfis monitorados. As
operações de navegador usam um controle persistente no Redis, independente
das filas por perfil. `HTTP_REQUEST_DELAY_MS` agora tem padrão de **10000 ms**
para o login inteiro. Métricas aguardando execução têm prioridade entre requisições;
a descoberta preserva links já encontrados e os comentários continuam dos checkpoints gravados.
`LOGIN_REQUESTS_PER_HOUR` limita a 120 operações por hora por padrão, reservando
as seis últimas para métricas e renovação da sessão de métricas.

Um 429 pausa todo o login. `RATE_LIMIT_COOLDOWN_SECONDS` define a pausa inicial
(padrão **10800**, três horas), dobrada nas reincidências até 24 horas. Um
`Retry-After` maior sempre prevalece. A pausa aumenta também o intervalo entre
requisições; dez respostas bem-sucedidas reduzem esse intervalo gradualmente.
Após a pausa, somente uma consulta de métricas por vez pode testar a recuperação.
Falhas de rede não confirmam recuperação. Redis indisponível impede novas coletas.
Reinício e recarga de sessão não removem a pausa. Na primeira inicialização, os
prazos existentes nos arquivos de sessão são preservados.

`GET /session` inclui `sharedLogin` com estado, prazo e intervalo efetivo.
Estados de login, atraso e próxima tentativa são registrados nos logs, sem avisos operacionais no painel. O intervalo limita
requisições explícitas; uma página de navegador pode gerar subrequisições próprias.
Instâncias que usam o mesmo login devem usar o mesmo Redis e a mesma identificação
configurada (`EMAIL`, ou ID do usuário salvo nos cookies quando não há credenciais).
Não execute outro coletor com esse login usando um Redis independente.

Testes do controle de requisições com Redis local (chaves temporárias isoladas):

```sh
TEST_REDIS_HOST=127.0.0.1 NODE_ENV=test node --import tsx --test test/login-request-gate.test.ts
```

### Rotação de logins

`EMAIL` e `SENHA` aceitam listas separadas por vírgula, pareadas na mesma ordem:

```dotenv
EMAIL=primeiro_login,segundo_login
SENHA=primeira_senha,segunda_senha
```

As listas devem ter o mesmo tamanho, sem entradas vazias ou logins duplicados.
Esse formato não aceita vírgulas dentro da senha. Reinicie `npm run dev:local`
após alterar o `.env`: o processo lê as credenciais apenas ao iniciar.

A distribuição é round-robin por tarefa entre logins disponíveis. Uma tarefa mantém
o login escolhido até terminar, inclusive durante paginação; uma falha não provoca
troca de conta no meio da requisição. Logins em pausa ou com autenticação bloqueada
ficam fora da seleção. Depois do prazo, a conta em recuperação recebe somente uma
consulta de métricas para validar a retomada. Os cookies e perfis de navegador
ficam separados. A primeira conta preserva os arquivos existentes; contas adicionais
usam arquivos próprios, sem copiar cookies da primeira. `GET /session` informa o
estado de cada login por índice, sem expor as credenciais.

Tarefas adiadas por rate limit podem ser redistribuídas quando outro login está
disponível; a pausa da conta original continua válida. Não reinicie o processo para
tentar remover pausas: os prazos continuam no Redis. A rotação não garante ausência
de restrições do Instagram, inclusive restrições compartilhadas por IP.

Se um login exigir confirmação no navegador, autentique somente essa conta:

Na VPS, use a [recuperação pelo navegador remoto via SSH](remote-login.md).
Ela preserva o perfil da conta no servidor e salva a sessão após a confirmação.
O fluxo abaixo continua disponível para importar uma sessão feita localmente:

```sh
LOGIN_INDEX=2 npm run login
```

Depois reinicie `instagram-scraper` para revalidar a sessão. O reinício preserva
as limitações persistidas no Redis.

### Diagnóstico de coleta pelo navegador

```sh
LOGIN_INDEX=2 npm run test:browser-login -- ipr__campinas
```

O diagnóstico abre uma única página com os cookies existentes, sem enviar senha ou
repetir a navegação após erro. Só grava métricas quando encontra contadores exatos,
sem 429, redirecionamento para login ou desafio. Uma métrica recém-gravada pode
confirmar a recuperação desse login; a confirmação é recusada se houver outra
operação ativa ou restrição mais recente. Números abreviados como `334 mil` não
são convertidos em métricas estimadas.

### Tor como fallback após 429

A coleta começa pela conexão direta. Com `TOR_ENABLED=true` e `TOR_MODE=fallback`,
o primeiro 429 ativa o Tor somente para o login afetado. A escolha é gravada em
`<sessionFile>.transport.json` e sobrevive a reinícios. Contas com restrição 429
já persistida também recebem o fallback ao iniciar. A troca não apaga `Retry-After`,
cooldown, sessão ou checkpoint: a próxima tentativa ocorre no prazo permitido.

```sh
docker compose -f compose.tor.yaml up -d --build
TOR_ENABLED=true TOR_MODE=fallback npm run dev:local
```

O navegador confirma a própria saída Tor antes de acessar o Instagram. Falha do
proxy ou da verificação suspende a tentativa, sem retornar silenciosamente à rede
direta. Os contadores podem levar até 20 segundos para aparecer; só números exatos
e uma sessão validada geram métricas. Falhas e mudanças de rota ficam nos logs.

`TOR_PROXY_URL` e `TOR_CONTROL_URL` usam, localmente, `http://127.0.0.1:9080` e
`http://127.0.0.1:9081`. O segredo de controle fica em `TOR_TOKEN_FILE`
(padrão `./data/tor/gateway.token`, ignorado pelo Git). Para a VPS:

```sh
# data/tor deve pertencer ao usuário 1001, compartilhado pelo gateway e pelo scraper.
install -d -o 1001 -g 1001 -m 700 data/tor
docker compose -p instagram-production -f compose.vps.yaml -f compose.tor.yaml \
  -f compose.tor-production.yaml -f compose.auth.yaml up -d --build
```

O overlay usa o endereço interno `tor-gateway`, mantendo as portas publicadas
somente em localhost. O gateway é cliente Tor, não relay de saída. Se outro 429
ocorrer já usando Tor, o controlador solicita uma rotação uma vez, preservando a
pausa. Rotação não garante IP diferente nem recuperação da conta.

Diagnóstico explícito de uma leitura pelo Tor, sem gravar dados:

```sh
LOGIN_INDEX=1 TOR_PROBE_ONLY=true npx tsx ../scraper/scripts/test-tor-recovery.ts ipr.blefaroplastia
```

`TOR_LOGIN_INDEX=2 TOR_MODE=always` restringe o uso imediato a um login para
diagnóstico. O modo automático de produção é `fallback`, para todos os logins.
Testes do controlador: `python3 -m unittest discover -s tor-gateway -p 'test_*.py'`.

### Checkpoints do navegador e preservação de dados

Cada captura confirmada mantém `browser_checkpoints` no MongoDB com o conteúdo extraído,
hash, origem e horários. O checkpoint avança somente depois da gravação dos dados;
uma falha conserva o journal para retomada. Conteúdo idêntico não repete a projeção.
Comentários iguais são comparados por ID e conteúdo, inclusive entre páginas diferentes.
Os checkpoints contêm os dados extraídos, não cookies nem o HTML completo da sessão.

A descoberta de publicações rola a página real no Chromium e persiste os IDs observados
em `profile_discovery_progress` após cada leitura. Itens conhecidos não encerram a descoberta.
O fim exige chegar ao rodapé, não haver loading e ter observado o total de publicações informado.
A aba é mantida entre tarefas incompletas; após reiniciar o processo, a navegação é reconstruída,
mas os checkpoints evitam regravar conteúdo idêntico. Comentários preservam seus cursores
para retomar a paginação mesmo passando por páginas conhecidas.

Campos textuais vazios e URLs inválidas não apagam os dados anteriores do perfil.
A foto candidata precisa estar carregada no navegador. O painel entrega as fotos por
uma rota interna restrita aos CDNs do Instagram, evitando o bloqueio de imagens externas.

Para acompanhar a rolagem real em uma janela visível, com os coletores automáticos pausados:
`LOGIN_INDEX=2 npx tsx ../scraper/scripts/demo-browser-discovery.ts ipr__campinas`.
A demonstração salva um checkpoint de links e screenshots em `data/browser-demo` e deixa
a janela aberta para inspeção. Ela não substitui a coleta agendada nem marca o perfil como completo.

`LOGIN_INDEX=2 npx tsx ../scraper/scripts/demo-browser-cycle.ts ipr__campinas` percorre somente
as publicações pendentes presentes no checkpoint da demonstração. Postagens com mídia,
comentários e respostas completos no banco são puladas antes de abrir o navegador.

### Schema de mapeamento e divergências

- `posts.mappingCheckpoint`: versão completa persistida, hash do conteúdo, métricas,
  número real de comentários salvos, confirmação do fim de comentários/respostas e
  contadores indisponíveis. Só é criado após conferir os registros reais do banco.
- `profile_mapping_checkpoints`: total esperado, descoberto, completo e pendente por perfil.
  Descobrir o link de uma postagem não a transforma em postagem completamente mapeada.
- `post_mapping_divergences`: comparação por campo (`stored`, `observed`, `missing/changed`),
  horário de observação, métricas indisponíveis e estado `pending`, `pending_comments`,
  `unchanged` ou `resolved`. `null` não apaga um contador conhecido.

Uma alteração no contador de comentários reabre a paginação mantendo os comentários já
salvos. Alterações apenas de métricas não exigem reenumerar comentários completos.
A última versão completa continua visível durante a atualização. Os schemas Mongoose
ficam em `scraper/src/mapping-schema.ts` e a comparação em `scraper/src/post-mapping.ts`.

Para reconciliar capturas antigas já completas, sem nova requisição ao Instagram,
execute `npx tsx ../scraper/scripts/reconcile-mapping-checkpoints.ts` com o `MONGODB_URI` do ambiente.

### Descoberta GraphQL do perfil

O job `profile` primeiro consulta e salva os dados e contadores do perfil por
`PolarisProfilePageContentQuery`, sem executar consultas de publicações.
Ele reutiliza o ID numérico conhecido ou resolve um username novo por HTTP JSON
em `web_profile_info`; itens de publicação dessa resposta não são mapeados nessa
fase. O marcador `profileMappedAt` confirma a conclusão e o ID é persistido.
Só então é enfileirado o job `profile_posts`.

O job `profile_posts`, na fila `discovery`, usa `PolarisProfilePostsQuery` com
o username, `first=50` e `after=end_cursor`. Ele reutiliza os dados do perfil
salvos pela primeira fase. O tamanho retornado é decidido pelo Instagram.
Não há navegação, rolagem ou fallback para navegador nas duas fases.

Cada página salva os links, previews e metadados das publicações ainda sem
mapeamento no MongoDB antes de avançar o cursor. Assim os jobs `comments`
podem começar diretamente no GraphQL de comentários, sem repetir os metadados
ou abrir uma publicação. Posts já mapeados preservam os metadados completos.
`profile_discovery_progress` mantém `transport=graphql`, `userId`, `nextCursor`,
`seenShortcodes` e `complete`. Checkpoints antigos de rolagem não são usados como
cursores. A descoberta termina em `has_next_page=false`, mesmo quando o contador
do perfil difere dos itens expostos; a diferença continua visível no checkpoint
de mapeamento, sem inventar publicações. Cursores ausentes ou que não avançam
produzem erro e não são marcados como descoberta completa.

Uma rodada percorre até oito páginas e, se houver mais, é reenfileirada após
cinco segundos. O worker de coleta pode consumir os IDs já persistidos enquanto
a descoberta continua. Cada publicação aparece no painel após seu próprio
checkpoint completo, sem esperar o perfil inteiro.

`INSTAGRAM_PROFILE_POSTS_GRAPHQL_DOC_ID` (padrão `28542612348729311`) e
`INSTAGRAM_PROFILE_GRAPHQL_DOC_ID` (padrão `28036671149327607`) permitem atualizar
as operações persistidas quando o Instagram mudar seus IDs. O evento
`profile_discovery_graphql_page` registra itens retornados, total descoberto,
paginação, duração e `browserUsed=false` no Grafana.
Os eventos `profile_metadata_mapped`, `profile_phase_completed` e
`profile_phase_waiting` identificam a primeira fase, a passagem entre fases e
uma publicação aguardando o pré-requisito de dados do perfil.

### Consultas GraphQL por publicação

O scraper processa até vinte publicações por lote, reutilizando a sessão, e espera
10 segundos após cada lote. O lote mantém no máximo vinte requisições HTTP
simultâneas, incluindo comentários e respostas. Os cursores de cada thread
continuam sequenciais.

As filas `discovery` e `collection` têm workers próprios por perfil. A coleta
consulta as publicações persistidas mesmo se a descoberta interromper antes de
salvar a lista completa no perfil. O backlog de comentários não adia a descoberta.
A sessão e os limites da conta continuam compartilhados. Quando há descoberta
aguardando a sessão, ela recebe um turno após no máximo dois lotes, preservando
a prioridade de métricas. Ao iniciar, o scraper retoma descobertas incompletas
cujo último trabalho falhou por `worker_interrupted`.
A sessão HTTP usa os cookies existentes e o mesmo proxy da conta; autenticação só
é retomada pelo fluxo existente se a sessão expirar. O bootstrap da página inicial
obtém os tokens GraphQL e é reutilizado enquanto o contexto HTTP estiver ativo.

- Metadados: `PolarisPostRootQuery`, sem carregar a página da publicação.
- Comentários: conexão `edge_media_to_parent_comment`, 50 itens solicitados por página.
- Respostas: conexão `edge_threaded_comments`, consultada quando faltam respostas.
- `GRAPHQL_MAX_PAGES_PER_POST`: orçamento de páginas por rodada (padrão 120). Os
  comentários e cursores são gravados a cada página, permitindo retomar lotes maiores.
  O limite de comentários antigo não interrompe essa paginação; continua limitando
  a lista de pessoas que curtiram. Cursores REST antigos não são usados no GraphQL.
- `INSTAGRAM_POST_GRAPHQL_DOC_ID`: ID persistido de metadados; padrão validado nesta
  integração: `29131271483123635`. Pode exigir atualização se o Instagram mudar a operação.

Métricas não expostas, como compartilhamentos, permanecem nulas; não são estimadas
a partir de repostagens. O mapeamento preserva os campos normalizados de mídia,
legenda, autor, localização, imagens/vídeos, métricas e comentários.

No Grafana, filtre `service="instagram-scraper"` pelos eventos
`instagram_graphql_request`, `publication_graphql_started`,
`publication_graphql_metadata`, `publication_graphql_comments` e
`publication_graphql_finished`. Eles registram código HTTP, duração, contagens e
motivos de captura parcial, sem cookies, tokens ou senhas.

Publicações enfileiradas têm prioridade sobre a descoberta no turno da sessão,
com turnos de descoberta garantidos após no máximo dois lotes quando há espera.
Métricas continuam com prioridade máxima.
`publication_graphql_session_acquired.queueWaitMs` separa o tempo esperando pela
sessão do tempo de consulta dos metadados. O intervalo mínimo entre postagens
é de 10 segundos entre lotes de até vinte publicações; as pausas da conta continuam no gate Redis.

### Imagens com URL assinada

As URLs do CDN expiram e podem responder `403 URL signature expired`. O scraper
renova os metadados GraphQL das publicações cujas imagens venceram ou vencem em
menos de uma hora, pela fila `media`, respeitando a sessão e a pausa de 10 segundos entre
lotes de publicações. O trabalho também atualiza as URLs de fotos dos autores retornados
pelos comentários. A API consulta apenas os registros do banco.

O painel resolve a URL atual da publicação em `/api/images?post=SHORTCODE`,
transmite a imagem do CDN sem gravar arquivos e permite cache apenas no navegador
por 30 minutos. Falhas não são cacheadas e a imagem tenta novamente em 30 segundos.
O evento `publication_images_refreshed` registra as renovações no scraper.

Os trabalhos `comments` reutilizam o mapeamento já persistido e começam diretamente
na conexão de comentários, sem repetir a consulta de metadados. A navegação do
perfil aguarda enquanto há publicações conhecidas pendentes; a fila dedicada de
métricas continua ativa. A renovação de URLs usa a fila comum, com prioridade
menor que a coleta pendente, e não ocupa os workers de publicações dos perfis.

### Sessões rejeitadas e recuperação

Um `302` para a página inicial pode remover o cookie `sessionid` e levar a uma
página anônima com HTTP 200. As consultas validam a presença da sessão após a
resposta; uma página anônima não comprova autenticação nem libera uma restrição.
O estado `sessionRejected` persiste a necessidade de autenticar novamente, evitando
reutilizar indefinidamente os cookies rejeitados. Respostas antigas não invalidam
um login concluído depois que a requisição começou.

A recuperação das contas auxiliares também renova sessões rejeitadas, respeita
pausas de autenticação locais e confirma a operação originalmente restringida.
Falhas de navegação/inicialização do navegador são transitórias; credenciais
rejeitadas e confirmações de identidade continuam exigindo intervenção do operador.
Uma conta disponível assume as tarefas da indisponível, com prioridade para métricas.
