import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwksClient, JwtVerifier } from '@nestjs/authentication';
import type { AppConfig } from '@core/config/app-config.type.js';

export interface AppleIdentity {
  sub: string;
  email?: string;
}

const APPLE_ISSUER = 'https://appleid.apple.com';

@Injectable()
export class AppleIdTokenVerifier {
  private readonly clientIds: string[];
  private readonly verifier: JwtVerifier;

  constructor(
    configService: ConfigService<{ app: AppConfig }, true>,
    jwksClient: JwksClient,
  ) {
    this.clientIds = configService.get('app.apple.clientIds', { infer: true });
    const jwks = jwksClient;
    this.verifier = new JwtVerifier({
      jwks,
      issuer: APPLE_ISSUER,
      audience: this.clientIds.length > 0 ? this.clientIds : ['__apple_client_ids_not_configured__'],
      clockTolerance: '30s',
      algorithms: ['RS256'],
    });
  }

  async verify(identityToken: string): Promise<AppleIdentity> {
    if (this.clientIds.length === 0) {
      throw new UnauthorizedException('Apple client IDs are not configured');
    }
    try {
      const claims = await this.verifier.verify(identityToken);
      if (typeof claims.sub !== 'string' || claims.sub.length === 0) {
        throw new Error('Missing Apple subject');
      }
      return {
        sub: claims.sub,
        ...(typeof claims.email === 'string' ? { email: claims.email } : {}),
      };
    } catch {
      throw new UnauthorizedException('Invalid Apple identity token');
    }
  }
}
