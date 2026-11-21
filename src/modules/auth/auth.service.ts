import { Prisma, type User } from '../../generated/prisma/client.js';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import type { Db } from '../../lib/prisma.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';
import { AccessTokens, hashRefreshToken, newRefreshToken } from './tokens.js';

export interface Session {
  user: User;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  preferredLanguage?: 'ar' | 'en' | undefined;
}

export class AuthService {
  readonly accessTokens: AccessTokens;

  constructor(
    private readonly db: Db,
    private readonly env: Env,
  ) {
    this.accessTokens = new AccessTokens(env.JWT_SECRET, env.ACCESS_TOKEN_TTL_SECONDS);
  }

  async register(input: RegisterInput): Promise<Session> {
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await this.db.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            passwordHash,
            ...(input.preferredLanguage ? { preferredLanguage: input.preferredLanguage } : {}),
          },
        });
        await tx.authIdentity.create({ data: { userId: created.id, provider: 'local', providerUserId: created.id } });
        return created;
      });
      return this.startSession(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('EMAIL_TAKEN', 'Email is already registered');
      }
      throw error;
    }
  }

  async login(email: string, password: string): Promise<Session> {
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user) {
      await burnPasswordCheck(password);
      throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (user.passwordHash === null) {
      throw new AppError('PASSWORD_NOT_SET', 'This account uses Google sign-in');
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password');
    }
    return this.startSession(user);
  }

  async startSession(user: User): Promise<Session> {
    const { raw, hash } = newRefreshToken();
    const refreshExpiresAt = this.refreshExpiry();
    await this.db.refreshToken.create({ data: { userId: user.id, tokenHash: hash, expiresAt: refreshExpiresAt } });
    return { user, accessToken: await this.accessTokens.sign(user.id), refreshToken: raw, refreshExpiresAt };
  }

  /** Rotates the refresh token. Reuse of an already-rotated token revokes every session of that user. */
  async refresh(rawToken: string | undefined): Promise<Session> {
    const invalid = new AppError('REFRESH_TOKEN_INVALID', 'Session expired, please sign in again');
    if (!rawToken) throw invalid;

    const stored = await this.db.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(rawToken) }, include: { user: true } });
    if (!stored) throw invalid;

    if (stored.revokedAt) {
      await this.revokeAllForUser(stored.userId);
      throw invalid;
    }
    if (stored.expiresAt <= new Date()) throw invalid;

    const next = newRefreshToken();
    const refreshExpiresAt = this.refreshExpiry();
    const rotated = await this.db.$transaction(async (tx) => {
      const created = await tx.refreshToken.create({
        data: { userId: stored.userId, tokenHash: next.hash, expiresAt: refreshExpiresAt },
      });
      // Conditional update: if a parallel request already rotated this token, count is 0.
      const { count } = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedBy: created.id },
      });
      if (count === 0) throw invalid;
      return created;
    });

    return {
      user: stored.user,
      accessToken: await this.accessTokens.sign(stored.userId),
      refreshToken: next.raw,
      refreshExpiresAt: rotated.expiresAt,
    };
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.db.refreshToken.updateMany({
      where: { tokenHash: hashRefreshToken(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async revokeAllForUser(userId: string) {
    await this.db.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  }
}
