import sharp from 'sharp';
import { beforeAll, describe, expect, test } from 'vitest';

import { DrawFailure, drawPicture, PICTURE_MAX_BYTES } from '../src/process.ts';
import { orientedJpeg } from './support/images.ts';

// docs/slices/P1-21.md, "The pictures": the JPEG `drawPicture` makes of a drawing and a photograph, both made here.

const svg = (width: number, height: number, inside: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">${inside}</svg>`;
/** A canvas with an opening from 100 to 500 across and from 50 to 350 down. */
const OPENING = svg(
  600,
  400,
  '<path fill="#fbf8f3" fill-rule="evenodd" d="M0 0H600V400H0ZM100 50H500V350H100Z"/>',
);
const PLACE = {
  frame: { left: 100, top: 50, width: 400, height: 300 },
  clear: { left: 100, top: 50, width: 400, height: 300 },
};

/** The colour at a point of a picture, as three numbers. */
async function colourAt(file: Buffer, left: number, top: number): Promise<number[]> {
  const { data } = await sharp(file)
    .extract({ left, top, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return [...data];
}

function near(found: number[], hex: string): void {
  const wanted = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  for (const [index, value] of wanted.entries()) {
    expect(Math.abs((found[index] ?? 0) - value), `${found.join(',')} for ${hex}`).toBeLessThan(8);
  }
}

describe('a drawing alone', () => {
  test('is a JPEG in sRGB of the size asked, at 4:4:4, without metadata', async () => {
    const file = await drawPicture({
      svg: svg(1080, 1350, '<rect width="1080" height="1350" fill="#f8981d"/>'),
      width: 1080,
      height: 1350,
      photo: null,
    });
    const found = await sharp(file).metadata();
    expect(found).toMatchObject({
      format: 'jpeg',
      width: 1080,
      height: 1350,
      space: 'srgb',
      channels: 3,
      chromaSubsampling: '4:4:4',
    });
    expect([found.exif, found.icc, found.iptc, found.xmp, found.orientation]).toEqual(
      Array.from({ length: 5 }),
    );
    expect(file.length).toBeLessThanOrEqual(PICTURE_MAX_BYTES);
    near(await colourAt(file, 540, 600), '#f8981d');
  });

  test('gives the same bytes every time: a picture is named by them', async () => {
    const of = { svg: OPENING, width: 600, height: 400, photo: null };
    expect((await drawPicture(of)).equals(await drawPicture(of))).toBe(true);
  });
});

describe('a drawing over a photograph', () => {
  let photo: Buffer;
  beforeAll(async () => {
    // Blue on the left and green on the right, with a small red sun the eye goes to on the right.
    photo = await sharp(
      Buffer.from(
        svg(
          960,
          640,
          '<rect width="960" height="640" fill="#7aa7cc"/><rect x="480" width="480" height="640" fill="#4e7a3a"/>' +
            '<circle cx="760" cy="320" r="50" fill="#e02020"/>',
        ),
      ),
    )
      .webp({ quality: 90 })
      .toBuffer();
  });

  test('shows it in the opening alone, at 4:2:0', async () => {
    const file = await drawPicture({
      svg: OPENING,
      width: 600,
      height: 400,
      photo: { bytes: photo, ...PLACE },
    });
    expect(await sharp(file).metadata()).toMatchObject({
      format: 'jpeg',
      width: 600,
      height: 400,
      chromaSubsampling: '4:2:0',
    });
    near(await colourAt(file, 20, 20), '#fbf8f3');
    near(await colourAt(file, 590, 390), '#fbf8f3');
    near(await colourAt(file, 480, 70), '#4e7a3a');
  });

  test('is cut around what the eye goes to: another half of it in a narrow frame', async () => {
    const narrow = { left: 200, top: 50, width: 150, height: 300 };
    const file = await drawPicture({
      svg: svg(
        600,
        400,
        '<path fill="#fbf8f3" fill-rule="evenodd" d="M0 0H600V400H0ZM200 50H350V350H200Z"/>',
      ),
      width: 600,
      height: 400,
      photo: { bytes: photo, frame: narrow, clear: narrow },
    });
    // The sun, in the middle of the frame; the middle of the photograph would be blue and green.
    near(await colourAt(file, 275, 200), '#e02020');
    near(await colourAt(file, 205, 60), '#4e7a3a');
  });

  test.each([
    ['a banner', { width: 640, height: 100 }, { x: 160, y: 50 }],
    ['a strip', { width: 100, height: 640 }, { x: 50, y: 160 }],
  ])(
    'is cut around it too in %s narrower than the copy it is looked for in',
    async (_name, size, sun) => {
      const { width, height } = size;
      const low = await sharp(
        Buffer.from(
          svg(
            width,
            height,
            `<rect width="${String(width)}" height="${String(height)}" fill="#7aa7cc"/>` +
              `<circle cx="${String(sun.x)}" cy="${String(sun.y)}" r="32" fill="#e02020"/>`,
          ),
        ),
      )
        .webp({ quality: 90 })
        .toBuffer();
      const file = await drawPicture({
        svg: OPENING,
        width: 600,
        height: 400,
        photo: { bytes: low, ...PLACE },
      });
      near(await colourAt(file, 300, 200), '#e02020');
    },
  );

  test('one pixel wide is drawn without being enlarged as a whole', async () => {
    // Enlarged to the width of that copy before it was cut, it was 240 by 3.8 million pixels: minutes of the queue.
    const strip = await sharp({
      create: { width: 1, height: 16_000, channels: 3, background: '#7aa7cc' },
    })
      .webp()
      .toBuffer();
    const file = await drawPicture({
      svg: OPENING,
      width: 600,
      height: 400,
      photo: { bytes: strip, ...PLACE },
    });
    near(await colourAt(file, 300, 200), '#7aa7cc');
  }, 10_000);

  test('lies on white where it is transparent, and not on the black under it', async () => {
    const cut = await sharp(
      Buffer.from(svg(960, 640, '<circle cx="700" cy="320" r="200" fill="#e02020"/>')),
    )
      .webp({ quality: 90 })
      .toBuffer();
    const file = await drawPicture({
      svg: OPENING,
      width: 600,
      height: 400,
      photo: { bytes: cut, ...PLACE },
    });
    near(await colourAt(file, 110, 60), '#ffffff');
  });

  test('keeps nothing of what the file of the photograph said', async () => {
    const original = await orientedJpeg();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const file = await drawPicture({
      svg: OPENING,
      width: 600,
      height: 400,
      photo: { bytes: original, ...PLACE },
    });
    const found = await sharp(file).metadata();
    expect([found.exif, found.icc, found.iptc, found.xmp]).toEqual(Array.from({ length: 4 }));
  });

  test('that cannot be read is a failure with its code', async () => {
    const broken = drawPicture({
      svg: OPENING,
      width: 600,
      height: 400,
      photo: { bytes: Buffer.from('not an image'), ...PLACE },
    });
    await expect(broken).rejects.toBeInstanceOf(DrawFailure);
    await expect(broken).rejects.toMatchObject({ code: 'decode' });
  });
});

describe('the size of the file', () => {
  /** A photograph of noise, which a JPEG makes large. */
  function noise(width: number, height: number): Promise<Buffer> {
    return sharp({
      create: {
        width,
        height,
        channels: 3,
        background: '#808080',
        noise: { type: 'gaussian', mean: 128, sigma: 60 },
      },
    })
      .png({ compressionLevel: 0 })
      .toBuffer();
  }
  const over = async (width: number, height: number): Promise<Buffer> => {
    const frame = { left: 0, top: 0, width, height };
    return drawPicture({
      svg: svg(width, height, ''),
      width,
      height,
      photo: { bytes: await noise(width, height), frame, clear: frame },
    });
  };

  test('is lowered until it is within the most a preview may be', async () => {
    const file = await over(1120, 1120);
    expect(file.length).toBeLessThanOrEqual(PICTURE_MAX_BYTES);
    // It would be larger at the first quality.
    const first = await sharp(await noise(1120, 1120))
      .jpeg({ quality: 80, chromaSubsampling: '4:2:0' })
      .toBuffer();
    expect(first.length).toBeGreaterThan(PICTURE_MAX_BYTES);
  }, 30_000);

  test('that stays above it is a failure with its code', async () => {
    await expect(over(1700, 1700)).rejects.toMatchObject({ code: 'too_large' });
  }, 30_000);
});
