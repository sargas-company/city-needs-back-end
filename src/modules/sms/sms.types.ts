export type SmsKind = 'invite-business';

export interface SmsJobPayload {
  kind: SmsKind;
  to: string;
  body: string;
}
