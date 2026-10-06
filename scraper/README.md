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
