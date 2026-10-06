# API de consulta

Projeto independente NestJS/TypeScript, com imagem Node sem navegador.
Consulta o MongoDB sem criar índices, migrar dados, gravar documentos ou iniciar filas.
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
MongoDB com papel `read` em `API_MONGODB_URI`.

Consultas protegidas por `x-api-key`:

- `GET /registered-profiles`, `GET /registered-profiles/:username` e `/analysis`.
- `GET /profiles/:username`: snapshot persistido.
- `GET /posts/:shortcode`, `/reels/:shortcode` e `/stored/posts/:shortcode`.
- `GET /posts/:shortcode/comments` e `/likes`.
- `GET /feed`, `/collections`, `/jobs` e `/jobs/:id`.
- Consultas GET de monitores, posts, comentários, geografia e relacionamentos.

`GET /health` e `/metrics` são públicos. Dados ainda não coletados retornam 404.
Não existem rotas de escrita ou disparo de coleta. Logs usam `service=instagram-api`
e `data/logs/api.log`. No Compose da raiz, aparecem no painel específico do Grafana.
