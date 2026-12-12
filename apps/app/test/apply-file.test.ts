/**
 * What is pure in the file of a question (docs/slices/P1-12.md, decision 28 and ruling 48): the outcomes as
 * the step's address carries them, the words of each, which questions are answered with a file, and the page
 * of a post that could not be taken back to the step. The route, its rows and its files are read over HTTP
 * against the built service.
 */
import { describe, expect, test } from 'vitest';

import { definitionSchema, type Question } from '../../../packages/forms/src/definition.ts';
import { LOCALES, translate } from '../../../packages/i18n/src/index.ts';
import { filePage, type FilePageStatus } from '../src/components/apply-file/answer.ts';
import {
  drawnVersion,
  FILE_DONE,
  FILE_REFUSED,
  isRefused,
  kindsText,
  outcomeFor,
  OUTCOME_TEXT,
  outcomePath,
  postPath,
  questionKeyOf,
  seasonPath,
  stepPath,
  viewPath,
} from '../src/components/apply-file/notice.ts';
import { fileQuestion, fileQuestionOf } from '../src/components/apply-file/store.ts';
import { isOwnPath } from '../src/staff.ts';

const KEY = 'q0123456789';
const OTHER = 'qabcdefghij';
const ASSET = '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61';
const PLAIN = new URL('https://app.example.org/apply/example/file');
const SPANISH = new URL('https://app.example.org/apply/example/file?lang=es&file=added');

function questions(): Question[] {
  const label = { en: 'Example question' };
  return definitionSchema.parse({
    questions: [
      { key: KEY, type: 'file', label, required: true, class: 'C2', kinds: ['pdf'] },
      { key: OTHER, type: 'file', label, required: false, class: 'C3', kinds: ['image'] },
      { key: 'qtext000001', type: 'short_text', label, required: false, class: 'C2' },
    ],
  }).questions;
}

describe('the addresses', () => {
  test('an outcome is read back for its own question alone', () => {
    for (const outcome of [...FILE_DONE, ...FILE_REFUSED]) {
      const path = outcomePath('example', PLAIN, KEY, outcome);
      expect(isOwnPath(path), path).toBe(true);
      const url = new URL(path, PLAIN);
      expect(url.pathname).toBe('/apply/example');
      expect(url.searchParams.get('step')).toBe('season');
      expect(url.hash).toBe(`#file-${KEY}`);
      expect(outcomeFor(url, KEY)).toBe(outcome);
      expect(outcomeFor(url, OTHER)).toBeUndefined();
    }
  });

  test('ruling 69: the forms are drawn with the version a refusal carried, for its own question alone', () => {
    const at = (path: string): URL => new URL(path, PLAIN);
    for (const outcome of FILE_REFUSED) {
      const url = at(outcomePath('example', PLAIN, KEY, outcome, { expected: 4 }));
      expect(drawnVersion(url, KEY, 7)).toBe(4);
      expect(drawnVersion(url, OTHER, 7)).toBe(7);
      expect(drawnVersion(at(outcomePath('example', PLAIN, KEY, outcome)), KEY, 7)).toBe(7);
    }
    // What was done leaves the application at its own version, whatever the address says.
    for (const outcome of FILE_DONE) {
      const url = at(outcomePath('example', PLAIN, KEY, outcome, { expected: 4, changed: true }));
      expect(drawnVersion(url, KEY, 7)).toBe(7);
      expect(url.searchParams.get('changed')).toBe('1');
    }
    for (const written of ['', '-1', '04', '4.5', '1e3', '9999999999', 'four']) {
      const url = at(`/apply/example?question=${KEY}&file=type&expected=${written}`);
      expect(drawnVersion(url, KEY, 7), written).toBe(7);
    }
  });

  test('an outcome this module does not name is none', () => {
    for (const value of ['', 'constructor', '__proto__', 'ADDED']) {
      const url = new URL(`https://app.example.org/apply/example?question=${KEY}&file=${value}`);
      expect(outcomeFor(url, KEY), value).toBeUndefined();
    }
  });

  test('the language of the address is kept, and nothing else of it', () => {
    expect(seasonPath('example', SPANISH)).toBe('/apply/example?lang=es');
    expect(stepPath('example', SPANISH)).toBe('/apply/example?step=season&lang=es');
    expect(postPath('example', SPANISH)).toBe('/apply/example/file?lang=es');
    expect(viewPath('example', SPANISH, ASSET)).toBe(`/apply/example/file/${ASSET}?lang=es`);
    expect(postPath('example', PLAIN)).toBe('/apply/example/file');
  });

  test('only a key in form is taken from a post', () => {
    expect(questionKeyOf(KEY)).toBe(KEY);
    for (const value of [
      null,
      '',
      'q012345678',
      `${KEY}&file=added`,
      `${KEY}\n`,
      new File([], 'a'),
    ]) {
      expect(questionKeyOf(value)).toBeUndefined();
    }
  });
});

describe('the words', () => {
  test('each refusal is one, and each thing done is none', () => {
    expect(FILE_REFUSED.every(isRefused)).toBe(true);
    expect(FILE_DONE.some(isRefused)).toBe(false);
    expect(Object.keys(OUTCOME_TEXT).sort()).toEqual([...FILE_DONE, ...FILE_REFUSED].sort());
  });

  test('the kinds a question takes are named', () => {
    expect(kindsText(['image'])).toBe('applyFile.kinds.image');
    expect(kindsText(['pdf'])).toBe('applyFile.kinds.pdf');
    expect(kindsText(['pdf', 'image'])).toBe('applyFile.kinds.both');
  });
});

describe('the question', () => {
  test('a file question is answered here only when it is not marked sensitive', () => {
    const [file, sensitive, text] = questions();
    expect(fileQuestion(file)).toBe(true);
    expect(fileQuestion(sensitive)).toBe(false);
    expect(fileQuestion(text)).toBe(false);
    expect(fileQuestion(undefined)).toBe(false);
  });

  test('it is found by its key among the questions', () => {
    const definition = { questions: questions() };
    expect(fileQuestionOf(definition, KEY)?.key).toBe(KEY);
    expect(fileQuestionOf(definition, OTHER)).toBeUndefined();
    expect(fileQuestionOf(definition, 'qzzzzzzzzzz')).toBeUndefined();
  });
});

describe('the page of a post that is not taken back to the step', () => {
  const settings = { webOrigin: 'https://www.example.org', organisation: 'Example & Mission' };

  test('holds its sentence and the way back, escaped, in each language', async () => {
    const statuses: readonly FilePageStatus[] = [400, 413, 415, 429, 503];
    for (const locale of LOCALES) {
      for (const status of statuses) {
        const answer = filePage(settings, locale, status, '/apply/example?step=season&lang=es');
        expect(answer.status).toBe(status);
        expect(answer.headers.get('Cache-Control')).toBe('no-store');
        expect(answer.headers.get('Retry-After')).toBeNull();
        const text = await answer.text();
        expect(text).toContain(`<html lang="${locale}"`);
        expect(text).toContain('href="/apply/example?step=season&amp;lang=es"');
        expect(text).toContain(translate(locale, 'applyFile.page.back'));
        expect(text).not.toContain('Example & Mission');
        expect(text).not.toContain('<script');
      }
    }
  });

  test('says when to try again in whole seconds, at least one', () => {
    const after = (seconds: number): string | null =>
      filePage(settings, 'en', 429, '/apply/example', seconds).headers.get('Retry-After');
    expect(after(12.2)).toBe('13');
    expect(after(0)).toBe('1');
  });
});
