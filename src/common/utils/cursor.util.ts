import { BadRequestException } from '@nestjs/common';

export interface PaginationCursor {
  id: string;
  createdAt: string; // ISO-8601
}

export function encodeCursor(id: string, createdAt: Date): string {
  return Buffer.from(JSON.stringify({ id, createdAt: createdAt.toISOString() })).toString('base64');
}

export function decodeCursor(encoded: string): PaginationCursor {
  try {
    const raw = Buffer.from(encoded, 'base64').toString('utf-8');
    const parsed = JSON.parse(raw) as unknown;

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as PaginationCursor).id !== 'string' ||
      typeof (parsed as PaginationCursor).createdAt !== 'string'
    ) {
      throw new Error('invalid shape');
    }

    const date = new Date((parsed as PaginationCursor).createdAt);
    if (isNaN(date.getTime())) {
      throw new Error('invalid date');
    }

    return parsed as PaginationCursor;
  } catch {
    throw new BadRequestException('Invalid pagination cursor');
  }
}
