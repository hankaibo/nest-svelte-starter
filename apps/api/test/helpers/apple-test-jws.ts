import { execFileSync } from 'node:child_process';
import { createSign, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface AppleTestChain {
  rootPem: string;
  rootDerBase64: string;
  leafKeyPem: string;
  x5c: string[];
  signJws: (
    payload: Record<string, unknown>,
    options?: { headerOverrides?: Record<string, unknown>; signingKeyPem?: string },
  ) => string;
  cleanup: () => void;
}

const b64Url = (value: string): string => Buffer.from(value, 'utf8').toString('base64url');

/**
 * Generates a disposable Root CA -> Intermediate CA -> Leaf certificate chain via openssl
 * in a temp directory (no private keys are committed to the repository), and signs ES256
 * compact JWS payloads with `ieee-p1363` signature encoding, matching Apple's x5c layout.
 */
export function createAppleTestChain(): AppleTestChain {
  const dir = mkdtempSync(join(tmpdir(), 'starter-apple-test-ca-'));
  const run = (args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });

  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'root.key']);
  run([
    'req',
    '-x509',
    '-new',
    '-key',
    'root.key',
    '-sha256',
    '-days',
    '3650',
    '-subj',
    '/CN=Starter Test Root CA',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
    '-out',
    'root.crt',
  ]);

  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'int.key']);
  run([
    'req',
    '-new',
    '-key',
    'int.key',
    '-sha256',
    '-subj',
    '/CN=Starter Test Intermediate CA',
    '-out',
    'int.csr',
  ]);
  writeFileSync(
    join(dir, 'int.ext'),
    'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n',
  );
  run([
    'x509',
    '-req',
    '-in',
    'int.csr',
    '-CA',
    'root.crt',
    '-CAkey',
    'root.key',
    '-CAcreateserial',
    '-days',
    '1825',
    '-sha256',
    '-extfile',
    'int.ext',
    '-out',
    'int.crt',
  ]);

  run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'leaf.key']);
  run(['req', '-new', '-key', 'leaf.key', '-sha256', '-subj', '/CN=Starter Test Leaf', '-out', 'leaf.csr']);
  writeFileSync(
    join(dir, 'leaf.ext'),
    'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n',
  );
  run([
    'x509',
    '-req',
    '-in',
    'leaf.csr',
    '-CA',
    'int.crt',
    '-CAkey',
    'int.key',
    '-CAcreateserial',
    '-days',
    '825',
    '-sha256',
    '-extfile',
    'leaf.ext',
    '-out',
    'leaf.crt',
  ]);

  const rootPem = readFileSync(join(dir, 'root.crt'), 'utf8');
  const rootDerBase64 = readFileSync(join(dir, 'root.crt'), 'base64').replace(/\s+/g, '');
  const intDerBase64 = readFileSync(join(dir, 'int.crt'), 'base64').replace(/\s+/g, '');
  const leafDerBase64 = readFileSync(join(dir, 'leaf.crt'), 'base64').replace(/\s+/g, '');
  const leafKeyPem = readFileSync(join(dir, 'leaf.key'), 'utf8');
  const x5c = [leafDerBase64, intDerBase64, rootDerBase64];

  return {
    rootPem,
    rootDerBase64,
    leafKeyPem,
    x5c,
    signJws: (payload, options) => {
      const header = { alg: 'ES256', x5c, ...(options?.headerOverrides ?? {}) };
      const input = `${b64Url(JSON.stringify(header))}.${b64Url(JSON.stringify(payload))}`;
      const signature = createSign('SHA256')
        .update(input)
        .sign({ key: options?.signingKeyPem ?? leafKeyPem, dsaEncoding: 'ieee-p1363' })
        .toString('base64url');
      return `${input}.${signature}`;
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export interface TransactionPayloadOptions {
  originalTransactionId?: string;
  transactionId?: string;
  productId?: string;
  bundleId?: string;
  environment?: string;
  appAccountToken?: string | null;
  expiresInMs?: number | null;
  signedDate?: number;
  purchaseDate?: number;
  revocationDate?: number | null;
  appAppleId?: string;
  extra?: Record<string, unknown>;
}

export function makeTransactionPayload(options: TransactionPayloadOptions = {}): Record<string, unknown> {
  const now = Date.now();
  const expiresInMs = options.expiresInMs === undefined ? 30 * 24 * 60 * 60 * 1000 : options.expiresInMs;
  const payload: Record<string, unknown> = {
    originalTransactionId: options.originalTransactionId ?? '1000000123456789',
    transactionId: options.transactionId ?? `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    productId: options.productId ?? 'cn.mypandora.danna.pro.monthly',
    bundleId: options.bundleId ?? 'cn.mypandora.danna.test',
    environment: options.environment ?? 'Sandbox',
    type: 'Auto-Renewable Subscription',
    purchaseDate: options.purchaseDate ?? now - 60_000,
    signedDate: options.signedDate ?? now - 60_000,
    ...(options.appAccountToken !== undefined ? { appAccountToken: options.appAccountToken } : {}),
    ...(options.appAppleId ? { appAppleId: options.appAppleId } : {}),
    ...(expiresInMs !== null ? { expiresDate: now + expiresInMs } : {}),
    ...(options.revocationDate ? { revocationDate: options.revocationDate } : {}),
    ...options.extra,
  };
  return payload;
}

export function makeNotificationJws(
  chain: AppleTestChain,
  options: {
    notificationType: string;
    subtype?: string | null;
    notificationUuid?: string;
    signedDate?: number;
    transactionPayload?: Record<string, unknown>;
    renewalPayload?: Record<string, unknown>;
    omitTransaction?: boolean;
    bundleId?: string;
    environment?: string;
  },
): string {
  const data: Record<string, unknown> = {
    appAppleId: 6_500_000_000,
    bundleId: options.bundleId ?? 'cn.mypandora.danna.test',
    environment: options.environment ?? 'Sandbox',
  };
  if (!options.omitTransaction) {
    data.signedTransactionInfo = chain.signJws(options.transactionPayload ?? makeTransactionPayload());
  }
  if (options.renewalPayload) {
    data.signedRenewalInfo = chain.signJws(options.renewalPayload);
  }
  const outer: Record<string, unknown> = {
    notificationType: options.notificationType,
    ...(options.subtype !== undefined ? { subtype: options.subtype } : {}),
    notificationUUID: options.notificationUuid ?? randomUUID(),
    signedDate: options.signedDate ?? Date.now(),
    data,
  };
  return chain.signJws(outer);
}
