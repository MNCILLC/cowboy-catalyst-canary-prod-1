import { unstable_rethrow as rethrow } from 'next/navigation';
import { Suspense } from 'react';

import { OtherCartNotice } from '@/vibes/soul/sections/cart/other-cart-notice';
import { getOtherCartPoints } from '~/lib/loyalty/server';

import { releaseOtherPoints } from '../_actions/loyalty-points';

async function Reservations() {
  try {
    const summary = await getOtherCartPoints();

    if (!summary) return null;

    return <OtherCartNotice action={releaseOtherPoints} summary={summary} />;
  } catch (error) {
    rethrow(error);

    return (
      <p className="my-4 text-sm" role="status">
        We couldn’t check for points on other carts. Refresh to try again.
      </p>
    );
  }
}

export function OtherCartPoints() {
  return (
    <Suspense fallback={null}>
      <Reservations />
    </Suspense>
  );
}
