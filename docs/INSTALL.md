# Instalação e operação

## 1. Pré-requisitos

- Acesso SSH ao repositório **privado** `Matthew1996i/instagram-scrapping` e Git instalado.
- Docker Engine com plugin Compose v2 no Linux/VPS, ou Docker Desktop no macOS.
- Ponto de partida: 4 CPUs, 4 GB de RAM e espaço para imagens, banco, logs e dados do navegador. Ajuste ao volume real; não é uma capacidade garantida.
- Acesso de saída para baixar imagens, pacotes e o modelo Vosk durante o primeiro build, e para acessar o Instagram na execução.

Verifique `docker version` e `docker compose version`. O Docker precisa estar iniciado.

## 2. Clonar e configurar

```sh
git clone git@github.com:Matthew1996i/instagram-scrapping.git
cd instagram-scrapping
cp .env.example .env
mkdir -p data
```

Edite `.env` localmente e preencha:

| Variável | Conteúdo |
|---|---|
| `EMAIL` | Login da conta do Instagram |
| `SENHA` | Senha entre aspas, especialmente se contiver `#` |
| `API_KEY` | Segredo longo para autenticar chamadas à API |
| `POSTGRES_PASSWORD` | Senha exclusiva do banco |
| `GRAFANA_ADMIN_PASSWORD` | Senha exclusiva do painel |

Para gerar cada segredo, use `openssl rand -hex 32`. Não copie sessões ou senhas para issues, commits ou logs. `.env`, `data/`, HARs e arquivos de banco são ignorados pelo Git. O projeto não vem com uma conta pré-configurada.

Em Linux/VPS, o processo da API roda com UID 1001 na imagem Playwright atual:

```sh
sudo chown -R 1001:1001 data
chmod 700 data
chmod 600 .env
```

Em macOS, mantenha a pasta gravável pelo seu usuário. Não precisa de Node.js no host para executar com Docker.

## 3. Iniciar a stack

```sh
sh scripts/docker-up.sh --wait --wait-timeout 180
docker compose ps
curl --fail http://127.0.0.1:3000/health
```

O primeiro build pode levar vários minutos. O script remove apenas metadados macOS `._*` do projeto antes do build. Serviços: API, PostgreSQL, Redis, transcritor Vosk, Loki, Alloy e Grafana. Migrações do banco são aplicadas pela API na inicialização.

| Acesso local | Endereço |
|---|---|
| API | `http://127.0.0.1:3000` |
| Saúde | `http://127.0.0.1:3000/health` |
| Painel | `http://127.0.0.1:3001/d/instagram-api` |
| PostgreSQL / DBeaver | host `127.0.0.1`, porta `55436`, banco e usuário `instagram`, senha do `.env` |

O Grafana usa usuário `admin`. A senha inicial vem de `GRAFANA_ADMIN_PASSWORD`; mudar apenas o `.env` depois de inicializado não troca uma senha já persistida pelo Grafana. O mesmo vale para a senha inicial do PostgreSQL.

Para acessar a VPS no computador local, mantenha as portas vinculadas a localhost e use um túnel (substitua usuário/host):

```sh
ssh -N -L 3000:127.0.0.1:3000 -L 3001:127.0.0.1:3001 -L 55436:127.0.0.1:55436 usuario@SUA_VPS
```

## 4. Validar sessão e cadastrar monitoramentos

Substitua `SUA_API_KEY` nas chamadas. Nenhum segredo real está nestes exemplos.

```sh
curl --fail -H 'x-api-key: SUA_API_KEY' http://127.0.0.1:3000/session

curl --fail -X POST http://127.0.0.1:3000/monitors/accounts \
  -H 'x-api-key: SUA_API_KEY' -H 'Content-Type: application/json' \
  -d '{"username":"ipr.blefaroplastia","intervalSeconds":3600,"limit":50}'

curl --fail -X POST http://127.0.0.1:3000/monitors/hashtags \
  -H 'x-api-key: SUA_API_KEY' -H 'Content-Type: application/json' \
  -d '{"hashtag":"blefaroplastia","intervalSeconds":3600,"limit":50}'

curl --fail -X POST http://127.0.0.1:3000/monitors/terms \
  -H 'x-api-key: SUA_API_KEY' -H 'Content-Type: application/json' \
  -d '{"term":"Instituto pedro ruiz","intervalSeconds":3600,"limit":50}'
```

Repita o cadastro de termos para `IPR`, `IPR Blefaroplastia` e `Blefaroplastia`, se desejado. Hashtag e palavra-chave são monitoramentos distintos. Salvar o mesmo cadastro atualiza o registro existente. O feed geral continua ativo.

Use os IDs retornados em `/monitors/accounts/ID/comments` ou `/monitors/hashtags/ID/posts`. A tabela completa de rotas está no [README](../README.md). Para consultas no DBeaver, veja [comentários do perfil](../scripts/monitored-comments.sql) e [hashtags monitoradas](../scripts/monitored-hashtags.sql). Atualize os metadados da conexão após migrações.

`/health` confirma processo/banco; `/session` confirma autenticação. Se `state` for `cooldown`, aguarde `nextRetryAt`. Se for `blocked`, confira `lastError` e resolva a causa. Validação por identidade/2FA ou bloqueio do Instagram pode exigir intervenção. Login validado em Docker local não garante aceitação em outro IP de VPS.

## 5. Ritmo e logs

Padrões: 10 segundos entre ações explícitas, pelo menos 60 segundos entre inícios de trabalhos, intervalo de monitoramento de 1 hora. Rate limit inicia pausa de pelo menos 1 hora. Veja a seção de ritmo no README antes de alterar os valores.

```sh
docker compose logs --tail=100 instagram-api
```

No painel, `capture_committed` confirma gravação no PostgreSQL; `job_completed` confirma término do trabalho. O campo `partial` e a cobertura mostram limitações dos resultados. `itemCount` inclui itens atualizados/deduplicados. A série de eventos por nível mede logs, não tráfego de rede.

## 6. Atualizar, parar e preservar dados

```sh
git pull --ff-only
sh scripts/docker-up.sh --wait --wait-timeout 180
# Parar preservando volumes:
docker compose stop
# Voltar a iniciar:
docker compose start
```

Faça backup antes de atualizar. **Não use `docker compose down -v` para reiniciar**: essa opção apaga volumes. Arquivos em `data/capture-spool/` preservam capturas pendentes; nunca os remova para destravar uma fila. PostgreSQL é a origem durável dos trabalhos e recompõe uma fila Redis perdida.

Backup consistente do banco (valores padrão; adapte banco/usuário se alterados):

```sh
mkdir -p data/backups
docker compose exec -T postgres pg_dump -U instagram -d instagram -Fc > data/backups/instagram.dump
docker compose exec -T postgres pg_restore --list < data/backups/instagram.dump
```

Copie backups para outro dispositivo. Preserve também `data/` e os volumes necessários; sessão e perfil de navegador são sensíveis. Uma restauração deve ser feita com API parada e validada primeiro em um banco separado.

## 7. Desenvolvimento e testes

Com Node.js 22+:

```sh
npm ci
npm run build
npm test
# Testes de navegação locais, com Chromium instalado:
npx playwright install chromium
npm run test:browser
```

Integração real com PostgreSQL/Redis, usando banco e fila de teste isolados:

```sh
sh scripts/docker-up.sh --wait --wait-timeout 180
npm run test:integration
```

Os testes de integração não precisam de login real. Para desenvolvimento fora do container, deixe PostgreSQL/Redis acessíveis, configure `.env` e execute `npm run dev`. A configuração Compose usa Redis somente na rede interna; prefira o fluxo Docker para executar a aplicação completa.

## Armazenamento no Portátil (Mac desta instalação)

A configuração local usa um Docker.raw de 100 GB dentro de um volume APFS montado em `/Volumes/DockerPortatil`, hospedado no disco Portátil. Essa configuração pertence ao Docker Desktop do Mac e não é criada pelo Compose nem necessária na VPS. Conecte e monte o disco antes de iniciar o Docker Desktop. Não formate nem recrie a imagem para atualizar a API.
