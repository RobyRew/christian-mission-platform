// What a card of a page's people says of somebody, asked about before it is kept (src/components/page-editor/village.ts;
// hardening review H7): the heading over them and every text of the card but the name itself, each refused beside its
// own field. The database is a stand-in that looks for one village; how it compares is read in
// packages/db/test/rules-p1-24-everywhere.integration.test.ts. Every name is invented.
import { describe, expect, test } from 'vitest';

import type { PeopleBlock, Person } from '@platform/content/blocks';
import type { Queryable } from '@platform/content/store';

import { behindName, villageFaults } from '../src/components/page-editor/village.ts';

const VILLAGE = 'Example Hollow';
const ASSET = '5eed0099-0000-4000-8000-0000000000f7';

/** Answers `names_a_village` for the one village, and keeps what it was asked. */
function database(): { client: Queryable; asked: string[] } {
  const asked: string[] = [];
  const client = {
    query: (_text: string, values: unknown[] = []) => {
      const said = values[0] as string[];
      asked.push(...said);
      return Promise.resolve({ rows: [{ named: said.map((text) => text.includes(VILLAGE)) }] });
    },
  };
  return { client: client as unknown as Queryable, asked };
}

const block = (...people: Person[]): PeopleBlock => ({
  key: 'bexampleppl',
  type: 'people',
  people,
});
const ANA: Person = { name: 'Ana Example', role: { en: 'Leads the kitchen' } };

describe('a village beside a person', () => {
  test.each<[string, Partial<Person>]>([
    ['people.1.role.en', { role: { en: `Leads the camp in ${VILLAGE}` } }],
    ['people.1.role.ro', { role: { en: 'Leads a camp', ro: `Conduce tabăra din ${VILLAGE}` } }],
    ['people.1.region.es', { region: { en: 'North', es: VILLAGE } }],
    ['people.1.name', { name: `Ana, ${VILLAGE}` }],
    ['people.1.picture.alt.en', { picture: { asset: ASSET, alt: { en: `Ana in ${VILLAGE}` } } }],
  ])('is a fault of %s', async (field, over) => {
    const { client } = database();
    expect(await villageFaults(client, block(ANA, { ...ANA, ...over }))).toEqual([
      { block: 'bexampleppl', field, code: 'village' },
    ]);
  });

  test('is a fault of the heading over the people, which says it of each of them', async () => {
    const { client } = database();
    const heading = { en: 'The team', es: `El equipo de ${VILLAGE}` };
    expect(await villageFaults(client, { ...block(ANA), heading })).toEqual([
      { block: 'bexampleppl', field: 'heading.es', code: 'village' },
    ]);
  });

  test('is not looked for in the words of a portrait that is decoration, which nobody reads', async () => {
    const { client, asked } = database();
    const picture = { asset: ASSET, alt: { en: VILLAGE }, decorative: true as const };
    expect(await villageFaults(client, block({ ...ANA, picture }))).toEqual([]);
    expect(asked).toEqual(['Leads the kitchen']);
  });

  test('is not what somebody is called', async () => {
    const { client } = database();
    const people = [`${VILLAGE} Pop`, `Ana ${VILLAGE}`].map((name) => ({ ...ANA, name }));
    expect(await villageFaults(client, block(...people))).toEqual([]);
  });
});

describe('what stands behind a name', () => {
  test.each([
    ['Ana', ''],
    ['Ana Example', ''],
    ['Ana M. Example-Pop', ''],
    ['Ștefan Înger', ''],
    ['Ana, Example Hollow', ', Example Hollow'],
    ['Ana Example (Example Hollow)', '(Example Hollow)'],
    ['Ana – Example Hollow', '– Example Hollow'],
    ['Ana/Example Hollow', '/Example Hollow'],
    ['Ana din Example Hollow', 'din Example Hollow'],
    ['ana example hollow', 'example hollow'],
  ])('%s', (name, rest) => {
    expect(behindName(name)).toBe(rest);
  });
});
