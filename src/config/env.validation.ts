import { z } from 'zod';

/**
 * Jediný zdroj pravdy o env proměnných.
 * Ze schématu odvodíme TS typ (`Env`) přes z.infer — schema a typ se nemůžou
 * rozejít. To je hlavní důvod, proč tu máme zod místo Joi.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  // Postgres — zdroj pravdy o `booked` stavu (viz CLAUDE.md)
  POSTGRES_HOST: z.string().min(1),
  POSTGRES_PORT: z.coerce.number().int().positive().default(5432),
  POSTGRES_USER: z.string().min(1),
  POSTGRES_PASSWORD: z.string().min(1),
  POSTGRES_DB: z.string().min(1),

  REDIS_HOST: z.string().min(1),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().min(1),
  REDIS_TTL: z.coerce.number().int().positive().default(600_000),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Předáme do ConfigModule.forRoot({ validate }). Nest zavolá tuhle funkci
 * s process.env při startu — když env nesedí, aplikace vůbec nenaběhne
 * (fail-fast, ne až za běhu při prvním requestu).
 */
export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);

  if (!result.success) {
    const details = result.error.issues
      .map(
        (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
      )
      .join('\n');
    throw new Error(`❌ Invalid environment variables:\n${details}`);
  }

  return result.data;
}
