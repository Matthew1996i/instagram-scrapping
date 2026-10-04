# Recuperação de autenticação na VPS

Cada conta reaproveita seu perfil persistente. A conta principal mantém o caminho
existente; as adicionais ficam em `AUTOMATION_PROFILE_DIR/accounts/<hash>` dentro
do mesmo volume Docker. Cookies exportados são restaurados apenas se não houver
sessão válida no perfil ou após `POST /session/reload` explícito.

Se um perfil antigo estiver disponível no caminho irmão `browser-profile-login-<hash>`,
a API copia o diretório fechado para o novo local e preserva o original. Ela recusa
copiar um perfil com `SingletonLock`; encerre o navegador antes de migrar. Antes de
substituir um contêiner antigo, preserve seus diretórios adicionais com `docker cp`:
eles não estavam no volume. Não apague o contêiner antigo até verificar o backup.

## Preparação da console (somente quando a implantação for autorizada)

A console é opcional, desativada na configuração normal. Gera uma senha exclusiva
de oito caracteres, exigida pelo protocolo VNC. O acesso externo usa túnel SSH.
Execute na pasta da aplicação da VPS:

```sh
umask 077
openssl rand -hex 4 > data/remote-auth.password
# UID do pwuser na imagem Playwright utilizada (preservando modo 600).
sudo chown 1001:1001 data/remote-auth.password
docker compose -f compose.vps.yaml -f compose.auth.yaml up -d --build instagram-api
```

Guarde a senha gerada em seu gerenciador; não a publique em logs, Git ou tickets.
O VNC interno escuta somente localhost e exige essa senha. A porta web 6080 é
publicada somente no localhost da VPS. Não crie rota pública no proxy reverso.

No computador, mantenha este túnel aberto:

```sh
ssh -N -L 6080:127.0.0.1:6080 usuario@vps
```

Abra `http://127.0.0.1:6080/vnc.html`, conecte e informe a senha VNC. Você verá
o navegador que executa na VPS, usando o mesmo perfil e a mesma conexão da coleta.

## Autenticar somente a conta necessária

Na VPS, selecione o índice da conta no `.env` (exemplo: terceira conta):

```sh
docker compose -f compose.vps.yaml -f compose.auth.yaml exec instagram-api npm run login:remote -- 3
```

Esse comando chama a rota administrativa autenticada `POST /session/login`, com
`{"login":3}`. A API retorna HTTP 202 e abre a recuperação assim que terminar a
operação atual dessa conta. Requisições repetidas reutilizam a recuperação pendente.
As outras contas continuam processando; as tarefas dessa conta aguardam.

Conclua o login/código no navegador remoto. A API aguarda até dez minutos, valida
a página inicial e salva a sessão automaticamente. Não é necessário recarregar a
API. `GET /session` informa `manualLogin.state` (`queued`, `waiting`, `completed`
ou `failed`) sem divulgar senhas/cookies. Consulte os eventos `manual_login_waiting`,
`manual_login_completed` e `authentication_failed` nos logs administrativos.

Uma verificação detectada pelo login automático deixa sua página aberta. A recuperação
reutiliza essa página, evitando reenviar a senha. Uma conta já conhecida precisa
manter o mesmo `ds_user_id`. No primeiro login, confirme que entrou na conta escolhida.
Expiração, cancelamento ou falha não substituem o último snapshot autenticado. Uma
recuperação manual não remove cooldown de 429. Sessões podem ser revogadas pelo
Instagram; persistência não garante autenticação permanente.

Para desenvolvimento local com navegador visível, use `npm run login:remote -- 3`;
o script usa `PORT` ou 3004. Não depende de noVNC localmente.

## Publicações sem progresso

A fila persiste a assinatura de cobertura/cursor de cada coleta incompleta.
Quando o mesmo estado se repete, a nova tentativa passa de 5 para 10, 20, 40 minutos,
até o máximo de 6 horas. Cursores que avançam continuam imediatamente. Novos
comentários, mudanças de cobertura ou no total esperado reiniciam o intervalo.
O checkpoint permanece parcial e os outros posts continuam elegíveis.
