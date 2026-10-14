# API de consulta e cadastro

Projeto independente NestJS/TypeScript, com imagem Node sem navegador.
Consulta os dados coletados e grava apenas configurações de cadastro e eventos.
Publica cadastro/exclusão no Kafka através de uma outbox durável. Não executa scraping.
Não depende de Redis, scraper, credenciais do Instagram nem frontend para iniciar.

```sh
npm ci
cp .env.example .env
# Configure API_KEY e MONGODB_URI (ou API_MONGODB_URI).
npm run build
npm start
npm test
# Desenvolvimento: npm run dev
# Docker independente: docker compose up -d --build
```

Para execução local, use o endereço local do MongoDB em `.env`; para Docker,
use um endereço alcançável pelo container. Preferencialmente configure um usuário
MongoDB com papel `read` em `API_MONGODB_URI` e uma conexão de escrita
para cadastros/outbox em `MONGODB_URI` (ou `REGISTRATION_MONGODB_URI`).

Consultas protegidas por `x-api-key` e sessão `Authorization: Bearer <token>` do IAM:

- `GET /registered-profiles`, `GET /registered-profiles/:username` e `/analysis`.
- `GET /profiles/:username`: snapshot persistido.
- `GET /posts/:shortcode`, `/reels/:shortcode` e `/stored/posts/:shortcode`.
- `GET /posts/:shortcode/comments` e `/likes`.
- `GET /feed`, `/collections`, `/jobs` e `/jobs/:id`.
- Consultas GET de monitores, posts, comentários, geografia e relacionamentos.

`GET /health` e `/metrics` são públicos. Dados ainda não coletados retornam 404.
`POST /registered-profiles` e `DELETE /registered-profiles/:username` exigem chave e sessão.
Cada workspace mantém seu vínculo em `profile_subscriptions`; capturas e agenda são globais
por usuário do Instagram. Eventos para o scraper são emitidos somente quando a demanda
global inicia ou termina. `KAFKA_BROKERS` configura o broker externo.
Kafka indisponível não impede consultas: eventos pendentes são publicados quando ele retorna.
`GET /images` e `/profiles/:username/avatar` exigem sessão e verificam o vínculo e as permissões do perfil/publicação antes de entregar imagens do CDN em memória, sem arquivos. Logs usam `service=instagram-api`
e `data/logs/api.log`. No Compose da raiz, aparecem no painel específico do Grafana.

Para limpar vínculos de workspaces excluídos, API e IAM compartilham `IAM_SERVICE_KEY`.
O launcher e o Compose da raiz usam `API_KEY` como padrão; processos independentes devem
receber a mesma chave explicitamente. A exclusão remove acesso, preservando as capturas.
Consulte [o contrato de compartilhamento](../docs/shared-profile-subscriptions.md).
# Paginação do painel

`GET /registered-profiles/:username?view=summary&page=1&limit=20&type=all` retorna
metadados do perfil, métricas e 20 publicações resumidas, com `pagination` e
`postCounts`. `type` aceita `all`, `post` e `reel`. A paginação e os filtros são
executados no MongoDB. `GET /registered-profiles/:username/publications` aceita os
mesmos parâmetros e retorna somente a grade paginada. Ambos exigem `x-api-key`.

Os dados completos de cada publicação continuam em `GET /stored/posts/:shortcode`.

`GET /registered-profiles/:username?view=metadata` retorna os dados do perfil,
histórico e análise sem consultar as publicações. O painel usa essa leitura
para exibir o perfil antes da grade.
