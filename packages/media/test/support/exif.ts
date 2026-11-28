/**
 * A reader of the first directory of an EXIF block, enough for a test to ask whether a tag is there.
 */

const TAG_ORIENTATION = 0x0112;
const TAG_MODEL = 0x0110;
const TAG_GPS_POINTER = 0x8825;

/** The tag numbers of the first directory (IFD0) of an EXIF block as sharp's `metadata()` gives it. */
export function ifd0Tags(exif: Buffer): number[] {
  const tiff = exif.subarray(6);
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (offset: number): number =>
    little ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset);
  const u32 = (offset: number): number =>
    little ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset);
  const directory = u32(4);
  const count = u16(directory);
  const tags: number[] = [];
  for (let index = 0; index < count; index += 1) tags.push(u16(directory + 2 + index * 12));
  return tags;
}

/** True when the EXIF block points at a GPS directory. */
export function hasGps(exif: Buffer): boolean {
  return ifd0Tags(exif).includes(TAG_GPS_POINTER);
}

/** True when the EXIF block holds a camera model. */
export function hasModel(exif: Buffer): boolean {
  return ifd0Tags(exif).includes(TAG_MODEL);
}

/** True when the EXIF block holds an orientation tag. */
export function hasOrientation(exif: Buffer): boolean {
  return ifd0Tags(exif).includes(TAG_ORIENTATION);
}
