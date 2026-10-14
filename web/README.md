# Painel de métricas

Projeto Next.js independente que consulta apenas a API. Não depende do projeto
scraper, MongoDB, Redis ou Kafka diretamente.
Cadastro/exclusão são chamadas HTTP à API; o web não publica eventos.
Login, cadastro e recuperação de senha usam o microserviço IAM. Configure
`IAM_URL` no servidor do painel e inicie o IAM junto da API.
Imagens passam pelo proxy autenticado do painel; o navegador usa a mesma origem.
Consulte [../docs/iam.md](../docs/iam.md) para SMTP, sessões e isolamento por conta.

```sh
npm ci
cp .env.example .env.local
# Preencha API_KEY, INSTAGRAM_API_URL e IAM_URL.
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

A tela do perfil carrega os dados e as publicações separadamente. Somente a
grade exibe skeletons enquanto carrega. O scroll infinito busca lotes de 20
publicações na API, sem botões ou indicadores de paginação.
