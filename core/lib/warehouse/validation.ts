import 'server-only';

import { warehouseApi } from './api';
import {
  assertCurrentRecord,
  signValidationClaims,
  verifyValidationClaims,
  WarehouseRecord,
  WarehouseValidationError,
} from './authorization';
import { getWarehouseConfiguration, warehouseCheckoutOriginAllowed } from './config';
import {
  type InStorePickupCheckout,
  readVerifiedInStorePickup,
  type VerifiedInStorePickup,
} from './in-store-pickup';
import { getEnabledWarehouses } from './locations';
import { readWarehouseRecord } from './persistence';
import { type Warehouse, warehouseFulfillmentCompatible } from './policy';
import { checkWarehouseStock } from './server';
import {
  sameCheckout,
  type SubmissionCheckout,
  submissionMatches,
  submissionSnapshot,
  SubmissionSnapshot,
} from './submission';

function signingSecret() {
  const secret =
    process.env.WAREHOUSE_VALIDATION_SECRET ??
    process.env.AUTH_SECRET ??
    process.env.NEXTAUTH_SECRET;

  if (!secret || secret.length < 32)
    throw new WarehouseValidationError(
      'Warehouse validation signing is not configured.',
      503,
      'UNAVAILABLE',
    );

  return `warehouse-validation-v1:${secret}`;
}

export function createValidationAccess(
  record: WarehouseRecord,
  checkoutOrigin: string,
  storefrontOrigin: string,
) {
  if (!warehouseCheckoutOriginAllowed(checkoutOrigin))
    throw new WarehouseValidationError('Checkout origin is not allowed.', 401, 'UNAUTHORIZED');

  const endpoint = new URL(
    '/api/warehouse/validate',
    process.env.WAREHOUSE_VALIDATION_BASE_URL ?? storefrontOrigin,
  );

  if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(endpoint.hostname))
    throw new WarehouseValidationError('Warehouse validation requires HTTPS.', 503, 'UNAVAILABLE');

  const expiresAt = Math.floor(Date.now() / 1000) + 30 * 60;

  return {
    endpoint: endpoint.href,
    token: signValidationClaims(
      { ...record, purpose: 'warehouse-validation', origin: checkoutOrigin, exp: expiresAt },
      signingSecret(),
    ),
    revision: record.revision,
    expiresAt,
  };
}

type Checkout = SubmissionCheckout & InStorePickupCheckout & { order_id: number | null };

async function assertCheckoutUnchanged(
  checkout: Checkout,
  warehouse: Warehouse,
  pickup?: VerifiedInStorePickup,
) {
  const latest = await warehouseApi<Checkout>(`checkouts/${encodeURIComponent(checkout.id)}`);

  if (
    !sameCheckout(latest, checkout) ||
    (pickup && !(await readVerifiedInStorePickup(warehouse, checkout.id, latest)))
  )
    throw new WarehouseValidationError(
      'Checkout changed during verification. Review your checkout and retry.',
      409,
      'SUBMISSION_CONFLICT',
    );
}

function allowedClaims(token: string, origin: string) {
  const configuration = getWarehouseConfiguration();

  if (!warehouseCheckoutOriginAllowed(origin))
    throw new WarehouseValidationError('Checkout origin is not allowed.', 401, 'UNAUTHORIZED');

  const claims = verifyValidationClaims(token, signingSecret(), origin);

  if (
    (configuration.mode === 'staging' || configuration.mode === 'development') &&
    claims.channelId !== configuration.channelId
  )
    throw new WarehouseValidationError('Checkout channel is not allowed.', 401, 'UNAUTHORIZED');

  return claims;
}

// Authentication only: recovery must remain readable after cart conversion or warehouse edits.
// This does not authorize fulfillment or a new submission.
export function authenticateWarehouseAccess(
  token: string,
  origin: string,
  cartId: string,
  revision: string,
) {
  const claims = allowedClaims(token, origin);

  if (claims.storeHash !== process.env.BIGCOMMERCE_STORE_HASH || claims.cartId !== cartId)
    throw new WarehouseValidationError(
      'Checkout authorization does not match this cart.',
      401,
      'UNAUTHORIZED',
    );
  if (claims.revision !== revision)
    throw new WarehouseValidationError(
      'Checkout warehouse revision changed. Return to your cart.',
      409,
      'STALE_WAREHOUSE',
    );

  return claims;
}

export async function validateWarehouseCheckout(
  token: string,
  origin: string,
  cartId: string,
  revision: string,
  requestedMode?: 'pickup' | 'shipping',
  submission?: SubmissionSnapshot,
) {
  const claims = authenticateWarehouseAccess(token, origin, cartId, revision);

  const record = await readWarehouseRecord(cartId, claims.channelId);

  assertCurrentRecord(record, claims);

  const warehouse = (await getEnabledWarehouses()).find((w) => w.id === record?.warehouseId);

  if (!warehouse)
    throw new WarehouseValidationError(
      'This warehouse is no longer available.',
      409,
      'WAREHOUSE_UNAVAILABLE',
    );
  if (requestedMode === 'shipping' && !warehouse.allowShipping)
    throw new WarehouseValidationError(
      'This warehouse supports pickup only.',
      409,
      'FULFILLMENT_CONFLICT',
    );

  const checkout = await warehouseApi<Checkout>(`checkouts/${encodeURIComponent(cartId)}`);

  if (
    checkout.id !== cartId ||
    checkout.cart.id !== cartId ||
    checkout.cart.channel_id !== claims.channelId ||
    checkout.order_id
  )
    throw new WarehouseValidationError(
      'This checkout is no longer available.',
      409,
      'CART_CHANGED',
    );

  // Confirming pickup also refreshes the SDK configuration. Include the proof for the
  // currently selected rate on that preflight, even before preferences are saved again.
  const pickup = await readVerifiedInStorePickup(warehouse, cartId, checkout);

  if (submission && !submissionMatches(warehouse, checkout, submission, requestedMode, pickup))
    throw new WarehouseValidationError(
      'Checkout changed or fulfillment is incomplete. Review your cart and delivery choice before retrying.',
      409,
      'SUBMISSION_CONFLICT',
    );

  const items = checkout.cart.line_items.physical_items;

  if (!items.length)
    throw new WarehouseValidationError(
      'Your cart is empty. Return to the storefront.',
      409,
      'CART_CHANGED',
    );
  await checkWarehouseStock(
    warehouse,
    items.map((item) => ({
      productEntityId: item.product_id,
      variantEntityId: item.variant_id,
      quantity: item.quantity,
    })),
  );

  // Unselected consignments are drafts, including pickup invalidated by a cart edit.
  // A preflight validates the target mode; ordinary checks validate the actual result.
  if (
    !requestedMode &&
    !warehouseFulfillmentCompatible(
      warehouse,
      items.map((item) => item.id),
      checkout.consignments,
      pickup,
    )
  ) {
    throw new WarehouseValidationError(
      'Checkout fulfillment does not match your cart warehouse. Return to your cart.',
      409,
      'FULFILLMENT_CONFLICT',
    );
  }

  // Detect mutations while stock is being checked, including a changed pickup preference.
  if (submission) await assertCheckoutUnchanged(checkout, warehouse, pickup);

  assertCurrentRecord(await readWarehouseRecord(cartId, claims.channelId), claims);

  return {
    version: 1,
    cartId,
    revision: record?.revision,
    warehouse,
    allowedModes: warehouse.allowShipping ? ['shipping', 'pickup'] : ['pickup'],
    expiresAt: claims.exp,
    ...(pickup && { verifiedInStorePickup: pickup }),
    ...(submission ? { submission: submissionSnapshot(checkout) } : {}),
  };
}
