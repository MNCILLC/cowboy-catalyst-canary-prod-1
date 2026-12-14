import 'server-only';

import { z } from 'zod';

import { getSessionCustomerAccessToken } from '~/auth';
import { client } from '~/client';
import { graphql } from '~/client/graphql';
import { getCartId } from '~/lib/cart';

import {
  feeMatches,
  isWarehousePickup,
  reconcileFee,
  residentialKey,
  residentialPrice,
  residentialSource,
  savedPrice,
} from './policy';

async function management(path: string, method = 'GET', body?: unknown) {
  const token = process.env.BIGCOMMERCE_ACCESS_TOKEN;
  const hash = process.env.BIGCOMMERCE_STORE_HASH;

  if (!token || !hash) throw new Error('Missing BigCommerce credentials.');

  const response = await fetch(`https://api.bigcommerce.com/stores/${hash}/v3/${path}`, {
    method,
    headers: {
      'X-Auth-Token': token,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) throw new Error('BigCommerce request failed.');

  return response;
}

async function getResidentialPrice() {
  // Storefront-only installations have no management access to fees or store settings.
  if (!process.env.BIGCOMMERCE_ACCESS_TOKEN) return null;

  const fields = [];
  const schema = z.object({
    data: z.array(z.object({ namespace: z.string(), key: z.string(), value: z.string() })),
  });

  for (let page = 1; page <= 20; page += 1) {
    // Each request depends on the previous page being full.
    // eslint-disable-next-line no-await-in-loop
    const response = await management(`store/metafields?namespace=ofo&limit=250&page=${page}`);
    // eslint-disable-next-line no-await-in-loop
    const { data } = schema.parse(await response.json());

    fields.push(...data);
    if (data.length < 250) return residentialPrice(fields);
  }

  throw new Error('Incomplete store settings.');
}

export class ResidentialError extends Error {}

export async function deliveryPrice() {
  try {
    return await getResidentialPrice();
  } catch {
    throw new ResidentialError('Unable to verify delivery settings. Please retry.');
  }
}

const query = graphql(`
  query ResidentialDelivery($cartId: String!) {
    site {
      cart(entityId: $cartId) {
        entityId
        currencyCode
        lineItems {
          physicalItems {
            entityId
          }
        }
        metafields(namespace: "bc_storefront", keys: ["residential_delivery"], first: 1) {
          edges {
            node {
              entityId
              value
            }
          }
        }
      }
      checkout(entityId: $cartId) {
        entityId
        shippingConsignments {
          selectedShippingOption {
            type
          }
        }
        fees {
          id
          source
          cost {
            value
          }
        }
      }
    }
  }
`);
const CreateResidential = graphql(`
  mutation CreateResidential($input: CreateCartMetafieldInput!) {
    cart {
      createCartMetafield(input: $input) {
        metafield {
          entityId
          value
        }
        errors {
          __typename
        }
      }
    }
  }
`);
const UpdateResidential = graphql(`
  mutation UpdateResidential($input: UpdateCartMetafieldInput!) {
    cart {
      updateCartMetafield(input: $input) {
        metafield {
          entityId
          value
        }
        errors {
          __typename
        }
      }
    }
  }
`);

async function readDelivery(cartId: string) {
  const customerAccessToken = await getSessionCustomerAccessToken();
  const { data } = await client.fetch({
    document: query,
    variables: { cartId },
    customerAccessToken,
    fetchOptions: { cache: 'no-store' },
  });
  const { cart, checkout } = data.site;

  if (cart?.entityId !== cartId || checkout?.entityId !== cartId) throw new Error('Cart changed.');

  const pickup = checkout.shippingConsignments?.some((item) =>
    isWarehousePickup(item.selectedShippingOption?.type),
  );
  const field = cart.metafields.edges?.[0]?.node;

  return {
    cartId,
    customerAccessToken,
    field,
    fees: checkout.fees,
    eligible: cart.currencyCode === 'USD' && cart.lineItems.physicalItems.length > 0 && !pickup,
  };
}

type Delivery = Awaited<ReturnType<typeof readDelivery>>;

async function writeSelection({ cartId, field, customerAccessToken }: Delivery, cents: number) {
  const data = { key: residentialKey, value: String(cents) };

  if (field?.value === data.value || (!field && cents === 0)) return;

  const result = field
    ? (
        await client.fetch({
          document: UpdateResidential,
          variables: { input: { cartEntityId: cartId, metafieldEntityId: field.entityId, data } },
          customerAccessToken,
          fetchOptions: { cache: 'no-store' },
        })
      ).data.cart.updateCartMetafield
    : (
        await client.fetch({
          document: CreateResidential,
          variables: { input: { cartEntityId: cartId, data } },
          customerAccessToken,
          fetchOptions: { cache: 'no-store' },
        })
      ).data.cart.createCartMetafield;

  if (result.errors.length || result.metafield?.value !== data.value)
    throw new Error('Delivery preference did not save.');
}

async function syncDelivery(state: Delivery, cents: number) {
  const { cartId, fees } = state;

  if (cartId !== (await getCartId())) throw new Error('Cart changed.');

  if ((state.field?.value ?? '0') === String(cents) && feeMatches(fees, cents)) return;

  const path = `checkouts/${z.string().uuid().parse(cartId)}/fees`;

  await writeSelection(state, cents);
  await reconcileFee(fees, cents, async (method, body) => {
    await management(path, method, body);
  });

  const confirmed = await readDelivery(cartId);

  if (
    (cents && !confirmed.eligible) ||
    (confirmed.field?.value ?? '0') !== String(cents) ||
    !feeMatches(confirmed.fees, cents)
  )
    throw new Error('Delivery changed. Retry.');
}

export async function saveResidential(cartId: string, checked: boolean, displayedPrice: number) {
  if (typeof checked !== 'boolean' || cartId !== (await getCartId()))
    throw new ResidentialError('Reload the cart and try again.');

  const [price, state] = await Promise.all([deliveryPrice(), readDelivery(cartId)]);

  if (checked && (!price || !state.eligible || price !== displayedPrice))
    throw new ResidentialError(
      'Delivery options changed. Reload the cart to confirm the current price.',
    );
  await syncDelivery(state, checked && price ? Math.round(price * 100) : 0);
}

export async function prepareResidentialCheckout(cartId: string, price: number | null) {
  try {
    const state = await readDelivery(cartId);

    if (!state.field && !state.fees.some((fee) => fee.source === residentialSource)) return;

    const selected = price && state.eligible ? savedPrice(state.field?.value) : 0;

    if (selected && selected !== price)
      throw new ResidentialError(
        'The residential delivery fee changed. Confirm the new amount in your cart.',
      );
    await syncDelivery(state, Math.round(selected * 100));
  } catch (error) {
    if (error instanceof ResidentialError) throw error;
    throw new ResidentialError('Unable to confirm residential delivery. Retry from the cart.');
  }
}
