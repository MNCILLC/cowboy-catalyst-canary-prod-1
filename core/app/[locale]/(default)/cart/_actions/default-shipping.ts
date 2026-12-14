'use server';

import { unstable_rethrow as rethrow } from 'next/navigation';

import { getCartId } from '~/lib/cart';
import { defaultShippingRate } from '~/lib/residential-delivery/policy';
import { deliveryPrice } from '~/lib/residential-delivery/server';

import { getCart, getShippingCountries } from '../page-data';

import { addShippingCost } from './add-shipping-cost';
import { addCheckoutShippingConsignments } from './add-shipping-info';

async function initialize(cartId: string) {
  if (cartId !== (await getCartId())) return;

  const [
    price,
    {
      site: { cart, checkout },
    },
  ] = await Promise.all([deliveryPrice(), getCart({ cartId })]);

  if (
    !price ||
    cart?.entityId !== cartId ||
    checkout?.entityId !== cartId ||
    cart.currencyCode !== 'USD' ||
    !cart.lineItems.physicalItems.length ||
    typeof checkout.version !== 'number'
  )
    return;

  const consignments = checkout.shippingConsignments ?? [];

  if (consignments.length > 1 || consignments[0]?.selectedShippingOption) return;

  if (consignments.length === 1) return checkout;

  // A country-level quote is sufficient for OFO. Never invent a customer's address.
  const countries = await getShippingCountries();
  const countryCode = countries.length === 1 ? countries[0]?.code : undefined;

  if (!countryCode) return;

  return addCheckoutShippingConsignments({
    checkoutEntityId: cartId,
    version: checkout.version,
    address: { countryCode },
    lineItems: cart.lineItems.physicalItems.map((item) => ({
      lineItemEntityId: item.entityId,
      quantity: item.quantity,
    })),
  });
}

export async function defaultShipping(cartId: string) {
  try {
    const checkout = await initialize(cartId);
    const consignments = checkout?.shippingConsignments ?? [];
    const consignment = consignments[0];

    if (
      typeof checkout?.version !== 'number' ||
      checkout.entityId !== cartId ||
      consignments.length !== 1 ||
      !consignment ||
      consignment.selectedShippingOption
    )
      return;

    const option = defaultShippingRate(consignment.availableShippingOptions ?? []);

    if (!option) return;
    await addShippingCost({
      checkoutEntityId: cartId,
      version: checkout.version,
      consignmentEntityId: consignment.entityId,
      shippingOptionEntityId: option.entityId,
    });
  } catch (error) {
    rethrow(error);
    // A failed estimate or concurrent cart edit leaves the standard shipping form available.
  }
}
