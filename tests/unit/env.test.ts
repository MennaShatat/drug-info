import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../../src/config/env.js';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };

describe('parseEnv', () => {
  it('applies defaults', () => {
    expect(parseEnv(base)).toMatchObject({ NODE_ENV: 'development', PORT: 4000 });
  });

  it('coerces PORT from string', () => {
    expect(parseEnv({ ...base, PORT: '5050', NODE_ENV: 'production' })).toMatchObject({ NODE_ENV: 'production', PORT: 5050 });
  });

  it.each([['abc'], ['0'], ['70000'], ['3.5']])('rejects invalid PORT %s', (port) => {
    expect(() => parseEnv({ ...base, PORT: port })).toThrow(EnvValidationError);
  });

  it('requires a postgresql DATABASE_URL', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });

  it('names the variable without echoing its value', () => {
    try {
      parseEnv({ ...base, NODE_ENV: 'super-secret-value' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as Error).message).toContain('NODE_ENV');
      expect((error as Error).message).not.toContain('super-secret-value');
    }
  });
});
