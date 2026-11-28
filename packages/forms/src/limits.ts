// The shape and limits of a form definition and of its answers (docs/slices/P1-11.md, decision 9). The
// browser and the server read the same numbers, so a check in one place is the check in the other.

/** Questions in a definition; zero is allowed and means "no extra questions". */
export const MAX_QUESTIONS = 40;

/** A question's label, in characters, per language (one at least). */
export const LABEL_MAX = 200;

/** A hint, in characters, per language. */
export const HINT_MAX = 500;

/** The largest `maxLength` of a short text. */
export const SHORT_TEXT_MAX = 200;

/** The `maxLength` of a short text when none is given. */
export const SHORT_TEXT_DEFAULT = 100;

/** The largest `maxLength` of a long text. */
export const LONG_TEXT_MAX = 4000;

/** The `maxLength` of a long text when none is given. */
export const LONG_TEXT_DEFAULT = 2000;

/** The fewest options of a choice question. */
export const OPTIONS_MIN = 2;

/** The most options of a choice question. */
export const OPTIONS_MAX = 30;

/** An option's label, in characters, per language (one at least). */
export const OPTION_LABEL_MAX = 100;

/** The smallest `scale` of a rating. */
export const RATING_SCALE_MIN = 3;

/** The largest `scale` of a rating. */
export const RATING_SCALE_MAX = 10;

/** The `scale` of a rating when none is given. */
export const RATING_SCALE_DEFAULT = 5;

/** Characters of a number written as text (decision 18). */
export const NUMBER_TEXT_MAX = 30;

/** The largest absolute value of a number answer and of a number question's bounds. */
export const NUMBER_MAGNITUDE_MAX = 1e15;

/**
 * 224 KiB: the UTF-8 bytes of `JSON.stringify(definition)` the engine accepts. It sits below the column's
 * bound because jsonb's text form adds a space after each colon and comma (decision 20).
 */
export const SCHEMA_MAX_BYTES = 229376;

/** 256 KiB: the column's bound on `octet_length(schema::text)`. */
export const SCHEMA_COLUMN_MAX_BYTES = 262144;
