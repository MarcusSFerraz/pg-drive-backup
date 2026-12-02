# Guia de Implementação: `pg-drive-backup` (Node.js + TypeScript + OAuth2)

Playbook completo para criar, configurar e executar uma **aplicação standalone** (em repositório próprio, sem qualquer vínculo ou impacto no `zenin-backend`) que descobre bancos PostgreSQL em uma VPS, gera dumps `.sql`, envia para o Google Drive via **OAuth2** e executa limpeza semanal preservando os últimos 7 backups.

---

## 1. Requisitos da Aplicação

### Requisitos Funcionais
- **RF01 — Configuração via `.env`:** Credenciais OAuth2 do Google Drive, conexão com PostgreSQL, regras de retenção e horários de cron 100% configuráveis por variáveis de ambiente.
- **RF02 — Descoberta automática de bancos na VPS:** Conectar-se à instância PostgreSQL (`PG_HOST:PG_PORT`) e listar os bancos ativos via `pg_database` (`datistemplate = false`), permitindo filtros:
  - `PG_EXCLUDE_DBS`: bancos ignorados (ex: `postgres,template0,template1`).
  - `PG_INCLUDE_DBS`: lista opcional para restringir a bancos específicos.
- **RF03 — Dump em `.sql`:** Executar `pg_dump` em formato plain SQL (`-F p --no-owner --no-acl`) para cada banco descoberto.
- **RF04 — Organização no Google Drive:**
  - Garantir a existência da subpasta `/{projeto}/` dentro da pasta raiz configurada (`GOOGLE_DRIVE_ROOT_FOLDER_ID`).
  - Enviar o arquivo com o nome exato `/{projeto}/{projeto}-backup-ddMMyyyy.sql` (ex: `/zenin/zenin-backup-02122026.sql`).
  - Se já existir um backup com o mesmo nome no dia, atualizar/sobrescrever o arquivo existente no Drive para evitar duplicatas.
- **RF05 — Limpeza semanal inteligente (domingo):**
  - Rodar semanalmente (padrão: domingo às 04:00).
  - Para cada pasta `/{projeto}/`, listar todos os arquivos ordenados do mais recente para o mais antigo (`createdTime desc`).
  - **Preservar sempre os 7 últimos backups feitos**, independentemente da data.
  - Excluir definitivamente (`files.delete`, sem enviar para a Lixeira) apenas os backups que estiverem **além dos 7 últimos** e tiverem **mais de 7 dias**.
- **RF06 — Limpeza local:** Remover o arquivo `.sql` temporário da VPS logo após o upload (ou em caso de erro).
- **RF07 — Execução sob demanda (CLI):** Permitir rodar backup ou limpeza manualmente via flags (`--run-backup`, `--run-cleanup`, `--dry-run`) para testes e emergências.

### Requisitos Não Funcionais
- **RNF01 — Independência total:** Repositório próprio (`pg-drive-backup`), deploy próprio (Docker / EasyPanel), sem dependência do `zenin-backend`.
- **RNF02 — Autenticação OAuth2 headless:** Usar `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e `GOOGLE_REFRESH_TOKEN` no `.env`, sem necessidade de navegador na VPS.
- **RNF03 — Baixo consumo:** Stream de arquivo no upload para o Drive (`fs.createReadStream`) e imagem Alpine enxuta com `postgresql-client`.
- **RNF04 — Observabilidade:** Logs estruturados de início, tamanho do `.sql`, tempo de upload, itens removidos e erros (com suporte opcional a Webhook Discord/Telegram).

---

## 2. Stack Escolhida

| Camada | Tecnologia / Pacote | Motivo |
| :--- | :--- | :--- |
| **Runtime & Linguagem** | **Node.js 22 LTS + TypeScript** | Tipagem segura, baixo consumo de RAM (~60–100 MB) e ecossistema maduro. |
| **Google Drive API** | `googleapis` | SDK oficial do Google com renovação automática de *access token* via OAuth2 Refresh Token. |
| **PostgreSQL (Descoberta)** | `pg` (`@types/pg`) | Consulta leve ao catálogo `pg_database`. |
| **PostgreSQL (Dump)** | `pg_dump` (`postgresql16-client` no Docker) | Ferramenta nativa e confiável para gerar `.sql`. |
| **Agendamento** | `node-cron` (`@types/node-cron`) | Crons diário e semanal dentro do próprio processo Node.js. |
| **Validação de `.env`** | `dotenv` + `zod` | Falha rápida na inicialização se faltar qualquer variável obrigatória. |
| **Logs** | `pino` | Logs estruturados prontos para console do Docker / EasyPanel. |
| **Dev / Execução TS** | `tsx` | Execução direta em desenvolvimento e scripts CLI manuais. |

```mermaid
flowchart LR
    Env[".env (OAuth2 + Postgres + Cron)"] --> App["pg-drive-backup (Node.js + TS)"]
    App -->|"1. SELECT datname FROM pg_database"| PG[("PostgreSQL VPS")]
    App -->|"2. pg_dump -F p → /tmp/*.sql"| PG
    App -->|"3. Stream upload /{projeto}/{projeto}-backup-ddMMyyyy.sql"| Drive[("Google Drive (OAuth2)")]
    App -->|"4. Domingo: mantém 7 últimos, apaga > 7d"| Drive
```

---

## 3. Tutorial: Configurar OAuth2 no Google Drive (uma única vez)

> [!WARNING]
> **Atenção ao status do app no Google Cloud:**
> Se o aplicativo OAuth ficar no modo **"Testing"**, o Google expira o `REFRESH_TOKEN` após **7 dias**. Para que o backup rode continuamente na VPS sem precisar reautenticar toda semana, clique em **"Publish App"** (*In production*) na tela de permissão OAuth (como é apenas para sua conta pessoal, você verá apenas um aviso de "App não verificado" na hora de gerar o token pela primeira vez).

### 3.1. Criar projeto e ativar a API
1. Acesse o [Google Cloud Console](https://console.cloud.google.com/) e crie um projeto (ex: `pg-drive-backup`).
2. No menu **APIs e Serviços → Biblioteca**, pesquise por **Google Drive API** e clique em **Ativar**.

### 3.2. Configurar Tela de Permissão OAuth
1. Vá em **APIs e Serviços → Tela de permissão OAuth**.
2. Escolha **Externo** (*External*) e clique em **Criar**.
3. Preencha nome do app (`pg-drive-backup`), e-mail de suporte e e-mail do desenvolvedor.
4. Em **Escopos**, adicione o escopo `https://www.googleapis.com/auth/drive` (necessário para listar, criar pastas, fazer upload e excluir permanentemente arquivos antigos).
5. Em **Público-alvo / Audience**, clique em **Publicar aplicativo** (*Publish App*) para que o refresh token não expire em 7 dias.

### 3.3. Criar Client ID e Client Secret
1. Vá em **APIs e Serviços → Credenciais → + Criar Credenciais → ID do cliente OAuth**.
2. Tipo de aplicativo: **Aplicativo da Web**.
3. Em **URIs de redirecionamento autorizados**, adicione:
   `https://developers.google.com/oauthplayground`
4. Copie o **Client ID** (`GOOGLE_CLIENT_ID`) e o **Client Secret** (`GOOGLE_CLIENT_SECRET`).

### 3.4. Gerar o `GOOGLE_REFRESH_TOKEN`
1. Acesse o [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground).
2. Clique no ícone de engrenagem (**Settings**) no canto superior direito:
   - Marque **Use your own OAuth credentials**.
   - Cole seu `OAuth Client ID` e `OAuth Client secret`.
3. Na coluna da esquerda (**Step 1**), selecione **Drive API v3** → `https://www.googleapis.com/auth/drive` e clique em **Authorize APIs**.
4. Faça login com a conta Google onde os backups serão salvos e autorize (se aparecer aviso de app não verificado, clique em *Avançado → Acessar...*).
5. No **Step 2**, clique em **Exchange authorization code for tokens**.
6. Copie o valor de **Refresh token** → esse é o seu `GOOGLE_REFRESH_TOKEN`.

### 3.5. Criar a pasta raiz no Google Drive
1. No Google Drive, crie uma pasta (ex: `Backups-Postgres`).
2. Abra a pasta e copie o ID do final da URL:
   `https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz` → o ID é `1AbCdEfGhIjKlMnOpQrStUvWxYz` (`GOOGLE_DRIVE_ROOT_FOLDER_ID`).

---

## 4. Variáveis de Ambiente (`.env`)

Crie um arquivo `.env.example` na raiz do novo repositório e um `.env` local (nunca versione o `.env`):

```env
# === Geral ===
TZ=America/Sao_Paulo
NODE_ENV=production
LOG_LEVEL=info

# === PostgreSQL da VPS ===
PG_HOST=localhost
PG_PORT=5432
PG_USER=postgres
PG_PASSWORD=sua_senha_aqui
PG_EXCLUDE_DBS=postgres,template0,template1
# Opcional: se preenchido, faz backup apenas destes bancos (ex: zenin,outro_db)
PG_INCLUDE_DBS=

# === Google Drive OAuth2 ===
GOOGLE_CLIENT_ID=seu_client_id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=seu_client_secret
GOOGLE_REFRESH_TOKEN=seu_refresh_token
GOOGLE_DRIVE_ROOT_FOLDER_ID=id_da_pasta_raiz_no_drive

# === Agendamento e Retenção ===
CRON_BACKUP=0 3 * * *          # Diário às 03:00
CRON_CLEANUP=0 4 * * 0         # Todo domingo às 04:00
RETENTION_DAYS=7               # Idade mínima (dias) para excluir backups excedentes
RETENTION_KEEP_LAST=7          # Quantidade mínima de backups recentes preservados

# === Opcional: Notificações de erro ===
DISCORD_WEBHOOK_URL=
```

---

## 5. Passo a Passo de Implementação (Novo Repositório)

### 5.1. Inicializar o projeto

```bash
mkdir pg-drive-backup && cd pg-drive-backup
git init
npm init -y

# Dependências de produção
npm install googleapis pg node-cron dotenv zod pino

# Dependências de desenvolvimento
npm install -D typescript tsx @types/node @types/pg @types/node-cron
npx tsc --init
```

Ajuste o `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true
  },
  "include": ["src/**/*"]
}
```

Ajuste os `scripts` do `package.json` (e adicione `"type": "module"`):

```json
{
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc",
    "start": "node dist/index.js",
    "backup:now": "tsx src/index.ts --run-backup",
    "cleanup:now": "tsx src/index.ts --run-cleanup",
    "cleanup:dry": "tsx src/index.ts --run-cleanup --dry-run"
  }
}
```

### 5.2. Estrutura de pastas

```text
pg-drive-backup/
├── src/
│   ├── config/
│   │   ├── env.ts
│   │   └── logger.ts
│   ├── services/
│   │   ├── postgres.service.ts
│   │   ├── drive.service.ts
│   │   └── notifier.service.ts
│   ├── jobs/
│   │   ├── backup.job.ts
│   │   └── cleanup.job.ts
│   └── index.ts
├── .env
├── .env.example
├── .gitignore
├── Dockerfile
├── docker-compose.yml
├── package.json
└── tsconfig.json
```

### 5.3. Código-base dos módulos principais

#### `src/config/env.ts`
Valida todas as variáveis na inicialização e converte listas separadas por vírgula:

```ts
import 'dotenv/config';
import { z } from 'zod';

const csvList = z
  .string()
  .optional()
  .default('')
  .transform((val) =>
    val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );

const envSchema = z.object({
  TZ: z.string().default('America/Sao_Paulo'),
  LOG_LEVEL: z.string().default('info'),

  PG_HOST: z.string().min(1),
  PG_PORT: z.coerce.number().default(5432),
  PG_USER: z.string().min(1),
  PG_PASSWORD: z.string().min(1),
  PG_EXCLUDE_DBS: csvList,
  PG_INCLUDE_DBS: csvList,

  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REFRESH_TOKEN: z.string().min(1),
  GOOGLE_DRIVE_ROOT_FOLDER_ID: z.string().min(1),

  CRON_BACKUP: z.string().default('0 3 * * *'),
  CRON_CLEANUP: z.string().default('0 4 * * 0'),
  RETENTION_DAYS: z.coerce.number().int().min(1).default(7),
  RETENTION_KEEP_LAST: z.coerce.number().int().min(1).default(7),

  DISCORD_WEBHOOK_URL: z.string().optional().default(''),
});

export const env = envSchema.parse(process.env);
```

#### `src/config/logger.ts`

```ts
import pino from 'pino';
import { env } from './env.js';

export const logger = pino({ level: env.LOG_LEVEL });
```

#### `src/services/postgres.service.ts`
Lista os bancos via `pg` e executa `pg_dump` usando `execFile` (seguro contra injeção de comandos):

```ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { env } from '../config/env.js';

const execFileAsync = promisify(execFile);

export async function listDatabases(): Promise<string[]> {
  const client = new Client({
    host: env.PG_HOST,
    port: env.PG_PORT,
    user: env.PG_USER,
    password: env.PG_PASSWORD,
    database: 'postgres',
  });

  await client.connect();
  try {
    const res = await client.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname;'
    );

    const allDbs = res.rows.map((r) => r.datname);

    if (env.PG_INCLUDE_DBS.length > 0) {
      return allDbs.filter((db) => env.PG_INCLUDE_DBS.includes(db));
    }

    return allDbs.filter((db) => !env.PG_EXCLUDE_DBS.includes(db));
  } finally {
    await client.end();
  }
}

export async function dumpDatabase(dbName: string, outputPath: string): Promise<void> {
  await execFileAsync(
    'pg_dump',
    [
      '-h', env.PG_HOST,
      '-p', String(env.PG_PORT),
      '-U', env.PG_USER,
      '-d', dbName,
      '-F', 'p',
      '--no-owner',
      '--no-acl',
      '-f', outputPath,
    ],
    {
      env: { ...process.env, PGPASSWORD: env.PG_PASSWORD },
      maxBuffer: 1024 * 1024 * 50,
    }
  );
}
```

#### `src/services/drive.service.ts`
Autentica via OAuth2, cria/obtém a pasta `/{projeto}/`, faz upload em stream e gerencia listagem/exclusão:

```ts
import fs from 'node:fs';
import { google, drive_v3 } from 'googleapis';
import { env } from '../config/env.js';

function createDriveClient(): drive_v3.Drive {
  const oauth2Client = new google.auth.OAuth2(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET
  );

  oauth2Client.setCredentials({
    refresh_token: env.GOOGLE_REFRESH_TOKEN,
  });

  return google.drive({ version: 'v3', auth: oauth2Client });
}

const drive = createDriveClient();

export async function ensureProjectFolder(projectName: string): Promise<string> {
  const query = [
    `name = '${projectName.replace(/'/g, "\\'")}'`,
    `mimeType = 'application/vnd.google-apps.folder'`,
    `'${env.GOOGLE_DRIVE_ROOT_FOLDER_ID}' in parents`,
    'trashed = false',
  ].join(' and ');

  const res = await drive.files.list({
    q: query,
    fields: 'files(id, name)',
    spaces: 'drive',
  });

  const existing = res.data.files?.[0];
  if (existing?.id) return existing.id;

  const created = await drive.files.create({
    requestBody: {
      name: projectName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [env.GOOGLE_DRIVE_ROOT_FOLDER_ID],
    },
    fields: 'id',
  });

  if (!created.data.id) {
    throw new Error(`Falha ao criar pasta '${projectName}' no Google Drive.`);
  }

  return created.data.id;
}

export async function uploadBackupFile(
  folderId: string,
  fileName: string,
  localFilePath: string
): Promise<string> {
  const existing = await drive.files.list({
    q: `name = '${fileName.replace(/'/g, "\\'")}' and '${folderId}' in parents and trashed = false`,
    fields: 'files(id)',
  });

  const media = {
    mimeType: 'application/sql',
    body: fs.createReadStream(localFilePath),
  };

  const existingId = existing.data.files?.[0]?.id;
  if (existingId) {
    const updated = await drive.files.update({
      fileId: existingId,
      media,
      fields: 'id',
    });
    return updated.data.id!;
  }

  const created = await drive.files.create({
    requestBody: { name: fileName, parents: [folderId] },
    media,
    fields: 'id',
  });

  return created.data.id!;
}

export async function listProjectFolders(): Promise<Array<{ id: string; name: string }>> {
  const res = await drive.files.list({
    q: `'${env.GOOGLE_DRIVE_ROOT_FOLDER_ID}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: 'files(id, name)',
    pageSize: 1000,
  });

  return (res.data.files ?? [])
    .filter((f): f is { id: string; name: string } => Boolean(f.id && f.name));
}

export async function listFolderBackups(folderId: string) {
  const res = await drive.files.list({
    q: `'${folderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`,
    orderBy: 'createdTime desc',
    fields: 'files(id, name, createdTime, size)',
    pageSize: 1000,
  });

  return res.data.files ?? [];
}

export async function deleteFilePermanently(fileId: string): Promise<void> {
  await drive.files.delete({ fileId });
}
```

#### `src/services/notifier.service.ts`

```ts
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export async function notifyError(message: string): Promise<void> {
  if (!env.DISCORD_WEBHOOK_URL) return;

  try {
    await fetch(env.DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `❌ **[pg-drive-backup]** ${message}` }),
    });
  } catch (err) {
    logger.warn({ err }, 'Falha ao enviar alerta para o webhook');
  }
}
```

#### `src/jobs/backup.job.ts`
Formata a data como `ddMMyyyy` no timezone configurado e executa o pipeline:

```ts
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { dumpDatabase, listDatabases } from '../services/postgres.service.js';
import { ensureProjectFolder, uploadBackupFile } from '../services/drive.service.js';
import { notifyError } from '../services/notifier.service.js';

function formatDateDDMMYYYY(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}${get('month')}${get('year')}`;
}

export async function runBackupJob(): Promise<void> {
  logger.info('Iniciando rotina de backup PostgreSQL → Google Drive');
  const dateTag = formatDateDDMMYYYY(new Date(), env.TZ);

  let databases: string[];
  try {
    databases = await listDatabases();
  } catch (err) {
    logger.error({ err }, 'Erro ao listar bancos no PostgreSQL');
    await notifyError(`Erro ao listar bancos no PostgreSQL: ${(err as Error).message}`);
    return;
  }

  logger.info({ databases }, `${databases.length} banco(s) encontrado(s) para backup`);

  for (const db of databases) {
    const fileName = `${db}-backup-${dateTag}.sql`;
    const localPath = path.join(os.tmpdir(), fileName);

    try {
      logger.info({ db, fileName }, 'Gerando dump SQL...');
      await dumpDatabase(db, localPath);

      const stat = await fs.stat(localPath);
      const folderId = await ensureProjectFolder(db);
      await uploadBackupFile(folderId, fileName, localPath);

      logger.info(
        { db, fileName, sizeBytes: stat.size },
        `Upload concluído para /${db}/${fileName}`
      );
    } catch (err) {
      logger.error({ err, db }, 'Falha no backup do banco');
      await notifyError(`Falha no backup do banco **${db}**: ${(err as Error).message}`);
    } finally {
      await fs.rm(localPath, { force: true }).catch(() => {});
    }
  }

  logger.info('Rotina de backup finalizada');
}
```

#### `src/jobs/cleanup.job.ts`
Preserva os últimos 7 backups e remove apenas os excedentes com mais de 7 dias:

```ts
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  deleteFilePermanently,
  listFolderBackups,
  listProjectFolders,
} from '../services/drive.service.js';
import { notifyError } from '../services/notifier.service.js';

export async function runCleanupJob(dryRun = false): Promise<void> {
  logger.info({ dryRun }, 'Iniciando rotina de limpeza semanal no Google Drive');

  const nowMs = Date.now();
  const maxAgeMs = env.RETENTION_DAYS * 24 * 60 * 60 * 1000;

  try {
    const folders = await listProjectFolders();

    for (const folder of folders) {
      const files = await listFolderBackups(folder.id);
      const protectedFiles = files.slice(0, env.RETENTION_KEEP_LAST);
      const candidateFiles = files.slice(env.RETENTION_KEEP_LAST);

      logger.info(
        {
          project: folder.name,
          total: files.length,
          kept: protectedFiles.length,
          candidates: candidateFiles.length,
        },
        'Analisando retenção da pasta'
      );

      for (const file of candidateFiles) {
        if (!file.id || !file.createdTime) continue;

        const ageMs = nowMs - new Date(file.createdTime).getTime();
        if (ageMs > maxAgeMs) {
          if (dryRun) {
            logger.info({ project: folder.name, file: file.name }, '[DRY-RUN] Seria excluído');
          } else {
            await deleteFilePermanently(file.id);
            logger.info({ project: folder.name, file: file.name }, 'Backup antigo excluído');
          }
        }
      }
    }

    logger.info('Rotina de limpeza finalizada');
  } catch (err) {
    logger.error({ err }, 'Erro na rotina de limpeza semanal');
    await notifyError(`Erro na limpeza semanal do Drive: ${(err as Error).message}`);
  }
}
```

#### `src/index.ts`

```ts
import cron from 'node-cron';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { runBackupJob } from './jobs/backup.job.js';
import { runCleanupJob } from './jobs/cleanup.job.js';

const args = process.argv.slice(2);

if (args.includes('--run-backup')) {
  await runBackupJob();
  process.exit(0);
}

if (args.includes('--run-cleanup')) {
  const dryRun = args.includes('--dry-run');
  await runCleanupJob(dryRun);
  process.exit(0);
}

cron.schedule(env.CRON_BACKUP, () => {
  void runBackupJob();
}, { timezone: env.TZ });

cron.schedule(env.CRON_CLEANUP, () => {
  void runCleanupJob(false);
}, { timezone: env.TZ });

logger.info(
  {
    tz: env.TZ,
    cronBackup: env.CRON_BACKUP,
    cronCleanup: env.CRON_CLEANUP,
    retentionDays: env.RETENTION_DAYS,
    keepLast: env.RETENTION_KEEP_LAST,
  },
  'Agendador pg-drive-backup iniciado'
);
```

---

## 6. Containerização (`Dockerfile` e `docker-compose.yml`)

### `Dockerfile`

```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
# Use postgresql16-client ou postgresql17-client (>= versão do Postgres da VPS)
RUN apk add --no-cache postgresql16-client tzdata
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
CMD ["node", "dist/index.js"]
```

### `docker-compose.yml`

```yaml
services:
  pg-drive-backup:
    build: .
    container_name: pg-drive-backup
    restart: unless-stopped
    env_file:
      - .env
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

> [!NOTE]
> - Se o PostgreSQL roda **direto no host da VPS**, use `PG_HOST=host.docker.internal` (com `extra_hosts` acima).
> - Se o PostgreSQL roda **em outro container** na mesma rede Docker (como no EasyPanel), conecte ambos na mesma rede e use o nome do serviço em `PG_HOST`.

---

## 7. Primeira Execução e Checklist de Validação

### 7.1. Testar localmente antes de subir na VPS
1. Preencha o `.env` apontando para um Postgres local ou acessível.
2. Execute o backup manualmente:
   ```bash
   npm run backup:now
   ```
3. Verifique no Google Drive se foi criada a pasta `/{projeto}/{projeto}-backup-ddMMyyyy.sql`.
4. Teste a limpeza em modo seguro (*dry-run*):
   ```bash
   npm run cleanup:dry
   ```

### 7.2. Subir na VPS e validar em produção
1. Suba o container:
   ```bash
   docker compose up -d --build
   ```
2. Acompanhe os logs de inicialização:
   ```bash
   docker compose logs -f
   ```
3. Dispare um backup dentro do container para validar rede + `pg_dump` + Google Drive:
   ```bash
   docker exec -it pg-drive-backup node dist/index.js --run-backup
   ```
4. **Teste de Restore (obrigatório):** Baixe um `.sql` do Google Drive e restaure em um banco de teste:
   ```bash
   psql -h localhost -U postgres -d banco_teste -f zenin-backup-02122026.sql
   ```
