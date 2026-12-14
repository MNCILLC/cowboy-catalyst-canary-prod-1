'use server';

import { BigCommerceGQLError } from '@bigcommerce/catalyst-client';
import { parseWithZod } from '@conform-to/zod';
import { getTranslations } from 'next-intl/server';

import { shippingActionFormDataSchema } from '@/vibes/soul/sections/cart/schema';
import { ShippingFormState } from '@/vibes/soul/sections/cart/shipping-form';
import { getCartId } from '~/lib/cart';
import { isWarehousePickup, residentialSource } from '~/lib/residential-delivery/policy';
import { saveResidential } from '~/lib/residential-delivery/server';

import { getCart } from '../page-data';

import { addShippingCost } from './add-shipping-cost';
import {
  addCheckoutShippingConsignments,
  updateCheckoutShippingConsignment,
} from './add-shipping-info';

function shouldClearDelivery(
  method: string | undefined,
  fieldCount: number | undefined,
  fees: Array<{ source: string }>,
) {
  return (
    isWarehousePickup(method) &&
    (fieldCount || fees.some((fee) => fee.source === residentialSource))
  );
}

export const updateShippingInfo = async (
  prevState: Awaited<ShippingFormState>,
  formData: FormData,
): Promise<ShippingFormState> => {
  const t = await getTranslations('Cart.CheckoutSummary.Shipping');

  const submission = parseWithZod(formData, {
    schema: shippingActionFormDataSchema({ required_error: t('countryRequired') }),
  });

  const cartId = await getCartId();

  if (!cartId) {
    return { ...prevState, lastResult: submission.reply({ formErrors: [t('cartNotFound')] }) };
  }

  const cart = await getCart({ cartId });
  const checkout = cart.site.checkout;

  if (!checkout || !cart.site.cart) {
    return { ...prevState, lastResult: submission.reply({ formErrors: [t('cartNotFound')] }) };
  }

  const checkoutEntityId = checkout.entityId;

  if (!checkoutEntityId) {
    return { ...prevState, lastResult: submission.reply({ formErrors: [t('cartNotFound')] }) };
  }

  if (submission.status !== 'success') {
    return {
      ...prevState,
      lastResult: submission.reply(),
    };
  }

  const lineItems = [
    ...cart.site.cart.lineItems.physicalItems,
    ...cart.site.cart.lineItems.digitalItems,
  ].map((item) => ({
    lineItemEntityId: item.entityId,
    quantity: item.quantity,
  }));

  const shippingConsignment =
    checkout.shippingConsignments?.find((consignment) => consignment.selectedShippingOption) ||
    checkout.shippingConsignments?.[0];

  const shippingId = shippingConsignment?.entityId;

  switch (submission.value.intent) {
    case 'add-address': {
      try {
        const result = shippingId
          ? await updateCheckoutShippingConsignment({
              checkoutEntityId,
              address: {
                countryCode: submission.value.country,
                city: submission.value.city,
                stateOrProvince: submission.value.state,
                postalCode: submission.value.postalCode,
              },
              lineItems,
              shippingId,
            })
          : await addCheckoutShippingConsignments({
              checkoutEntityId,
              address: {
                countryCode: submission.value.country,
                city: submission.value.city,
                stateOrProvince: submission.value.state,
                postalCode: submission.value.postalCode,
              },
              lineItems,
            });

        const updatedShippingConsignment = result ? result.shippingConsignments?.[0] : undefined;

        if (!updatedShippingConsignment?.availableShippingOptions) {
          return {
            ...prevState,
            lastResult: submission.reply({ formErrors: [t('cartNotFound')] }),
          };
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(error);

        if (error instanceof BigCommerceGQLError) {
          return {
            ...prevState,
            lastResult: submission.reply({
              formErrors: error.errors.map(({ message }) => message),
            }),
          };
        }

        if (error instanceof Error) {
          return { ...prevState, lastResult: submission.reply({ formErrors: [error.message] }) };
        }

        return { ...prevState, lastResult: submission.reply({ formErrors: [String(error)] }) };
      }

      return {
        ...prevState,
        lastResult: submission.reply({ resetForm: true }),
      };
    }

    case 'add-shipping': {
      try {
        if (!shippingConsignment?.entityId) {
          return {
            ...prevState,
            lastResult: submission.reply({ formErrors: [t('cartNotFound')] }),
          };
        }

        const optionId = submission.value.shippingOption;
        const method = shippingConsignment.availableShippingOptions?.find(
          (option) => option.entityId === optionId,
        );

        await addShippingCost({
          checkoutEntityId,
          consignmentEntityId: shippingConsignment.entityId,
          shippingOptionEntityId: optionId,
        });

        if (
          shouldClearDelivery(method?.type, cart.site.cart.metafields.edges?.length, checkout.fees)
        ) {
          await saveResidential(cartId, false, 0);
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(error);

        if (error instanceof BigCommerceGQLError) {
          return {
            ...prevState,
            lastResult: submission.reply({
              formErrors: error.errors.map(({ message }) => message),
            }),
          };
        }

        if (error instanceof Error) {
          return { ...prevState, lastResult: submission.reply({ formErrors: [error.message] }) };
        }

        return { ...prevState, lastResult: submission.reply({ formErrors: [String(error)] }) };
      }

      return {
        ...prevState,
        lastResult: submission.reply({ resetForm: true }),
      };
    }

    default: {
      return prevState;
    }
  }
};
