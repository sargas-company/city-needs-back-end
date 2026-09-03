import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

// Third-party sites sit on the user-facing path of `/businesses/place-details`, so this is
// deliberately much tighter than GOOGLE_TIMEOUT_MS (8s): a slow site must not hold up the card.
const URL_CHECK_TIMEOUT_MS = 2_500;

// Statuses that usually mean "this server refuses HEAD", not "this page is gone".
// 403 is here too: some hosts allow GET but block HEAD outright.
const RETRY_WITH_GET_STATUSES = new Set([403, 405, 501]);

// Node/axios error codes that prove the host itself is gone or misconfigured.
const DEAD_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
]);

export type UrlVerdict = 'ok' | 'dead' | 'unknown';

/**
 * Classifies whether a URL is worth showing to a user.
 *
 * The policy is deliberately lenient: a link is only reported `dead` on evidence that the
 * page or the host is genuinely gone. Anything ambiguous — timeouts, 403/5xx from bot
 * protection (Cloudflare & co. block by IP reputation and TLS fingerprint, so retrying with
 * GET does not help) — comes back as `unknown` and the caller keeps the link. Hiding a live
 * business website is worse than occasionally showing a broken one, which is the status quo.
 */
@Injectable()
export class UrlReachabilityService {
  private readonly logger = new Logger(UrlReachabilityService.name);

  async check(url: string): Promise<UrlVerdict> {
    if (!this.isSupportedUrl(url)) {
      this.logger.debug(`url dead url=${url} reason=unsupported-url`);
      return 'dead';
    }

    try {
      // `validateStatus` is required: without it 4xx/5xx would throw and become
      // indistinguishable from network failures in the catch below.
      const head = await axios.head(url, {
        timeout: URL_CHECK_TIMEOUT_MS,
        maxRedirects: 5,
        validateStatus: () => true,
      });

      if (!RETRY_WITH_GET_STATUSES.has(head.status)) {
        return this.report(url, classifyStatus(head.status), `status=${head.status}`);
      }

      // The server may simply not implement HEAD — ask for a single byte over GET and let
      // that answer override the HEAD verdict.
      const get = await axios.get(url, {
        timeout: URL_CHECK_TIMEOUT_MS,
        maxRedirects: 5,
        validateStatus: () => true,
        headers: { Range: 'bytes=0-0' },
      });

      return this.report(url, classifyStatus(get.status), `get-status=${get.status}`);
    } catch (e) {
      const code = errorCode(e);
      return this.report(url, classifyErrorCode(code), `code=${code}`);
    }
  }

  private isSupportedUrl(url: string): boolean {
    try {
      const { protocol } = new URL(url);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }

  // `dead` and `unknown` are logged separately so the split between them is visible in logs
  // and the policy can be tightened later on real numbers.
  private report(url: string, verdict: UrlVerdict, reason: string): UrlVerdict {
    if (verdict !== 'ok') {
      this.logger.debug(`url ${verdict} url=${url} reason=${reason}`);
    }
    return verdict;
  }
}

function classifyStatus(status: number): UrlVerdict {
  if (status < 400) return 'ok';
  if (status === 404 || status === 410) return 'dead';
  return 'unknown';
}

function classifyErrorCode(code: string): UrlVerdict {
  return DEAD_ERROR_CODES.has(code) ? 'dead' : 'unknown';
}

function errorCode(e: unknown): string {
  if (axios.isAxiosError(e)) {
    // TLS failures surface the OpenSSL reason on the wrapped cause rather than on the
    // axios error itself.
    const cause = e.cause as { code?: string } | undefined;
    return e.code ?? cause?.code ?? 'UNKNOWN';
  }
  if (e instanceof Error && 'code' in e && typeof e.code === 'string') return e.code;
  return 'UNKNOWN';
}
