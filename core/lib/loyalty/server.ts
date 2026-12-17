import 'server-only';

import { createHmac, randomUUID } from 'node:crypto';
import { cache } from 'react';
import { z } from 'zod';

import { getSessionCustomerAccessToken } from '~/auth';
import { client } from '~/client';
import { graphql } from '~/client/graphql';
import { getCartId } from '~/lib/cart';

const CustomerQuery = graphql(`
  query LoyaltyCustomerQuery {
    customer {
      entityId
    }
  }
`);

const LoyaltyCartRemovalQuery = graphql(`
  query LoyaltyCartRemovalQuery($cartId: String!) {
    site {
      cart(entityId: $cartId) {
        version
        lineItems {
          physicalItems {
            entityId
            parentEntityId
          }
          digitalItems {
            entityId
            parentEntityId
          }
          giftCertificates {
            entityId
          }
          customItems {
            entityId
          }
        }
      }
    }
  }
`);

export const balanceSchema = z.object({
  enabled: z.boolean(),
  currency: z.string(),
  available: z.number().int().nonnegative(),
  nextExpiry: z.string().nullable(),
  expirations: z
    .array(
      z.object({
        expiresAt: z.string().datetime(),
        points: z.number().int().positive(),
      }),
    )
    .optional(),
  rules: z.object({
    minimum: z.number().int().positive(),
    maximum: z.number().int().positive(),
    centsPerPoint: z.number().int().positive(),
    pointsPerDollar: z.number().positive().default(1),
    expiryMonths: z.number().int().positive().default(12),
  }),
  redemption: z
    .object({ points: z.number(), phase: z.enum(['applying', 'active', 'removing']) })
    .nullable(),
});
export type LoyaltyBalance = z.infer<typeof balanceSchema>;

export class LoyaltyCheckoutError extends Error {}

export function loyaltyConfigured() {
  return Boolean(process.env.LOYALTY_APP_URL && process.env.LOYALTY_APP_SECRET);
}

const customerId = cache(async () => {
  const token = await getSessionCustomerAccessToken();

  if (!token) return 0;

  const { data } = await client.fetch({
    document: CustomerQuery,
    customerAccessToken: token,
    fetchOptions: { cache: 'no-store' },
  });

  return data.customer?.entityId ?? 0;
});

async function callLoyalty(body: Record<string, unknown>) {
  const store = process.env.BIGCOMMERCE_STORE_HASH;
  const secret = process.env.LOYALTY_APP_SECRET;
  const base = process.env.LOYALTY_APP_URL;

  if (!store || !secret || !base)
    throw new LoyaltyCheckoutError('Loyalty points are not configured.');

  const url = new URL(`/api/storefront/${store}`, base);

  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new LoyaltyCheckoutError('The loyalty connection requires HTTPS.');
  }

  const raw = JSON.stringify(body);
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const signature = createHmac('sha256', secret)
    .update(`${store}.${timestamp}.${nonce}.${raw}`)
    .digest('hex');
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-loyalty-timestamp': timestamp,
      'x-loyalty-nonce': nonce,
      'x-loyalty-signature': signature,
    },
    body: raw,
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const data: unknown = await response.json();

  if (!response.ok) {
    const error = z.object({ error: z.string() }).safeParse(data);

    throw new LoyaltyCheckoutError(
      error.success ? error.data.error : 'Loyalty points are temporarily unavailable.',
    );
  }

  return data;
}

export async function getLoyaltyBalance(): Promise<{
  balance: LoyaltyBalance;
  signedIn: boolean;
} | null> {
  if (!loyaltyConfigured()) return null;

  const id = await customerId();
  const cartId = await getCartId();
  const data = await callLoyalty({ action: 'balance', customerId: id, cartId });

  return { balance: balanceSchema.parse(data), signedIn: id > 0 };
}

const selection = z.array(z.string().uuid()).min(1).max(250);
const otherCartSchema = z.object({
  eligible: z.array(z.object({ id: z.string().uuid(), points: z.number().int().positive() })),
  protectedCarts: z.array(
    z.object({ points: z.number().int().positive(), until: z.number().int().positive() }),
  ),
  unavailable: z.number().int().nonnegative(),
});

export type OtherCartSummary = z.infer<typeof otherCartSchema>;

export async function getOtherCartPoints() {
  if (!loyaltyConfigured()) return null;

  const id = await customerId();

  if (!id) return null;

  return otherCartSchema.parse(
    await callLoyalty({
      action: 'other-carts',
      customerId: id,
      currentCartId: (await getCartId()) ?? null,
    }),
  );
}

export async function releaseOtherCartPoints(redemptionIds: string[]) {
  if (!loyaltyConfigured()) throw new LoyaltyCheckoutError('Loyalty points are not configured.');

  const id = await customerId();

  if (!id) throw new LoyaltyCheckoutError('Sign in to release points.');

  // Only reservation IDs from the notice may be selected. Always derive both
  // the shopper and the cart to exclude from the current server session.
  return z
    .object({
      released: z.number().int().nonnegative(),
      returnedPoints: z.number().int().nonnegative(),
      deferred: z.number().int().nonnegative(),
    })
    .parse(
      await callLoyalty({
        action: 'release-other-carts',
        customerId: id,
        currentCartId: (await getCartId()) ?? null,
        redemptionIds: selection.parse(redemptionIds),
      }),
    );
}

export async function changeLoyaltyPoints(action: 'redeem' | 'remove', points?: number) {
  const id = await customerId();
  const cartId = await getCartId();

  if (!id || !cartId)
    throw new LoyaltyCheckoutError('Sign in and add merchandise to your cart to use points.');

  // Customer and cart IDs always come from the server session, never form fields.
  return balanceSchema.parse(await callLoyalty({ action, customerId: id, cartId, points }));
}

// Release the reservation while the checkout still exists. A missing cart alone
// is never evidence that reserved points are safe to return (it may be an order).
export async function prepareLoyaltyForItemRemoval(cartId: string, lineItemEntityId: string) {
  if (!loyaltyConfigured()) return undefined;

  const token = await getSessionCustomerAccessToken();

  if (!token) return undefined;

  if (cartId !== (await getCartId())) {
    throw new LoyaltyCheckoutError('Return to your cart before removing items.');
  }

  const readCart = async () => {
    const { data } = await client.fetch({
      document: LoyaltyCartRemovalQuery,
      variables: { cartId },
      customerAccessToken: token,
      fetchOptions: { cache: 'no-store' },
    });
    const snapshot = data.site.cart;

    if (!snapshot)
      throw new LoyaltyCheckoutError('Your cart could not be found. Refresh and retry.');

    const version = snapshot.version;

    if (typeof version !== 'number' || !Number.isInteger(version)) {
      throw new LoyaltyCheckoutError('Your cart could not be verified. Refresh and retry.');
    }

    return { ...snapshot, version };
  };
  const cart = await readCart();
  const items = [
    ...cart.lineItems.physicalItems,
    ...cart.lineItems.digitalItems,
    ...cart.lineItems.giftCertificates,
    ...cart.lineItems.customItems,
  ];
  const emptiesCart =
    items.some((item) => item.entityId === lineItemEntityId) &&
    items.every(
      (item) =>
        item.entityId === lineItemEntityId ||
        ('parentEntityId' in item && item.parentEntityId === lineItemEntityId),
    );

  if (emptiesCart) {
    try {
      const id = await customerId();
      const balance = balanceSchema.parse(
        await callLoyalty({ action: 'balance', customerId: id, cartId }),
      );

      // Also clean up outstanding reservations when the program is disabled.
      if (balance.redemption) {
        const released = balanceSchema.parse(
          await callLoyalty({ action: 'remove', customerId: id, cartId }),
        );

        if (released.redemption) {
          throw new LoyaltyCheckoutError(
            'Your loyalty points are still reserved. Please retry shortly.',
          );
        }

        // Removing the discount changes the cart version. Read it again before
        // the version-fenced deletion; do not retry a conflicted deletion blindly.
        return (await readCart()).version;
      }
    } catch (error) {
      if (error instanceof LoyaltyCheckoutError) throw error;

      throw new LoyaltyCheckoutError(
        'We could not return your loyalty points. Your item has not been removed. Please retry shortly.',
      );
    }
  }

  // Fence even non-final removals: two tabs must not both decide another item
  // will remain and delete the cart without releasing its reservation.
  return cart.version;
}

export async function assertLoyaltyCheckout(cartId: string) {
  if (!loyaltyConfigured()) return;

  if (cartId !== (await getCartId())) {
    throw new LoyaltyCheckoutError('Return to your cart before checking out.');
  }

  try {
    await callLoyalty({ action: 'validate', customerId: await customerId(), cartId });
  } catch (error) {
    if (error instanceof LoyaltyCheckoutError) throw error;

    throw new LoyaltyCheckoutError(
      'We could not verify loyalty points. Please return to your cart and retry.',
    );
  }
}

export async function getOrderLoyaltyRedemption(orderId: number) {
  if (!loyaltyConfigured()) return null;

  try {
    const id = await customerId();

    if (!id) return null;

    const balance = balanceSchema.parse(await callLoyalty({ action: 'balance', customerId: id }));

    if (!balance.enabled) return null;

    const result = await callLoyalty({ action: 'order', customerId: id, orderId });

    return z
      .object({
        redemption: z
          .object({
            points: z.number().int().positive(),
            amount: z.number().positive(),
            currency: z.string(),
          })
          .nullable(),
      })
      .parse(result).redemption;
  } catch {
    // Order history remains available with the generic discount if the loyalty app is unavailable.
    return null;
  }
}

export const getAccountLoyaltyBalance = cache(async () => {
  if (!loyaltyConfigured()) return null;

  const id = await customerId();

  if (!id) return null;

  return balanceSchema.parse(await callLoyalty({ action: 'balance', customerId: id }));
});

export async function getAccountLoyaltyHistory(page = 1) {
  if (!loyaltyConfigured()) return null;

  const id = await customerId();

  if (!id) return null;

  return z
    .object({
      enabled: z.boolean(),
      entries: z.array(
        z.object({
          id: z.string(),
          type: z.enum(['earned', 'redeemed', 'adjusted', 'returned']),
          points: z.number().int(),
          date: z.string().datetime().nullable(),
          orderId: z.number().int().positive().nullable(),
          activity: z.string().optional(),
          legacy: z.boolean().optional(),
        }),
      ),
      page: z.number().int().positive(),
      pages: z.number().int().positive(),
      incomplete: z.boolean(),
    })
    .parse(await callLoyalty({ action: 'history', customerId: id, page }));
}
