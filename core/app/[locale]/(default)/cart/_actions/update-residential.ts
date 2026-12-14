'use server';

import { revalidateTag } from 'next/cache';
import { unstable_rethrow as rethrow } from 'next/navigation';

import { TAGS } from '~/client/tags';
import { ResidentialError, saveResidential } from '~/lib/residential-delivery/server';

export async function updateResidential(cartId: string, displayedPrice: number, checked: boolean) {
  try {
    await saveResidential(cartId, checked, displayedPrice);
    revalidateTag(TAGS.cart, { expire: 0 });
    revalidateTag(TAGS.checkout, { expire: 0 });

    return { ok: true as const };
  } catch (error) {
    rethrow(error);

    return {
      ok: false as const,
      error:
        error instanceof ResidentialError
          ? error.message
          : 'Unable to save residential delivery. Please retry.',
    };
  }
}
