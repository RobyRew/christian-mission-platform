/**
 * The code printed on a receipt (docs/slices/P3-02.md; docs/plan/07-finance.md §2). The phone decodes the
 * picture into text, or the person pastes the link; this module reads that text. One form is known, from a
 * single example: `mev.sfs.md/receipt-verifier/<register>/<total>/<receipt>/<day>`, a reading 07 marks as an
 * inference until real receipts settle it (I-04). A recognised link fills total, currency (MDL), day, receipt
 * number and register number; anything else is unrecognised and fills nothing (rule 3). Nothing here asks the
 * tax authority's site (P-12): the link is only offered for the person to open in their own browser (rule 4).
 */

/** What a recognised code fills (07 §2 rule 2). */
export interface CodeFields {
  /** The official receipt's page, written again from the parts read. */
  link: string;
  register: string;
  receipt: string;
  /** The total in minor units, above zero. */
  amountMinor: number;
  currency: 'MDL';
  /** `YYYY-MM-DD`. */
  spentOn: string;
}

/** The longest code text kept, in characters, as the column allows. */
export const CODE_TEXT_MOST = 2000;

const HOST = 'mev.sfs.md';
const LINK =
  /^(?:https?:\/\/)?(?:www\.)?mev\.sfs\.md\/receipt-verifier\/([A-Za-z0-9]{1,40})\/([0-9]{1,9}(?:[.,][0-9]{1,2})?)\/([A-Za-z0-9]{1,40})\/([0-9]{2}\.[0-9]{2}\.[0-9]{4}|[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{8})\/?(?:[?#].*)?$/i;

/** A day that exists, `YYYY-MM-DD`, or nothing. */
function realDay(year: string, month: string, day: string): string | undefined {
  const text = `${year}-${month}-${day}`;
  const moment = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(moment.getTime()) || moment.toISOString().slice(0, 10) !== text
    ? undefined
    : text;
}

/**
 * The day of a link, in the three forms of docs/slices/P3-02.md choice 3 and no other: `DD.MM.YYYY`,
 * `YYYY-MM-DD`, or eight digits read as `DDMMYYYY` and, when that is no day, as `YYYYMMDD`. `DD-MM-YYYY` and
 * a day with mixed separators (`DD.MM-YYYY`) are unrecognised: they used to be taken too, and filled the form
 * from a form the slice does not name (hardening review H5, P3-02.1).
 */
function dayOf(part: string): string | undefined {
  const dotted = /^([0-9]{2})\.([0-9]{2})\.([0-9]{4})$/.exec(part);
  if (dotted !== null) return realDay(dotted[3] ?? '', dotted[2] ?? '', dotted[1] ?? '');
  const iso = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(part);
  if (iso !== null) return realDay(iso[1] ?? '', iso[2] ?? '', iso[3] ?? '');
  if (/^[0-9]{8}$/.test(part)) {
    return (
      realDay(part.slice(4, 8), part.slice(2, 4), part.slice(0, 2)) ??
      realDay(part.slice(0, 4), part.slice(4, 6), part.slice(6, 8))
    );
  }
  return undefined;
}

/** A total such as `125.5` or `125,50` in minor units; nothing for zero. */
function minorOf(part: string): number | undefined {
  const [units = '', cents = ''] = part.replace(',', '.').split('.');
  const minor = Number(units) * 100 + Number(cents.padEnd(2, '0'));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : undefined;
}

/** What `text` fills when it is the known link of a receipt; `null` for anything else. */
export function parseReceiptCode(text: string): CodeFields | null {
  const match = LINK.exec(text.trim());
  if (match === null) return null;
  const [, register = '', total = '', receipt = '', dayPart = ''] = match;
  const amountMinor = minorOf(total);
  const spentOn = dayOf(dayPart);
  if (amountMinor === undefined || spentOn === undefined) return null;
  return {
    link: `https://${HOST}/receipt-verifier/${register}/${total}/${receipt}/${dayPart}`,
    register,
    receipt,
    amountMinor,
    currency: 'MDL',
    spentOn,
  };
}

/**
 * The fields of a code as the database kept them (`code_fields`), or nothing when they are not of that form:
 * a link of the known host is the least a kept value has.
 */
export function codeFieldsOf(value: unknown): CodeFields | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const { link, register, receipt, amountMinor, spentOn } = row;
  if (typeof link !== 'string' || !link.startsWith(`https://${HOST}/`)) return null;
  if (
    typeof register !== 'string' ||
    typeof receipt !== 'string' ||
    typeof amountMinor !== 'number' ||
    typeof spentOn !== 'string'
  ) {
    return null;
  }
  return { link, register, receipt, amountMinor, currency: 'MDL', spentOn };
}
