// Acceptance test 4 of docs/slices/P1-06.md: the visitor's region from the browser's languages (decision 10).
import { describe, expect, test } from 'vitest';

import type { PublicRegion } from '@platform/season/public';

import { regionFromLanguages } from '../src/region.ts';

const REGIONS: PublicRegion[] = [
  { key: 'romania', name: { en: 'Romania' }, countries: ['RO'] },
  { key: 'iberia', name: { en: 'Spain and Portugal' }, countries: ['ES', 'PT'] },
  { key: 'moldova', name: { en: 'Moldova' }, countries: ['MD'] },
  { key: 'americas', name: { en: 'The Americas' }, countries: ['CA', 'MX', 'US'] },
];

describe('acceptance 4: regionFromLanguages', () => {
  test('gives the region holding ES for en-ES', () => {
    expect(regionFromLanguages('en-ES', REGIONS)).toBe('iberia');
  });

  test('gives the region holding ES for es-ES,es;q=0.9', () => {
    expect(regionFromLanguages('es-ES,es;q=0.9', REGIONS)).toBe('iberia');
  });

  test('gives the region holding MD for ro-MD', () => {
    expect(regionFromLanguages('ro-MD', REGIONS)).toBe('moldova');
  });

  test('gives null for a language without a region subtag', () => {
    expect(regionFromLanguages('en', REGIONS)).toBeNull();
    expect(regionFromLanguages('ro,en;q=0.8', REGIONS)).toBeNull();
  });

  test('gives null for a numeric region', () => {
    expect(regionFromLanguages('es-419', REGIONS)).toBeNull();
  });

  test('gives null for an empty or missing header', () => {
    expect(regionFromLanguages('', REGIONS)).toBeNull();
    expect(regionFromLanguages(null, REGIONS)).toBeNull();
  });

  test('gives null for a country no region holds', () => {
    expect(regionFromLanguages('fr-FR', REGIONS)).toBeNull();
    expect(regionFromLanguages('en-GB,en;q=0.9', REGIONS)).toBeNull();
  });

  test('gives null with no region at all', () => {
    expect(regionFromLanguages('en-ES', [])).toBeNull();
  });

  test('passes over an entry whose country no region holds, to the next one', () => {
    expect(regionFromLanguages('fr-FR,en-ES;q=0.5', REGIONS)).toBe('iberia');
  });

  test('passes over quality zero', () => {
    expect(regionFromLanguages('en-ES;q=0', REGIONS)).toBeNull();
    expect(regionFromLanguages('en-ES;q=0,ro-MD;q=0.8', REGIONS)).toBe('moldova');
  });

  test('takes the entries in the order of their quality', () => {
    expect(regionFromLanguages('ro-MD;q=0.5,en-US;q=0.9', REGIONS)).toBe('americas');
    expect(regionFromLanguages('ro-MD,en-US', REGIONS)).toBe('moldova');
  });

  test('upper-cases a region subtag', () => {
    expect(regionFromLanguages('en-es', REGIONS)).toBe('iberia');
  });
});
