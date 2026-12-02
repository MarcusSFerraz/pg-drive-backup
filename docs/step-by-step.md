# Guia Passo a Passo: Deploy e Configuração no EasyPanel

Este documento explica como subir o container do `pg-drive-backup` no **EasyPanel**, obter e preencher todas as variáveis de ambiente (`.env`), expor as rotas da API HTTP com segurança e validar o funcionamento completo.

---

## 1. Criar o serviço no EasyPanel

1. Acesse o painel do **EasyPanel** e entre no seu projeto (ou crie um novo).
2. Clique em **+ Service** → **App**.
3. Dê um nome ao serviço (ex.: `pg-drive-backup`).
4. Em **Source** (Origem):
   - Selecione **Git** (GitHub/GitLab) e aponte para este repositório (branch `main`).
   - Em **Build**, selecione **Dockerfile** (o EasyPanel detectará automaticamente o `Dockerfile` na raiz).

### 1.1. Configurar o Volume Persistente (SQLite)

A aplicação salva o histórico de backups executados e removidos em `/app/data/history.db`. Sem um volume montado, o histórico será perdido a cada novo deploy.

1. No serviço `pg-drive-backup`, vá na aba **Mounts** (ou **Storage / Volumes**).
2. Clique em **Add Volume Mount**:
   - **Name / Volume:** `pg_backup_data`
   - **Mount Path (dentro do container):** `/app/data`
3. Salve.

---

## 2. Como obter os dados e configurar o `.env`

No EasyPanel, abra a aba **Environment** do serviço `pg-drive-backup` e adicione as variáveis abaixo (baseadas no [`.env.example`](../.env.example)).

### 2.1. Geral e Persistência

```env
TZ=America/Sao_Paulo
NODE_ENV=production
LOG_LEVEL=info
DATA_DIR=/app/data
```

- `DATA_DIR=/app/data` deve corresponder exatamente ao **Mount Path** configurado no Passo 1.1.

### 2.2. API HTTP de Gerenciamento

```env
API_ENABLED=true
API_PORT=3000
API_TOKEN=cole_aqui_um_token_forte
```

**Como gerar um `API_TOKEN` seguro:**
Execute um dos comandos abaixo no seu terminal local e cole o resultado:

- **Linux / macOS / Git Bash:**
  ```bash
  openssl rand -hex 32
  ```
- **Node.js (qualquer OS):**
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```

> [!IMPORTANT]
> Quando `API_ENABLED=true`, a aplicação **não inicia** se `API_TOKEN` estiver vazio. Todas as rotas (exceto `GET /health`) exigem `Authorization: Bearer <API_TOKEN>`.

### 2.3. Conexão com o PostgreSQL da VPS

```env
PG_HOST=seu_host_postgres
PG_PORT=5432
PG_USER=postgres
PG_PASSWORD=sua_senha_do_postgres
PG_EXCLUDE_DBS=postgres,template0,template1
PG_INCLUDE_DBS=
```

**Como descobrir o `PG_HOST`, `PG_USER` e `PG_PASSWORD`:**

- **Cenário A — PostgreSQL é um serviço dentro do mesmo EasyPanel (recomendado):**
  1. Abra o serviço do PostgreSQL no EasyPanel → aba **Connection** (ou **Environment**).
  2. Use o **Internal Host** exibido pelo EasyPanel (geralmente `<nome-do-projeto>_<nome-do-servico>`, ex.: `meuprojeto_postgres`, ou apenas o nome do serviço se estiverem no mesmo projeto).
  3. A porta interna padrão é `5432`.
  4. Copie o usuário (`PG_USER`, ex.: `postgres`) e a senha (`PG_PASSWORD`).

- **Cenário B — PostgreSQL instalado direto no host da VPS (fora do Docker):**
  1. Use `PG_HOST=host.docker.internal` (ou o IP da bridge Docker da VPS, ex.: `172.17.0.1`).
  2. Certifique-se no servidor que o `postgresql.conf` está com `listen_addresses = '*'` (ou escutando no IP da bridge) e que o `pg_hba.conf` libera conexões da rede Docker.

- **Filtros de bancos:**
  - `PG_EXCLUDE_DBS`: lista separada por vírgula de bancos ignorados automaticamente (`postgres,template0,template1`).
  - `PG_INCLUDE_DBS`: se preenchido (ex.: `zenin,financeiro`), faz backup **apenas** desses bancos e ignora os demais.

### 2.4. Credenciais Google Drive (OAuth2)

```env
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REFRESH_TOKEN=...
GOOGLE_DRIVE_ROOT_FOLDER_ID=...
```

> Siga o passo a passo completo em **[Tutorial Google Drive OAuth2](./tutorial-google-drive-oauth2.md)** para gerar essas 4 chaves no Google Cloud Console, OAuth Playground e Google Drive.

### 2.5. Agendamento e Retenção

```env
CRON_BACKUP=0 3 * * *
CRON_CLEANUP=0 4 * * 0
RETENTION_DAYS=7
RETENTION_KEEP_LAST=7
```

- `CRON_BACKUP=0 3 * * *`: executa todo dia às **03:00** (no fuso `TZ`).
- `CRON_CLEANUP=0 4 * * 0`: executa todo **domingo às 04:00**.
- `RETENTION_KEEP_LAST=7`: garante que os **7 últimos backups** de cada banco nunca sejam apagados (mesmo que tenham mais de 7 dias).
- `RETENTION_DAYS=7`: excedentes além dos 7 últimos só são excluídos se tiverem mais de 7 dias.

### 2.6. Notificações de Erro no Discord (Opcional)

```env
DISCORD_WEBHOOK_URL=
```

Se quiser receber alertas caso algum backup ou limpeza falhe:
1. No Discord, acesse **Configurações do Servidor → Integrações → Webhooks → Novo Webhook**.
2. Escolha o canal de alertas, clique em **Copiar URL do Webhook** e cole em `DISCORD_WEBHOOK_URL`.
3. Se não quiser usar, deixe vazio.

---

## 3. Como expor as rotas da API HTTP

Após salvar as variáveis de ambiente e clicar em **Deploy**, escolha como o seu sistema vai acessar a API:

### Opção A — Acesso apenas interno (outro sistema na mesma VPS / EasyPanel)

Se o seu sistema/aplicativo também roda no EasyPanel (mesmo projeto ou mesma rede Docker), **não é necessário expor domínio público**:

- Seu sistema faz requisições HTTP diretamente para o hostname interno do serviço na porta `3000`, por exemplo:
  ```text
  http://<nome-do-projeto>_pg-drive-backup:3000/backups
  ```
  *(Confira o hostname interno exato na aba **Domains / Internal** do serviço no EasyPanel.)*

### Opção B — Acesso externo via HTTPS (sistema web/mobile fora da VPS)

1. No serviço `pg-drive-backup` no EasyPanel, abra a aba **Domains**.
2. Clique em **Add Domain**:
   - **Host:** ex.: `backup-api.seudominio.com`
   - **Port:** **`3000`** *(deve bater com `API_PORT`)*
   - **HTTPS:** ativado (Let's Encrypt automático)
3. Aponte um registro DNS tipo `A` no seu provedor de domínio para o IP da VPS (se ainda não houver wildcard `*.seudominio.com`).

### Resumo das rotas expostas

| Método | Rota | Autenticação | Uso |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Pública | Verifica se o container e o agendador estão ativos |
| `GET` | `/databases` | Bearer Token | Lista os bancos descobertos atualmente no PostgreSQL |
| `GET` | `/backups` | Bearer Token | Lista backups no Google Drive por banco, total e mais recente |
| `GET` | `/backups/:fileId/download` | Bearer Token | Baixa o `.sql.gz` diretamente pelo seu sistema |
| `POST` | `/backups/run` | Bearer Token | Dispara backup imediato (`202 Accepted`), aceita `{ "database": "nome" }` |
| `POST` | `/cleanup/run` | Bearer Token | Executa limpeza ou prévia com `{ "dryRun": true }` |
| `GET` | `/history` | Bearer Token | Consulta histórico SQLite (`?type=all\|backups\|cleanups&database=&limit=50`) |
| `GET` | `/jobs/status` | Bearer Token | Verifica se há backup ou limpeza em execução no momento |

---

## 4. Como testar a aplicação

Substitua `https://backup-api.seudominio.com` pela sua URL (ou `http://localhost:3000` se estiver testando localmente) e `SEU_API_TOKEN` pelo valor configurado no `.env`.

### 4.1. Verificar logs de inicialização no EasyPanel

Na aba **Logs** do serviço, confirme que apareceram as duas mensagens:
- `API HTTP pg-drive-backup iniciada` (`port: 3000`)
- `Agendador pg-drive-backup iniciado`

### 4.2. Testar Healthcheck (sem token)

```bash
curl -i https://backup-api.seudominio.com/health
```

Resposta esperada: `200 OK` com `status: "ok"` e seus agendamentos de cron.

### 4.3. Testar autenticação e descoberta do PostgreSQL

1. Teste sem token (deve retornar `401 Unauthorized`):
   ```bash
   curl -i https://backup-api.seudominio.com/databases
   ```
2. Teste com o Bearer Token (deve listar seus bancos):
   ```bash
   curl -s https://backup-api.seudominio.com/databases \
     -H "Authorization: Bearer SEU_API_TOKEN"
   ```

### 4.4. Disparar um backup manual e acompanhar

1. Dispare o backup via API (todos os bancos ou um específico):
   ```bash
   curl -X POST https://backup-api.seudominio.com/backups/run \
     -H "Authorization: Bearer SEU_API_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"database": "zenin"}'
   ```
   *(Envie `{}` ou sem body para rodar de todos os bancos.)*
   Resposta esperada: `202 Accepted`.

2. Acompanhe o andamento em tempo real:
   ```bash
   curl -s https://backup-api.seudominio.com/jobs/status \
     -H "Authorization: Bearer SEU_API_TOKEN"
   ```

3. Quando `running` voltar para `false`, confira:
   - Os arquivos no Google Drive via API:
     ```bash
     curl -s https://backup-api.seudominio.com/backups \
       -H "Authorization: Bearer SEU_API_TOKEN"
     ```
   - O histórico gravado no SQLite:
     ```bash
     curl -s "https://backup-api.seudominio.com/history?type=backups&limit=10" \
       -H "Authorization: Bearer SEU_API_TOKEN"
     ```

> **Alternativa pelo Console do EasyPanel:** você também pode abrir a aba **Console** do container e executar `node dist/index.js --run-backup` para ver o log completo direto no terminal.

### 4.5. Testar limpeza em modo seguro (`dryRun`)

```bash
curl -X POST https://backup-api.seudominio.com/cleanup/run \
  -H "Authorization: Bearer SEU_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"dryRun": true}'
```

O retorno mostra exatamente quantos backups existem por pasta, quantos estão protegidos (`kept`) e quais seriam removidos (`deleted`), **sem apagar nada** no Google Drive.

### 4.6. Testar download e restore (validação obrigatória)

1. Copie o `id` de um arquivo retornado em `GET /backups` e baixe via API:
   ```bash
   curl -L "https://backup-api.seudominio.com/backups/FILE_ID_AQUI/download" \
     -H "Authorization: Bearer SEU_API_TOKEN" \
     -o backup-teste.sql.gz
   ```
2. Restaure em um banco de teste para garantir que o dump está íntegro:
   ```bash
   gunzip -c backup-teste.sql.gz | psql -h localhost -U postgres -d banco_teste
   ```
