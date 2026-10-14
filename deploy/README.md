# VPS / Dokploy

A stack de produção usa `compose.vps.yaml` e reutiliza Grafana e Prometheus da rede externa `dokploy-network`. SMS não faz parte da implantação.

- Projeto Dokploy: `Lince`, ambiente `production`.
- Stack: `Lince`, nome Compose persistente `instagram-production`.
- Código e configuração: `/opt/instagram-api`.
- Banco: volume `instagram-production_mongo_data`.
- Redis pode reconstruir as filas a partir dos trabalhos persistidos no MongoDB.
- Sessões, cursores e pausas persistem em MongoDB e `/opt/instagram-api/data`.
- O coletor local deve ficar parado após a migração para não duplicar coletas.

## Atualização com serviços separados

`compose.vps.yaml` executa API, scraper e Kafka como serviços independentes. O Kafka
usa o volume `instagram-production_kafka_data`, sem portas públicas. A API publica
eventos; o scraper mantém sessões e checkpoints nos volumes anteriores. Os logs
ficam em `api/data/logs`, `scraper/data/logs` e `data/tor/logs`, coletados pelo Alloy.

Para atualizar a instalação existente, prepare o código em
`/opt/instagram-releases/<release>`, sem `.env`, banco ou sessões locais:

```sh
python3 <stage>/deploy/activate-release.py prepare <stage>
python3 <stage>/deploy/activate-release.py build <stage>
python3 <stage>/deploy/activate-release.py activate <stage>
# Associe/verifique a conta antes de retomar o coletor (procedimento abaixo).
python3 <stage>/deploy/activate-release.py resume <stage>
python3 /opt/instagram-api/deploy/sync-dokploy.py
python3 /opt/instagram-api/deploy/integrate-monitoring.py
```

O script preserva as credenciais da VPS, prepara imagens antes de parar a versão
antiga e salva backup do código, sessões, banco e imagens em `backups/<release>`.
O backup inclui todos os bancos, inclusive IAM. O coletor fica parado após a
ativação até que a associação de conta seja validada. As contagens de perfis, publicações, comentários e métricas são conferidas antes
e depois. O frontend fica indisponível durante a troca e o backup consistente.
As imagens passam pelo proxy `/api/assets` do frontend, que exige sessão do Lince.

## Produção ativa

- Frontend: https://lince.stellavia.com.br
- Grafana: https://grafana.stellavia.com.br/d/instagram-api
- Dokploy: https://dokploy.stellavia.com.br/dashboard/projects
- O acesso usa o login da conta no Lince. Não há autenticação HTTP Basic adicional no navegador.
- A rota está cadastrada no Dokploy para `metrics-web:3002` e configurada em `/etc/dokploy/traefik/dynamic/instametrics.yml`. Não associe o middleware legado `instametrics-auth@file` ao domínio.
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

## Conta e dados na primeira atualização com IAM

Não substitua o banco da VPS por um dump local. Faça um export filtrado pelos
workspaces e assinaturas da conta autorizada; arquivos de conta (incluindo hash
de senha) devem ter modo 600, fora do Git. Não transfira sessões de autenticação,
segredos de infraestrutura, filas ou cursores de coleta locais.

`deploy/migrate-account.cjs` executa dentro do container da API, com arquivos
privados `/tmp/lince-owner-{account.ejson,manifest.json,captures.ndjson.gz}`.
As fases são `check`, `import`, `associate` e `verify`. Cada captura é validada
contra os perfis, publicações e comentários do manifesto. A importação preserva
registros mais novos e une os históricos disponíveis; a associação usa o mesmo
login local quando não existe uma conta de produção com o mesmo e-mail.

A validação cria uma sessão de curta duração, confere os workspaces, as leituras
da API e as páginas do painel, e revoga a sessão ao terminar. Depois de conferir
a saída `verified: true` e as contagens do banco, salve o resultado sem tokens em
`backups/<release>/account-association-verified.json`. Só então execute `resume`.
Remova os arquivos privados de `/tmp` do container e mantenha apenas a cópia
protegida do backup. Os scripts antigos de verificação sem sessão IAM não servem
para esta versão.

Para remover o prompt legado em uma instalação existente, execute `python3 /opt/instagram-api/deploy/remove-browser-auth.py`. O script salva backup do Traefik e Dokploy e preserva o redirecionamento HTTPS.

## E-mail transacional do Lince

A VPS usa Postfix e OpenDKIM apenas para envio por `noreply@stellavia.com.br`.
Execute `python3 /opt/instagram-api/deploy/configure-outbound-mail.py` antes de
subir o IAM com `compose.vps.yaml`. O instalador salva backups em
`/opt/lince-mail/backups` e gera os registros públicos em
`/opt/lince-mail/dns-records.json`. Publique A, SPF, DKIM e DMARC no domínio,
e configure o PTR IPv4 na Hostinger como `mail.stellavia.com.br`.

O SMTP escuta em `127.0.0.1:2525` e `172.31.250.1:2525`. A rede Docker interna
`lince-mail` atribui `172.31.250.2` apenas ao IAM. Outros clientes e remetentes
são rejeitados. Não publique portas SMTP nem monte as chaves privadas no app.
O IAM exige STARTTLS e valida o certificado pela CA pública montada em
`/etc/lince-mail/ca.crt`; `SMTP_TLS_CA_FILE` configura esse certificado.

O envio externo usa IPv4 e TLS. A assinatura DKIM tem chave RSA de 2048 bits;
a política DMARC inicial é `p=none`. A fila persiste em `/var/spool/postfix`.
Confira `postqueue -p`, `journalctl -u postfix -u opendkim` e
`opendkim-testkey -d stellavia.com.br -s lince202610 -vvv` para diagnóstico.
As chaves ficam fora do Git, em `/opt/lince-mail/tls` e `/etc/opendkim/keys`.

A CA privada vale dez anos e o certificado do SMTP, 825 dias. Antes do vencimento,
renove o certificado usando a mesma CA e os SANs definidos em `server.ext`, copie
`server.crt`/`server.key` para `/etc/postfix/lince-server.*` e reinicie Postfix.
Não é necessário alterar o certificado CA montado no IAM nessa renovação.

### Testar e-mails no ambiente local

O desenvolvimento pode usar o mesmo SMTP por um túnel SSH, sem expor portas na VPS.
Copie apenas a CA pública para `iam/data/mail-ca.crt` (arquivo ignorado pelo Git).
Configure no `.env` local:

```dotenv
SMTP_HOST=127.0.0.1
SMTP_PORT=12525
SMTP_SECURE=false
SMTP_TLS_CA_FILE=iam/data/mail-ca.crt
SMTP_TLS_SERVERNAME=mail.stellavia.com.br
SMTP_FROM=Lince <noreply@stellavia.com.br>
SMTP_SSH_HOST=root@SUA_VPS
SMTP_SSH_KEY=/caminho/da/chave/ssh
WEB_PUBLIC_URL=http://localhost:3002
```

Mantenha `npm run dev:mail` aberto e execute `npm run dev:local:iam` em outro
terminal. O túnel encaminha `127.0.0.1:12525` ao SMTP loopback da VPS. O certificado
continua sendo validado pelo nome e pela CA; nenhuma chave privada de e-mail é
copiada. Sem `SMTP_HOST`, o desenvolvimento continua gerando prévias `.eml`.
