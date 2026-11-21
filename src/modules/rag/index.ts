import type { Env } from '../../config/env.js';
import { MockRagClient } from './mock-rag.client.js';
import type { RagClient } from './rag.types.js';

export function createRagClient(env: Env): RagClient {
  switch (env.RAG_MODE) {
    case 'mock':
      return new MockRagClient();
    case 'http':
      throw new Error('RAG_MODE=http is not implemented yet');
  }
}
