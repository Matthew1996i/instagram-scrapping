# Instagram — serviços independentes

| Projeto | Responsabilidade | Execução atual |
| --- | --- | --- |
| [api/](api/README.md) | API HTTP de leitura do MongoDB | Docker, porta 3000 |
| [scraper/](scraper/README.md) | Coleta, filas, agendamento e gravação no MongoDB | Docker, sem portas HTTP |
| [web/](web/README.md) | Painel de consulta | Local com Turbopack, porta 3002 |

Cada projeto tem seu próprio `package.json`, lockfile, código e Dockerfile.
Os builds usam somente a pasta do projeto, sem importar código ou dependências
Node de outro serviço. A API e o scraper compartilham o contrato dos documentos
MongoDB; mudanças nesse contrato precisam permanecer compatíveis.

## Subir somente o serviço escolhido

Na raiz, o Compose mantém a infraestrutura e os volumes existentes. Configure `.env`.

```sh
# API e MongoDB; não inicia scraper nem Redis.
docker compose up -d --build instagram-api

# Scraper, MongoDB, Redis e CAPTCHA; não inicia API nem frontend.
docker compose up -d --build instagram-scraper

# Parar individualmente.
docker compose stop instagram-api
docker compose stop instagram-scraper
```

Também é possível copiar apenas `api/` ou `scraper/` para outra máquina. Em cada
pasta, copie `.env.example` para `.env`, configure as conexões externas e execute
`docker compose up -d --build`. Os Compose individuais não criam a infraestrutura.
Em Linux, substitua `host.docker.internal` pelo endereço das dependências.
Não abra dois scrapers sobre o mesmo perfil de navegador.

## Frontend local com Turbopack

```sh
cd web
npm ci
# Preencha .env.local com INSTAGRAM_API_URL e API_KEY.
npm run dev:local
```

Acesse [o painel](http://localhost:3002). A API usa `x-api-key` nas consultas;
`/health` e `/metrics` são públicos. O scraper não possui autenticação de acesso,
servidor HTTP ou rotas. As credenciais do Instagram são exclusivas da coleta.

## Logs no Grafana

```sh
docker compose up -d loki alloy grafana
```

- [Logs da API](http://localhost:3001/d/instagram-api-logs): `service="instagram-api"`.
- [Logs do scraper](http://localhost:3001/d/instagram-scraper-logs): `service="instagram-scraper"`.
- [Operações](http://localhost:3001/d/instagram-api): métricas e os dois fluxos de logs.

Os arquivos `data/logs/api.log` e `data/logs/scraper.log` têm rotação independente.
Veja [observabilidade](docs/observability.md), [coleta](docs/scraping.md) e
[recuperação de sessão](docs/remote-login.md). Preserve MongoDB, `data/capture-spool/`
e o volume `browser_profile`; `docker compose down -v` apaga os volumes.

## Compilar e verificar

```sh
npm --prefix api ci
npm --prefix api run build
npm --prefix api test
npm --prefix scraper ci
npm --prefix scraper run build
npm --prefix scraper test
npm --prefix web run typecheck
npm --prefix web test
```
