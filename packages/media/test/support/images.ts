/**
 * Test inputs made at test time: each function builds its bytes with sharp or by hand, and none reads a file.
 */
import { crc32 } from 'node:zlib';

import sharp from 'sharp';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** What `orientedJpeg` writes into its XMP packet, so that a test can look for it. */
export const XMP_CREATOR = 'Example';

/** What `orientedJpeg` writes into the camera model of its EXIF block. */
export const CAMERA_MODEL = 'Example Camera';

const XMP_PACKET =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq>' +
  `<rdf:li>${XMP_CREATOR}</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>`;

/**
 * A JPEG of 1600 x 1200 pixels whose orientation tag is 6 (a quarter turn), with an EXIF block that holds a
 * GPS position and a camera model, and an XMP packet.
 */
export async function orientedJpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 1600, height: 1200, channels: 3, background: { r: 200, g: 80, b: 40 } },
  })
    .withExif({
      IFD0: { Make: 'Example', Model: CAMERA_MODEL },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '41/1 23/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '2/1 10/1 0/1',
      },
    })
    .withXmp(XMP_PACKET)
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

/** An animated WebP of two frames, 64 x 48 pixels each: one black, one white. */
export async function animatedWebp(): Promise<Buffer> {
  const width = 64;
  const height = 48;
  const frames = Buffer.concat([
    Buffer.alloc(width * height * 3, 0),
    Buffer.alloc(width * height * 3, 255),
  ]);
  return sharp(frames, { raw: { width, height: height * 2, channels: 3, pageHeight: height } })
    .webp({ loop: 0, delay: [100, 100] })
    .toBuffer();
}

/** A PNG of a single colour, 30 x 20 pixels unless a size is given. */
export async function plainPng(width = 30, height = 20): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 40, g: 90, b: 200 } },
  })
    .png()
    .toBuffer();
}

/** A few bytes that start like a PDF file. */
export function plainPdf(): Buffer {
  return Buffer.from(
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
    'latin1',
  );
}

/** Bytes that start like a PNG (its signature and an IHDR chunk with a wrong checksum, then bytes that are no image data) and do not decode. */
export function brokenPng(): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(16, 0);
  header.writeUInt32BE(16, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header, 1),
    Buffer.from('this is not the data of an image', 'latin1'),
  ]);
}

/**
 * A PNG of under 1 KiB whose header declares the given size and which holds no image data: the declared
 * dimensions can be read from it, and nothing else.
 */
export function pngHeaderOnly(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer, checksumOffset = 0): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc32(body) + checksumOffset) >>> 0, 0);
  return Buffer.concat([length, body, checksum]);
}
