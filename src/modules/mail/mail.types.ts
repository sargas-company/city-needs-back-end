export type MailKind =
  | 'verification'
  | 'password-reset'
  | 'password-changed'
  | 'admin-new-need'
  | 'admin-need-no-match';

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

// The no-match alert carries what an admin needs to act on the need without opening anything:
// what was asked for, who asked, where, and why the search came back empty. Optional rows are
// `undefined` rather than a placeholder — the template drops them instead of printing a dash.
export interface AdminNoMatchMailData {
  id: string;
  description: string;
  category: string;
  price?: string;
  urgency?: string;
  createdAt: string;
  user: string;
  contacts: string;
  coordinates: string;
  mapLink: string;
  radius: string;
  reason: string;
}

// Discriminated on `kind`: only the notification mail may go out without a link.
export type MailJobPayload =
  | { kind: 'verification'; to: string; link: string }
  | { kind: 'password-reset'; to: string; link: string }
  | { kind: 'password-changed'; to: string; changedAt: string; link?: string }
  | { kind: 'admin-new-need'; to: string; need: AdminNeedMailData; link?: string }
  | { kind: 'admin-need-no-match'; to: string; need: AdminNoMatchMailData; link?: string };
