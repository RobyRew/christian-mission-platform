/**
 * The audience of a draft in words (docs/slices/P3-07.md; SUR-02): the groups a survey may be narrowed to, each choice
 * with its label and whether it is ticked. The sheet draws them as chips, and the row of the draft names the ticked ones.
 */
import { seasonText } from '@platform/apply/application';
import { AUDIENCE_ROLES, AUDIENCE_STATUSES } from '@platform/email/campaigns/campaigns';
import type { Locale, Translate } from '@platform/i18n';

import { statusName } from '../applications/words.ts';
import { roleText } from '../campaigns/words.ts';
import type { SurveyPage } from './load.ts';

export const AUDIENCE_FIELDS = ['roles', 'statuses', 'teams', 'regions', 'people'] as const;
export type AudienceField = (typeof AUDIENCE_FIELDS)[number];

interface Choice {
  value: string;
  label: string;
  checked: boolean;
}

export interface AudienceGroup {
  name: AudienceField;
  legend: string;
  options: Choice[];
}

/** The groups that have something to choose; `form` is a refused post, whose ticks are drawn as they were sent. */
export function audienceGroups(
  t: Translate,
  locale: Locale,
  { survey, teams, regions, people }: SurveyPage,
  form?: URLSearchParams,
): AudienceGroup[] {
  const group = (
    name: AudienceField,
    legend: string,
    choices: readonly Omit<Choice, 'checked'>[],
  ): AudienceGroup => {
    const ticked: readonly string[] = form?.getAll(name) ?? survey.audience[name];
    return {
      name,
      legend,
      options: choices.map((choice) => ({ ...choice, checked: ticked.includes(choice.value) })),
    };
  };
  return [
    group(
      'roles',
      t('campaign.audience.roles'),
      AUDIENCE_ROLES.filter((role) => role !== 'applicant').map((role) => ({
        value: role,
        label: roleText(t, role),
      })),
    ),
    group(
      'statuses',
      t('campaign.audience.statuses'),
      AUDIENCE_STATUSES.map((status) => ({ value: status, label: statusName(t, status) })),
    ),
    group(
      'teams',
      t('campaign.audience.teams'),
      teams.map((team) => ({
        value: team.id,
        // Nothing is sent to a team that is still a secret.
        label: team.out ? team.name : t('secretWords.marked', { name: team.name }),
      })),
    ),
    group(
      'regions',
      t('campaign.audience.regions'),
      regions.map((region) => ({ value: region.id, label: seasonText(region.name, locale) })),
    ),
    group(
      'people',
      t('campaign.audience.people'),
      people.map((person) => ({ value: person.id, label: person.name })),
    ),
  ].filter(({ options }) => options.length > 0);
}

/** The labels of what is ticked, the people picked by hand last. */
export function tickedLabels(groups: readonly AudienceGroup[]): string[] {
  return groups.flatMap(({ options }) =>
    options.filter((option) => option.checked).map((option) => option.label),
  );
}
