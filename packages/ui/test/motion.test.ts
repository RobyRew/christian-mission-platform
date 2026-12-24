import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { customProperties, INSTANCE_TOKENS } from '../scripts/lib/tokens.ts';
import {
  cubicBezier,
  EASE_ENTRANCE,
  EASE_INTERFACE,
  MOTION,
  MOTION_REDUCED,
  REDUCED_MOTION_QUERY,
  SCENE,
  SHEET_SPRING,
} from '../src/motion.ts';

const css = readFileSync(INSTANCE_TOKENS, 'utf8');
const designed = customProperties(css, ':root');
const reduced = customProperties(css, ':root', REDUCED_MOTION_QUERY.slice(1, -1));

/** A CSS time in seconds. */
function seconds(value: string | undefined): number {
  const match = /^([\d.]+)(ms|s)$/.exec(value ?? '');
  if (match?.[1] === undefined) throw new Error(`not a time: ${String(value)}`);
  return match[2] === 'ms' ? Number(match[1]) / 1000 : Number(match[1]);
}

/** A length in vh as a share of the viewport's height. */
function shareOfViewport(value: string | undefined): number {
  const match = /^([\d.]+)vh$/.exec(value ?? '');
  if (match?.[1] === undefined) throw new Error(`not a share of the viewport: ${String(value)}`);
  return Number(match[1]) / 100;
}

/** The motion values a block of tokens.css declares, by the name motion.ts gives them. */
function motionIn(tokens: ReadonlyMap<string, string>): Record<string, number> {
  const read: Record<string, number> = {};
  const times = {
    feedback: '--rw-dur-1',
    interface: '--rw-dur-3',
    hero: '--mp-duration-hero',
    countUp: '--mp-duration-count-up',
    digit: '--mp-duration-digit',
    stagger: '--mp-stagger',
  };
  for (const [name, token] of Object.entries(times)) {
    if (tokens.has(token)) read[name] = seconds(tokens.get(token));
  }
  if (tokens.has('--mp-drift')) read['drift'] = shareOfViewport(tokens.get('--mp-drift'));
  return read;
}

describe('the motion constants and the motion tokens', () => {
  test('hold the same curves', () => {
    expect(designed.get('--rw-ease')).toBe(cubicBezier(EASE_INTERFACE));
    expect(designed.get('--rw-ease-out')).toBe(cubicBezier(EASE_ENTRANCE));
  });

  test('hold the same times, stagger and drift', () => {
    expect(motionIn(designed)).toEqual(MOTION);
  });

  test('hold the same values for a visitor who asked for less motion', () => {
    expect({ ...motionIn(designed), ...motionIn(reduced) }).toEqual(MOTION_REDUCED);
  });

  test('change nothing but motion when less is asked for', () => {
    expect(Object.keys(motionIn(reduced)).length).toBe(reduced.size);
  });
});

describe('the motion constants', () => {
  test('are the values of the plan (05 §3)', () => {
    expect(cubicBezier(EASE_ENTRANCE)).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(cubicBezier(EASE_INTERFACE)).toBe('cubic-bezier(0.4, 0, 0.2, 1)');
    expect(MOTION.feedback).toBe(0.15);
    expect(MOTION.interface).toBeGreaterThanOrEqual(0.25);
    expect(MOTION.interface).toBeLessThanOrEqual(0.35);
    expect(MOTION.hero).toBeGreaterThanOrEqual(0.6);
    expect(MOTION.hero).toBeLessThanOrEqual(0.9);
    expect(MOTION.stagger).toBe(0.06);
    expect(MOTION.countUp).toBe(1.2);
    expect(MOTION.digit).toBe(0.3);
    expect(MOTION.drift).toBeLessThanOrEqual(0.04);
    expect(SHEET_SPRING).toEqual({ stiffness: 300, damping: 30 });
    expect(SCENE.pin).toBe(0.5);
    expect(SCENE.most).toBe(3);
    expect(SCENE.crossFade[1] - SCENE.crossFade[0]).toBeCloseTo(0.4, 10);
    expect(SCENE.crossFade[0] + SCENE.crossFade[1]).toBeCloseTo(1, 10);
  });

  test('keep fades and drop travel when less motion is asked for', () => {
    expect(MOTION_REDUCED.feedback).toBe(MOTION.feedback);
    expect(MOTION_REDUCED.interface).toBe(MOTION.interface);
    expect(MOTION_REDUCED.hero).toBeGreaterThan(0);
    expect(MOTION_REDUCED.hero).toBeLessThan(MOTION.hero);
    expect(MOTION_REDUCED).toMatchObject({ countUp: 0, digit: 0, stagger: 0, drift: 0 });
  });
});
