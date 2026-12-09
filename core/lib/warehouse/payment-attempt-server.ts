import 'server-only';

import { Redis } from '@upstash/redis';

import { type CheckTestPolicy, claimCheckTestAttempt } from './check-test';

export async function recordPaymentAttempt(
  input: { cartId: string; singleAttemptPerCart?: boolean },
  policy: Pick<CheckTestPolicy, 'id' | 'storeHash' | 'channelId'>,
  fingerprint: string,
) {
  if (input.singleAttemptPerCart === false) return;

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

  await claimCheckTestAttempt(
    redis,
    process.env.WAREHOUSE_REDIS_NAMESPACE ?? '',
    {
      id: policy.id,
      storeHash: policy.storeHash,
      channelId: policy.channelId,
      cartId: input.cartId,
    },
    fingerprint,
  );
}
