# Instagram — serviços independentes

| Projeto | Responsabilidade | Execução atual |
| --- | --- | --- |
| [api/](api/README.md) | Consultas, cadastro e publicação de eventos Kafka | Docker, porta 3000 |
| [scraper/](scraper/README.md) | Coleta, filas, agendamento e gravação no MongoDB | Local em desenvolvimento, sem portas HTTP |
| [web/](web/README.md) | Painel de consulta | Local com Turbopack, porta 3002 |

Cada projeto tem seu próprio `package.json`, lockfile, código e Dockerfile.
Os builds usam somente a pasta do projeto, sem importar código ou dependências
Node de outro serviço. A API e o scraper compartilham o contrato dos documentos
MongoDB; mudanças nesse contrato precisam permanecer compatíveis.

## Subir somente o serviço escolhido

Na raiz, o Compose mantém a infraestrutura e os volumes existentes. Configure `.env`.

```sh
# API, MongoDB e Kafka; não inicia scraper nem Redis.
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

## Scraper local em desenvolvimento

Com MongoDB, Redis, Kafka e CAPTCHA disponíveis no Docker:

```sh
# Pare o scraper do Docker antes de iniciar a instância local.
docker compose stop instagram-scraper
npm run dev:local:scraper
```

O comando reutiliza o `.env` da raiz, as sessões em `data/`, o journal existente e
os endpoints locais da infraestrutura. Compila e reinicia o scraper quando o código
muda. Os logs ficam em `scraper/data/logs/scraper.log`, coletados pelo Alloy para
`service=instagram-scraper` no Grafana. A API pode permanecer no Docker.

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

Logs do Tor: [conexões, sucessos e erros](http://127.0.0.1:3001/d/instagram-tor-logs). Veja [observabilidade](docs/observability.md#tor) para os eventos e limites da inspeção HTTPS.
# Contas e autenticação

O painel usa o microserviço IAM para login, cadastro e recuperação de senha.
Consulte [docs/iam.md](docs/iam.md) para iniciar os serviços locais, configurar
SMTP e associar cadastros antigos aos respectivos usuários.
