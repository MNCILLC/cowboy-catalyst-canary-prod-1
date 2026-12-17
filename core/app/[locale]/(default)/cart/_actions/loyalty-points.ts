'use server';

import { refresh, revalidateTag } from 'next/cache';
import { unstable_rethrow as rethrow } from 'next/navigation';
import { z } from 'zod';

import { TAGS } from '~/client/tags';
import {
  changeLoyaltyPoints,
  LoyaltyCheckoutError,
  releaseOtherCartPoints,
} from '~/lib/loyalty/server';

export async function releaseOtherPoints(redemptionIds: string[]): Promise<LoyaltyActionState> {
  try {
    const { released, returnedPoints, deferred } = await releaseOtherCartPoints(redemptionIds);

    if (released > 0) {
      revalidateTag(TAGS.cart, { expire: 0 });
      revalidateTag(TAGS.checkout, { expire: 0 });
    }

    if (released === 0) {
      return {
        success: false,
        message: 'No points were released. Check the updated cart details or try again later.',
      };
    }

    const messages = [
      returnedPoints === released
        ? `${returnedPoints.toLocaleString('en-US')} points have been returned to your available balance.`
        : `Released ${released.toLocaleString('en-US')} points. Your available balance increased by ${returnedPoints.toLocaleString('en-US')} points after expiration and adjustments.`,
    ];

    if (deferred > 0) messages.push('Some reservations could not be released.');

    return { success: true, message: messages.join(' ') };
  } catch (error) {
    rethrow(error);

    return {
      success: false,
      message: 'We could not confirm the release. Check your points balance before trying again.',
    };
  } finally {
    refresh();
  }
}

export interface LoyaltyActionState {
  success: boolean;
  message: string;
}

export async function updateLoyaltyPoints(
  _previous: LoyaltyActionState,
  formData: FormData,
): Promise<LoyaltyActionState> {
  try {
    const action = z.enum(['redeem', 'remove']).parse(formData.get('action'));
    const points =
      action === 'redeem'
        ? z.coerce.number().int().min(1).max(1000000000).parse(formData.get('points'))
        : undefined;

    await changeLoyaltyPoints(action, points);
    revalidateTag(TAGS.cart, { expire: 0 });

    return {
      success: true,
      message:
        action === 'remove' ? 'Points removed from your cart.' : 'Points applied to your cart.',
    };
  } catch (error) {
    rethrow(error);

    let message = 'We could not update your points. Please retry shortly.';

    if (error instanceof LoyaltyCheckoutError) message = error.message;
    if (error instanceof z.ZodError)
      message = 'Enter a positive whole number of points within the displayed redemption range.';

    return { success: false, message };
  }
}
