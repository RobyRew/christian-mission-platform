/**
 * What the package gives of the sealing of sensitive data (docs/slices/P0-10.md, part C): everything of
 * `sealing.ts` but the function that opens. A value is opened through the helper of its kind, which
 * records the reading first; nothing outside this directory imports `sealing.ts`.
 */
export {
  C3_KINDS,
  C3Error,
  DataKey,
  KeyRing,
  MasterKey,
  createKeys,
  loadMasterKey,
  seal,
} from './sealing.ts';
export type { C3ErrorReason, C3Kind, JsonValue, KindTable } from './sealing.ts';
