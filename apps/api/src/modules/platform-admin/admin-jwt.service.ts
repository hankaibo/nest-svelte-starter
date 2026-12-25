import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtSigner, JwtVerifier, type Duration } from '@nestjs/authentication';
import type { AppConfig } from '@core/config/app-config.type.js';

export interface AdminIdentity {
  id: string;
  email: string;
  tokenVersion: number;
}

const ADMIN_ISSUER = 'saas-admin';
const ADMIN_AUDIENCE = 'admin-api';

@Injectable()
export class AdminJwtService {
  private readonly signer: JwtSigner;
  private readonly verifier: JwtVerifier;

  constructor(configService: ConfigService<{ app: AppConfig }, true>) {
    const key = configService.get('app.admin.jwtSecret', { infer: true });
    const ttl = configService.get('app.admin.jwtTtl', { infer: true });
    this.signer = new JwtSigner({ key, issuer: ADMIN_ISSUER, audience: ADMIN_AUDIENCE, ttl: ttl as Duration });
    this.verifier = new JwtVerifier({ key, issuer: ADMIN_ISSUER, audience: ADMIN_AUDIENCE });
  }

  async sign(adminId: string, email: string, tokenVersion: number): Promise<{ accessToken: string }> {
    return { accessToken: this.signer.sign({ sub: adminId, email, scope: 'admin', tv: tokenVersion }) };
  }

  async verify(token: string): Promise<AdminIdentity> {
    const claims = await this.verifier.verify(token);
    if (
      claims.scope !== 'admin' ||
      typeof claims.sub !== 'string' ||
      typeof claims.email !== 'string' ||
      typeof claims.tv !== 'number' ||
      !Number.isInteger(claims.tv)
    ) {
      throw new Error('Invalid admin token');
    }
    return { id: claims.sub, email: claims.email, tokenVersion: claims.tv };
  }
}
