export type MailKind = 'verification' | 'password-reset' | 'password-changed';

// Discriminated on `kind`: only the notification mail may go out without a link.
export type MailJobPayload =
  | { kind: 'verification'; to: string; link: string }
  | { kind: 'password-reset'; to: string; link: string }
  | { kind: 'password-changed'; to: string; changedAt: string; link?: string };
