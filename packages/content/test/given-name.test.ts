// The name "Write to Dan" calls a person by: the first word that is no title. Every name is invented.
import { describe, expect, it } from 'vitest';

import { givenName } from '../src/components/given-name.ts';

describe('givenName', () => {
  it.each([
    ['Dan Quill', 'Dan'],
    ['Dr. Dan Quill', 'Dan'],
    ['Pr.  Dr.  Ana-Maria Quill', 'Ana-Maria'],
    ['  Mara', 'Mara'],
    ['Dr.', 'Dr.'],
    ['', ''],
  ])('calls "%s" "%s"', (name, given) => {
    expect(givenName(name)).toBe(given);
  });
});
