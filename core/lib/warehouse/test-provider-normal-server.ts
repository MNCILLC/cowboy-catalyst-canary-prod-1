import 'server-only';

import { Redis } from '@upstash/redis';
import { z } from 'zod';

import { warehouseApi } from './api';
import { getWarehouseConfiguration } from './config';
import type { VerifiedInStorePickup } from './in-store-pickup';
import type { Warehouse } from './policy';
import { sameCheckout, submissionReady, submissionSnapshot } from './submission';
import { claimTestProviderAttempt, testProviderDenied } from './test-provider';
import { readTestPaymentMethods } from './test-provider-method';
import {
  bigCommercePaymentsCard,
  directCardPolicy,
  type NormalTestProviderPolicy,
  paymentAuthorization,
  readNormalTestProviderPolicy,
  testProviderHash,
  type WarehouseGrantPolicy,
  type WarehousePaymentClaim,
  type WarehousePaymentMethod,
} from './test-provider-normal';
import type { TestCheckout, TestProviderInput } from './test-provider-server';
import { validateWarehouseCheckout } from './validation';

type SubmissionScope = Omit<TestProviderInput, 'claim' | 'checkClaim'> & {
  verifiedInStorePickup?: VerifiedInStorePickup;
};

const sandboxStoreHash = '3olkgrdpfq';
const sandboxChannelId = 1912525;

function isSandboxCowboy(scope: { storeHash: string; channelId: number }) {
  return scope.storeHash === sandboxStoreHash && scope.channelId === sandboxChannelId;
}

function normalCheckoutEligible(
  checkout: TestCheckout,
  policy: { channelId: number; currencies: readonly string[] },
  input: SubmissionScope,
  warehouse: Warehouse,
) {
  const items = checkout.cart.line_items;

  if (
    checkout.id !== input.cartId ||
    checkout.order_id ||
    checkout.cart.channel_id !== policy.channelId ||
    !Number.isSafeInteger(checkout.cart.customer_id) ||
    checkout.cart.customer_id < 0 ||
    !policy.currencies.includes(checkout.cart.currency.code) ||
    !Number.isFinite(checkout.grand_total) ||
    checkout.grand_total <= 0 ||
    items.physical_items.some(
      (item) => !Number.isSafeInteger(item.quantity) || item.quantity < 1,
    ) ||
    items.digital_items?.length ||
    items.custom_items?.length ||
    items.gift_certificates?.length
  )
    return false;

  return submissionReady(warehouse, checkout, input.verifiedInStorePickup);
}

function normalWarehouse(
  policy: NormalTestProviderPolicy,
  input: SubmissionScope,
  configuration: ReturnType<typeof getWarehouseConfiguration>,
) {
  const warehouse = configuration.warehouses.find((entry) => entry.id === input.warehouseId);

  if (
    (configuration.mode !== 'staging' && configuration.mode !== 'development') ||
    (policy.allowLocalCheck && configuration.mode !== 'development') ||
    ((policy.allowHostedSandboxCheck ||
      policy.allowHostedSandboxCardPreview ||
      policy.allowHostedSandboxCardSubmission) &&
      (configuration.mode !== 'staging' ||
        !isSandboxCowboy(configuration) ||
        input.origin !== 'https://sandboxcatalystcheckout.mncillc.com')) ||
    policy.storeHash !== configuration.storeHash ||
    policy.channelId !== configuration.channelId ||
    !policy.origins.includes(input.origin) ||
    !configuration.checkoutOrigins.includes(input.origin) ||
    !policy.warehouseIds.includes(input.warehouseId) ||
    !warehouse
  )
    throw testProviderDenied();

  return warehouse;
}

async function nativeSandboxMethods(
  policy: NormalTestProviderPolicy,
  usingStandardCard: boolean,
  attempt?: WarehousePaymentClaim,
) {
  const methods = await readTestPaymentMethods(policy.storeHash).catch((error: unknown) => {
    if (!usingStandardCard) throw error;

    // V2 verifies Check and the Test provider. Standard cards have independent evidence.
    return { testProvider: false, check: false };
  });
  const checkEnabled = (policy.allowLocalCheck || policy.allowHostedSandboxCheck) && methods.check;

  if (attempt?.methodId === 'cheque' && !checkEnabled)
    throw testProviderDenied('Check is unavailable.');
  // Hosted Check requires a verified Test provider; the card preview uses GraphQL and V3.
  if (usingStandardCard && policy.allowHostedSandboxCheck && !methods.testProvider) return [];

  if (
    !methods.testProvider &&
    (policy.allowHostedSandboxCheck ||
      attempt?.methodId === 'bigpaypay' ||
      (!checkEnabled && !usingStandardCard))
  )
    throw testProviderDenied('The Test payment provider could not be verified in test mode.');

  const available: WarehousePaymentMethod[] = [];

  if (methods.testProvider)
    available.push({ methodId: 'bigpaypay', gatewayId: null, testMode: true });
  if (checkEnabled) available.push({ methodId: 'cheque', gatewayId: null });

  return available;
}

function cardMappingForRequest(
  policy: NormalTestProviderPolicy,
  mode: ReturnType<typeof getWarehouseConfiguration>['mode'],
  legacy: boolean,
  attempt?: WarehousePaymentClaim,
): NormalTestProviderPolicy['localCardPreview'] {
  if (legacy) return undefined;

  let mapping = mode === 'development' ? policy.localCardPreview : undefined;

  if (
    mode === 'staging' &&
    (policy.allowHostedSandboxCardPreview || policy.allowHostedSandboxCardSubmission)
  ) {
    mapping = { ...bigCommercePaymentsCard, allowClaim: policy.allowHostedSandboxCardSubmission };
  }

  if (!attempt) return mapping;

  return mapping?.allowClaim &&
    isSandboxCowboy(policy) &&
    attempt.methodId === mapping.methodId &&
    attempt.gatewayId === mapping.gatewayId
    ? mapping
    : undefined;
}

async function enabledMethods(
  policy: NormalTestProviderPolicy,
  checkout: TestCheckout,
  mode: ReturnType<typeof getWarehouseConfiguration>['mode'],
  legacy: boolean,
  attempt?: WarehousePaymentClaim,
) {
  const mapping = cardMappingForRequest(policy, mode, legacy, attempt);
  const usingStandardCard = mapping?.gatewayId === null;
  let available = await nativeSandboxMethods(policy, usingStandardCard, attempt);

  // The standard card requires its own discovery even when hosted Check is off.
  const filterSandboxMethods =
    mode === 'development' ? isSandboxCowboy(policy) : policy.allowHostedSandboxCheck;

  if (filterSandboxMethods || usingStandardCard) {
    const { discoverSandboxPaymentMethods } = await import('./sandbox-payment-discovery');
    const discovered = await discoverSandboxPaymentMethods(
      policy.channelId,
      checkout.cart.currency.code,
    );

    if (filterSandboxMethods)
      available = available.filter((method) => discovered.has(method.methodId));
    if (usingStandardCard && !discovered.has(bigCommercePaymentsCard.methodId)) return available;
  }

  if (mapping) {
    const card = await readCheckoutCardMethod(checkout.id, mapping);

    if (card) {
      if (policy.allowHostedSandboxCardSubmission) card.allowSubmission = true;
      available.push(card);
    }
  }

  return available;
}

const directOfflineMethods = ['cheque', 'bankdeposit'] as const;
const directMethodIds = new Set<string>([
  bigCommercePaymentsCard.methodId,
  ...directOfflineMethods,
]);

function directPaymentWarehouse(
  config: ReturnType<typeof getWarehouseConfiguration>,
  input: SubmissionScope,
  attempt?: WarehousePaymentClaim,
) {
  if (
    (config.mode !== 'development' && config.mode !== 'staging') ||
    config.storeHash !== directCardPolicy.storeHash ||
    config.channelId !== directCardPolicy.channelId ||
    input.origin !== directCardPolicy.origin ||
    !config.checkoutOrigins.includes(input.origin) ||
    process.env.WAREHOUSE_DIRECT_STANDARD_CARD_ENABLED !== 'true' ||
    readNormalTestProviderPolicy(process.env.WAREHOUSE_TEST_PROVIDER_POLICY) ||
    process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION ||
    process.env.WAREHOUSE_CHECK_TEST_AUTHORIZATION ||
    (attempt && (!directMethodIds.has(attempt.methodId) || attempt.gatewayId !== null))
  )
    throw testProviderDenied('Direct payment authorization is unavailable.');

  const warehouse = config.warehouses.find((entry) => entry.id === input.warehouseId);

  if (!warehouse) throw testProviderDenied('The cart warehouse is unavailable.');

  return warehouse;
}

async function directPaymentMethods(checkout: TestCheckout) {
  const { discoverSandboxPaymentMethods } = await import('./sandbox-payment-discovery');
  const discovered = await discoverSandboxPaymentMethods(
    directCardPolicy.channelId,
    checkout.cart.currency.code,
  );
  const billing = checkout.billing_address;
  const hasBilling = Boolean(
    billing?.first_name?.trim() &&
      billing.address1?.trim() &&
      billing.city?.trim() &&
      billing.country_code?.trim(),
  );
  const channelOffersCard = discovered.has(bigCommercePaymentsCard.methodId);

  // V3 verifies cards for a checkout. Offline methods are identified by channel
  // discovery and their native enabled codes in V2.
  const [card, offline] = await Promise.all([
    channelOffersCard && hasBilling
      ? readCheckoutCardMethod(checkout.id, bigCommercePaymentsCard)
      : undefined,
    directOfflineMethods.some((id) => discovered.has(id))
      ? readTestPaymentMethods(directCardPolicy.storeHash).catch(() => undefined)
      : undefined,
  ]);
  const available: WarehousePaymentMethod[] = card ? [{ ...card, allowSubmission: true }] : [];

  if (channelOffersCard && !hasBilling)
    available.push({
      methodId: bigCommercePaymentsCard.methodId,
      gatewayId: null,
      allowSubmission: false,
    });

  if (offline?.check && discovered.has('cheque'))
    available.push({ methodId: 'cheque', gatewayId: null, allowSubmission: true });
  if (offline?.bankDeposit && discovered.has('bankdeposit'))
    available.push({ methodId: 'bankdeposit', gatewayId: null, allowSubmission: true });

  return available;
}

const acceptedCardsSchema = z.array(
  z.object({ id: z.string(), type: z.string(), test_mode: z.boolean().optional() }),
);

async function readCheckoutCardMethod(
  cartId: string,
  mapping: NonNullable<NormalTestProviderPolicy['localCardPreview']>,
): Promise<WarehousePaymentMethod | undefined> {
  try {
    const rows = acceptedCardsSchema.parse(
      await warehouseApi<unknown>(`payments/methods?checkout_id=${encodeURIComponent(cartId)}`),
    );
    const matches = rows.filter((row) => row.id === mapping.v3Id);

    if (matches.length === 1 && matches[0]?.type === 'card') {
      const { test_mode: testMode } = matches[0];

      // Gateway-bound fixture cards are eligible only in test mode.
      if (testMode || mapping.gatewayId === null)
        return {
          methodId: mapping.methodId,
          gatewayId: mapping.gatewayId,
          ...(testMode && { testMode: true }),
        };
    }
  } catch {
    // The existing Check and Test offers have independent evidence from V2.
  }

  return undefined;
}

async function assertCheckoutCurrent(input: SubmissionScope, checkout: TestCheckout) {
  const latest = await warehouseApi<TestCheckout>(`checkouts/${encodeURIComponent(input.cartId)}`);

  if (!sameCheckout(latest, checkout))
    throw testProviderDenied(
      input.submission
        ? 'Checkout changed during test authorization.'
        : 'Your checkout details changed while we were verifying them. Select Retry verification to continue.',
    );
}

function assertPolicyCurrent(
  policy: NormalTestProviderPolicy,
  configuration: ReturnType<typeof getWarehouseConfiguration>,
) {
  // Recheck policy and deployment scope after all async reads. Disabling or rotating revokes grants.
  if (
    JSON.stringify(readNormalTestProviderPolicy(process.env.WAREHOUSE_TEST_PROVIDER_POLICY)) !==
      JSON.stringify(policy) ||
    process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION ||
    process.env.WAREHOUSE_CHECK_TEST_AUTHORIZATION ||
    JSON.stringify(getWarehouseConfiguration()) !== JSON.stringify(configuration)
  )
    throw testProviderDenied();
}

async function recordAttempt(policy: WarehouseGrantPolicy, cartId: string, fingerprint: string) {
  const redis = new Redis({
    url: process.env.WAREHOUSE_REDIS_URL ?? '',
    token: process.env.WAREHOUSE_REDIS_TOKEN ?? '',
    retry: false,
    enableAutoPipelining: false,
    automaticDeserialization: false,
    enableTelemetry: false,
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });

  await claimTestProviderAttempt(
    redis,
    process.env.WAREHOUSE_REDIS_NAMESPACE ?? '',
    {
      id: policy.id,
      storeHash: policy.storeHash,
      channelId: policy.channelId,
      cartId,
    },
    fingerprint,
  );
}

function currentPaymentPolicy(legacy: boolean, attempt?: WarehousePaymentClaim) {
  if (process.env.BIGCOMMERCE_STORE_HASH !== directCardPolicy.storeHash) {
    const policy = readNormalTestProviderPolicy(process.env.WAREHOUSE_TEST_PROVIDER_POLICY);

    if (
      policy &&
      (process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION ||
        process.env.WAREHOUSE_CHECK_TEST_AUTHORIZATION ||
        (attempt?.methodId === 'cheque' &&
          !(policy.allowLocalCheck || policy.allowHostedSandboxCheck)))
    )
      throw testProviderDenied();

    return policy;
  }

  if (!legacy && process.env.WAREHOUSE_DIRECT_STANDARD_CARD_ENABLED === 'true')
    return directCardPolicy;

  return undefined;
}

// The route authenticates the cart capability and checks recovery before entering here.
// Offers never consume a claim. Native SDK submission remains outside this backend.
export async function authorizeWarehousePayment(
  input: SubmissionScope,
  attempt?: WarehousePaymentClaim,
  legacy = false,
) {
  const policy = currentPaymentPolicy(legacy, attempt);

  if (!policy) {
    if (attempt) throw testProviderDenied('The selected payment method is unavailable.');

    return { paymentAuthorizations: [] };
  }

  const configuration = getWarehouseConfiguration();
  const warehouse =
    'origin' in policy
      ? directPaymentWarehouse(configuration, input, attempt)
      : normalWarehouse(policy, input, configuration);

  const checkout = await warehouseApi<TestCheckout>(
    `checkouts/${encodeURIComponent(input.cartId)}`,
  );

  if (
    !normalCheckoutEligible(checkout, policy, input, warehouse) ||
    ('origin' in policy && (checkout.cart.customer_id <= 0 || checkout.cart.id !== input.cartId))
  ) {
    if (attempt) throw testProviderDenied('This cart is unavailable for card authorization.');

    return { paymentAuthorizations: [] };
  }

  const snapshot = submissionSnapshot(checkout);

  const binding = {
    origin: input.origin,
    cartId: input.cartId,
    revision: input.revision,
    warehouseId: input.warehouseId,
    customerId: checkout.cart.customer_id,
    currency: checkout.cart.currency.code,
    snapshotHash: testProviderHash(snapshot),
  };
  const secret = () => process.env.WAREHOUSE_VALIDATION_SECRET ?? '';

  if (
    attempt &&
    (!input.submission || JSON.stringify(input.submission) !== JSON.stringify(snapshot))
  )
    throw testProviderDenied();

  // Includes current warehouse revision, location stock and completed fulfillment.
  await validateWarehouseCheckout(
    input.token,
    input.origin,
    input.cartId,
    input.revision,
    undefined,
    snapshot,
  );

  const methods =
    'origin' in policy
      ? await directPaymentMethods(checkout)
      : await enabledMethods(policy, checkout, configuration.mode, legacy, attempt);

  await assertCheckoutCurrent(input, checkout);

  if ('origin' in policy) {
    const latestConfig = getWarehouseConfiguration();

    directPaymentWarehouse(latestConfig, input, attempt);
    if (JSON.stringify(latestConfig) !== JSON.stringify(configuration)) throw testProviderDenied();
  } else {
    assertPolicyCurrent(policy, configuration);
  }

  if (!attempt) {
    return {
      paymentAuthorizations: methods.map((method) =>
        paymentAuthorization(policy, binding, method, secret(), undefined, legacy),
      ),
    };
  }

  const selected = methods.find(
    (method) => method.methodId === attempt.methodId && method.gatewayId === attempt.gatewayId,
  );

  if (!selected) throw testProviderDenied('The selected payment method is unavailable.');

  const authorization = paymentAuthorization(policy, binding, selected, secret(), attempt, legacy);

  await recordAttempt(
    policy,
    input.cartId,
    JSON.stringify({
      submission: snapshot,
      methodId: selected.methodId,
      ...((selected.gatewayId !== null ||
        selected.methodId === bigCommercePaymentsCard.methodId) && {
        gatewayId: selected.gatewayId,
      }),
    }),
  );

  return { paymentAuthorizations: [authorization], paymentClaimed: true };
}
