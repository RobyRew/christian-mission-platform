/**
 * What a person may make from Today (docs/slices/P1-23.md, section 4: "New"): each with the page that makes it and the
 * name that page gives it. It is drawn for whoever its guard lets in, as every link of the menu is.
 */
import type { MessageKey } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { linkTo, type NavContext, panelPageOf, sees } from '../panel/nav.ts';
import type { PlaceDrawing } from './places.ts';

interface Made {
  label: MessageKey;
  /** The page it is made on. */
  page: string;
  /** What asks that page for the form, and the part of the page it stands in. */
  add?: { name: string; at: string };
  /** The page whose guard says who may make it, when the page of the form is read by more. */
  guard?: string;
  drawing: PlaceDrawing | IconName;
}

const MADE: readonly Made[] = [
  {
    label: 'app.make.message',
    page: '/messages/new',
    drawing: 'messages',
  },
  {
    label: 'panel.page.newEvent',
    page: '/admin/events',
    add: { name: 'event', at: 'event-new' },
    drawing: 'calendar',
  },
  {
    label: 'app.make.team',
    page: '/admin/seasons/[season]/teams',
    add: { name: 'team', at: 'team-new' },
    guard: '/admin/seasons/[season]/teams/board',
    drawing: 'teams',
  },
  { label: 'panel.page.newExpense', page: '/money/expenses/new', drawing: 'money' },
  {
    label: 'app.make.material',
    page: '/materials',
    add: { name: '1', at: 'material-new' },
    guard: '/admin/resources/new',
    drawing: 'materials',
  },
  {
    label: 'panel.page.newTestimonial',
    page: '/website/testimonials',
    add: { name: '1', at: 'testimonial-new' },
    guard: '/admin/testimonials/new',
    drawing: 'heart',
  },
  {
    label: 'survey.list.new',
    page: '/messages/surveys',
    add: { name: 'survey', at: 'survey-new' },
    drawing: 'poll',
  },
];

export interface MakeLink {
  label: string;
  href: string;
  drawing: PlaceDrawing | IconName;
}

/** The menu of "New" for the person of `context`. */
export function makesOf(context: NavContext): MakeLink[] {
  const season = context.season === undefined ? {} : { season: context.season.id };
  return MADE.flatMap(({ label, page, add, guard, drawing }) => {
    if (guard !== undefined && !sees(context.actor, guard, season)) return [];
    // A page of a season makes nothing before there is one, though its short address names none.
    if (page.includes('[season]') && context.season === undefined) return [];
    const link = panelPageOf(page) === undefined ? undefined : linkTo(context, page);
    if (link === undefined) return [];
    const ask = add === undefined ? '' : `${link.href.includes('?') ? '&' : '?'}add=${add.name}`;
    const at = add === undefined ? '' : `#${add.at}`;
    return [{ label: context.t(label), href: `${link.href}${ask}${at}`, drawing }];
  });
}
