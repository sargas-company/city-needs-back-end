import { Logger } from '@nestjs/common';
import axios, { AxiosError } from 'axios';

export interface ArcGisFeature {
  attributes: Record<string, any>;
}

interface ArcGisResponse {
  features: ArcGisFeature[];
  exceededTransferLimit?: boolean;
}

const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 500;

export abstract class BaseArcGisClient {
  protected abstract readonly logger: Logger;

  protected async fetchAll(
    baseUrl: string,
    outFields: string,
    label: string,
    pageSize: number,
  ): Promise<ArcGisFeature[]> {
    const allFeatures: ArcGisFeature[] = [];
    let offset = 0;

    while (true) {
      const { features, exceededTransferLimit } = await this.fetchPageWithRetry(
        baseUrl,
        outFields,
        offset,
        pageSize,
      );

      if (features.length === 0) {
        break;
      }

      allFeatures.push(...features);
      // Advance by the actual number of records returned, not the requested pageSize.
      // ArcGIS server caps responses at its own maxRecordCount (often 1000) even when
      // a larger resultRecordCount is requested, and sets exceededTransferLimit=true.
      // Stepping by pageSize in that case skips the overflow records silently.
      offset += features.length;

      this.logger.debug(
        `Fetched ${features.length} ${label} at offset ${offset - features.length} (total: ${allFeatures.length})${exceededTransferLimit ? ' [exceededTransferLimit]' : ''}`,
      );

      if (!exceededTransferLimit && features.length < pageSize) {
        break;
      }
    }

    this.logger.log(`ArcGIS fetch complete: ${allFeatures.length} total ${label}`);
    return allFeatures;
  }

  private async fetchPageWithRetry(
    baseUrl: string,
    outFields: string,
    offset: number,
    pageSize: number,
  ): Promise<{ features: ArcGisFeature[]; exceededTransferLimit: boolean }> {
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        return await this.fetchPage(baseUrl, outFields, offset, pageSize);
      } catch (error) {
        lastError = error as Error;

        if (!this.isRetryable(error) || attempt === MAX_RETRIES) {
          break;
        }

        const delay = BASE_BACKOFF_MS * Math.pow(2, attempt - 1);
        this.logger.warn(
          `ArcGIS request failed (attempt ${attempt}/${MAX_RETRIES}, offset=${offset}): ${lastError.message}. Retrying in ${delay}ms...`,
        );
        await this.sleep(delay);
      }
    }

    throw lastError!;
  }

  private isRetryable(error: unknown): boolean {
    if (error instanceof AxiosError) {
      if (
        error.code === 'ECONNABORTED' ||
        error.code === 'ETIMEDOUT' ||
        error.code === 'ENOTFOUND' ||
        error.code === 'ECONNRESET'
      ) {
        return true;
      }
      const status = error.response?.status;
      if (status && status >= 500) {
        return true;
      }
    }
    return false;
  }

  private async fetchPage(
    baseUrl: string,
    outFields: string,
    offset: number,
    pageSize: number,
  ): Promise<{ features: ArcGisFeature[]; exceededTransferLimit: boolean }> {
    const url = `${baseUrl}/query`;

    const response = await axios.get<ArcGisResponse>(url, {
      params: {
        where: '1=1',
        outFields,
        f: 'json',
        resultOffset: offset,
        resultRecordCount: pageSize,
      },
      timeout: 30_000,
    });

    return {
      features: response.data?.features ?? [],
      exceededTransferLimit: response.data?.exceededTransferLimit ?? false,
    };
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
