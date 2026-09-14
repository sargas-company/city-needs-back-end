// Business profile price is capped by length: at most 9 digits.
export const MAX_BUSINESS_PRICE = 999_999_999;

// Needs, offers and business services store price in cents in an INT column
// (max 2 147 483 647), so their cap is set in cents: at most 9 digits,
// i.e. $9 999 999.99.
export const MAX_PRICE_CENTS = 999_999_999;

// Above this radius a business is offering to travel far enough that the value
// is more likely a typo than an intent; setting it requires opting in via
// `acceptsLongDistance`.
export const LONG_DISTANCE_THRESHOLD_KM = 100;

// Sanity bound on user input, not a business rule: the customer explicitly
// asked for no hard cap on how far a business may travel.
export const MAX_SERVICE_RADIUS_KM = 5000;
