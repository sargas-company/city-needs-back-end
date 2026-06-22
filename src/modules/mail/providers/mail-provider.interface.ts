export interface MailMessage {
  to: string;
  subject: string;
  html: string;
}

export interface MailProvider {
  send(msg: MailMessage): Promise<void>;
}

export const MAIL_PROVIDER = Symbol('MAIL_PROVIDER');
