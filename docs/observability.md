# Operação e observabilidade

O Grafana fica em `http://127.0.0.1:3001` com o painel **Instagram API e Scraper — operações**. O Loki/Alloy reúne os logs dos dois
processos com labels separados: `service="instagram-api"` e `service="instagram-scraper"`.
Os arquivos são `data/logs/api.log` e `data/logs/scraper.log`, com rotação independente.

Há também dois painéis específicos:

- [Logs da API](http://127.0.0.1:3001/d/instagram-api-logs): requisições HTTP e erros da API.
- [Logs do scraper](http://127.0.0.1:3001/d/instagram-scraper-logs): coletas, filas, persistência, bloqueios e tentativas.

Ambos permitem filtrar por nível e por texto, como ID de trabalho ou requisição.
No Explore, selecione Loki e use `{service="instagram-api"}` ou
`{service="instagram-scraper"}`. A configuração local e a da VPS usam a mesma separação.
O Alloy também acompanha `api/data/logs/` e `scraper/data/logs/` quando os
projetos são iniciados pelos Compose individuais; o Compose da raiz mantém
os arquivos existentes em `data/logs/`.

O Prometheus retém 15 dias de métricas no volume Docker `prometheus_data` e consulta a cada 30 segundos a API, o exportador MongoDB e sondas HTTP/TCP. Tudo fica na rede local do Compose; só o Grafana é publicado para o host.

O painel mostra disponibilidade da API, MongoDB, Redis, Grafana, Loki e CAPTCHA, tamanho da fila por estado, volume de posts/comentários/capturas, idade da última captura e quantidade de perfis com observação de seguidores ligada. `up` indica se o endpoint de métricas responde; `probe_success` confirma a sonda do serviço. A sonda TCP não substitui o `/health` da API, que verifica o MongoDB de fato. O exportador MongoDB fornece métricas internas do banco.

Alertas no Prometheus: serviço indisponível por 2 minutos, métricas ausentes por 2 minutos, trabalhos falhos por 5 minutos ou fila pendente sem captura há mais de 1 hora. Os alertas aparecem no painel; sem um canal de contato configurado, eles não enviam notificações externas. Configure um contato no Grafana para recebê-las.

Verificação operacional:

```sh
docker compose ps
docker compose exec prometheus promtool check config /etc/prometheus/prometheus.yaml
docker compose exec prometheus promtool check rules /etc/prometheus/alerts.yaml
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1:3000/metrics
```

O Docker Desktop no macOS executa os contêineres numa VM Linux. Por isso o cAdvisor com acesso ao host não foi ativado: ele exigiria privilégios amplos e não representaria o uso do SSD do macOS com precisão. Para uso instantâneo de CPU/memória por contêiner, rode `docker stats`; para capacidade do SSD, use `df -h /Volumes/Portatil`. Os painéis aqui verificam disponibilidade dos serviços e estado da aplicação/banco.

## Tor

Painel **Instagram Tor — conexões e erros** (`/d/instagram-tor-logs`).
O gateway escreve JSON em `data/tor/logs/tor.log`, com rotação de 10 MiB e 14 backups,
e também no console Docker. Alloy publica no Loki com `service="instagram-tor"`.

- `tor_connection_received`: conexão recebida, com destino e `streamId`.
- `tor_connection_succeeded`: túnel estabelecido; `durationMs` é o tempo até estabelecer.
- `tor_connection_failed`: falha terminal, com motivo quando fornecido pelo Tor.
- `tor_connection_retry`: tentativa destacada do circuito, ainda passível de repetição.
- `tor_connection_closed`: encerramento e duração total observada da conexão.
- `tor_control_request`: método, rota conhecida, status, duração e resultado das chamadas de controle.
- `tor_rotation`: IP anterior/novo e confirmação de mudança.
- `tor_daemon_message`: inicialização, bootstrap e avisos do próprio Tor com SafeLogging ativo.

Consulta: `{service="instagram-tor"} | json`. Identificadores e destinos são campos JSON,
não labels Loki. Senhas, cookies, tokens e conteúdo das requisições HTTPS não são registrados.
Os códigos HTTP do Instagram aparecem no scraper; sucesso de túnel não confirma sucesso da leitura.
Uma reconexão do observador pode perder eventos durante a interrupção, registrada nos logs.

O scraper mantém a mesma conta enquanto disponível, autentica outras contas conforme a demanda
e registra `instagram_active_login_changed` ao trocar. O fallback Tor é ativado após esgotar
as contas disponíveis, com `tor_fallback_after_accounts_exhausted`. Os prazos de pausa por conta
continuam válidos: mudar o IP não remove automaticamente restrições de uma conta.

Para executar API, scraper e gateway juntos no Docker local:

```sh
docker compose -f compose.yaml -f compose.tor.yaml -f compose.tor-local.yaml up -d --build
```

O gateway também pode subir sozinho com `docker compose -f compose.tor.yaml up -d --build`.
O frontend permanece local com Turbopack.

## Prioridade e atrasos das métricas

No painel [eventos e controle da coleta](http://localhost:3001/d/instagram-scraping-control),
o painel de métricas mostra `profile_metric_collected`, `profile_metric_delayed` e
os jobs da fila `metrics`. Atrasos incluem motivo e `nextRetryAt`; não são registrados
como uma coleta concluída. Falhas transitórias continuam pendentes no MongoDB mesmo
após reinícios e esgotamento do orçamento comum de tentativas.

As contas preferidas aparecem em `instagram_task_login_assigned`, com tarefa,
índice preferido, índice usado e indicação de fallback. `scraping_http_result`
inclui a prioridade HTTP e apenas o caminho de redirecionamento, sem query string
ou cookies. Respostas 401/302 precisam ser investigadas separadamente de rate limit.
