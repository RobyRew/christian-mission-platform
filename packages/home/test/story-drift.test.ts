/**
 * Ruling 22 of docs/slices/P1-06.md: in a pinned scene the frame stands still and the picture drifts inside
 * it by transform, clipped by the frame, scaled just enough that the drift shows no edge. `pictureDrift`
 * gives the travel and the scale the story's script sets on the picture.
 */
import { describe, expect, it } from 'vitest';

import { MOTION } from '@platform/ui/motion';

import { pictureDrift } from '../src/client/story.ts';

describe('ruling 22: the picture drifts inside a still frame', () => {
  it('travels MOTION.drift of the viewport in all, half up and half down', () => {
    for (const viewport of [768, 800, 1024]) {
      expect(pictureDrift(viewport, 448).travel * 2).toBeCloseTo(viewport * MOTION.drift);
    }
  });

  it('scales the picture so that its edges stay past the frame at either end of the travel', () => {
    for (const [viewport, frame] of [
      [800, 448],
      [1024, 573],
      [768, 200],
    ] as const) {
      const { travel, scale } = pictureDrift(viewport, frame);
      // Scaled about its centre, the picture reaches past each edge of the frame by half its growth.
      const overhang = ((scale - 1) * frame) / 2;
      expect(overhang).toBeGreaterThanOrEqual(travel);
      // Just enough: a pixel past the travel, so the crop the editor chose barely changes.
      expect(overhang - travel).toBeCloseTo(1);
    }
  });

  it('leaves a frame with no height unscaled', () => {
    expect(pictureDrift(800, 0).scale).toBe(1);
  });
});
