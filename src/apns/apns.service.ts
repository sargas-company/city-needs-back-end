import * as fs from 'fs';
import * as http2 from 'http2';

import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';

export interface ApnsSendResult {
  success: boolean;
  token: string;
  error?: string;
  statusCode?: number;
}

@Injectable()
export class ApnsService implements OnModuleDestroy {
  private readonly logger = new Logger(ApnsService.name);
  private privateKey: string | null = null;
  private cachedToken: { token: string; expiresAt: number } | null = null;
  private client: http2.ClientHttp2Session | null = null;
  private readonly host: string;

  constructor(private readonly configService: ConfigService) {
    const keyPath = this.configService.get<string>('APNS_KEY_PATH');
    if (keyPath && fs.existsSync(keyPath)) {
      this.privateKey = fs.readFileSync(keyPath, 'utf8');
      this.logger.log('APNS private key loaded successfully');
    } else {
      this.logger.warn('APNS private key not found - iOS push notifications will be disabled');
    }

    const isSandbox = this.configService.get<string>('APNS_SANDBOX') === 'true';
    this.host = isSandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
  }

  private getClient(): http2.ClientHttp2Session {
    if (this.client && !this.client.closed && !this.client.destroyed) {
      return this.client;
    }

    this.logger.log(`Connecting to APNS: ${this.host}`);
    this.client = http2.connect(`https://${this.host}`);

    this.client.on('error', (err) => {
      this.logger.error(`APNS connection error: ${err.message}`);
      this.client = null;
    });

    this.client.on('close', () => {
      this.logger.log('APNS connection closed');
      this.client = null;
    });

    return this.client;
  }

  private getJwtToken(): string {
    const now = Math.floor(Date.now() / 1000);

    // Reuse token if not expired (tokens valid for 1 hour, refresh at 50 min)
    if (this.cachedToken && this.cachedToken.expiresAt > now) {
      return this.cachedToken.token;
    }

    const keyId = this.configService.get<string>('APNS_KEY_ID');
    const teamId = this.configService.get<string>('APNS_TEAM_ID');

    if (!this.privateKey) {
      throw new Error('APNS private key not loaded');
    }

    const token = jwt.sign({}, this.privateKey, {
      algorithm: 'ES256',
      keyid: keyId,
      issuer: teamId,
      expiresIn: '1h',
    });

    this.cachedToken = { token, expiresAt: now + 3000 }; // 50 minutes
    return token;
  }

  async sendPush(
    deviceToken: string,
    notification: { title: string; body: string },
    data?: Record<string, string>,
    badge?: number,
  ): Promise<ApnsSendResult> {
    const bundleId = this.configService.get<string>('IOS_BUNDLE_ID');

    const payload = {
      aps: {
        alert: { title: notification.title, body: notification.body },
        sound: 'default',
        badge: badge ?? 0,
      },
      ...data,
    };

    return new Promise((resolve) => {
      let client: http2.ClientHttp2Session;
      try {
        client = this.getClient();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`APNS failed to get connection: ${message}`);
        resolve({ success: false, token: deviceToken, error: message });
        return;
      }

      let resolved = false;
      const done = (result: ApnsSendResult) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeout);
        resolve(result);
      };

      const req = client.request({
        ':method': 'POST',
        ':path': `/3/device/${deviceToken}`,
        authorization: `bearer ${this.getJwtToken()}`,
        'apns-topic': bundleId,
        'apns-push-type': 'alert',
        'content-type': 'application/json',
      });

      const timeout = setTimeout(() => {
        this.logger.error(`APNS request timeout for token ${deviceToken}`);
        req.destroy();
        done({ success: false, token: deviceToken, error: 'APNS timeout' });
      }, 5000);

      let responseData = '';
      let statusCode: number;

      req.on('response', (headers) => {
        statusCode = headers[':status'] as number;
      });

      req.on('data', (chunk) => {
        responseData += chunk;
      });

      req.on('end', () => {
        if (statusCode === 200) {
          done({ success: true, token: deviceToken });
        } else {
          let error = 'Unknown error';
          try {
            const parsed = responseData ? JSON.parse(responseData) : {};
            error = parsed.reason || error;
          } catch {
            // Ignore JSON parse errors
          }
          done({ success: false, token: deviceToken, error, statusCode });
        }
      });

      req.on('error', (err) => {
        this.logger.error(`APNS request error: ${err.message}`);
        req.destroy();
        done({ success: false, token: deviceToken, error: err.message });
      });

      req.write(JSON.stringify(payload));
      req.end();
    });
  }

  async sendMulticast(
    tokens: string[],
    notification: { title: string; body: string },
    data?: Record<string, string>,
    badge?: number,
  ): Promise<{
    successCount: number;
    failureCount: number;
    invalidTokens: string[];
    results: ApnsSendResult[];
  }> {
    const results = await Promise.all(
      tokens.map((token) => this.sendPush(token, notification, data, badge)),
    );

    const invalidTokens = results
      .filter((r) => !r.success && this.isInvalidTokenError(r.error, r.statusCode))
      .map((r) => r.token);

    return {
      successCount: results.filter((r) => r.success).length,
      failureCount: results.filter((r) => !r.success).length,
      invalidTokens,
      // Handed out as-is: the caller classifies per-token failures for delivery telemetry
      // and must not re-derive from counters what this method already knows.
      results,
    };
  }

  private isInvalidTokenError(error?: string, statusCode?: number): boolean {
    // Only treat a failure as "this token is dead" when APNS says so explicitly.
    // A bare 400 is not enough: BadTopic, PayloadTooLarge and MissingDeviceToken all
    // return 400 while the token itself is still valid, and deleting on those would
    // silently unsubscribe working devices.
    return statusCode === 410 || error === 'BadDeviceToken' || error === 'Unregistered';
  }

  isConfigured(): boolean {
    return !!(
      this.privateKey &&
      this.configService.get('APNS_KEY_ID') &&
      this.configService.get('APNS_TEAM_ID') &&
      this.configService.get('IOS_BUNDLE_ID')
    );
  }

  async onModuleDestroy() {
    if (this.client && !this.client.closed) {
      this.logger.log('Closing APNS connection');
      this.client.close();
      this.client = null;
    }
  }
}
