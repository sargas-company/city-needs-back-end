import * as fs from 'fs';
import * as http2 from 'http2';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';

interface ApnsSendResult {
  success: boolean;
  token: string;
  error?: string;
  statusCode?: number;
}

@Injectable()
export class ApnsService {
  private readonly logger = new Logger(ApnsService.name);
  private privateKey: string | null = null;
  private cachedToken: { token: string; expiresAt: number } | null = null;

  constructor(private readonly configService: ConfigService) {
    const keyPath = this.configService.get<string>('APNS_KEY_PATH');
    if (keyPath && fs.existsSync(keyPath)) {
      this.privateKey = fs.readFileSync(keyPath, 'utf8');
      this.logger.log('APNS private key loaded successfully');
    } else {
      this.logger.warn('APNS private key not found - iOS push notifications will be disabled');
    }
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
  ): Promise<ApnsSendResult> {
    const bundleId = this.configService.get<string>('IOS_BUNDLE_ID');
    const isSandbox = this.configService.get<string>('APNS_SANDBOX') === 'true';
    const host = isSandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';

    const payload = {
      aps: {
        alert: { title: notification.title, body: notification.body },
        sound: 'default',
      },
      ...data,
    };

    return new Promise((resolve) => {
      const client = http2.connect(`https://${host}`);

      client.on('error', (err) => {
        this.logger.error(`APNS connection error: ${err.message}`);
        resolve({ success: false, token: deviceToken, error: err.message });
      });

      const req = client.request({
        ':method': 'POST',
        ':path': `/3/device/${deviceToken}`,
        authorization: `bearer ${this.getJwtToken()}`,
        'apns-topic': bundleId,
        'apns-push-type': 'alert',
        'content-type': 'application/json',
      });

      let responseData = '';
      let statusCode: number;

      req.on('response', (headers) => {
        statusCode = headers[':status'] as number;
      });

      req.on('data', (chunk) => {
        responseData += chunk;
      });

      req.on('end', () => {
        client.close();

        if (statusCode === 200) {
          resolve({ success: true, token: deviceToken });
        } else {
          let error = 'Unknown error';
          try {
            const parsed = responseData ? JSON.parse(responseData) : {};
            error = parsed.reason || error;
          } catch {
            // Ignore JSON parse errors
          }
          resolve({
            success: false,
            token: deviceToken,
            error,
            statusCode,
          });
        }
      });

      req.on('error', (err) => {
        client.close();
        this.logger.error(`APNS request error: ${err.message}`);
        resolve({ success: false, token: deviceToken, error: err.message });
      });

      req.write(JSON.stringify(payload));
      req.end();
    });
  }

  async sendMulticast(
    tokens: string[],
    notification: { title: string; body: string },
    data?: Record<string, string>,
  ): Promise<{ successCount: number; failureCount: number; invalidTokens: string[] }> {
    const results = await Promise.all(
      tokens.map((token) => this.sendPush(token, notification, data)),
    );

    const invalidTokens = results
      .filter((r) => !r.success && this.isInvalidTokenError(r.error, r.statusCode))
      .map((r) => r.token);

    return {
      successCount: results.filter((r) => r.success).length,
      failureCount: results.filter((r) => !r.success).length,
      invalidTokens,
    };
  }

  private isInvalidTokenError(error?: string, statusCode?: number): boolean {
    // 400 BadDeviceToken, 410 Unregistered
    return (
      statusCode === 400 ||
      statusCode === 410 ||
      error === 'BadDeviceToken' ||
      error === 'Unregistered'
    );
  }

  isConfigured(): boolean {
    return !!(
      this.privateKey &&
      this.configService.get('APNS_KEY_ID') &&
      this.configService.get('APNS_TEAM_ID') &&
      this.configService.get('IOS_BUNDLE_ID')
    );
  }
}
