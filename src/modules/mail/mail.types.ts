export type MailKind = 'verification' | 'password-reset';

export interface MailJobPayload {
  kind: MailKind;
  to: string;
  link: string;
}
