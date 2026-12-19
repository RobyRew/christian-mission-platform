/**
 * The map of refusals of surveys (packages/season/src/surveys/errors.ts; docs/hardening.md, P3-07.5): every
 * guard the survey migrations raise by name stands for a refusal of its own, never the generic check.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { surveyRefusalOf } from '../src/surveys/errors.ts';

const MIGRATIONS = ['0049_surveys.sql', '0069_surveys_campaigns.sql'];

/** The names the survey guards raise: `constraint = 'survey_…'` in the migrations of the surveys. */
function guardNames(): string[] {
  const names = new Set<string>();
  for (const file of MIGRATIONS) {
    const text = readFileSync(new URL(`../../db/migrations/${file}`, import.meta.url), 'utf8');
    for (const match of text.matchAll(/constraint = '(survey_[a-z_]+)'/g)) {
      if (match[1] !== undefined) names.add(match[1]);
    }
  }
  return [...names].sort();
}

describe('surveyRefusalOf', () => {
  it('reads the guards of 0049 and 0069', () => {
    expect(guardNames()).toEqual(
      expect.arrayContaining([
        'survey_assignment_fixed',
        'survey_response_kept',
        'survey_response_fixed',
        'survey_response_days',
        'survey_assignment_audience',
      ]),
    );
  });

  it.each(guardNames())('names the guard %s', (name) => {
    const refusal = surveyRefusalOf({ code: '23514', constraint: name });
    expect(refusal).toBeDefined();
    // The generic check gives `invalid` with the guard's own name as its field.
    expect(refusal?.fields).not.toContain(name);
  });

  it('gives each of the four guards that had no words its refusal', () => {
    const of = (constraint: string) => {
      const refusal = surveyRefusalOf({ code: '23514', constraint });
      return { code: refusal?.code, fields: refusal?.fields };
    };
    expect(of('survey_assignment_fixed')).toEqual({ code: 'not_draft', fields: [] });
    expect(of('survey_response_kept')).toEqual({ code: 'sent', fields: [] });
    expect(of('survey_response_fixed')).toEqual({ code: 'stale', fields: [] });
    expect(of('survey_response_days')).toEqual({ code: 'invalid', fields: ['days'] });
    expect(of('survey_assignment_audience')).toEqual({ code: 'stale', fields: [] });
  });

  it('keeps the generic check for a constraint it does not name', () => {
    const refusal = surveyRefusalOf({ code: '23514', constraint: 'toString' });
    expect(refusal?.code).toBe('invalid');
    expect(refusal?.fields).toEqual(['toString']);
  });
});
