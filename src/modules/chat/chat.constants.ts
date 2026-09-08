export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

// Upper bound on the ids carried by one messages_read event. The event also
// carries lastReadAt, which covers any message beyond the cap.
export const READ_RECEIPT_ID_LIMIT = 500;
