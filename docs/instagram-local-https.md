# Instagram Login em desenvolvimento

O Instagram rejeitou o retorno HTTP e aceitou o endereço HTTPS abaixo no AppMetrics-IG:

`https://localhost:3002/connections/instagram/callback`

A configuração local usa `META_INSTAGRAM_APP_ID`, `META_INSTAGRAM_APP_SECRET`,
`META_REDIRECT_URI` e `META_GRAPH_VERSION` no `.env` da raiz. As credenciais do
Facebook não são usadas pelo login direto do Instagram.

Para preparar o HTTPS local:

1. Execute `npm run dev:local:certificates` para criar certificado e chave em
   `data/local-https/`, ignorado pelo Git. O certificado vale 30 dias.
2. Defina `LINCE_LOCAL_HTTPS=true` no `.env` local.
3. Execute `npm run dev:web` e `npm run dev:local:official`.
4. Abra `https://localhost:3002/connections`.

O certificado local não é automaticamente instalado como confiável. Qualquer
confirmação de confiança ou aviso de segurança do navegador deve ser revisado e
concluído manualmente pelo usuário. Nenhuma validação TLS é desativada e nenhum
serviço é exposto por túnel público. Com HTTPS habilitado, o frontend atende
somente em localhost.

Após gerar novamente certificados expirados, reinicie o frontend. Preserve os
arquivos de certificado e chave como um par; remova ambos antes de regenerar.
O registro de retorno da Meta deve corresponder exatamente ao endereço utilizado.

O login direto autoriza contas profissionais conectadas. A consulta de outras
contas por Business Discovery não é feita com esse token.
