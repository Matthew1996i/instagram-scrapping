# Painel de métricas

Projeto Next.js independente que consulta apenas a API. Não depende do projeto
scraper nem do MongoDB diretamente.

```sh
npm ci
cp .env.example .env.local
# Preencha API_KEY e INSTAGRAM_API_URL.
npm run dev:local
```

O modo local usa Turbopack em http://localhost:3002. `npm run dev:turbopack`
permite o mesmo fluxo. Credenciais são utilizadas somente no servidor do Next.js.
O painel exibe perfis, métricas, publicações e análises persistidas.

```sh
npm run typecheck
npm test
npm run build
npm start
```

O Dockerfile próprio continua disponível para implantação em produção.
