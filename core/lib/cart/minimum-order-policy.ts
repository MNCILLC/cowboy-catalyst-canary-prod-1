import { z } from 'zod';

const locationMinimumSchema = z.object({
  locationId: z.number().int().positive().safe(),
  minimumOrderSubtotal: z.number().finite().nonnegative(),
});

export function minimumOrderSubtotalForLocation(value: string | undefined, locationId?: number) {
  if (!value || !locationId || !Number.isSafeInteger(locationId) || locationId < 0) return 0;

  let entries: unknown;

  try {
    entries = JSON.parse(value);
  } catch {
    return 0;
  }

  if (!Array.isArray(entries)) return 0;

  const matches = entries
    .map((entry: unknown) => locationMinimumSchema.safeParse(entry))
    .flatMap((result) =>
      result.success && result.data.locationId === locationId ? [result.data] : [],
    );

  // Duplicate entries are ambiguous; do not pick a minimum based on array order.
  return matches.length === 1 ? (matches[0]?.minimumOrderSubtotal ?? 0) : 0;
}
