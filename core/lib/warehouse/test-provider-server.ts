import 'server-only';

import { warehouseApi } from './api';
import type { CheckTestClaim } from './check-test';
import { getWarehouseConfiguration } from './config';
import { recordPaymentAttempt } from './payment-attempt-server';
import { type SubmissionCheckout, type SubmissionSnapshot, submissionSnapshot } from './submission';
import {
  readTestProviderPolicy,
  testProviderAuthorization,
  type TestProviderClaim,
  testProviderDenied,
  type TestProviderPolicy,
  verifyTestProviderClaim,
} from './test-provider';
import { assertTestProviderEnabled } from './test-provider-method';
import { authorizeWarehousePayment } from './test-provider-normal-server';
import { validateWarehouseCheckout } from './validation';

export interface TestCheckout extends SubmissionCheckout {
  id: string;
  order_id: number | null;
  billing_address?: {
    first_name?: string;
    address1?: string;
    city?: string;
    country_code?: string;
  } | null;
  cart: SubmissionCheckout['cart'] & {
    id: string;
    customer_id: number;
    channel_id: number;
    currency: { code: string };
    line_items: SubmissionCheckout['cart']['line_items'] & {
      digital_items?: unknown[];
      custom_items?: unknown[];
      gift_certificates?: unknown[];
    };
  };
}

function eligibleCheckout(checkout: TestCheckout, policy: TestProviderPolicy): boolean {
  const items = checkout.cart.line_items;
  const item = items.physical_items[0];

  return !(
    checkout.id !== policy.cartId ||
    checkout.order_id ||
    checkout.cart.customer_id !== policy.customerId ||
    checkout.cart.channel_id !== policy.channelId ||
    checkout.cart.currency.code !== policy.currency ||
    checkout.grand_total !== policy.grandTotal ||
    items.physical_items.length !== 1 ||
    !item ||
    item.product_id !== policy.productId ||
    item.variant_id !== policy.variantId ||
    item.quantity !== policy.quantity ||
    items.digital_items?.length ||
    items.custom_items?.length ||
    items.gift_certificates?.length
  );
}

function matchesScope(
  policy: TestProviderPolicy,
  input: { cartId: string; revision: string; warehouseId: string },
) {
  return (
    policy.cartId === input.cartId &&
    policy.revision === input.revision &&
    policy.warehouseId === input.warehouseId
  );
}

export interface TestProviderInput {
  token: string;
  origin: string;
  cartId: string;
  revision: string;
  warehouseId: string;
  singleAttemptPerCart?: boolean;
  submission?: SubmissionSnapshot;
  claim?: TestProviderClaim;
  checkClaim?: CheckTestClaim;
}

export async function authorizeTestProvider(input: TestProviderInput) {
  if (process.env.WAREHOUSE_TEST_PROVIDER_POLICY !== undefined) {
    const { checkClaim, claim, ...scope } = input;

    if (
      (checkClaim && claim) ||
      (checkClaim && checkClaim.methodId !== 'cheque') ||
      (claim && claim.methodId !== 'bigpaypay')
    )
      throw testProviderDenied();

    // Preserve the contract for pinned loaders that predate method-independent claims.
    const result = await authorizeWarehousePayment(
      scope,
      checkClaim
        ? { ...checkClaim, usesStoredInstrument: false, shouldSaveInstrument: false }
        : claim,
      true,
    );
    const check = result.paymentAuthorizations.find((grant) => grant.methodId === 'cheque');
    const card = result.paymentAuthorizations.find((grant) => grant.methodId === 'bigpaypay');

    return {
      ...(check && {
        checkTestAuthorization: {
          version: check.version,
          methodId: 'cheque' as const,
          token: check.token,
          expiresAt: check.expiresAt,
        },
      }),
      ...(card && {
        testProviderAuthorization: {
          version: card.version,
          methodId: 'bigpaypay' as const,
          testMode: true as const,
          token: card.token,
          expiresAt: card.expiresAt,
        },
      }),
      ...(result.paymentClaimed &&
        (check ? { checkTestClaimed: true } : { testProviderClaimed: true })),
    };
  }

  if (input.checkClaim) throw testProviderDenied();

  return authorizeCartTestProvider(input);
}

async function authorizeCartTestProvider(input: TestProviderInput) {
  const policy = readTestProviderPolicy(process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION);

  if (!policy) {
    if (input.claim) throw testProviderDenied();

    return {};
  }

  const configuration = getWarehouseConfiguration();

  if (
    configuration.mode !== 'staging' ||
    policy.storeHash !== configuration.storeHash ||
    policy.channelId !== configuration.channelId
  )
    throw testProviderDenied();

  if (!matchesScope(policy, input)) {
    if (input.claim) throw testProviderDenied();

    return {};
  }

  const checkout = await warehouseApi<TestCheckout>(
    `checkouts/${encodeURIComponent(input.cartId)}`,
  );

  if (!eligibleCheckout(checkout, policy)) {
    if (input.claim) throw testProviderDenied();

    return {};
  }

  await assertTestProviderEnabled(policy.storeHash);

  const secret = process.env.WAREHOUSE_VALIDATION_SECRET ?? '';
  const authorization = testProviderAuthorization(policy, input.origin, secret);

  if (!input.claim) return { testProviderAuthorization: authorization };
  if (
    !input.submission ||
    JSON.stringify(submissionSnapshot(checkout)) !== JSON.stringify(input.submission)
  )
    throw testProviderDenied();
  verifyTestProviderClaim(policy, input.origin, secret, input.claim);
  // Revalidate the exact snapshot immediately before the atomic attempt claim.
  await validateWarehouseCheckout(
    input.token,
    input.origin,
    input.cartId,
    input.revision,
    undefined,
    input.submission,
  );

  const latest = await warehouseApi<TestCheckout>(`checkouts/${encodeURIComponent(input.cartId)}`);

  if (JSON.stringify(latest) !== JSON.stringify(checkout))
    throw testProviderDenied('Checkout changed during test authorization.');
  // Read current policy again: revocation/configuration changes must fail closed.
  assertCartPolicyCurrent(policy);

  // Recheck immediately before claiming; unknown/live/missing provider state fails closed.
  await assertTestProviderEnabled(policy.storeHash);
  assertCartPolicyCurrent(policy);

  await recordPaymentAttempt(
    input,
    policy,
    JSON.stringify({ submission: input.submission, methodId: input.claim.methodId }),
  );

  return { testProviderAuthorization: authorization, testProviderClaimed: true };
}

function assertCartPolicyCurrent(policy: TestProviderPolicy) {
  if (
    process.env.WAREHOUSE_TEST_PROVIDER_POLICY !== undefined ||
    JSON.stringify(readTestProviderPolicy(process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION)) !==
      JSON.stringify(policy)
  )
    throw testProviderDenied();
}
