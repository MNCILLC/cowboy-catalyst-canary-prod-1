import { z } from 'zod';

export const residentialSource = 'OFO_RDC';
export const residentialLabel = 'Residential Delivery';

export function residentialPrice(fields: Array<{ namespace: string; key: string; value: string }>) {
  const read = (key: string) =>
    fields.find((field) => field.namespace === 'ofo' && field.key === key)?.value.trim();
  const enabled = read('residential_delivery_enabled');

  if (enabled?.toLowerCase() !== 'true') return null;

  const price = read('residential_delivery_fee') ?? '';

  return /^\d{1,7}(?:\.\d{1,2})?$/.test(price) && Number(price) > 0 ? Number(price) : 150;
}

export const residentialKey = 'residential_delivery';

export function isWarehousePickup(method?: string) {
  return method?.toLowerCase().endsWith('pickupinstore') ?? false;
}

interface ShippingRate {
  entityId: string;
  type: string;
  costAfterDiscount: { value: number };
}

// Only select OFO delivery methods actually returned for this checkout.
// Pickup is also zero dollars and must never win a price comparison.
export function defaultShippingRate(options: ShippingRate[]) {
  const delivery = options.filter((option) => !isWarehousePickup(option.type));
  const free = delivery.find(
    (option) =>
      option.type.toLowerCase().endsWith('freeshipping') && option.costAfterDiscount.value === 0,
  );
  const flat = delivery.find((option) => /(perorder|flatrate)$/i.test(option.type));

  return free ?? flat;
}

export function savedPrice(value?: string) {
  if (!value) return 0;

  const cents = Number(value);

  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error('Invalid residential selection.');

  return cents / 100;
}

interface Fee {
  id: string;
  source: string;
  cost: { value: number };
}

// Grand total already includes fixed shipping and may include a previously saved fee.
export function estimatedCartTotal(
  grandTotal: number,
  fees: Array<Pick<Fee, 'source' | 'cost'>>,
  price = 0,
) {
  const persisted = fees
    .filter((fee) => fee.source === residentialSource)
    .reduce((sum, fee) => sum + Math.round(fee.cost.value * 100), 0);

  return Math.max(0, Math.round(grandTotal * 100) - persisted + Math.round(price * 100)) / 100;
}

export type FeeWrite = (method: 'POST' | 'PUT' | 'DELETE', body: unknown) => Promise<void>;

export function feeMatches(fees: Fee[], cents: number) {
  const owned = fees.filter((fee) => fee.source === residentialSource);

  return cents === 0
    ? owned.length === 0
    : owned.length === 1 && Math.round((owned[0]?.cost.value ?? 0) * 100) === cents;
}

// Never issue an unscoped DELETE. Retry from fresh server state after any partial failure.
export async function reconcileFee(fees: Fee[], cents: number, write: FeeWrite) {
  if (feeMatches(fees, cents)) return;

  const owned = fees.filter((fee) => fee.source === residentialSource);
  const [first, ...rest] = owned;
  const remove = cents === 0 ? owned : rest;

  if (remove.length)
    await write('DELETE', { ids: remove.map((fee) => z.string().uuid().parse(fee.id)) });
  if (!cents || (first && Math.round(first.cost.value * 100) === cents)) return;

  const payload = {
    type: 'custom_fee',
    name: 'OFO_RDC',
    display_name: residentialLabel,
    source: residentialSource,
    cost: cents / 100,
  };

  if (first) await write('PUT', { fees: [{ ...payload, id: z.string().uuid().parse(first.id) }] });
  else await write('POST', { fees: [payload] });
}
