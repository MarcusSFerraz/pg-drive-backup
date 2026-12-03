export type HttpMethod = 'GET' | 'POST';

export interface EndpointHeaderDoc {
  name: string;
  required: boolean;
  example: string;
  description: string;
}

export interface EndpointParamDoc {
  name: string;
  in: 'path' | 'query';
  type: string;
  required: boolean;
  defaultValue?: string;
  description: string;
  example: string;
}

export interface EndpointBodyDoc {
  required: boolean;
  contentType: string;
  schemaSummary: string;
  example: Record<string, unknown>;
}

export interface EndpointResponseDoc {
  status: number;
  description: string;
  example: unknown;
}

export interface ApiEndpointDoc {
  id: string;
  method: HttpMethod;
  path: string;
  title: string;
  summary: string;
  category: 'Sistema' | 'Bancos & Backups' | 'Execução de Jobs' | 'Histórico';
  authRequired: boolean;
  headers: EndpointHeaderDoc[];
  params: EndpointParamDoc[];
  body?: EndpointBodyDoc;
  isBinaryDownload?: boolean;
  responses: EndpointResponseDoc[];
}

const BEARER_HEADER: EndpointHeaderDoc = {
  name: 'Authorization',
  required: true,
  example: 'Bearer <API_TOKEN>',
  description: 'Token de autenticação configurado na variável de ambiente API_TOKEN.',
};

const JSON_CONTENT_TYPE_HEADER: EndpointHeaderDoc = {
  name: 'Content-Type',
  required: false,
  example: 'application/json',
  description: 'Obrigatório quando enviar payload JSON no corpo da requisição.',
};

/**
 * Structured catalog of all HTTP routes exposed by the pg-drive-backup management API.
 */
export const API_ENDPOINTS: ApiEndpointDoc[] = [
  {
    id: 'health',
    method: 'GET',
    path: '/health',
    title: 'Healthcheck & Scheduler',
    summary: 'Verifica se a API está no ar, retorna uptime, configuração do cron e status de execução de jobs.',
    category: 'Sistema',
    authRequired: false,
    headers: [],
    params: [],
    responses: [
      {
        status: 200,
        description: 'Serviço operacional.',
        example: {
          status: 'ok',
          uptimeSeconds: 342,
          scheduler: {
            tz: 'America/Sao_Paulo',
            cronBackup: '0 1 * * *',
          },
          jobStatus: {
            running: false,
            currentJob: null,
            targetDatabase: null,
            startedAt: null,
          },
        },
      },
    ],
  },
  {
    id: 'jobs-status',
    method: 'GET',
    path: '/jobs/status',
    title: 'Status do Job Atual',
    summary: 'Indica se há algum job de backup ou limpeza em execução no momento.',
    category: 'Sistema',
    authRequired: true,
    headers: [BEARER_HEADER],
    params: [],
    responses: [
      {
        status: 200,
        description: 'Status atual do lock de execução.',
        example: {
          running: true,
          currentJob: 'backup',
          targetDatabase: 'zenin',
          startedAt: '2026-12-03T01:00:00.000Z',
        },
      },
      {
        status: 401,
        description: 'Header Authorization ausente ou token inválido.',
        example: { error: 'Unauthorized' },
      },
    ],
  },
  {
    id: 'databases',
    method: 'GET',
    path: '/databases',
    title: 'Listar Bancos PostgreSQL',
    summary: 'Lista os bancos descobertos no servidor PostgreSQL já aplicando os filtros PG_INCLUDE_DBS e PG_EXCLUDE_DBS.',
    category: 'Bancos & Backups',
    authRequired: true,
    headers: [BEARER_HEADER],
    params: [],
    responses: [
      {
        status: 200,
        description: 'Lista de bancos elegíveis para backup.',
        example: {
          databases: ['zenin', 'analytics'],
          count: 2,
        },
      },
      {
        status: 401,
        description: 'Token ausente ou inválido.',
        example: { error: 'Unauthorized' },
      },
      {
        status: 500,
        description: 'Falha ao consultar o PostgreSQL.',
        example: { error: 'connect ECONNREFUSED 127.0.0.1:5432' },
      },
    ],
  },
  {
    id: 'backups-list',
    method: 'GET',
    path: '/backups',
    title: 'Listar Backups no Google Drive',
    summary: 'Lista todas as pastas de projetos no Drive e seus arquivos gerenciados (.sql.gz), agrupados por banco.',
    category: 'Bancos & Backups',
    authRequired: true,
    headers: [BEARER_HEADER],
    params: [],
    responses: [
      {
        status: 200,
        description: 'Resumo e lista de backups armazenados no Google Drive.',
        example: {
          databases: [
            {
              database: 'zenin',
              folderId: '1AbCdEfGhIjKlMnOp',
              count: 1,
              totalSizeBytes: 2048576,
              latestBackup: {
                id: 'file-1',
                name: 'zenin-backup-03122026.sql.gz',
                createdTime: '2026-12-03T04:00:00.000Z',
                sizeBytes: 2048576,
              },
              files: [
                {
                  id: 'file-1',
                  name: 'zenin-backup-03122026.sql.gz',
                  createdTime: '2026-12-03T04:00:00.000Z',
                  sizeBytes: 2048576,
                },
              ],
            },
          ],
          totalDatabases: 1,
          totalBackups: 1,
        },
      },
      {
        status: 401,
        description: 'Token ausente ou inválido.',
        example: { error: 'Unauthorized' },
      },
    ],
  },
  {
    id: 'backups-download',
    method: 'GET',
    path: '/backups/:fileId/download',
    title: 'Baixar Backup (.sql.gz)',
    summary: 'Faz stream direto do arquivo de backup armazenado no Google Drive.',
    category: 'Bancos & Backups',
    authRequired: true,
    isBinaryDownload: true,
    headers: [BEARER_HEADER],
    params: [
      {
        name: 'fileId',
        in: 'path',
        type: 'string',
        required: true,
        description: 'ID do arquivo no Google Drive (obtido em GET /backups).',
        example: 'file-1',
      },
    ],
    responses: [
      {
        status: 200,
        description: 'Stream binário com Content-Type e Content-Disposition: attachment.',
        example: '<binary stream .sql.gz>',
      },
      {
        status: 404,
        description: 'Arquivo não encontrado ou não gerenciado pelo serviço.',
        example: { error: 'Arquivo de backup não encontrado' },
      },
      {
        status: 401,
        description: 'Token ausente ou inválido.',
        example: { error: 'Unauthorized' },
      },
    ],
  },
  {
    id: 'backups-run',
    method: 'POST',
    path: '/backups/run',
    title: 'Disparar Backup Assíncrono',
    summary: 'Inicia um backup imediato em background. Se database for omitido, executa para todos os bancos elegíveis.',
    category: 'Execução de Jobs',
    authRequired: true,
    headers: [BEARER_HEADER, JSON_CONTENT_TYPE_HEADER],
    params: [],
    body: {
      required: false,
      contentType: 'application/json',
      schemaSummary: '{ database?: string }',
      example: {
        database: 'zenin',
      },
    },
    responses: [
      {
        status: 202,
        description: 'Backup iniciado em background.',
        example: {
          status: 'started',
          targetDatabase: 'zenin',
          startedAt: '2026-12-03T12:00:00.000Z',
        },
      },
      {
        status: 404,
        description: 'Banco informado não foi encontrado ou foi filtrado.',
        example: {
          error: "Banco 'inexistente' não encontrado ou excluído pelos filtros.",
          available: ['zenin', 'analytics'],
        },
      },
      {
        status: 409,
        description: 'Já existe outro job de backup ou limpeza em execução.',
        example: {
          error: 'Já existe uma execução em andamento.',
          jobStatus: { running: true, currentJob: 'backup' },
        },
      },
    ],
  },
  {
    id: 'cleanup-run',
    method: 'POST',
    path: '/cleanup/run',
    title: 'Executar Limpeza de Retenção',
    summary: 'Remove backups antigos no Google Drive mantendo os últimos RETENTION_KEEP_LAST arquivos por banco. Suporta simulação via dryRun.',
    category: 'Execução de Jobs',
    authRequired: true,
    headers: [BEARER_HEADER, JSON_CONTENT_TYPE_HEADER],
    params: [],
    body: {
      required: false,
      contentType: 'application/json',
      schemaSummary: '{ dryRun?: boolean }',
      example: {
        dryRun: true,
      },
    },
    responses: [
      {
        status: 200,
        description: 'Relatório da limpeza executada ou simulada.',
        example: {
          dryRun: true,
          keepLast: 7,
          totalDeleted: 1,
          folders: [
            {
              database: 'zenin',
              totalManaged: 8,
              kept: 7,
              deleted: [
                {
                  id: 'old-1',
                  name: 'zenin-backup-20112026.sql.gz',
                  createdTime: '2026-11-20T06:00:00.000Z',
                  sizeBytes: 1000,
                },
              ],
            },
          ],
        },
      },
      {
        status: 409,
        description: 'Já existe um job em execução (apenas quando dryRun=false).',
        example: {
          error: 'Já existe uma execução em andamento.',
        },
      },
    ],
  },
  {
    id: 'history',
    method: 'GET',
    path: '/history',
    title: 'Consultar Histórico SQLite',
    summary: 'Retorna o histórico persistido de backups e limpezas com suporte a filtros e paginação.',
    category: 'Histórico',
    authRequired: true,
    headers: [BEARER_HEADER],
    params: [
      {
        name: 'type',
        in: 'query',
        type: "'all' | 'backups' | 'cleanups'",
        required: false,
        defaultValue: 'all',
        description: 'Filtra o tipo de registro retornado.',
        example: 'all',
      },
      {
        name: 'database',
        in: 'query',
        type: 'string',
        required: false,
        description: 'Filtra registros por nome exato do banco.',
        example: 'zenin',
      },
      {
        name: 'limit',
        in: 'query',
        type: 'number',
        required: false,
        defaultValue: '50',
        description: 'Quantidade máxima de registros por seção.',
        example: '50',
      },
      {
        name: 'offset',
        in: 'query',
        type: 'number',
        required: false,
        defaultValue: '0',
        description: 'Deslocamento para paginação.',
        example: '0',
      },
    ],
    responses: [
      {
        status: 200,
        description: 'Registros de histórico e totais.',
        example: {
          backups: [],
          cleanups: [],
          totals: {
            backups: 0,
            cleanups: 0,
          },
        },
      },
      {
        status: 401,
        description: 'Token ausente ou inválido.',
        example: { error: 'Unauthorized' },
      },
    ],
  },
];
