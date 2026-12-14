/**
 * The limits of page content (docs/slices/P1-04.md, decision 6): how long each text may be, how many items
 * a list holds, how many blocks a page holds. A text is counted in code points, in each language. They are
 * rules of the platform, not settings: a block that keeps to them stays inside its layout
 * (docs/plan/05-design.md §5).
 *
 * The design pass of the home page may change a limit that 05 §5 does not name; a stored block that a
 * changed limit refuses is left out of its page, not shown broken.
 */

/** The most blocks of a page. */
export const MAX_BLOCKS = 30;

// Named by docs/plan/05-design.md §5.
export const HEADLINE_MAX = 40;
export const SENTENCE_MAX = 120;
export const BUTTON_LABEL_MAX = 18;
export const SCENE_WORDS_MAX = 24;
export const FACT_VALUE_MAX = 28;
export const STEP_LABEL_MAX = 22;
export const QUESTION_MAX = 90;

// This slice's own.
export const FACT_LABEL_MAX = 24;
/** The note under a fact's value, set at the small size under it (design pass of concept C, D-44). */
export const FACT_NOTE_MAX = 60;
/** The second line of a story scene, set at the heading size under the scene's words (concept C, D-44). */
export const SCENE_LINE_MAX = 40;
/**
 * The most code points a scene's words hold at the scene's own size; longer words are set one size down
 * (docs/slices/P1-06.md, decision 13 and ruling 5). The home page's type steps and the scene of a content
 * page both read it.
 */
export const SCENE_WORDS_STEP = 19;

/**
 * Whether a story sets its scenes' words one size down: when the words of any scene are longer than
 * `SCENE_WORDS_STEP` code points. The whole story steps, so its scenes keep one size (hardening of D-44: a
 * content page's story changed size from one scene to the next).
 */
export function storyStepped(words: readonly string[]): boolean {
  return words.some((each) => Array.from(each).length > SCENE_WORDS_STEP);
}
export const STEP_TEXT_MAX = 160;
export const NUMBER_LABEL_MAX = 24;
/** The largest figure of a `numbers` block. */
export const NUMBER_VALUE_MAX = 1_000_000_000;
export const ANSWER_MAX = 800;
/** A section's heading, and the line of a call to action. */
export const HEADING_MAX = 40;
export const ALT_MAX = 160;
export const NAME_MAX = 60;
export const ROLE_MAX = 60;
export const REGION_MAX = 40;
/** The source of a rich text, in one language. */
export const RICH_TEXT_MAX = 20_000;
/** The address of a link. */
export const HREF_MAX = 2_000;

export interface Count {
  min: number;
  max: number;
}

/** How many items each list holds when its block is published. */
export const FACTS_COUNT: Count = { min: 2, max: 6 };
export const SCENES_COUNT: Count = { min: 3, max: 4 };
export const NUMBERS_COUNT: Count = { min: 3, max: 4 };
export const STEPS_COUNT: Count = { min: 3, max: 6 };
export const QUESTIONS_COUNT: Count = { min: 1, max: 10 };
export const PEOPLE_COUNT: Count = { min: 1, max: 30 };
/**
 * The cards of a `rule_cards` block and the items of each card (docs/slices/P1-07.md, decision 9). A card's
 * title is held to `HEADING_MAX` and an item's text to `SENTENCE_MAX`.
 */
export const RULE_CARDS_COUNT: Count = { min: 1, max: 8 };
export const RULE_ITEMS_COUNT: Count = { min: 1, max: 15 };

/** The most bytes of the JSON of a page's blocks that the library takes. */
export const BLOCKS_MAX_BYTES = 229_376;
/** The most bytes the column holds: above the library's limit, so that the library's refusal comes first. */
export const BLOCKS_COLUMN_MAX_BYTES = 262_144;
