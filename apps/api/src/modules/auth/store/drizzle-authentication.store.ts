import { Inject, Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type EmailTokenPurpose,
  type EmailTokenRecord,
  type EmailTokenStore,
  type MagicLinkRecord,
  type MagicLinkStore,
  type MfaStore,
  type OidcStateStore,
  type OidcTransaction,
  type RefreshTokenRecord,
  type RefreshTokenStore,
  type SessionRecord,
  type SessionStore,
  type TotpRecord,
} from '@nestjs/authentication';
import { and, eq, gt, isNull, lt, lte, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import {
  emailTokens,
  magicLinks,
  mfaAuthenticators,
  mfaFailures,
  mfaRecoveryCodes,
  oidcLogins,
  refreshTokens,
  sessions,
} from '@core/database/schema/auth.js';

function withoutNulls<T extends Record<string, unknown>>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as T;
}

@Injectable()
export class DrizzleAuthenticationStore
  implements SessionStore, RefreshTokenStore, MfaStore, MagicLinkStore, OidcStateStore, EmailTokenStore
{
  protected readonly maxPending = 100_000;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({
      sessions: this,
      refreshTokens: this,
      mfa: this,
      magicLinks: this,
      oidcStates: this,
      emailTokens: this,
    });
  }

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const [row] = await this.db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    return row ? (withoutNulls(row) as unknown as SessionRecord) : undefined;
  }

  async createSession(record: SessionRecord): Promise<void> {
    await this.db.insert(sessions).values({
      id: record.id,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastActiveAt: record.lastActiveAt,
      mfa: record.mfa ?? null,
      metadata: (record.metadata ?? null) as any,
    });
    await this.db.delete(sessions).where(lte(sessions.expiresAt, record.createdAt));
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    // Conditional: a session deleted by a sign-out stays deleted.
    await this.db
      .update(sessions)
      .set({ lastActiveAt })
      .where(and(eq(sessions.id, id), lt(sessions.lastActiveAt, lastActiveAt)));
  }

  async deleteSession(id: string): Promise<boolean> {
    const rows = await this.db.delete(sessions).where(eq(sessions.id, id)).returning({ id: sessions.id });
    return rows.length > 0;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const rows = await this.db.select().from(sessions).where(eq(sessions.userId, userId));
    return rows.map((row) => withoutNulls(row) as unknown as SessionRecord);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  // ---------------------------------------------------------------------------
  // Refresh tokens
  // ---------------------------------------------------------------------------

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.id, id)).limit(1);
    if (!row) return undefined;
    const { revoked: _revoked, ...token } = row;
    return withoutNulls(token) as unknown as RefreshTokenRecord;
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.db.insert(refreshTokens).values({
      id: record.id,
      familyId: record.familyId,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      familyExpiresAt: record.familyExpiresAt,
      usedAt: record.usedAt ?? null,
      claims: (record.claims ?? null) as any,
      revoked: false,
    });
    await this.db.delete(refreshTokens).where(lte(refreshTokens.familyExpiresAt, record.createdAt));
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const rows = await this.db
      .update(refreshTokens)
      .set({ usedAt: at })
      .where(and(eq(refreshTokens.id, id), isNull(refreshTokens.usedAt)))
      .returning({ id: refreshTokens.id });
    return rows.length === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.db.update(refreshTokens).set({ revoked: true }).where(eq(refreshTokens.familyId, familyId));
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: refreshTokens.id })
      .from(refreshTokens)
      .where(and(eq(refreshTokens.familyId, familyId), eq(refreshTokens.revoked, true)))
      .limit(1);
    return !!row;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.db.update(refreshTokens).set({ revoked: true }).where(eq(refreshTokens.userId, userId));
  }

  // ---------------------------------------------------------------------------
  // MFA
  // ---------------------------------------------------------------------------

  async getTotp(userId: string): Promise<TotpRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(mfaAuthenticators)
      .where(eq(mfaAuthenticators.userId, userId))
      .limit(1);
    if (!row) return undefined;
    const { userId: _userId, ...totp } = row;
    return withoutNulls(totp) as unknown as TotpRecord;
  }

  async saveTotp(userId: string, record: TotpRecord | null): Promise<void> {
    if (!record) {
      await this.db.delete(mfaAuthenticators).where(eq(mfaAuthenticators.userId, userId));
      return;
    }
    // Upsert that never lowers the claimed step: GREATEST() over the conflicting row.
    await this.db.execute(sql`
      INSERT INTO mfa_authenticators (user_id, secret, confirmed, pending_secret, last_used_step)
      VALUES (${userId}, ${record.secret}, ${record.confirmed}, ${record.pendingSecret ?? null}, ${record.lastUsedStep ?? null})
      ON CONFLICT (user_id) DO UPDATE SET
        secret = EXCLUDED.secret,
        confirmed = EXCLUDED.confirmed,
        pending_secret = EXCLUDED.pending_secret,
        last_used_step = GREATEST(mfa_authenticators.last_used_step, EXCLUDED.last_used_step)
    `);
  }

  async claimTotpStep(userId: string, step: number): Promise<boolean> {
    const result = await this.db.execute(sql`
      UPDATE mfa_authenticators
      SET last_used_step = ${step}
      WHERE user_id = ${userId} AND (last_used_step IS NULL OR last_used_step < ${step})
    `);
    return (result.rowCount ?? 0) > 0;
  }

  async saveRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
      if (hashes.length > 0) {
        await tx.insert(mfaRecoveryCodes).values(hashes.map((codeHash) => ({ userId, codeHash })));
      }
    });
  }

  async consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
    const rows = await this.db
      .delete(mfaRecoveryCodes)
      .where(and(eq(mfaRecoveryCodes.userId, userId), eq(mfaRecoveryCodes.codeHash, hash)))
      .returning({ userId: mfaRecoveryCodes.userId });
    return rows.length === 1;
  }

  async countRecoveryCodes(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(mfaRecoveryCodes)
      .where(eq(mfaRecoveryCodes.userId, userId));
    return row?.count ?? 0;
  }

  async recordMfaFailure(userId: string, windowMs: number, now: number): Promise<number> {
    // Insert first, count second, each committed on its own: parallel guesses each see attempts recorded before them.
    await this.db.insert(mfaFailures).values({ userId, failedAt: new Date(now) });
    return this.countMfaFailures(userId, windowMs, now);
  }

  async countMfaFailures(userId: string, windowMs: number, now: number): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(mfaFailures)
      .where(and(eq(mfaFailures.userId, userId), gt(mfaFailures.failedAt, new Date(now - windowMs))));
    return row?.count ?? 0;
  }

  async clearMfaFailures(userId: string): Promise<void> {
    await this.db.delete(mfaFailures).where(eq(mfaFailures.userId, userId));
  }

  // ---------------------------------------------------------------------------
  // Magic links
  // ---------------------------------------------------------------------------

  async saveMagicLink(record: MagicLinkRecord): Promise<void> {
    await this.db.insert(magicLinks).values({
      id: record.id,
      email: record.email,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      redirectTo: record.redirectTo ?? null,
    });
    await this.trim(magicLinks, record.createdAt);
  }

  async consumeMagicLink(id: string): Promise<MagicLinkRecord | undefined> {
    const result = await this.db.execute(sql`
      DELETE FROM magic_links WHERE id = ${id} RETURNING id, email, created_at, expires_at, redirect_to
    `);
    const row = (result.rows[0] ?? undefined) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      id: row.id as string,
      email: row.email as string,
      createdAt: new Date(row.created_at as string),
      expiresAt: new Date(row.expires_at as string),
      ...(row.redirect_to ? { redirectTo: row.redirect_to as string } : {}),
    };
  }

  // ---------------------------------------------------------------------------
  // OIDC
  // ---------------------------------------------------------------------------

  async saveOidcState({ link, ...login }: OidcTransaction): Promise<void> {
    await this.db.insert(oidcLogins).values({
      state: login.state,
      provider: login.provider,
      codeVerifier: login.codeVerifier,
      nonce: login.nonce ?? null,
      redirectTo: login.redirectTo ?? null,
      linkUserId: link?.userId ?? null,
      linkSessionId: link?.sessionId ?? null,
      createdAt: login.createdAt,
      expiresAt: login.expiresAt,
    });
    await this.trim(oidcLogins, login.createdAt);
  }

  async consumeOidcState(state: string): Promise<OidcTransaction | undefined> {
    const result = await this.db.execute(sql`
      DELETE FROM oidc_logins WHERE state = ${state}
      RETURNING state, provider, code_verifier, nonce, redirect_to, link_user_id, link_session_id, created_at, expires_at
    `);
    const row = (result.rows[0] ?? undefined) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      state: row.state as string,
      provider: row.provider as string,
      codeVerifier: row.code_verifier as string,
      createdAt: new Date(row.created_at as string),
      expiresAt: new Date(row.expires_at as string),
      ...(row.nonce ? { nonce: row.nonce as string } : {}),
      ...(row.redirect_to ? { redirectTo: row.redirect_to as string } : {}),
      ...(row.link_user_id && row.link_session_id
        ? { link: { userId: row.link_user_id as string, sessionId: row.link_session_id as string } }
        : {}),
    };
  }

  // ---------------------------------------------------------------------------
  // Email tokens
  // ---------------------------------------------------------------------------

  async saveEmailToken(record: EmailTokenRecord): Promise<void> {
    await this.db.insert(emailTokens).values({
      id: record.id,
      purpose: record.purpose,
      userId: record.userId,
      email: record.email,
      fingerprint: record.fingerprint ?? null,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    });
    await this.trim(emailTokens, record.createdAt);
  }

  async consumeEmailToken(id: string, purpose: EmailTokenPurpose): Promise<EmailTokenRecord | undefined> {
    const result = await this.db.execute(sql`
      DELETE FROM email_tokens WHERE id = ${id} AND purpose = ${purpose}
      RETURNING id, purpose, user_id, email, fingerprint, created_at, expires_at
    `);
    const row = (result.rows[0] ?? undefined) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      id: row.id as string,
      purpose: row.purpose as EmailTokenPurpose,
      userId: row.user_id as string,
      email: row.email as string,
      ...(row.fingerprint ? { fingerprint: row.fingerprint as string } : {}),
      createdAt: new Date(row.created_at as string),
      expiresAt: new Date(row.expires_at as string),
    };
  }

  async deleteUserEmailTokens(userId: string, purpose: EmailTokenPurpose): Promise<void> {
    await this.db
      .delete(emailTokens)
      .where(and(eq(emailTokens.userId, userId), eq(emailTokens.purpose, purpose)));
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private async trim(
    table: typeof magicLinks | typeof oidcLogins | typeof emailTokens,
    now: Date,
  ): Promise<void> {
    await this.db.delete(table).where(lte(table.expiresAt, now));
    // Keep newest maxPending rows by expiresAt desc.
    const rows = await this.db
      .select({ expiresAt: table.expiresAt })
      .from(table)
      .orderBy(sql`${table.expiresAt} desc`)
      .offset(this.maxPending)
      .limit(1);
    const cutoff = rows[0]?.expiresAt;
    if (cutoff) {
      await this.db.delete(table).where(lte(table.expiresAt, cutoff));
    }
  }
}
