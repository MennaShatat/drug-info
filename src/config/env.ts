import { z } from 'zod';

// Add each new variable here (and in .env.example) in the phase that needs it:
// DATABASE_URL (phase 4), JWT_SECRET (phase 5), GOOGLE_CLIENT_ID (phase 6),
// RAG_MODE / RAG_BASE_URL (phase 8-9), CORS_ORIGINS (phase 10).
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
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
