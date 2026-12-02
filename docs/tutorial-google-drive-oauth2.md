# Tutorial: Como obter as chaves do Google Drive (OAuth2)

Este guia mostra passo a passo como gerar as 4 variáveis do Google Drive exigidas no arquivo `.env` da aplicação:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REFRESH_TOKEN`
- `GOOGLE_DRIVE_ROOT_FOLDER_ID`

---

## Visão geral do processo

1. Criar um projeto no **Google Cloud Console** e ativar a **Google Drive API**.
2. Configurar a **Tela de permissão OAuth** e **publicar o app** (passo crítico para o token não expirar em 7 dias).
3. Criar as credenciais OAuth (**Client ID** e **Client Secret**).
4. Gerar o **Refresh Token** usando o **Google OAuth 2.0 Playground**.
5. Criar a pasta raiz no **Google Drive** e copiar o **ID da pasta**.

---

## Passo 1 — Criar o projeto e ativar a Google Drive API

1. Acesse o [Google Cloud Console](https://console.cloud.google.com/) com a conta Google que você deseja usar.
2. No topo da tela, clique no seletor de projetos e depois em **Novo Projeto** (*New Project*).
3. Dê um nome (ex.: `pg-drive-backup`) e clique em **Criar**.
4. Certifique-se de que o projeto recém-criado está selecionado no topo.
5. No menu lateral esquerdo, vá em **APIs e Serviços → Biblioteca** (*APIs & Services → Library*).
6. Pesquise por **`Google Drive API`**, clique no resultado e depois em **Ativar** (*Enable*).

---

## Passo 2 — Configurar a Tela de Permissão OAuth (e publicar o app)

1. No menu lateral, acesse **APIs e Serviços → Tela de permissão OAuth** (*OAuth consent screen*).
   > Caso apareça a interface nova (**Google Auth Platform**), clique em **Visão geral / Primeiros passos** (*Get started*).
2. Preencha as informações do aplicativo:
   - **Nome do aplicativo:** `pg-drive-backup`
   - **E-mail de suporte do usuário:** seu e-mail do Google
   - **Público-alvo (*Audience*):** selecione **Externo** (*External*)
   - **E-mail de contato do desenvolvedor:** seu e-mail do Google
3. Salve e avance até a etapa de **Escopos** (*Scopes*) — ou acesse **Acesso a dados / Escopos** no menu lateral:
   - Clique em **Adicionar ou remover escopos**.
   - Adicione manualmente o escopo:
     ```text
     https://www.googleapis.com/auth/drive
     ```
   - Salve.
   > Esse escopo completo é necessário porque a aplicação cria subpastas por banco, envia arquivos, lista arquivos antigos e executa a exclusão permanente (`files.delete`) na limpeza semanal.

4. **Passo obrigatório — Publicar o aplicativo:**
   - Vá na aba **Público-alvo** (*Audience*) da tela OAuth.
   - Clique em **Publicar aplicativo** (*Publish App*) e confirme.
   - O status deve mudar de **Em teste** (*Testing*) para **Em produção** (*In production*).

> [!WARNING]
> **Por que publicar o app?**
> Se o aplicativo permanecer no modo **Testing**, o Google expira o `GOOGLE_REFRESH_TOKEN` automaticamente após **7 dias**, quebrando os backups agendados na VPS. Como o app é apenas para uso pessoal, não é necessário submetê-lo à verificação do Google — você apenas verá uma tela de "App não verificado" uma única vez ao gerar o token.

---

## Passo 3 — Gerar `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`

1. No menu lateral, vá em **APIs e Serviços → Credenciais** (ou **Clientes** na interface nova).
2. Clique em **+ Criar Credenciais → ID do cliente OAuth** (*Create Credentials → OAuth client ID*).
3. Em **Tipo de aplicativo**, selecione **Aplicativo da Web** (*Web application*).
4. Dê um nome (ex.: `pg-drive-backup-web`).
5. Em **URIs de redirecionamento autorizados** (*Authorized redirect URIs*), clique em **+ Adicionar URI** e cole exatamente:
   ```text
   https://developers.google.com/oauthplayground
   ```
   *(Sem barra `/` no final.)*
6. Clique em **Criar**.
7. Copie os dois valores exibidos na janela:
   - **ID do cliente** → `GOOGLE_CLIENT_ID`
   - **Chave secreta do cliente** → `GOOGLE_CLIENT_SECRET`

---

## Passo 4 — Gerar o `GOOGLE_REFRESH_TOKEN`

1. Abra o [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground).
2. No canto superior direito, clique no ícone de engrenagem (**OAuth 2.0 configuration**):
   - Marque a opção **`Use your own OAuth credentials`**.
   - Em **OAuth Client ID**, cole o seu `GOOGLE_CLIENT_ID`.
   - Em **OAuth Client secret**, cole o seu `GOOGLE_CLIENT_SECRET`.
   - Feche o painel de configurações.
3. Na coluna da esquerda (**Step 1 — Select & authorize APIs**):
   - Role até **Drive API v3** e expanda, ou cole diretamente no campo **Input your own scopes**:
     ```text
     https://www.googleapis.com/auth/drive
     ```
   - Clique em **Authorize APIs**.
4. Faça login com a **conta Google onde os backups serão armazenados**.
5. Se aparecer o aviso **"O Google não verificou este app"**:
   - Clique em **Avançado** (*Advanced*).
   - Clique em **Acessar pg-drive-backup (não seguro)**.
   - Conceda as permissões solicitadas.
6. Você voltará automaticamente ao Playground no **Step 2 — Exchange authorization code for tokens**:
   - Clique no botão **Exchange authorization code for tokens**.
7. No painel da resposta (ou no campo **Refresh token** exibido), copie o valor de **`Refresh token`**:
   - Esse valor é o seu `GOOGLE_REFRESH_TOKEN`.

> [!TIP]
> Se o campo `Refresh token` vier vazio, abra novamente a engrenagem no Step 1, verifique se **Access type** está como **`Offline`** e **Force prompt** como **`Consent Screen`**, e repita a autorização.

---

## Passo 5 — Obter o `GOOGLE_DRIVE_ROOT_FOLDER_ID`

1. Acesse o [Google Drive](https://drive.google.com/) com a mesma conta autorizada no Passo 4.
2. Crie uma pasta dedicada para os backups (ex.: `Backups-Postgres`).
3. Abra essa pasta clicando duas vezes nela.
4. Olhe para a URL na barra do navegador. Ela terá este formato:
   ```text
   https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz123456
   ```
5. Copie apenas o código final após `/folders/`:
   - Exemplo: `1AbCdEfGhIjKlMnOpQrStUvWxYz123456` → esse é o seu `GOOGLE_DRIVE_ROOT_FOLDER_ID`.

A aplicação criará automaticamente uma subpasta para cada banco dentro dessa pasta raiz (ex.: `Backups-Postgres/zenin/zenin-backup-02122026.sql.gz`).

---

## Passo 6 — Preencher no `.env` e validar

No seu arquivo `.env` (copiado de `.env.example`), preencha as chaves obtidas:

```env
GOOGLE_CLIENT_ID=seu_client_id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=seu_client_secret
GOOGLE_REFRESH_TOKEN=1//0g...
GOOGLE_DRIVE_ROOT_FOLDER_ID=1AbCdEfGhIjKlMnOpQrStUvWxYz123456
```

Para testar se a autenticação e o upload estão funcionando:

```bash
npm run backup:now
```

Se tudo estiver correto, o terminal exibirá o log de upload concluído e o arquivo `.sql.gz` aparecerá dentro da pasta configurada no Google Drive.
