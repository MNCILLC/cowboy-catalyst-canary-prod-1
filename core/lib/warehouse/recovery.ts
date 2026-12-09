import 'server-only';

import { Redis } from '@upstash/redis';

import { warehouseApi } from './api';
import { WarehouseValidationError } from './authorization';
import { RELEASE_PRIOR_ATTEMPT_SCRIPT, testPaymentAttemptKey } from './check-test';
import { getWarehouseConfiguration } from './config';
import { directCardPolicy } from './test-provider-normal';
import { authenticateWarehouseAccess } from './validation';

async function singleAttemptPerCartEnabled() {
  const namespace = 'custom_checkout';
  const key = 'single_attempt_per_cart';

  try {
    const fields = await warehouseApi<Array<{ namespace: string; key: string; value: string }>>(
      `store/metafields?namespace=${namespace}&key:in=${key}&limit=2`,
    );

    if (Array.isArray(fields) && fields.length === 0) return false;

    const field = fields[0];

    return !(
      fields.length === 1 &&
      field?.namespace === namespace &&
      field.key === key &&
      field.value === 'false'
    );
  } catch {
    return true;
  }
}

export async function readSubmissionRecovery(
  token: string,
  origin: string,
  cartId: string,
  revision: string,
) {
  const claims = authenticateWarehouseAccess(token, origin, cartId, revision);

  const checkedAt = Date.now();
  const singleAttemptPerCart = await singleAttemptPerCartEnabled();
  const { mode } = getWarehouseConfiguration();

  if (
    mode !== 'staging' &&
    !(
      mode === 'development' &&
      (process.env.WAREHOUSE_TEST_PROVIDER_POLICY !== undefined ||
        claims.storeHash === directCardPolicy.storeHash)
    )
  )
    return { singleAttemptPerCart, reviewRequired: false };

  try {
    if (!process.env.WAREHOUSE_REDIS_URL || !process.env.WAREHOUSE_REDIS_TOKEN)
      throw new Error('Recovery storage is not configured.');

    const redis = new Redis({
      url: process.env.WAREHOUSE_REDIS_URL,
      token: process.env.WAREHOUSE_REDIS_TOKEN,
      retry: false,
      enableAutoPipelining: false,
      automaticDeserialization: false,
      enableTelemetry: false,
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    const key = testPaymentAttemptKey(process.env.WAREHOUSE_REDIS_NAMESPACE ?? '', claims);

    if (!singleAttemptPerCart) {
      await redis.eval(RELEASE_PRIOR_ATTEMPT_SCRIPT, [key], [checkedAt]);

      return { singleAttemptPerCart, reviewRequired: false };
    }

    return { singleAttemptPerCart, reviewRequired: (await redis.get(key)) !== null };
  } catch {
    // Disabled protection does not require recovery storage to authorize checkout.
    if (!singleAttemptPerCart) return { singleAttemptPerCart, reviewRequired: false };

    throw new WarehouseValidationError(
      'Cannot verify submission status. Do not place an order until verification is available.',
      503,
      'RECOVERY_UNAVAILABLE',
    );
  }
}
