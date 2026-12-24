import { createHash, createVerify, X509Certificate } from 'node:crypto';
import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppleEnvironment } from '@starter/contracts';
import type { AppConfig } from '@core/config/app-config.type.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CERT_CLOCK_SKEW_MS = 60_000;

export interface VerifiedAppleTransaction {
  originalTransactionId: string;
  transactionId: string;
  productId: string;
  bundleId: string | null;
  appAccountToken: string | null;
  environment: AppleEnvironment;
  expiresAt: Date | null;
  revocationDate: Date | null;
  gracePeriodExpiresAt: Date | null;
  signedDate: Date | null;
  payload: Record<string, unknown>;
}

export interface VerifiedAppleNotification {
  notificationUuid: string;
  notificationType: string;
  subtype: string | null;
  environment: AppleEnvironment;
  signedDate: Date;
  /** Null only for `TEST` notifications which carry no transaction payload. */
  transaction: VerifiedAppleTransaction | null;
  autoRenewStatus: boolean | undefined;
  gracePeriodExpiresAt: Date | null;
  summary: Record<string, unknown>;
}

export const receiptInvalid = (message: string): UnprocessableEntityException =>
  new UnprocessableEntityException({
    statusCode: 422,
    message,
    code: 'APPLE_RECEIPT_INVALID',
  });

type BillingConfig = AppConfig['billing'];

/**
 * Local verification of Apple StoreKit 2 / ASSN V2 compact JWS payloads using node:crypto.
 * - Verifies `alg: ES256` signature with the x5c leaf certificate.
 * - Verifies x5c issuer chain links and certificate validity windows.
 * - Pins the chain root to `APPLE_ROOT_CA_PEM` / `APPLE_ROOT_CA_PATH` when configured
 *   (mandatory in production via app.config fail-fast).
 */
@Injectable()
export class AppleJwsVerifier {
  private readonly logger = new Logger(AppleJwsVerifier.name);
  private cachedRootPem: string | null = null;
  private cachedRoot: X509Certificate | null = null;
  private warnedPlaceholder = false;

  constructor(private readonly configService: ConfigService<{ app: AppConfig }, true>) {}

  private get cfg(): BillingConfig {
    return this.configService.get('app.billing', { infer: true });
  }

  verifyTransaction(jws: string): VerifiedAppleTransaction {
    return this.toTransaction(this.verifyAndDecode(this.requireCompactJws(jws), true));
  }

  /** Verifies a `signedRenewalInfo` JWS (signature + chain); renewal payloads omit top-level bundleId. */
  verifyRenewalJws(jws: string): { autoRenewStatus: boolean | undefined; gracePeriodExpiresAt: Date | null } {
    const payload = this.verifyAndDecode(this.requireCompactJws(jws), false);
    return {
      autoRenewStatus: parseAutoRenew(payload.autoRenewStatus),
      gracePeriodExpiresAt: toDateOrNull(payload.gracePeriodExpiresDate),
    };
  }

  verifyNotification(signedPayload: string): VerifiedAppleNotification {
    const token = this.requireCompactJws(signedPayload);
    const outer = this.verifyAndDecode(token, false);
    const notificationUuid = typeof outer.notificationUUID === 'string' ? outer.notificationUUID.trim() : '';
    if (!notificationUuid) throw receiptInvalid('通知缺少 notificationUUID');
    const notificationType = typeof outer.notificationType === 'string' ? outer.notificationType.trim() : '';
    if (!notificationType) throw receiptInvalid('通知缺少 notificationType');

    const data = (outer.data && typeof outer.data === 'object' ? outer.data : {}) as Record<string, unknown>;
    const cfg = this.cfg;
    if (cfg.bundleId && data.bundleId !== cfg.bundleId) {
      throw receiptInvalid('通知 bundleId 与配置不匹配');
    }
    const environment = this.assertEnvironment(data.environment);
    const signedDate = this.toDate(outer.signedDate) ?? new Date();

    if (notificationType === 'TEST') {
      return {
        notificationUuid,
        notificationType,
        subtype: outer.subtype ? String(outer.subtype) : null,
        environment,
        signedDate,
        transaction: null,
        autoRenewStatus: undefined,
        gracePeriodExpiresAt: null,
        summary: { notificationType, environment, test: true },
      };
    }

    if (typeof data.signedTransactionInfo !== 'string' || !data.signedTransactionInfo) {
      throw receiptInvalid('通知缺少 signedTransactionInfo');
    }
    const transaction = this.toTransaction(
      this.verifyAndDecode(this.requireCompactJws(data.signedTransactionInfo), true),
    );

    let renewal: Record<string, unknown> | null = null;
    if (typeof data.signedRenewalInfo === 'string' && data.signedRenewalInfo) {
      // Renewal info must pass full signature + chain checks; only bundleId differs on renewal payloads.
      renewal = this.verifyAndDecode(this.requireCompactJws(data.signedRenewalInfo), false);
    }
    const autoRenewStatus = parseAutoRenew(renewal?.autoRenewStatus);
    const gracePeriodExpiresAt =
      toDateOrNull(renewal?.gracePeriodExpiresDate) ?? transaction.gracePeriodExpiresAt;

    return {
      notificationUuid,
      notificationType,
      subtype: outer.subtype ? String(outer.subtype) : null,
      environment: this.assertEnvironment(transaction.payload.environment),
      signedDate,
      transaction,
      autoRenewStatus,
      gracePeriodExpiresAt,
      summary: {
        notificationType,
        subtype: outer.subtype ?? null,
        environment: transaction.environment,
        originalTransactionId: transaction.originalTransactionId,
        transactionId: transaction.transactionId,
        productId: transaction.productId,
        expiresAt: transaction.expiresAt?.toISOString() ?? null,
      },
    };
  }

  private requireCompactJws(input: string): string {
    const trimmed = typeof input === 'string' ? input.trim() : '';
    const segments = trimmed.split('.');
    if (segments.length !== 3 || segments.some((segment) => !segment)) {
      throw receiptInvalid('载荷必须是 Apple 签发的三段 compact JWS（jwsRepresentation）');
    }
    return trimmed;
  }

  private verifyAndDecode(token: string, checkBundleId: boolean): Record<string, unknown> {
    const [headerSeg, payloadSeg, signatureSeg] = token.split('.') as [string, string, string];
    const header = this.parseJson(Buffer.from(headerSeg, 'base64url').toString('utf8'));
    if (header.alg !== 'ES256') throw receiptInvalid('JWS alg 必须为 ES256');
    const x5c = Array.isArray(header.x5c) ? header.x5c : [];
    if (x5c.length === 0 || x5c.length > 5) throw receiptInvalid('JWS 缺少合法 x5c 证书链');

    const chain = x5c.map((entry) => {
      if (typeof entry !== 'string') throw receiptInvalid('x5c 条目必须是 base64 DER 字符串');
      try {
        return new X509Certificate(Buffer.from(entry, 'base64'));
      } catch {
        throw receiptInvalid('x5c 证书无法解析');
      }
    });

    const now = Date.now();
    for (const cert of chain) {
      if (
        now + CERT_CLOCK_SKEW_MS < cert.validFromDate.getTime() ||
        now - CERT_CLOCK_SKEW_MS > cert.validToDate.getTime()
      ) {
        throw receiptInvalid('x5c 证书不在有效期内');
      }
    }

    let signatureOk = false;
    try {
      const leafKey = chain[0]!.publicKey;
      const verifier = createVerify('SHA256');
      verifier.update(`${headerSeg}.${payloadSeg}`);
      signatureOk = verifier.verify(
        { key: leafKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signatureSeg, 'base64url'),
      );
    } catch {
      signatureOk = false;
    }
    if (!signatureOk) throw receiptInvalid('JWS 签名校验失败');

    for (let index = 0; index < chain.length - 1; index += 1) {
      if (!chain[index]!.verify(chain[index + 1]!.publicKey)) {
        throw receiptInvalid(`x5c 证书链在第 ${index} 级断裂`);
      }
    }

    this.assertPinnedRoot(chain);

    const payload = this.parseJson(Buffer.from(payloadSeg, 'base64url').toString('utf8'));
    if (checkBundleId && this.cfg.bundleId && payload.bundleId !== this.cfg.bundleId) {
      throw receiptInvalid('bundleId 与配置不匹配');
    }
    return payload;
  }

  private assertPinnedRoot(chain: X509Certificate[]): void {
    const rootPem = this.cfg.rootPem;
    if (!rootPem) {
      if (!this.warnedPlaceholder) {
        this.warnedPlaceholder = true;
        this.logger.warn(
          'APPLE_ROOT_CA_PEM/PATH 未配置：JWS 仅做签名与链内自洽校验（占位模式），生产环境禁止这样运行。',
        );
      }
      return;
    }
    if (this.cachedRootPem !== rootPem) {
      this.cachedRoot = new X509Certificate(rootPem);
      this.cachedRootPem = rootPem;
    }
    const pinned = this.cachedRoot!;
    const pinnedFp = sha256Hex(pinned.raw);
    const top = chain[chain.length - 1]!;
    if (sha256Hex(top.raw) === pinnedFp) return;
    // Allow x5c chains that omit the root certificate itself (top cert signed directly by pinned root).
    if (top.verify(pinned.publicKey) && pinned.verify(pinned.publicKey)) return;
    throw receiptInvalid('证书链根与配置的 Apple Root CA 不匹配');
  }

  private assertEnvironment(raw: unknown): AppleEnvironment {
    const text = String(raw ?? '')
      .trim()
      .toLowerCase();
    if (text === 'xcode') {
      if (this.cfg.strict) throw receiptInvalid('Apple environment Xcode 仅允许本地测试使用');
      return this.cfg.expectedEnvironment ?? 'sandbox';
    }
    if (text !== 'sandbox' && text !== 'production') {
      throw receiptInvalid(`未知的 Apple environment: ${String(raw ?? '')}`);
    }
    if (this.cfg.expectedEnvironment && text !== this.cfg.expectedEnvironment) {
      throw receiptInvalid(`Apple environment ${text} 与本部署 ${this.cfg.expectedEnvironment} 不匹配`);
    }
    return text;
  }

  private toTransaction(payload: Record<string, unknown>): VerifiedAppleTransaction {
    const environment = this.assertEnvironment(payload.environment);
    const originalTransactionId = String(payload.originalTransactionId ?? '').trim();
    const transactionId = String(payload.transactionId ?? '').trim();
    const productId = String(payload.productId ?? '').trim();
    if (!originalTransactionId || !transactionId || !productId) {
      throw receiptInvalid('交易载荷缺少 originalTransactionId / transactionId / productId');
    }

    const rawToken = payload.appAccountToken;
    let appAccountToken: string | null = null;
    if (typeof rawToken === 'string' && rawToken.trim()) {
      if (!UUID_RE.test(rawToken.trim())) throw receiptInvalid('appAccountToken 必须是 UUID');
      appAccountToken = rawToken.trim().toLowerCase();
    }

    if (
      environment === 'production' &&
      this.cfg.appAppleId &&
      String(payload.appAppleId ?? '') !== this.cfg.appAppleId
    ) {
      throw receiptInvalid('appAppleId 与配置不匹配');
    }

    return {
      originalTransactionId,
      transactionId,
      productId,
      bundleId: typeof payload.bundleId === 'string' ? payload.bundleId : null,
      appAccountToken,
      environment,
      expiresAt: toDateOrNull(payload.expiresDate),
      revocationDate: toDateOrNull(payload.revocationDate),
      gracePeriodExpiresAt: toDateOrNull(payload.gracePeriodExpiresDate),
      signedDate: toDateOrNull(payload.signedDate),
      payload,
    };
  }

  private toDate(value: unknown): Date | null {
    return toDateOrNull(value);
  }

  private parseJson(text: string): Record<string, unknown> {
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
      return parsed as Record<string, unknown>;
    } catch {
      throw receiptInvalid('JWS 段不是合法 JSON 对象');
    }
  }
}

export const parseAutoRenew = (value: unknown): boolean | undefined => {
  if (value === undefined || value === null) return undefined;
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return undefined;
};

export const toDateOrNull = (value: unknown): Date | null => {
  if (value === null || value === undefined || value === '') return null;
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date;
};

const sha256Hex = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex');
