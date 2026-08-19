export type MailKind = 'verification' | 'password-reset' | 'password-changed' | 'admin-new-need';

// The eight fields of the admin alert, resolved and formatted before the job is queued:
// the processor only renders, so a schema change never leaves a stale payload unreadable.
export interface AdminNeedMailData {
  id: string;
  title: string;
  category: string;
  city: string;
  createdAt: string;
  user: string;
  matchedBusinesses: string;
  status: string;
}

// Discriminated on `kind`: only the notification mail may go out without a link.
export type MailJobPayload =
  | { kind: 'verification'; to: string; link: string }
  | { kind: 'password-reset'; to: string; link: string }
  | { kind: 'password-changed'; to: string; changedAt: string; link?: string }
  | { kind: 'admin-new-need'; to: string; need: AdminNeedMailData; link?: string };
