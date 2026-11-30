import 'server-only';

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

import { testProviderDenied } from './test-provider';

// Observed together on a USD checkout. The standard SDK card form has no gateway ID.
export const bigCommercePaymentsCard = {
  graphqlId: 'bigcommerce_payments.credit_card',
  v3Id: 'bigcommerce_payments.card',
  methodId: 'bigcommerce_payments_creditcards',
  gatewayId: null,
} as const;

const originSchema = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);

    return url.protocol === 'https:' && url.origin === value;
  });
const policySchema = z.object({
  enabled: z.literal(true),
  version: z.literal(1),
  id: z.string().uuid(),
  methodId: z.literal('bigpaypay'),
  testMode: z.literal(true),
  allowLocalCheck: z.boolean().optional(),
  allowHostedSandboxCheck: z.boolean().optional(),
  allowHostedSandboxCardPreview: z.boolean().optional(),
  allowHostedSandboxCardSubmission: z.boolean().optional(),
  localCardPreview: z
    .union([
      z
        .object({
          v3Id: z.literal(bigCommercePaymentsCard.v3Id),
          methodId: z.literal(bigCommercePaymentsCard.methodId),
          gatewayId: z.null(),
          allowClaim: z.boolean().optional(),
        })
        .strict(),
      z
        .object({
          v3Id: z
            .string()
            .min(1)
            .max(128)
            .refine((id) => !id.startsWith('bigcommerce_payments.')),
          methodId: z
            .string()
            .min(1)
            .max(128)
            .refine(
              (id) =>
                !['cheque', 'bigpaypay'].includes(id) && !id.startsWith('bigcommerce_payments'),
            ),
          gatewayId: z.string().min(1).max(128),
          allowClaim: z.boolean().optional(),
        })
        .strict(),
    ])
    .optional(),
  storeHash: z.string().min(1),
  channelId: z.number().int().positive(),
  origins: z.array(originSchema).min(1),
  warehouseIds: z.array(z.string().min(1)).min(1),
  currencies: z.array(z.string().regex(/^[A-Z]{3}$/)).min(1),
  grantTtlSeconds: z.number().int().min(30).max(900),
});

// Accept saved policies from earlier deployments, but omit their retired caps
// from the effective policy and the hash used to sign new grants.
const savedPolicySchema = policySchema
  .extend({
    maxLineItems: z.number().int().min(1).max(100).optional(),
    maxQuantity: z.number().int().positive().safe().optional(),
    maxGrandTotal: z.number().finite().positive().optional(),
  })
  .strict()
  .pipe(policySchema);

export type NormalTestProviderPolicy = z.infer<typeof policySchema>;
// Production card authorization has its own scope and signing-policy fingerprint.
export const directCardPolicy = {
  id: 'cowboy-direct-standard-card-v1',
  storeHash: 'cujyjwkq5o',
  channelId: 1891700,
  origin: 'https://checkout.buycowboy.com',
  currencies: ['USD'],
  grantTtlSeconds: 120,
} as const;

export type WarehouseGrantPolicy = NormalTestProviderPolicy | typeof directCardPolicy;

export interface NormalTestProviderBinding {
  origin: string;
  cartId: string;
  revision: string;
  warehouseId: string;
  customerId: number;
  currency: string;
  snapshotHash: string;
}

export function readNormalTestProviderPolicy(encoded: string | undefined) {
  if (!encoded) return undefined;

  try {
    const value: unknown = JSON.parse(encoded);

    if (
      z
        .object({ enabled: z.literal(false) })
        .strict()
        .safeParse(value).success
    )
      return undefined;

    return savedPolicySchema.parse(value);
  } catch {
    throw testProviderDenied();
  }
}

export function testProviderHash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const cardPurpose = 'warehouse-normal-test-provider-v1';

function signedToken(payload: string, secret: string, purpose: string) {
  if (secret.length < 32) throw testProviderDenied();

  return `${payload}.${createHmac('sha256', `${purpose}:${secret}`).update(payload).digest('base64url')}`;
}

export const warehousePaymentMediaType = 'application/vnd.warehouse.payment.v1+json';

export interface WarehousePaymentMethod {
  methodId: string;
  gatewayId: string | null;
  testMode?: true;
  allowSubmission?: boolean;
}

export interface WarehousePaymentClaim {
  methodId: string;
  gatewayId: string | null;
  token: string;
  usesStoredInstrument: boolean;
  shouldSaveInstrument: boolean;
}

export function paymentAuthorization(
  policy: WarehouseGrantPolicy,
  binding: NormalTestProviderBinding,
  method: WarehousePaymentMethod,
  secret: string,
  claim?: WarehousePaymentClaim,
  legacy = false,
  now = Date.now(),
) {
  if (
    claim &&
    (method.allowSubmission === false ||
      claim.methodId !== method.methodId ||
      claim.gatewayId !== method.gatewayId ||
      claim.usesStoredInstrument ||
      claim.shouldSaveInstrument)
  )
    throw testProviderDenied();

  // Older hosted loaders sign the method into the purpose using one of these original names.
  // A token for mounting hosted fields can never become a claim after billing is saved.
  const scope =
    method.allowSubmission === false ? 'warehouse-payment-form-v1' : 'warehouse-payment-v1';
  let purpose = JSON.stringify([scope, method.methodId, method.gatewayId]);

  if (legacy) {
    if (method.gatewayId !== null) throw testProviderDenied();
    if (method.methodId === 'bigpaypay') purpose = cardPurpose;
    else if (method.methodId === 'cheque')
      purpose =
        'allowHostedSandboxCheck' in policy && policy.allowHostedSandboxCheck
          ? 'warehouse-hosted-sandbox-check-v1'
          : 'warehouse-local-check-v1';
    else throw testProviderDenied();
  }

  const grant = claim
    ? verifyToken(policy, binding, secret, purpose, claim.token, now)
    : issueToken(policy, binding, secret, purpose, now);

  return { version: 1 as const, ...method, ...grant };
}

function issueToken(
  policy: WarehouseGrantPolicy,
  binding: NormalTestProviderBinding,
  secret: string,
  purpose: string,
  now: number,
) {
  const issuedAt = Math.floor(now / 1000);
  const expiresAt = issuedAt + policy.grantTtlSeconds;
  const payload = Buffer.from(
    JSON.stringify({
      purpose,
      policyHash: testProviderHash(policy),
      binding,
      issuedAt,
      expiresAt,
    }),
  ).toString('base64url');

  return {
    token: signedToken(payload, secret, purpose),
    expiresAt,
  };
}

function verifyToken(
  policy: WarehouseGrantPolicy,
  binding: NormalTestProviderBinding,
  secret: string,
  purpose: string,
  token: string,
  now: number,
) {
  if (token.length > 4096) throw testProviderDenied();

  try {
    const payload = token.split('.')[0];

    if (!payload) throw testProviderDenied();

    const expected = Buffer.from(signedToken(payload, secret, purpose));
    const actual = Buffer.from(token);

    if (expected.length !== actual.length || !timingSafeEqual(actual, expected))
      throw testProviderDenied();

    const data = z
      .object({
        purpose: z.literal(purpose),
        policyHash: z.literal(testProviderHash(policy)),
        binding: z.unknown(),
        issuedAt: z.number().int().nonnegative(),
        expiresAt: z.number().int().positive(),
      })
      .strict()
      .parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    const seconds = Math.floor(now / 1000);

    if (
      JSON.stringify(data.binding) !== JSON.stringify(binding) ||
      data.issuedAt > seconds ||
      data.expiresAt <= seconds ||
      data.expiresAt - data.issuedAt !== policy.grantTtlSeconds
    )
      throw testProviderDenied();

    return {
      token,
      expiresAt: data.expiresAt,
    };
  } catch {
    throw testProviderDenied();
  }
}
