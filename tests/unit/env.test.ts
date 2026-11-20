import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../../src/config/env.js';

describe('parseEnv', () => {
  it('applies defaults', () => {
    expect(parseEnv({})).toEqual({ NODE_ENV: 'development', PORT: 4000 });
  });

  it('coerces PORT from string', () => {
    expect(parseEnv({ PORT: '5050', NODE_ENV: 'production' })).toEqual({ NODE_ENV: 'production', PORT: 5050 });
  });

  it.each([['abc'], ['0'], ['70000'], ['3.5']])('rejects invalid PORT %s', (port) => {
    expect(() => parseEnv({ PORT: port })).toThrow(EnvValidationError);
  });

  it('rejects unknown NODE_ENV and names the variable without its value', () => {
    try {
      parseEnv({ NODE_ENV: 'super-secret-value' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as Error).message).toContain('NODE_ENV');
      expect((error as Error).message).not.toContain('super-secret-value');
    }
  });
});
