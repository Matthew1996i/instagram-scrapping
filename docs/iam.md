# Contas e isolamento de perfis

O serviço `iam/` gerencia usuários, senhas, sessões e participação em workspaces
no banco `instagram_iam`. A API mantém uma assinatura em `profile_subscriptions`
por workspace e perfil de Instagram. O workspace, o proprietário e quem criou o
vínculo vêm da sessão validada pelo IAM; campos enviados pelo navegador não
alteram essa identidade.

`registered_profiles` é o cadastro canônico global, com uma agenda de coleta por
username normalizado. Dois workspaces podem acompanhar o mesmo perfil e consultar
as mesmas capturas e históricos, sem iniciar duas coletas iniciais. Pausar ou
remover uma assinatura afeta somente aquele workspace; a coleta global continua
enquanto houver outra assinatura habilitada. O último vínculo habilitado pausa
novas coletas, preservando o cadastro canônico e todos os dados coletados.

Listagens e consultas de perfis, publicações, imagens, análises, jobs e monitores
verificam assinatura e permissões do workspace. A resposta não expõe a identidade
de outros assinantes. A marca possui configuração e cache próprios por workspace.
Feed e consultas globais de termos continuam indisponíveis para contas comuns;
a configuração global do provedor JEV é responsabilidade do operador.
Veja o [contrato de assinaturas compartilhadas](shared-profile-subscriptions.md).

## Desenvolvimento local

Instale dependências com `npm --prefix iam ci` e execute, em três terminais:

```sh
npm run dev:local:iam
npm run dev:local
node scripts/dev-local.cjs web
```

Login: http://localhost:3002/login. Cadastro: `/register`. Recuperação:
`/forgot-password`. Nova senha: `/reset-password` (aberta pelo link do e-mail).
IAM: `127.0.0.1:3005`. API: `127.0.0.1:3000`.

O launcher força as conexões de leitura, cadastro e IAM para MongoDB em
`127.0.0.1:27017`, usando as credenciais locais de `.env`. Não herda a URI de
produção. Os bancos são `instagram` e `instagram_iam`.

Sem `SMTP_HOST`, em desenvolvimento, os e-mails são gravados com permissão 0600 em
`iam/data/mail/*.eml`. Abra o arquivo para obter o link; não publique esses arquivos.
Em produção, configure `WEB_PUBLIC_URL` com a URL HTTPS do painel e `SMTP_HOST`,
`SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`. Sem SMTP, a
recuperação retorna indisponibilidade. O IAM não publica sua porta no Compose;
frontend e API o acessam pela rede interna.

## Contrato HTTP do IAM

| Método | Rota | Entrada |
| --- | --- | --- |
| POST | `/auth/register` | `name`, `email`, `password` |
| POST | `/auth/login` | `email`, `password` |
| GET | `/auth/me` | `Authorization: Bearer <token>` |
| POST | `/auth/logout` | `Authorization: Bearer <token>` |
| POST | `/auth/forgot-password` | `email` |
| POST | `/auth/reset-password` | `token`, `password` |
| GET | `/health` | Sem credenciais |
| GET | `/internal/workspaces/deleted` | Serviço interno: `x-internal-key`, cursor `afterTime` e `afterId` opcionais |

Senhas têm de 12 a 128 caracteres e são derivadas com scrypt e salt individual.
Sessões opacas de 256 bits duram oito horas; apenas o hash do token é persistido.
O painel guarda o token em cookie HttpOnly, SameSite=Lax e Secure em produção e o
encaminha à API pelo servidor junto da chave de serviço. A chave sozinha não
autoriza acesso aos dados. Imagens usam um proxy autenticado no painel.

Recuperação usa um token de 256 bits, válido por 30 minutos, guardado somente como
hash. Um novo pedido substitui o link anterior. O consumo é uma atualização
atômica do usuário no MongoDB e incrementa a versão das credenciais; isso invalida
todas as sessões anteriores, inclusive as emitidas durante uma troca concorrente.
O token aparece no fragmento do link e é removido do endereço ao abrir a tela.
A resposta de recuperação não informa se o e-mail está cadastrado.

## Rate limit

Contadores são atômicos e persistidos no MongoDB, com índices TTL para limpeza,
compartilhados entre réplicas do mesmo serviço. O endereço usado é o do socket;
`X-Forwarded-For` não é confiado. Portanto, acessos pelo mesmo proxy compartilham
a cota. Calibre-a para o volume de usuários e requisições do painel.

- API: 240 requisições por minuto por endereço (`API_RATE_LIMIT` configurável).
- IAM: 2.400 requisições por dez minutos por endereço; operações de autenticação e
  recuperação têm limite adicional de 30 por dez minutos e 10 por e-mail.
- Respostas de excesso usam HTTP 429 e `Retry-After`. Saúde e métricas operacionais
  não consomem a cota. O scraper é um consumidor de filas sem servidor HTTP.

## Cadastros existentes e modo de leitura

Na inicialização gravável, uma migração idempotente cria a assinatura de cada
cadastro legado com proprietário: usa `workspace_id`, ou `owner_id` para o workspace
pessoal. Preserva estado habilitado, correção de nome, agenda, geração da coleta,
capturas e históricos. Depois marca o canônico com `subscription_managed: true`.
Esse marcador impede que uma assinatura removida seja recriada no próximo restart.
Registros sem proprietário não recebem um vínculo automaticamente; cadastrar
explicitamente o mesmo perfil cria uma assinatura nova que reutiliza a fonte global.

Com `API_READ_ONLY=true`, a migração, o reparo de assinaturas e a limpeza de
workspaces não executam. A leitura aceita os vínculos existentes e, para canônicos
ainda não gerenciados, a propriedade legada do workspace/pessoal, respeitando o
escopo IAM. Nunca usa esse fallback para um canônico gerenciado; remover acesso
não o restaura por um `owner_id` antigo. Essa compatibilidade não grava assinaturas.

## Validação

```sh
npm --prefix iam run build
npm --prefix iam test
npm --prefix api test
npm --prefix web test
npm --prefix web run typecheck
node iam/scripts/verify-local.cjs
```

A verificação integrada exige os serviços locais ativos e o build do IAM. Ela
semeia canônicos gerenciados e assinaturas desabilitadas com nomes únicos, valida
isolamento e reset sem enviar e-mails e remove somente seus fixtures. O script
bloqueia chamadas que habilitem scraping ou solicitem análise e confirma que
nenhum evento de coleta ou job foi criado para esses nomes. A inclusão do mesmo
perfil por dois workspaces e as corridas do ciclo de vida são verificadas nos
testes de assinaturas da API, separadamente desse script de IAM.

### Workspaces, perfis de acesso e grupos

Cada conta recebe um workspace pessoal. O dono tem acesso completo e seu acesso não pode ser removido por outro administrador. Novas assinaturas incluem `workspace_id`, `owner_id` e `created_by`; os dados do perfil são compartilhados pelo cadastro canônico, sem compartilhar grupos, pessoas, permissões ou configurações da marca.

Na lateral, as telas de administração exigem a permissão da categoria e operação (`configuration:groups:*`, `configuration:access-profiles:*`, `configuration:users:*`) com escopo completo:

1. **Perfis de acesso**: criar permissões de consulta, cadastro, edição, exclusão, análise, configuração da marca e administração.
2. **Grupos**: associar perfis de acesso e selecionar os perfis de Instagram autorizados (ou todos).
3. **Usuários e convites**: convidar por e-mail, associar grupos, limitar os perfis de uma pessoa e revogar acesso/convites. O limite individual é intersectado com o escopo de cada grupo; permissões de grupos diferentes não ampliam seus escopos entre si.

O seletor da lateral alterna entre workspaces próprios e compartilhados. A API valida a participação e as permissões em cada requisição; não confia no workspace enviado pelo cliente. A revogação se aplica à próxima requisição, sem esperar expirar a sessão. Links de convite expiram em sete dias, são de uso único e exigem autenticação com o mesmo e-mail convidado. Em desenvolvimento, os e-mails ficam em `iam/data/mail/*.eml`; em produção, configure SMTP.

Excluir workspace exige o proprietário, o nome exato e um workspace diferente do
pessoal. O IAM grava `deletedAt`, impedindo acesso imediatamente. A API consulta
um feed interno de exclusões a cada 30 segundos e libera as assinaturas de cada
workspace antes de avançar um cursor durável. Falhas preservam o cursor para nova
tentativa; os dados compartilhados e as assinaturas de outros workspaces permanecem.
O IAM valida `IAM_SERVICE_KEY`, nunca uma sessão de usuário. O launcher e o
Compose usam `API_KEY` como valor padrão quando não há uma chave interna separada.
Marcadores permanentes impedem que um cadastro já em andamento recrie demanda
após a exclusão. Em modo somente leitura esse processo fica desabilitado.

Formulários de autenticação e gerenciamento usam Zod. A senha nova exige 12–128 caracteres, maiúscula, minúscula, número e símbolo, com critérios visuais atualizados durante a digitação. Mensagens de operações usam o `message` contextual do Ant Design.

Validação adicional: `npm --prefix iam test` inclui interseção de escopos e prevenção de combinação indevida entre grupos. `node iam/scripts/verify-local.cjs` verifica convites, aceitação pelo e-mail correto, leitura compartilhada, proibição de exclusão/administração, restrição individual e revogação contra Mongo local, limpando apenas os próprios dados de teste.
