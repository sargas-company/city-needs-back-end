export interface SmsMessage {
  to: string;
  body: string;
}

export interface SmsProvider {
  send(msg: SmsMessage): Promise<void>;
}

export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
