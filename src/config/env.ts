import 'dotenv/config';
import { z } from 'zod';

/**
 * Splits a comma-separated environment variable into trimmed non-empty strings.
 */
export function parseCsvList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const csvList = z
  .string()
  .optional()
  .default('')
  .transform((val) => parseCsvList(val));

const booleanFlag = z
  .union([z.boolean(), z.string()])
  .optional()
  .default('true')
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return val.trim().toLowerCase() !== 'false' && val.trim() !== '0';
  });

export const envSchema = z
  .object({
    TZ: z.string().default('America/Sao_Paulo'),
    LOG_LEVEL: z.string().default('info'),
    DATA_DIR: z.string().default('./data'),

    API_ENABLED: booleanFlag,
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    API_TOKEN: z.string().optional().default(''),

    PG_HOST: z.string().min(1),
    PG_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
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
  })
  .superRefine((data, ctx) => {
    if (data.API_ENABLED && data.API_TOKEN.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['API_TOKEN'],
        message: 'API_TOKEN é obrigatório quando API_ENABLED=true',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

/**
 * Parses and validates an environment object against the application schema.
 */
export function parseEnv(rawEnv: Record<string, string | undefined>): AppEnv {
  return envSchema.parse(rawEnv);
}

/**
 * Returns the validated singleton environment configuration.
 */
export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}
