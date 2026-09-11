// Business profile price is capped by length: at most 9 digits.
export const MAX_BUSINESS_PRICE = 999_999_999;

// Above this radius a business is offering to travel far enough that the value
// is more likely a typo than an intent; setting it requires opting in via
// `acceptsLongDistance`.
export const LONG_DISTANCE_THRESHOLD_KM = 100;

// Sanity bound on user input, not a business rule: the customer explicitly
// asked for no hard cap on how far a business may travel.
export const MAX_SERVICE_RADIUS_KM = 5000;
