// P2-15, the links between the parts, on the public site: what the fed blocks of a page draw
// (packages/content/src/feeds.ts, the teaser, apps/web/src/feeds.ts) and how the home page orders them
// (packages/home/src/compose.ts). Every name and address is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import type { Block, FedBlock } from '@platform/content/blocks';
import Teaser from '@platform/content/components/Teaser.astro';
import {
  type BlockFeeds,
  drawnItems,
  type FeedLine,
  type FeedVoice,
} from '@platform/content/feeds';
import { composeHome, type HomeSection, type HomeState } from '@platform/home/compose';
import type { PublicResource } from '@platform/resources/listing';
import type { PublicEvent } from '@platform/season/events/public';
import type { PublicSeason } from '@platform/season/public';

import { blockFeeds, eventLines, type FeedReaders, resourceLines } from '../src/feeds.ts';

// ---------------------------------------------------------------------------------------------------------
// drawnItems

describe('drawnItems', () => {
  const upTo = (count: number) => Array.from({ length: count }, (_unused, index) => index);

  test.each([
    ['testimonials', 2, 0],
    ['testimonials', 3, 3],
    ['testimonials', 9, 6],
    ['gallery', 5, 0],
    ['gallery', 6, 6],
    ['gallery', 9, 6],
    ['resources_teaser', 0, 0],
    ['resources_teaser', 1, 1],
    ['resources_teaser', 7, 3],
    ['events_teaser', 0, 0],
    ['events_teaser', 1, 1],
    ['events_teaser', 7, 3],
  ] as const)('%s given %i items draws %i', (type, given, drawn) => {
    expect(drawnItems(type, upTo(given))).toHaveLength(drawn);
  });

  test('draws nothing when the type has no items at all', () => {
    expect(drawnItems('resources_teaser', undefined)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The lines of the site's teasers

function resource(id: string, title: string, seasons: string[]): PublicResource {
  return {
    id,
    kind: 'lesson',
    title: { en: title },
    description: null,
    position: 0,
    seasons: seasons.map((slug) => ({ slug, name: { en: slug }, startsOn: null, archived: false })),
    items: [],
  };
}

function season(slug: string): PublicSeason {
  return { id: `season-${slug}`, slug, name: { en: slug } } as unknown as PublicSeason;
}

function event(id: string, title: string, cancelled: boolean): PublicEvent {
  return {
    id,
    title: { en: title },
    place: 'Example Hall',
    startsAt: new Date('2027-03-01T10:00:00Z'),
    endsAt: new Date('2027-03-01T12:00:00Z'),
    timeZone: 'Europe/Madrid',
    cancelled,
  } as unknown as PublicEvent;
}

describe('resourceLines', () => {
  const all = [
    resource('r1', 'Untagged one', []),
    resource('r2', 'Tagged for the featured season', ['summer-example']),
    resource('r3', 'Tagged for another', ['winter-example']),
  ];

  test('prefers the resources tagged with the featured season and links to the card anchor', () => {
    const lines = resourceLines(all, season('summer-example'), 'en');
    expect(lines.map((line) => line.title)).toEqual(['Tagged for the featured season']);
    // Among every season and every kind, where the row is whatever Get ready shows first (P1-22, 3.14).
    expect(lines[0]?.href).toBe('/rules?season=all&kind=all#resource-r2');
  });

  test('takes every resource when none is tagged with the featured season, or when there is none', () => {
    expect(resourceLines(all, season('autumn-example'), 'en')).toHaveLength(3);
    expect(resourceLines(all, null, 'en')).toHaveLength(3);
  });
});

describe('eventLines', () => {
  test('skips a cancelled event', () => {
    const lines = eventLines(
      [event('e1', 'Called off', true), event('e2', 'Meeting', false)],
      'en',
    );
    expect(lines.map((line) => line.title)).toEqual(['Meeting']);
    // Its row among the dates of Get ready.
    expect(lines[0]?.href).toBe('/rules#event-e2');
  });
});

describe('blockFeeds', () => {
  const blocks = [
    { key: 'b0000000001', type: 'events_teaser', heading: { en: 'Next' } },
  ] as Block[];

  function readers(over: Partial<FeedReaders>): { readers: FeedReaders; asked: string[] } {
    const asked: string[] = [];
    const tracked: FeedReaders = {
      resources: () => {
        asked.push('resources');
        return Promise.resolve([]);
      },
      events: () => {
        asked.push('events');
        return Promise.resolve([event('e2', 'Meeting', false)]);
      },
      testimonials: () => {
        asked.push('testimonials');
        return Promise.resolve([]);
      },
      gallery: () => {
        asked.push('gallery');
        return Promise.resolve([]);
      },
      ...over,
    };
    return { readers: tracked, asked };
  }

  const context = { season: null, locale: 'en', now: new Date('2027-02-01T00:00:00Z') } as const;

  test('reads only the types the page holds, and gives their items', async () => {
    const { readers: given, asked } = readers({});
    const feeds = await blockFeeds(blocks, context, given);
    expect(asked).toEqual(['events']);
    expect(Object.keys(feeds)).toEqual(['events_teaser']);
    expect(feeds.events_teaser?.map((line) => line.title)).toEqual(['Meeting']);
  });

  test('turns a failing reader into no items for its type', async () => {
    const { readers: given } = readers({ events: () => Promise.reject(new Error('down')) });
    const feeds = await blockFeeds(blocks, context, given);
    expect(feeds.events_teaser).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The teaser

function fed(type: FedBlock['type']): FedBlock {
  return { key: 'b0000000002', type, heading: { en: 'Heading Example' } };
}

async function drawn(block: FedBlock, feeds: BlockFeeds | undefined): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Teaser, {
    props: { block, locale: 'en', feeds, src: (name: string) => `/files/${name}` },
  });
}

describe('Teaser', () => {
  const line: FeedLine = { title: 'A line Example', href: '/calendar' };
  const voice = (name: string): FeedVoice => ({ name, quote: `Words of ${name}`, photo: null });

  test('draws the preview box when feeds is absent, with the heading', async () => {
    const html = await drawn(fed('events_teaser'), undefined);
    expect(html).toContain('Heading Example');
    expect(html).toContain('rounded-card border border-hair');
  });

  test('draws nothing when its items are under the threshold, and the block when they reach it', async () => {
    expect((await drawn(fed('events_teaser'), { events_teaser: [] })).trim()).toBe('');
    expect(await drawn(fed('events_teaser'), { events_teaser: [line] })).toContain(
      'A line Example',
    );
    const two = { testimonials: [voice('Ana Example'), voice('Ben Example')] };
    expect((await drawn(fed('testimonials'), two)).trim()).toBe('');
    const three = { testimonials: [...two.testimonials, voice('Cai Example')] };
    expect(await drawn(fed('testimonials'), three)).toContain('Cai Example');
  });
});

// ---------------------------------------------------------------------------------------------------------
// composeHome

describe('composeHome', () => {
  let counter = 0;
  function block(type: string): Block {
    counter += 1;
    return { key: `b${String(counter).padStart(10, '0')}`, type } as unknown as Block;
  }

  function names(state: HomeState, blocks: Block[]): string[] {
    const sections: HomeSection[] = composeHome({
      blocks,
      state,
      hasApply: true,
      hasDonate: true,
      hasDates: true,
    });
    return sections.map((section) =>
      section.kind === 'block' ? section.block.type : section.kind,
    );
  }

  test('in_mission moves the pictures to just after the hero, before the donate band', () => {
    const blocks = [block('hero'), block('story'), block('donate'), block('gallery')];
    const inMission = names('in_mission', blocks);
    expect(inMission.indexOf('pictures')).toBe(1);
    expect(inMission.indexOf('pictures')).toBeLessThan(inMission.indexOf('donate'));
    // The control: in another state the pictures come after the day and the band.
    const announced = names('announced', blocks);
    expect(announced.indexOf('pictures')).toBeGreaterThan(announced.indexOf('day'));
    expect(announced.indexOf('pictures')).toBeGreaterThan(announced.indexOf('donate'));
  });

  // docs/slices/P1-22.md, 3.14: the resources and the coming events are parts of Get ready.
  test('keeps the testimonials in every state and draws the teasers of Get ready in none', () => {
    const blocks = [
      block('hero'),
      block('testimonials'),
      block('resources_teaser'),
      block('events_teaser'),
    ];
    const states: HomeState[] = ['none', 'announced', 'registration_open', 'in_mission', 'thanks'];
    for (const state of states) {
      expect(names(state, blocks), state).toContain('voices');
      const teasers = names(state, blocks).filter((name) => name.endsWith('_teaser'));
      expect(teasers, state).toEqual([]);
    }
  });
});
