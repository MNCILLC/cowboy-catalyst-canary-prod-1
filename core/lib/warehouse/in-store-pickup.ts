import 'server-only';

import { z } from 'zod';

import { warehouseApi } from './api';
import type { Warehouse, WarehouseConsignment } from './policy';

export interface InStorePickupCheckout {
  id: string;
  cart: {
    id: string;
    customer_id?: number;
    channel_id: number;
    line_items: { physical_items: Array<{ id: string }> };
  };
  shipping_cost_total_inc_tax?: number;
  shipping_cost_total_ex_tax?: number;
  consignments: WarehouseConsignment[];
}

const text = z.string().trim().min(1);
const address = z.object({
  address1: text,
  address2: z.string().nullish(),
  city: text,
  country_code: text,
});
const zeroIfPresent = z.literal(0).nullish();
const checkoutSchema = z.object({
  id: text,
  cart: z.object({
    id: text,
    channel_id: z.literal(1891700),
    customer_id: z.number().int().positive(),
    line_items: z.object({ physical_items: z.array(z.object({ id: text })).min(1) }),
  }),
  shipping_cost_total_inc_tax: z.literal(0),
  shipping_cost_total_ex_tax: zeroIfPresent,
  consignments: z.tuple([
    z.object({
      id: text,
      line_item_ids: z.array(text).min(1),
      selected_pickup_option: z.null().optional(),
      selected_shipping_option: z.object({
        id: text,
        type: z.literal('shipping_pickupinstore'),
        description: text,
        cost: z.literal(0),
        cost_after_discount: zeroIfPresent,
      }),
      shipping_cost: zeroIfPresent,
      shipping_cost_inc_tax: zeroIfPresent,
      shipping_cost_ex_tax: zeroIfPresent,
      address: address.extend({
        postal_code: text,
        state_or_province_code: z.string().nullish(),
        state_or_province: z.string().nullish(),
      }),
    }),
  ]),
});
const locationsSchema = z.tuple([
  z.object({
    id: z.literal(1),
    enabled: z.literal(true),
    address: address.extend({ state: text, zip: text }),
  }),
]);
const preferenceFields = z.tuple([
  z.object({
    namespace: z.literal('bc_storefront'),
    key: z.literal('freight_fulfillment'),
    value: text,
  }),
]);
const pickupPreference = z.object({
  fulfillmentMethod: z.literal('pickup'),
  version: z.number().int().positive(),
});

function hasSavedPickup(fields: unknown) {
  const result = preferenceFields.safeParse(fields);

  if (!result.success) return false;

  try {
    return pickupPreference.safeParse(JSON.parse(result.data[0].value)).success;
  } catch {
    return false;
  }
}

const normalize = (part?: string | null) => part?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
const texas = (part?: string | null) => ['tx', 'texas'].includes(normalize(part));

function forneyAddress(
  origin: z.infer<typeof locationsSchema>[0]['address'],
  destination: z.infer<typeof checkoutSchema>['consignments'][0]['address'],
) {
  if (
    !texas(origin.state) ||
    normalize(origin.city) !== 'forney' ||
    normalize(origin.country_code) !== 'us' ||
    !texas(destination.state_or_province_code || destination.state_or_province) ||
    (destination.state_or_province && !texas(destination.state_or_province)) ||
    !(['address1', 'address2', 'city', 'country_code'] as const).every(
      (key) => normalize(origin[key]) === normalize(destination[key]),
    ) ||
    normalize(origin.zip) !== normalize(destination.postal_code)
  )
    return;

  return {
    address1: origin.address1,
    address2: origin.address2 ?? '',
    city: origin.city,
    stateOrProvinceCode: 'TX',
    postalCode: origin.zip,
    countryCode: origin.country_code,
  };
}

// Direct's shipping-origin pickup is represented by a selected shipping rate. Both
// the enabled inventory location and the saved cart preference come from the Management API.
export async function readVerifiedInStorePickup(
  warehouse: Warehouse,
  cartId: string,
  checkout: InStorePickupCheckout,
) {
  if (
    checkout.consignments[0]?.selected_shipping_option?.type !== 'shipping_pickupinstore' ||
    process.env.BIGCOMMERCE_STORE_HASH !== 'cujyjwkq5o' ||
    !warehouse.allowShipping ||
    warehouse.locationId !== 1
  )
    return;

  const parsed = checkoutSchema.safeParse(checkout);

  if (!parsed.success || parsed.data.id !== cartId || parsed.data.cart.id !== cartId) return;

  const [consignment] = parsed.data.consignments;
  const option = consignment.selected_shipping_option;
  const lineItemIds = parsed.data.cart.line_items.physical_items.map((item) => item.id);
  const assigned = new Set(consignment.line_item_ids);

  if (
    option.description !==
      (process.env.PICKUP_SHIPPING_METHOD_NAME?.trim() || 'Pick up at warehouse') ||
    new Set(lineItemIds).size !== lineItemIds.length ||
    assigned.size !== lineItemIds.length ||
    assigned.size !== consignment.line_item_ids.length ||
    !lineItemIds.every((id) => assigned.has(id))
  )
    return;

  const [locations, fields] = await Promise.all([
    warehouseApi<unknown>(`inventory/locations?location_id:in=${warehouse.locationId}&limit=1`),
    warehouseApi<unknown>(
      `carts/${encodeURIComponent(cartId)}/metafields?namespace=bc_storefront&key=freight_fulfillment`,
    ),
  ]);
  const location = locationsSchema.safeParse(locations);

  if (!location.success || !hasSavedPickup(fields)) return;

  const addressProof = forneyAddress(location.data[0].address, consignment.address);

  if (!addressProof) return;

  return {
    cartId,
    locationId: warehouse.locationId,
    consignmentId: consignment.id,
    optionId: option.id,
    description: option.description,
    lineItemIds,
    address: addressProof,
  };
}

export type VerifiedInStorePickup = NonNullable<
  Awaited<ReturnType<typeof readVerifiedInStorePickup>>
>;
