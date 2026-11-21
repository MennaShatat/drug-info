import type { Message, MessageSource } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { decodeCursor, toPage } from '../../lib/pagination.js';
import type { Db } from '../../lib/prisma.js';
import type { Language, RagClient } from '../rag/rag.types.js';

/** A pending message older than this is assumed orphaned (e.g. server crash mid-request). */
const STALE_PENDING_MS = 2 * 60 * 1000;
const TITLE_MAX_CHARS = 50;

type MessageWithSources = Message & { sources: MessageSource[] };

export interface PublicSource {
  documentId: string;
  chunkId: string;
  title: string;
  sourceUrl: string | null;
  excerpt: string | null;
  relevanceScore: number | null;
}

export interface PublicMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  language: Language;
  status: 'pending' | 'completed' | 'failed';
  insufficientEvidence: boolean;
  sources: PublicSource[];
  createdAt: string;
}

export function toPublicSource(s: MessageSource): PublicSource {
  return {
    documentId: s.documentId,
    chunkId: s.chunkId,
    title: s.title,
    sourceUrl: s.sourceUrl,
    excerpt: s.excerpt,
    relevanceScore: s.relevanceScore,
  };
}

export function toPublicMessage(m: MessageWithSources): PublicMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    language: m.language,
    status: m.status,
    insufficientEvidence: m.insufficientEvidence,
    sources: [...m.sources].sort((a, b) => a.position - b.position).map(toPublicSource),
    createdAt: m.createdAt.toISOString(),
  };
}

/** First ~50 characters of the first question, cut on code points so Arabic/emoji never break. */
export function titleFromQuestion(content: string): string {
  const chars = Array.from(content.replace(/\s+/g, ' ').trim());
  return chars.length <= TITLE_MAX_CHARS ? chars.join('') : `${chars.slice(0, TITLE_MAX_CHARS).join('').trimEnd()}…`;
}

export interface SendResult {
  userMessage: MessageWithSources;
  assistantMessage: MessageWithSources;
  insufficientEvidence: boolean;
}

export class MessagesService {
  constructor(
    private readonly db: Db,
    private readonly rag: RagClient,
    private readonly contextMaxMessages: number,
  ) {}

  async history(userId: string, chatId: string, limit: number, rawCursor: string | undefined) {
    const cursor = decodeCursor(rawCursor);
    await this.assertOwned(userId, chatId);
    const rows = await this.db.message.findMany({
      where: {
        chatId,
        ...(cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { sources: true },
    });
    const page = toPage(rows, limit, (m) => ({ at: m.createdAt, id: m.id }));
    // Pages walk back in time (nextCursor = older messages); items inside a page are oldest-first
    // so the UI can prepend a page as-is.
    return { items: page.items.reverse(), nextCursor: page.nextCursor };
  }

  /**
   * Reference guide, section 8: save the question, call RAG with bounded context,
   * save the answer with its source snapshot. On failure the question is kept as `failed`
   * and no assistant answer is ever invented.
   */
  async send(userId: string, chatId: string, content: string, language: Language | undefined, requestId?: string): Promise<SendResult> {
    const userMessage = await this.db.$transaction(async (tx) => {
      // Row lock serializes concurrent sends to the same chat.
      const locked = await tx.$queryRaw<{ title: string | null }[]>`
        SELECT title FROM chats WHERE id = ${chatId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
      const chat = locked[0];
      if (!chat) throw new AppError('NOT_FOUND', 'Chat not found');

      const staleBefore = new Date(Date.now() - STALE_PENDING_MS);
      await tx.message.updateMany({ where: { chatId, status: 'pending', createdAt: { lt: staleBefore } }, data: { status: 'failed' } });
      if (await tx.message.count({ where: { chatId, status: 'pending' } })) {
        throw new AppError('MESSAGE_IN_PROGRESS', 'Wait for the previous answer before sending another question');
      }

      const lang = language ?? (await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { preferredLanguage: true } })).preferredLanguage;
      const created = await tx.message.create({ data: { chatId, role: 'user', content, language: lang, status: 'pending' } });
      await tx.chat.update({
        where: { id: chatId },
        data: { updatedAt: new Date(), ...(chat.title === null ? { title: titleFromQuestion(content) } : {}) },
      });
      return created;
    });

    try {
      const context = await this.buildContext(chatId, userMessage);
      const answer = await this.rag.query(
        { question: content, language: userMessage.language, conversationContext: context },
        requestId ? { requestId } : {},
      );

      return await this.db.$transaction(async (tx) => {
        const completedUser = await tx.message.update({
          where: { id: userMessage.id },
          data: { status: 'completed' },
          include: { sources: true },
        });
        const assistant = await tx.message.create({
          data: {
            chatId,
            role: 'assistant',
            content: answer.answer,
            language: answer.language,
            status: 'completed',
            insufficientEvidence: answer.insufficientEvidence,
            sources: {
              create: answer.sources.map((s, position) => ({
                position,
                documentId: s.documentId,
                chunkId: s.chunkId,
                title: s.title,
                sourceUrl: s.sourceUrl,
                excerpt: s.excerpt,
                relevanceScore: s.relevanceScore,
              })),
            },
          },
          include: { sources: true },
        });
        await tx.chat.update({ where: { id: chatId }, data: { updatedAt: new Date() } });
        return { userMessage: completedUser, assistantMessage: assistant, insufficientEvidence: answer.insufficientEvidence };
      });
    } catch (error) {
      await this.db.message
        .update({ where: { id: userMessage.id }, data: { status: 'failed' } })
        .catch(() => undefined);
      if (error instanceof AppError) {
        throw new AppError(error.code, error.message, { userMessageId: userMessage.id });
      }
      throw error;
    }
  }

  /** Last N completed messages before the new question, oldest first. Failed questions are left out. */
  private async buildContext(chatId: string, current: Message) {
    if (this.contextMaxMessages === 0) return [];
    const rows = await this.db.message.findMany({
      where: { chatId, status: 'completed', id: { not: current.id }, createdAt: { lte: current.createdAt } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: this.contextMaxMessages,
      select: { role: true, content: true },
    });
    return rows.reverse();
  }

  private async assertOwned(userId: string, chatId: string) {
    const chat = await this.db.chat.findFirst({ where: { id: chatId, userId }, select: { id: true } });
    if (!chat) throw new AppError('NOT_FOUND', 'Chat not found');
  }
}
