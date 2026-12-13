/**
 * A ZIP of named parts, for the export of one person's data (docs/slices/P4-02.md): each part deflated
 * after its local header, then the central directory and its end, as `packages/sheet/src/xlsx.ts` writes
 * the parts of a workbook. Names are UTF-8 and say so (flag bit 11). No ZIP64: the export's file is bounded
 * far below 4 GB, and so is the number of its parts.
 */
import { crc32, deflateRawSync } from 'node:zlib';

/** Version 2.0 of the format, the first with deflate. */
const ZIP_VERSION = 20;
const DEFLATE = 8;
/** The names are UTF-8. */
const UTF8_NAMES = 1 << 11;
/** 1 January 1980, as a ZIP writes a date: the day, the month from bit 5, the years since 1980 from bit 9. */
const FIRST_DATE = (1 << 5) | 1;

export interface ZipPart {
  name: string;
  content: Uint8Array;
}

/** What a local header and a central one say alike of a part, 26 bytes. */
function describe(name: Buffer, content: Uint8Array, packed: Buffer): Buffer {
  const bytes = Buffer.alloc(26);
  bytes.writeUInt16LE(ZIP_VERSION, 0);
  bytes.writeUInt16LE(UTF8_NAMES, 2);
  bytes.writeUInt16LE(DEFLATE, 4);
  bytes.writeUInt16LE(0, 6);
  bytes.writeUInt16LE(FIRST_DATE, 8);
  bytes.writeUInt32LE(crc32(content), 10);
  bytes.writeUInt32LE(packed.length, 14);
  bytes.writeUInt32LE(content.length, 18);
  bytes.writeUInt16LE(name.length, 22);
  bytes.writeUInt16LE(0, 24);
  return bytes;
}

/** The parts as the bytes of one ZIP. */
export function zipParts(parts: readonly ZipPart[]): Uint8Array<ArrayBuffer> {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = Buffer.from(part.name, 'utf8');
    const packed = deflateRawSync(part.content);
    const described = describe(name, part.content, packed);

    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), described, name]);
    files.push(local, packed);

    const opening = Buffer.alloc(6);
    opening.write('PK\x01\x02', 'latin1');
    opening.writeUInt16LE(ZIP_VERSION, 4);
    // No comment, the first disk, no attributes, and where the local header stands.
    const closing = Buffer.alloc(14);
    closing.writeUInt32LE(offset, 10);
    directory.push(opening, described, closing, name);

    offset += local.length + packed.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);

  const bytes = new Uint8Array(offset + central.length + end.length);
  let at = 0;
  for (const piece of [...files, central, end]) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return bytes;
}
