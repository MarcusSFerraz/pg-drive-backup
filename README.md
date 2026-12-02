# `pg-drive-backup`

Serviço standalone em Node.js + TypeScript para descobrir bancos PostgreSQL, gerar dumps comprimidos (`.sql.gz`), enviar para o Google Drive via OAuth2, executar limpeza semanal de retenção, persistir histórico em SQLite e expor uma API HTTP de gerenciamento.

> Para o passo a passo completo de configuração do OAuth2 no Google Cloud, consulte [backup-postgres-google-drive.md](./backup-postgres-google-drive.md).

## Configuração rápida

1. Copie `.env.example` para `.env` e preencha suas credenciais (PostgreSQL, Google Drive OAuth2 e `API_TOKEN`):
   ```bash
   cp .env.example .env
   ```
2. Instale as dependências e valide:
   ```bash
   npm install
   npm run build
   npm test
   ```

## Comandos CLI

| Comando | Descrição |
| :--- | :--- |
| `npm run dev` | Executa em modo desenvolvimento (agendador + API HTTP) |
| `npm run backup:now` | Executa backup imediato de todos os bancos |
| `npm run cleanup:dry` | Simula a limpeza semanal sem apagar arquivos |
| `npm run cleanup:now` | Executa a limpeza semanal definitivamente |
| `npm test` | Roda a suíte de testes unitários (`node:test`) |

## API HTTP de Gerenciamento

Todas as rotas (exceto `/health`) exigem o header `Authorization: Bearer <API_TOKEN>`.

| Método | Rota | Descrição |
| :--- | :--- | :--- |
| `GET` | `/health` | Healthcheck, agendamentos e status atual (público) |
| `GET` | `/databases` | Lista bancos descobertos no PostgreSQL |
| `GET` | `/backups` | Lista backups no Google Drive agrupados por banco |
| `GET` | `/backups/:fileId/download` | Faz stream/download de um `.sql.gz` do Drive |
| `POST` | `/backups/run` | Dispara backup assíncrono (`202`), opcional `{ "database": "nome" }` |
| `POST` | `/cleanup/run` | Executa limpeza (suporta `{ "dryRun": true }`) |
| `GET` | `/history` | Histórico SQLite (`?type=all\|backups\|cleanups&database=&limit=50&offset=0`) |
| `GET` | `/jobs/status` | Indica se há backup ou limpeza em andamento |

## Deploy com Docker Compose

```bash
docker compose up -d --build
docker compose logs -f
```

## Restore de um backup `.sql.gz`

```bash
gunzip -c zenin-backup-02122026.sql.gz | psql -h localhost -U postgres -d banco_teste
```
