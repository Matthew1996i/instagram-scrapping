# Serviço local para testar recebimento de SMS

O tópico [`sms-verification-api`](https://github.com/topics/sms-verification-api) reúne vários projetos; não é um repositório instalável. O cliente MRXSIM mostrado primeiro exige compra de números. Este microserviço usa a [API oficial de números públicos gratuitos do OnlineSim](https://onlinesim.io/openapi_docs/Onlinesim-API-UN/Onlinesim-API-UN-get-api-getfreelist/), que foi consultada com sucesso em 2 de outubro de 2026.

**Limitação principal:** o serviço escolhe um número público existente. Ele não cria nem reserva um número exclusivo. Qualquer pessoa pode consultar os SMS dessa caixa; o provedor pode retirar números, limitar serviços ou mudar a API. Use apenas para testes sem dados pessoais e nunca como número de recuperação ou autenticação de uma conta que você queira manter. Para ter um número privado e estável, é preciso um chip/eSIM ou contratar um provedor.

## Executar

Na raiz do projeto, com `API_KEY` configurada em `.env`:

```sh
docker compose up -d --build sms-api
curl http://127.0.0.1:3003/health
```

Também é possível executar sem Docker:

```sh
cd sms-service
API_KEY=seu-segredo npm start
```

O processo local escuta na porta `3003`. No Compose, a porta é exposta só em `127.0.0.1`. As rotas abaixo exigem `x-api-key`, exceto `/health`. O serviço não armazena mensagens: cada consulta lê a caixa pública do OnlineSim.

## Fluxo

1. Consulte `GET /countries` para ver os países com números públicos.
2. Solicite `POST /numbers` com JSON `{"country":31}`. Sem país, o padrão é `31` (Países Baixos). A resposta inclui `country`, `localNumber` e `phoneNumber` em formato internacional.
3. Anote o instante do pedido e consulte `GET /numbers/{country}/{localNumber}/messages?since={instante ISO 8601}`. O parâmetro `since` reduz a chance de confundir mensagens antigas com as do teste atual. A API consulta até 100 mensagens recentes por vez.

Exemplo com placeholders:

```sh
curl -H 'x-api-key: SEU_SEGREDO' http://127.0.0.1:3003/countries

curl -X POST http://127.0.0.1:3003/numbers \
  -H 'x-api-key: SEU_SEGREDO' -H 'content-type: application/json' \
  -d '{"country":31}'

curl -H 'x-api-key: SEU_SEGREDO' \
  'http://127.0.0.1:3003/numbers/31/NUMERO_LOCAL/messages?since=2026-10-02T15%3A00%3A00Z'
```

`POST /numbers` retorna `503` se não houver número público ativo naquele país. A consulta da caixa retorna `404` se o número sair da lista, `502` se o provedor falhar e `400` para parâmetros inválidos. O microserviço nunca faz uma compra nem aciona um serviço pago.

## Verificação

```sh
cd sms-service
npm test
```

Os testes cobrem autenticação, alocação, leitura e validação de respostas do provedor. O teste de API real confirma disponibilidade de números e leitura de mensagens já recebidas; a entrega de um SMS novo depende de alguém enviá-lo para o número escolhido.

## Receber SMS de um número privado da Telnyx

O serviço também aceita SMS entregues pela Telnyx em `POST /webhooks/telnyx`. O evento `message.received` é validado com a assinatura Ed25519 da Telnyx e salvo em um volume Docker; reenvios do mesmo evento não duplicam a mensagem. A caixa privada pode ser lida por `GET /telnyx/messages` com `x-api-key`, opcionalmente com `?since=...` ou `?to=+...`. Essa rota lê somente os SMS entregues ao webhook depois que ele foi configurado, não busca mensagens antigas na Telnyx.

Configure no `.env` da raiz:

```dotenv
TELNYX_API_KEY=...       # usada só para configurar/consultar a conta Telnyx
TELNYX_PUBLIC_KEY=...    # Public Key em Account Settings > Keys & Credentials, se disponível
TELNYX_WEBHOOK_TOKEN=... # token aleatório de 64 caracteres hexadecimais para contas sem Public Key
TELNYX_PHONE_NUMBER=+1... # número da conta em formato E.164
```

`TELNYX_API_KEY` e `TELNYX_PUBLIC_KEY` são chaves diferentes. Quando disponível, a chave pública valida `telnyx-signature-ed25519` e `telnyx-timestamp`. Em contas sem acesso à Public Key, o serviço usa `TELNYX_WEBHOOK_TOKEN` e exige a URL `/webhooks/telnyx/{token}`. Esse modo serve para teste: mantenha a URL privada, pois o token nela é a credencial de acesso. Sem chave pública nem token, o webhook responde `503`. Não publique a API key nem o conteúdo dos SMS em logs ou no repositório.

Depois, reinicie o `sms-api`. Para testar localmente, exponha somente a porta `3003` por um túnel HTTPS e configure `https://SEU-ENDERECO/webhooks/telnyx` (assinatura) ou `https://SEU-ENDERECO/webhooks/telnyx/SEU_TOKEN` (token) como `webhook_url` do Messaging Profile da Telnyx, com `webhook_api_version` 2. Associe o número a esse perfil. A URL do túnel precisa permanecer ativa enquanto quiser receber mensagens; para uso contínuo, hospede o webhook em um endereço HTTPS estável.

```sh
docker compose up -d --build sms-api
curl -H 'x-api-key: SEU_SEGREDO' http://127.0.0.1:3003/telnyx/messages
```

Confira as capacidades do número na Telnyx. Um número com `sms.domestic_two_way=true` e `sms.international_inbound=false` recebe SMS doméstico, mas não oferece garantia de recebimento de um remetente de outro país. O número de teste encontrado nesta conta é dos EUA; ele não substitui o requisito de número brasileiro +55.
