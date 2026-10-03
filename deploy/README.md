# VPS / Dokploy

A stack de produção usa `compose.vps.yaml` e reutiliza Grafana e Prometheus da rede externa `dokploy-network`. SMS não faz parte da implantação.

- Projeto Dokploy: `instagram scraping`, ambiente `production`.
- Stack: `Instagram Metrics`, nome Compose `instagram-production`.
- Código e configuração: `/opt/instagram-api`.
- Banco: volume `instagram-production_mongo_data`.
- Redis pode reconstruir as filas a partir dos trabalhos persistidos no MongoDB.
- Sessões, cursores e pausas persistem em MongoDB e `/opt/instagram-api/data`.
- A API local deve ficar parada após a migração para não duplicar coletas.

## Produção ativa

- Frontend: https://instametrics.stellavia.com.br
- Grafana: https://grafana.stellavia.com.br/d/instagram-api
- Dokploy: https://dokploy.stellavia.com.br/dashboard/projects
- O frontend exige autenticação HTTP Basic no Traefik. Credenciais ficam em `/opt/instagram-api/frontend-access.json` (modo `600`); uma cópia local está em `data/frontend-access.json`, ignorada pelo Git.
- A rota está cadastrada no Dokploy para `metrics-web:3002` e configurada em `/etc/dokploy/traefik/dynamic/instametrics.yml`. O middleware `instametrics-auth@file` deve ser preservado ao editar o domínio.
- Backups da migração e das configurações anteriores ficam em `/opt/instagram-api/backups`, com acesso restrito.
- A restauração inicial conferiu as 15 coleções, incluindo 1.519 publicações e 7.505 comentários. Pausas do Instagram e horários das filas foram preservados.

## Preparação

Transfira o código, um `.env` protegido e o backup do banco por SSH. Defina `DEPLOY_ROOT=/opt/instagram-api` no ambiente do Compose/Dokploy. Não versione `.env`, sessões ou backups.

```sh
cd /opt/instagram-api
docker compose -p instagram-production -f compose.vps.yaml build
docker compose -p instagram-production -f compose.vps.yaml up -d mongo redis
```

Restaure o banco antes de iniciar a API. Compare todas as contagens com o manifesto do backup. Preserve os horários de coleta, trabalhos, cursores e arquivos `instagram-auth.json*.status.json`.

A imagem Playwright utilizada executa `pwuser` com UID/GID **1001**. O diretório `data` deve pertencer a esse usuário; mantenha os arquivos de sessão com modo `600`. Os arquivos YAML de observabilidade montados nos containers devem ter modo `644`.

```sh
chown -R 1001:1001 data
chmod 600 data/instagram-auth.json*
chmod 644 observability/*.yaml
docker compose -p instagram-production -f compose.vps.yaml up -d
```

## Monitoramento existente

Configure o Prometheus já instalado para coletar `instagram-api:3000/metrics` e `instagram-mongodb-exporter:9216` pela rede `dokploy-network`. O blackbox está em `instagram-blackbox:9115`.

No Grafana existente:

- Loki: `http://instagram-loki:3100`, UID `instagram-loki`.
- Tempo: `http://instagram-tempo:3200`, UID `instagram-tempo`.
- Reutilize o datasource Prometheus de UID `prometheus`; no dashboard Instagram, substitua `instagram-prometheus` por `prometheus` ao importar.

Preserve as fontes, dashboards e targets que já existiam. Valide alterações do Prometheus com `promtool check config` antes de recarregar. Faça backup das configurações anteriores.

Para reaplicar a integração nesta VPS, execute como root `python3 /opt/instagram-api/deploy/integrate-monitoring.py`. O script mantém os targets anteriores, provisiona as fontes e o dashboard Instagram e reinicia apenas o Grafana. Seus caminhos correspondem à instalação existente em `/opt/vps-monitoring`.

O Tempo 2.9 usa o processador `local-blocks` para as consultas do Drilldown, com armazenamento persistente de blocos e janela máxima de consulta de 24 horas. Configuração baseada no [exemplo oficial da versão 2.9](https://github.com/grafana/tempo/blob/v2.9.0/example/docker-compose/local/tempo.yaml). A retenção de traces é de sete dias.

As quatro regras do Prometheus avaliam indisponibilidade de serviços, falha das métricas, captura parada e jobs com erro. Não há canal externo de notificação configurado nesta implantação.

No Grafana 13, os dashboards provisionados ficam no armazenamento unificado `resource`, não necessariamente na tabela legada `dashboard`. Os dashboards `hostinger-vps` e `instagram-api` foram conferidos nesse armazenamento. As consultas de todos os painéis e de TraceQL retornaram HTTP 200; painéis de coletas e bloqueios podem ficar vazios durante pausas sem eventos novos.

## Acesso e validação

O Compose publica somente em loopback: painel `3002`, API `3004` e MongoDB `27017`. Um domínio HTTPS pode ser associado ao serviço `metrics-web`, porta `3002`, no Dokploy; configure controle de acesso antes de publicar o painel, pois ele inclui funções administrativas.

```sh
ssh -N -L 4002:127.0.0.1:3002 root@SUA_VPS
# Abra http://localhost:4002
```

Confirme `/health`, os perfis cadastrados, histórico, publicações, comentários, pausas e jobs. Confira também os targets do Prometheus e os logs no Grafana. Nunca use `docker compose down -v` para atualizar a stack.
