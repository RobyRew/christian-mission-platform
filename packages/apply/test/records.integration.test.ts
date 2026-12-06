/**
 * Acceptance test 23 of docs/slices/P1-12.md (decision 27): one `data_access_event` for each
 * `readOwnApplication` and one more for each opening of the medical and the sensitive kinds; a
 * `recordChange` for making a draft, sending, each edit after sending (the names of the fields, never their
 * values; a sealed group by its kind), withdrawal and a guardian's request; none for saving a draft. After
 * the review (ruling 27): one record for each `openApplication` (by the application's id, one row) and
 * each `listOwnApplications` (by the person, with the count of rows).
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  type OwnApplication,
  listOwnApplications,
  openApplication,
  readOwnApplication,
  withdrawApplication,
} from '../src/application.ts';
import type { StepKey } from '../src/steps.ts';
import {
  LONG_TIMEOUT,
  PLAIN,
  type World,
  adminRows,
  asOwner,
  fillApplication,
  fullAbout,
  fullSteps,
  makeWorld,
  newAddress,
  openSeason,
  publishPage,
  saveOwnStep,
  saveWith,
  seedPerson,
  sendSettings,
  startDraft,
  submitOwn,
  versionOf,
  yearsBefore,
} from './support.ts';

let world: World;

beforeAll(async () => {
  world = await makeWorld();
  await publishPage(world, 'privacy');
  await publishPage(world, 'rules');
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

interface Audit extends Record<string, unknown> {
  action: string;
  fields: string[];
  actor_person: string | null;
  actor_system: string | null;
}

/** The audit entries of an application, in the order they were written. */
function auditsOf(application: string): Promise<Audit[]> {
  return adminRows<Audit>(
    world,
    `select action, fields, actor_person, actor_system from audit_event
      where entity = 'application' and entity_id = $1 order by id`,
    [application],
  );
}

function actions(audits: readonly Audit[]): string[] {
  return audits.map((audit) => audit.action);
}

async function applicant(locale: 'en' | 'ro' | 'es' = 'en'): Promise<string> {
  return seedPerson(world, { email: newAddress('applicant'), verified: true, locale });
}

/** The input of a step of a whole application, with `change` laid over it. */
function stepInput(step: StepKey, change: Record<string, unknown> = {}): Record<string, unknown> {
  const found = fullSteps({ birthDate: '2000-01-01' }).find(([key]) => key === step);
  if (found === undefined) throw new Error(`no input for ${step}`);
  return { ...found[1], ...change };
}

/** Saves a step at the version the database holds, in the person's own context. */
async function saveNow(
  person: string,
  application: string,
  step: StepKey,
  input: unknown,
): Promise<void> {
  const version = await versionOf(world, application);
  await saveWith(world, person, { id: application, version }, step, input);
}

describe('test 23: the record of each change', () => {
  test(
    'create, submit, an edit of a core field, an edit of the medical group and withdrawal each write one entry; draft saves write none',
    async () => {
      const season = await openSeason(world);
      const person = await applicant();
      const birthDate = await yearsBefore(world, season.startsOn, 30);

      let application: OwnApplication = await startDraft(
        world,
        person,
        season.id,
        fullAbout({ birthDate }),
      );
      const created = await auditsOf(application.id);
      expect(actions(created)).toEqual(['application.create']);
      expect(created[0]?.actor_person).toBe(person);

      for (const [step, input] of fullSteps({ birthDate })) {
        application = await saveOwnStep(world, person, application, step, input);
      }
      expect(actions(await auditsOf(application.id))).toEqual(['application.create']);

      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');
      expect(actions(await auditsOf(application.id))).toEqual([
        'application.create',
        'application.submit',
      ]);

      const newCity = 'Orasul Exemplu Nou';
      await saveNow(person, application.id, 'contact', stepInput('contact', { city: newCity }));
      const afterContact = await auditsOf(application.id);
      expect(actions(afterContact)).toEqual([
        'application.create',
        'application.submit',
        'application.edit',
      ]);
      const contactEdit = afterContact[2];
      // Only the key whose value changed (ruling 17): the phone posted again as it stands is not named.
      expect(contactEdit?.fields).toEqual(['city']);
      expect(contactEdit?.actor_person).toBe(person);
      expect(JSON.stringify(contactEdit)).not.toContain(newCity);

      const newAllergy = 'Invented allergy to walnuts, changed after sending';
      const health = stepInput('health');
      await saveNow(person, application.id, 'health', {
        ...health,
        medical: { hasNeeds: true, needs: '', allergies: newAllergy, diet: '' },
      });
      const afterHealth = await auditsOf(application.id);
      expect(actions(afterHealth)).toEqual([
        'application.create',
        'application.submit',
        'application.edit',
        'application.edit',
      ]);
      const healthEdit = afterHealth[3];
      // The medical group posted is named by its kind; the emergency contact posted as it stands is not.
      expect(healthEdit?.fields).toEqual(['medical']);
      expect(JSON.stringify(healthEdit)).not.toContain(newAllergy);
      expect(JSON.stringify(healthEdit)).not.toContain(PLAIN.allergies);
      for (const audit of afterHealth) {
        for (const field of audit.fields) expect(field).toMatch(/^[A-Za-z0-9_.]{1,100}$/);
      }

      const version = await versionOf(world, application.id);
      await asOwner(world, person, (client) =>
        withdrawApplication(client, {
          person,
          application: application.id,
          version,
          settings: sendSettings(),
        }),
      );
      const all = await auditsOf(application.id);
      expect(all).toHaveLength(5);
      expect(all[4]?.action).toMatch(/^application\.withdraw/);
      expect(all[4]?.actor_person).toBe(person);
    },
    LONG_TIMEOUT,
  );

  test(
    "a minor's sending writes one entry for the guardian's request, under the context guardian-consent",
    async () => {
      const season = await openSeason(world);
      const person = await applicant('ro');
      const birthDate = await yearsBefore(world, season.startsOn, 15);
      const application = await fillApplication(world, person, season.id, {
        birthDate,
        guardian: {
          name: 'Example Guardian',
          relationship: 'parent',
          email: newAddress('guardian'),
          locale: 'ro',
        },
      });

      expect(await submitOwn(world, person, application, randomUUID())).toBe('submitted');

      const audits = await auditsOf(application.id);
      const requests = audits.filter((audit) => audit.action === 'application.guardian_request');
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ actor_person: null, actor_system: 'guardian-consent' });
      expect(actions(audits)).toEqual([
        'application.create',
        'application.submit',
        'application.guardian_request',
      ]);
    },
    LONG_TIMEOUT,
  );
});

interface Access extends Record<string, unknown> {
  subject: string;
  kind: string;
  filter: Record<string, unknown>;
  row_count: number;
}

/** The records of reads made by the person, in the order they were written. */
function readsBy(person: string): Promise<(Access & { id: string })[]> {
  return adminRows<Access & { id: string }>(
    world,
    `select id::text as id, subject, kind, filter, row_count from data_access_event
      where actor_person = $1 order by id`,
    [person],
  );
}

describe('test 23: the record of each read', () => {
  test(
    'each readOwnApplication writes one record of the application and one of each kind it opens',
    async () => {
      const season = await openSeason(world);
      const person = await applicant();
      const birthDate = await yearsBefore(world, season.startsOn, 30);
      const application = await fillApplication(world, person, season.id, { birthDate });

      for (let round = 1; round <= 2; round += 1) {
        const before = await readsBy(person);
        await asOwner(world, person, (client) =>
          readOwnApplication(client, world.ring, { person, application: application.id }),
        );
        const added = (await readsBy(person)).slice(before.length);

        expect(added.map((access) => access.subject).sort()).toEqual([
          'application',
          'application_medical',
          'application_sensitive_answer',
        ]);
        for (const access of added) expect(access.kind).toBe('read');
        const own = added.find((access) => access.subject === 'application');
        expect(own).toMatchObject({ filter: { id: application.id }, row_count: 1 });
        const medical = added.find((access) => access.subject === 'application_medical');
        expect(medical?.row_count).toBe(1);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'each openApplication writes one record of the application, by its id, one row; none when there is none',
    async () => {
      const season = await openSeason(world);
      const person = await applicant();
      const birthDate = await yearsBefore(world, season.startsOn, 30);
      const draft = await startDraft(world, person, season.id, fullAbout({ birthDate }));

      for (let round = 1; round <= 2; round += 1) {
        const before = await readsBy(person);
        const opened = await asOwner(world, person, (client) =>
          openApplication(client, { person, season: season.id }),
        );
        expect(opened?.id).toBe(draft.id);
        const added = (await readsBy(person)).slice(before.length);
        expect(
          added.map(({ subject, kind, filter, row_count }) => ({
            subject,
            kind,
            filter,
            row_count,
          })),
        ).toEqual([
          { subject: 'application', kind: 'read', filter: { id: draft.id }, row_count: 1 },
        ]);
      }

      // The control: a season the person has no application for gives nothing and records nothing.
      const empty = await openSeason(world);
      const before = await readsBy(person);
      expect(
        await asOwner(world, person, (client) =>
          openApplication(client, { person, season: empty.id }),
        ),
      ).toBeNull();
      expect(await readsBy(person)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'each listOwnApplications writes one record of the applications, by the person, with the count of rows',
    async () => {
      const person = await applicant();
      const ids: string[] = [];
      for (let index = 0; index < 2; index += 1) {
        const season = await openSeason(world);
        const birthDate = await yearsBefore(world, season.startsOn, 30);
        ids.push((await startDraft(world, person, season.id, fullAbout({ birthDate }))).id);
      }

      const before = await readsBy(person);
      const list = await asOwner(world, person, (client) => listOwnApplications(client, person));
      expect(list.map((summary) => summary.id).sort()).toEqual([...ids].sort());
      const added = (await readsBy(person)).slice(before.length);
      expect(
        added.map(({ subject, kind, filter, row_count }) => ({
          subject,
          kind,
          filter,
          row_count,
        })),
      ).toEqual([
        { subject: 'application', kind: 'read', filter: { person_id: person }, row_count: 2 },
      ]);

      // A person with no application: the list is empty and its record counts no row.
      const nobody = await applicant();
      expect(await asOwner(world, nobody, (client) => listOwnApplications(client, nobody))).toEqual(
        [],
      );
      expect(
        (await readsBy(nobody)).map(({ subject, kind, filter, row_count }) => ({
          subject,
          kind,
          filter,
          row_count,
        })),
      ).toEqual([
        { subject: 'application', kind: 'read', filter: { person_id: nobody }, row_count: 0 },
      ]);
    },
    LONG_TIMEOUT,
  );
});
