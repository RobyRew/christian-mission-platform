function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * True when `current` already holds everything `wanted` asks for.
 *
 * An object is compared key by key over the keys of `wanted` only, so fields the provider adds on its own
 * do not count as a difference. An array must match in length and element by element, in order. Anything
 * else must be the same value.
 */
export function satisfies(current: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted)) {
    return (
      Array.isArray(current) &&
      current.length === wanted.length &&
      wanted.every((item, index) => satisfies(current[index], item))
    );
  }
  if (isRecord(wanted)) {
    return (
      isRecord(current) &&
      Object.entries(wanted).every(([key, value]) => satisfies(current[key], value))
    );
  }
  return Object.is(current, wanted);
}

/** The top-level keys of `wanted` that `current` does not satisfy, in the order `wanted` lists them. */
export function differingKeys(
  current: unknown,
  wanted: Readonly<Record<string, unknown>>,
): string[] {
  const held = isRecord(current) ? current : {};
  return Object.keys(wanted).filter((key) => !satisfies(held[key], wanted[key]));
}

/** The entries of `source` under `keys`. */
export function pick(
  source: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, source[key]]));
}
