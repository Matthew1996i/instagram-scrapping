# Recuperação de autenticação na VPS

Cada conta reaproveita seu perfil persistente. A conta principal mantém o caminho
existente; as adicionais ficam em `AUTOMATION_PROFILE_DIR/accounts/<hash>` dentro
do mesmo volume Docker. Cookies exportados são restaurados apenas se não houver
sessão válida no perfil após reiniciar o scraper.

Se um perfil antigo estiver disponível no caminho irmão `browser-profile-login-<hash>`,
o scraper copia o diretório fechado para o novo local e preserva o original. Ela recusa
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
docker compose -f compose.vps.yaml -f compose.auth.yaml up -d --build instagram-scraper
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

O scraper não possui rotas de sessão. Para recuperar uma conta, pare a coleta e
execute o CLI no mesmo volume persistente (exemplo: terceira conta):

```sh
docker compose -f compose.vps.yaml -f compose.auth.yaml stop instagram-scraper
docker compose -f compose.vps.yaml -f compose.auth.yaml run --rm --no-deps -e SCRAPER_LOGIN_INDEX=3 instagram-scraper
docker compose -f compose.vps.yaml -f compose.auth.yaml up -d instagram-scraper
```

O CLI abre o perfil da conta e aguarda até dez minutos pelo login na console já
configurada. Para publicar a porta da console durante `run`, acrescente
`--service-ports` (após parar o container). A sessão só é salva após validação.
O lock do volume impede abrir o mesmo perfil em dois processos simultaneamente.
Consulte `manual_login_waiting`, `manual_login_completed` e `manual_login_failed`
nos logs. A API de consulta continua disponível durante a recuperação.

Localmente, com a coleta parada, execute `npm --prefix scraper run build` e
`npm --prefix scraper run login:remote -- 3`; o navegador abre na máquina local. O CLI não usa API_KEY.

## Publicações sem progresso

A fila persiste a assinatura de cobertura/cursor de cada coleta incompleta.
Quando o mesmo estado se repete, a nova tentativa passa de 5 para 10, 20, 40 minutos,
até o máximo de 6 horas. Cursores que avançam continuam imediatamente. Novos
comentários, mudanças de cobertura ou no total esperado reiniciam o intervalo.
O checkpoint permanece parcial e os outros posts continuam elegíveis.
