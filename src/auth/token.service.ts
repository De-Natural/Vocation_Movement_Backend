import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import { randomUUID } from 'crypto';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { RedisService } from '../redis/redis.module';
import { JwtPayload } from '../common/auth/jwt-payload';
import { AppException } from '../common/http/app-exception';

/**
 * Issues RS256 access tokens (15m) and opaque refresh tokens stored in
 * Redis with a 7-day TTL, rotated on every use (PRD §5.1). Refresh
 * tokens are keyed `refresh:<userId>:<tokenId>` so logout can revoke all.
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private refreshKey(userId: string, tokenId: string): string {
    return `refresh:${userId}:${tokenId}`;
  }

  async signAccessToken(user: Pick<User, 'id' | 'role' | 'isApproved'>): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      role: user.role,
      isApproved: user.isApproved,
      type: 'access',
    };
    return this.jwt.signAsync(payload, {
      privateKey: this.config.jwt.privateKey,
      algorithm: 'RS256',
      expiresIn: this.config.jwt.accessTtl,
    });
  }

  /** Create + persist a new refresh token; returns the opaque value. */
  async issueRefreshToken(userId: string): Promise<string> {
    const tokenId = randomUUID();
    const secret = randomUUID();
    const value = `${tokenId}.${secret}`;
    await this.redis.set(
      this.refreshKey(userId, tokenId),
      secret,
      this.config.jwt.refreshTtlSeconds,
    );
    // Prefix with userId so we can locate it on refresh without decoding.
    return `${userId}.${value}`;
  }

  /**
   * Validate a refresh token, rotate it (delete old, issue new), and
   * return the new token. Throws if invalid/expired/reused.
   */
  async rotateRefreshToken(raw: string | undefined): Promise<{ userId: string; refreshToken: string }> {
    // No cookie / empty body (e.g. a visitor who is not signed in): a clean 401, not a crash.
    if (typeof raw !== 'string' || !raw) {
      throw AppException.unauthorized('No refresh token');
    }
    const parts = raw.split('.');
    if (parts.length !== 3) {
      throw AppException.unauthorized('Invalid refresh token');
    }
    const [userId, tokenId, secret] = parts;
    const stored = await this.redis.get(this.refreshKey(userId, tokenId));
    if (!stored || stored !== secret) {
      throw AppException.unauthorized('Refresh token expired or reused');
    }
    // Rotate: invalidate the old token immediately (PRD §5.1).
    await this.redis.del(this.refreshKey(userId, tokenId));
    const refreshToken = await this.issueRefreshToken(userId);
    return { userId, refreshToken };
  }

  /**
   * Revoke every stored refresh token except those belonging to `keepUserIds`
   * (maintenance mode signs everyone but the Super-Admin out). Returns how many
   * sessions were ended. Access tokens still live up to 15 min, but the
   * maintenance guard refuses them meanwhile.
   */
  async revokeAllExcept(keepUserIds: Set<string>): Promise<number> {
    let revoked = 0;
    const stream = this.redis.client.scanStream({ match: 'refresh:*', count: 200 });
    for await (const keys of stream as AsyncIterable<string[]>) {
      const drop = keys.filter((k) => !keepUserIds.has(k.split(':')[1] ?? ''));
      if (drop.length) {
        await this.redis.client.del(...drop);
        revoked += drop.length;
      }
    }
    return revoked;
  }

  /** Revoke a single refresh token (logout). */
  async revokeRefreshToken(raw: string | undefined): Promise<void> {
    if (typeof raw !== 'string' || !raw) return;
    const parts = raw.split('.');
    if (parts.length !== 3) return;
    const [userId, tokenId] = parts;
    await this.redis.del(this.refreshKey(userId, tokenId));
  }
}
