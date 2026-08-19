import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JobsOptions, Queue } from 'bullmq';
import { PrismaService } from 'src/prisma/prisma.service';

import { AdminNeedMailData, MailJobPayload } from './mail.types';

const NEED_TITLE_MAX_LENGTH = 60;

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    @InjectQueue('mail') private readonly mailQueue: Queue<MailJobPayload>,
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async sendVerificationEmail(to: string, link: string): Promise<void> {
    await this.enqueue({ kind: 'verification', to, link });
  }

  async sendPasswordResetEmail(to: string, link: string): Promise<void> {
    await this.enqueue({ kind: 'password-reset', to, link });
  }

  // `link` is the "this wasn't me" reset link; the mail is still worth sending without it.
  async sendPasswordChangedEmail(to: string, link?: string): Promise<void> {
    await this.enqueue({ kind: 'password-changed', to, changedAt: new Date().toUTCString(), link });
  }

  /**
   * Alerts the admins about a freshly created Need.
   *
   * Called after the matching pass has stored `matchedBusinessCount`, so the mail reports the
   * real number — including `0`. Every failure mode here is a warning, never a throw: the caller
   * is the push-dispatch job, and a missing admin mail must not retry the whole notification fan-out.
   */
  async sendAdminNewNeedAlert(needId: string): Promise<void> {
    const recipients = this.resolveAdminAlertRecipients();

    if (recipients.length === 0) {
      this.logger.warn(`ADMIN_ALERT_EMAILS is not configured, skipping alert for need ${needId}`);
      return;
    }

    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: {
        id: true,
        description: true,
        status: true,
        createdAt: true,
        matchedBusinessCount: true,
        category: { select: { title: true } },
        user: {
          select: {
            username: true,
            email: true,
            phone: true,
            address: { select: { city: true } },
          },
        },
      },
    });

    if (!need) {
      this.logger.warn(`Need ${needId} not found, admin alert skipped`);
      return;
    }

    const data: AdminNeedMailData = {
      id: need.id,
      title: truncate(need.description, NEED_TITLE_MAX_LENGTH),
      category: need.category.title,
      city: need.user.address?.city ?? '—',
      createdAt: formatMailDate(need.createdAt),
      user: formatUser(need.user),
      matchedBusinesses: need.matchedBusinessCount?.toString() ?? '—',
      status: need.status,
    };

    const link = this.buildAdminNeedLink(need.id);

    // One job per recipient, not one job carrying every address: `MailProvider.send` takes a
    // single `to`, and a job is the unit of retry. Batched into one job, an address SendGrid
    // rejects would drag the whole batch through three attempts and re-deliver the alert to
    // everyone who already received it.
    for (const to of recipients) {
      await this.enqueue(
        { kind: 'admin-new-need', to, need: data, link },
        // The job id is what makes a repeat delivery impossible, and it has to be unique per
        // job: BullMQ silently ignores an `add` whose id already exists, so a shared
        // `admin-new-need-<needId>` would mail the first admin and drop the rest. Keying it by
        // (need, address) makes one id mean exactly one intended email.
        //
        // That guard only holds while the job record is still in Redis — a removed job is no
        // longer a duplicate. The queue default `removeOnComplete: true` deletes it the moment
        // it succeeds, which would leave nothing to collide with, so completed alerts are kept
        // for a day (`age` is in seconds). Within that window a manual retry of the dispatch
        // job in Bull Board re-runs this method and the duplicate is refused; afterwards the
        // record expires and Redis does not grow without bound.
        { jobId: `admin-new-need-${need.id}-${to}`, removeOnComplete: { age: 86_400 } },
      );
    }
  }

  private resolveAdminAlertRecipients(): string[] {
    return (this.configService.get<string>('ADMIN_ALERT_EMAILS') ?? '')
      .split(',')
      .map((email) => email.trim())
      .filter(Boolean);
  }

  // Deep-links into the Needs list with this need's card already open.
  private buildAdminNeedLink(needId: string): string | undefined {
    const baseUrl = this.configService.get<string>('ADMIN_PANEL_URL')?.trim().replace(/\/+$/, '');

    if (!baseUrl) {
      this.logger.warn('ADMIN_PANEL_URL is not configured, sending admin alert without a link');
      return undefined;
    }

    return `${baseUrl}/needs?needId=${needId}`;
  }

  private async enqueue(payload: MailJobPayload, options?: JobsOptions): Promise<void> {
    await this.mailQueue.add(payload.kind, payload, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: true,
      removeOnFail: 1000,
      ...options,
    });
  }
}

const truncate = (value: string, max: number): string => {
  const singleLine = value.replace(/\s+/g, ' ').trim();

  return singleLine.length > max ? `${singleLine.slice(0, max).trimEnd()}…` : singleLine;
};

// `MMM D, YYYY, HH:mm` in UTC — admins read these from different timezones, so the zone is explicit.
const formatMailDate = (date: Date): string => {
  const formatted = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date);

  return `${formatted} UTC`;
};

const formatUser = (user: {
  username: string | null;
  email: string | null;
  phone: string | null;
}) => {
  const name = user.username?.trim() || 'Unnamed user';
  const contact = user.email ?? user.phone;

  return contact ? `${name} (${contact})` : name;
};
