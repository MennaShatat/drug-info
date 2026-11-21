import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true');

const commaList = z
  .string()
  .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean));

// Add each new variable here (and in .env.example) in the phase that needs it.
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgresql:// connection string'),

  // Auth (reference guide, sections 3 and 6.3)
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: booleanString.default(true),

  // Google sign-in (Web OAuth client ID). Optional: /auth/google answers 503 until it is set.
  GOOGLE_CLIENT_ID: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().regex(/\.apps\.googleusercontent\.com$/, 'must end with .apps.googleusercontent.com').optional(),
  ),

  // RAG service (reference guide, section 7). "mock" until the RAG contract is confirmed.
  RAG_MODE: z.enum(['mock', 'http']).default('mock'),
  RAG_CONTEXT_MAX_MESSAGES: z.coerce.number().int().min(0).max(50).default(10),
  MESSAGE_MAX_CHARS: z.coerce.number().int().min(1).max(20_000).default(2000),

  // Browser origins allowed to call the API (CORS + Origin check on cookie routes).
  CORS_ORIGINS: commaList.default(['http://localhost:5173']),
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'EnvValidationError';
  }
}

/** Parse and validate environment variables. Never include values in errors (they may be secrets). */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  return result.data;
}
