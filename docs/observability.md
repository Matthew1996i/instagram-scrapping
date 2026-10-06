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
