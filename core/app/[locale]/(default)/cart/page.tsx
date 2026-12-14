import { Metadata } from 'next';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';

import { Streamable } from '@/vibes/soul/lib/streamable';
import { Price } from '@/vibes/soul/primitives/price-label';
import { Cart as CartComponent, CartEmptyState } from '@/vibes/soul/sections/cart';
import { CartAnalyticsProvider } from '~/app/[locale]/(default)/cart/_components/cart-analytics-provider';
import { isLoggedIn } from '~/auth';
import { pricesTransformer } from '~/data-transformers/prices-transformer';
import { redirect } from '~/i18n/routing';
import { getCartId } from '~/lib/cart';
import { getFreeShippingAmountRemaining } from '~/lib/cart/free-shipping';
import { getMinimumOrderSubtotal } from '~/lib/cart/minimum-order';
import { getWeightInPounds } from '~/lib/cart/weight';
import { isCheckoutAuthenticationRequired } from '~/lib/checkout-authentication';
import { getPreferredCurrencyCode } from '~/lib/currency';
import { freightCartEnabled, getCartShippingState } from '~/lib/freight-cart/server';
import { getMakeswiftPageMetadata } from '~/lib/makeswift';
import { Slot } from '~/lib/makeswift/slot';
import { loadShippingOriginDetails } from '~/lib/map-section/actions';
import { getPickupBillingState, pickupCheckoutEnabled } from '~/lib/pickup-checkout/server';
import {
  estimatedCartTotal,
  isWarehousePickup,
  savedPrice,
} from '~/lib/residential-delivery/policy';
import { deliveryPrice } from '~/lib/residential-delivery/server';
import { exists } from '~/lib/utils';
import { requiresPricingLogin } from '~/lib/wholesale-pricing';

import { defaultShipping } from './_actions/default-shipping';
import { updateCouponCode } from './_actions/update-coupon-code';
import { updateFulfillment } from './_actions/update-fulfillment';
import { updateGiftCertificate } from './_actions/update-gift-certificate';
import { updateLineItem } from './_actions/update-line-item';
import { updatePickupBilling } from './_actions/update-pickup-billing';
import { updateResidential } from './_actions/update-residential';
import { updateShippingInfo } from './_actions/update-shipping-info';
import { CartViewed } from './_components/cart-viewed';
import { CheckoutPreconnect } from './_components/checkout-preconnect';
import { LoyaltyCart } from './_components/loyalty-cart';
import { getCart, getShippingCountries } from './page-data';

interface Props {
  params: Promise<{ locale: string }>;
}

const CHECKOUT_URL = process.env.TRAILING_SLASH !== 'false' ? '/checkout/' : '/checkout';
const SHOW_SHIPPING_QUOTE_MESSAGE =
  process.env.SHIPPING_QUOTE_MESSAGE && process.env.SHOW_SHIPPING_QUOTE_MESSAGE === 'true';
const SHIPPING_QUOTE_MESSAGE = process.env.SHIPPING_QUOTE_MESSAGE ?? '';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;

  const t = await getTranslations({ locale, namespace: 'Cart' });
  const makeswiftMetadata = await getMakeswiftPageMetadata({ path: '/cart', locale });

  return {
    title: makeswiftMetadata?.title || t('title'),
    description: makeswiftMetadata?.description || undefined,
  };
}

const getAnalyticsData = async (cartId: string) => {
  const data = await getCart({ cartId });

  const cart = data.site.cart;

  if (!cart) {
    return [];
  }

  const lineItems = [...cart.lineItems.physicalItems, ...cart.lineItems.digitalItems].filter(
    (item) => !item.parentEntityId, // Only include top-level items
  );

  return lineItems.map((item) => {
    return {
      entityId: item.entityId,
      id: item.productEntityId,
      name: item.name,
      brand: item.brand ?? '',
      sku: item.sku ?? '',
      price: item.listPrice.value,
      quantity: item.quantity,
      currency: item.listPrice.currencyCode,
    };
  });
};

// eslint-disable-next-line complexity
export default async function Cart({ params }: Props) {
  const { locale } = await params;

  setRequestLocale(locale);

  const t = await getTranslations('Cart');
  const tGiftCertificates = await getTranslations('GiftCertificates');
  const format = await getFormatter();

  if (await requiresPricingLogin()) {
    redirect({ href: '/login?redirectTo=%2Fcart', locale });
  }

  const cartId = await getCartId();
  const isAuthenticated = await isLoggedIn();

  const emptyState = (
    <>
      <Slot label="Cart top content" snapshotId="cart-top-content" />
      <CartEmptyState
        cta={{ label: t('Empty.cta'), href: '/shop-all' }}
        subtitle={t('Empty.subtitle')}
        title={t('Empty.title')}
      />
      <Slot label="Cart bottom content" snapshotId="cart-bottom-content" />
    </>
  );

  if (!cartId) {
    return emptyState;
  }

  const currencyCode = await getPreferredCurrencyCode();
  const data = await getCart({ cartId, currencyCode });

  const cart = data.site.cart;
  const checkout = data.site.checkout;
  const giftCertificatesEnabled = data.site.settings?.giftCertificates?.isEnabled ?? false;

  if (!cart) {
    return emptyState;
  }

  const taxIncluded = cart.isTaxIncluded;
  const physical = cart.lineItems.physicalItems.length > 0;
  const setting = physical ? await deliveryPrice().catch(() => undefined) : null;
  const residentialPrice = cart.currencyCode === 'USD' ? setting : null;
  const useFreightCart = setting === null && physical && (await freightCartEnabled());
  const pickupSelected = checkout?.shippingConsignments?.some((item) =>
    isWarehousePickup(item.selectedShippingOption?.type),
  );
  const previous =
    residentialPrice && !pickupSelected ? savedPrice(cart.metafields.edges?.[0]?.node.value) : 0;
  const usePickup = useFreightCart && (await pickupCheckoutEnabled());
  const [freightState, shippingOrigin, pickupBilling] = await Promise.all([
    useFreightCart ? getCartShippingState(cartId) : undefined,
    useFreightCart ? loadShippingOriginDetails().catch(() => null) : null,
    usePickup ? getPickupBillingState(cartId) : undefined,
  ]);

  const lineItems = [
    ...cart.lineItems.giftCertificates,
    ...cart.lineItems.physicalItems,
    ...cart.lineItems.digitalItems,
  ].filter((item) => !('parentEntityId' in item) || !item.parentEntityId);

  const formattedLineItems = lineItems.map((item) => {
    if (item.__typename === 'CartGiftCertificate') {
      return {
        typename: item.__typename,
        id: item.entityId,
        title: t('GiftCertificate.giftCertificate'),
        subtitle: `${t('GiftCertificate.to')}: ${item.recipient.name} (${item.recipient.email})${item.message ? `, ${t('GiftCertificate.message')}: ${item.message}` : ''}`,
        quantity: 1,
        weightInPounds: 0,
        price: format.number(item.amount.value, {
          style: 'currency',
          currency: item.amount.currencyCode,
        }),
        sender: item.sender,
        recipient: item.recipient,
        message: item.message,
        href: undefined,
        selectedOptions: [],
        productEntityId: 0,
        variantEntityId: 0,
      };
    }

    let inventoryMessages;

    if (item.__typename === 'CartPhysicalItem') {
      if (item.stockPosition?.quantityOutOfStock === item.quantity) {
        inventoryMessages = {
          outOfStockMessage: data.site.settings?.inventory?.showOutOfStockMessage
            ? data.site.settings.inventory.defaultOutOfStockMessage
            : undefined,
        };
      } else {
        inventoryMessages = {
          quantityReadyToShipMessage:
            data.site.settings?.inventory?.showQuantityOnHand &&
            !!item.stockPosition?.quantityOnHand
              ? t('quantityReadyToShip', {
                  quantity: Number(item.stockPosition.quantityOnHand),
                })
              : undefined,
          quantityBackorderedMessage:
            data.site.settings?.inventory?.showQuantityOnBackorder &&
            !!item.stockPosition?.quantityBackordered
              ? t('quantityOnBackorder', {
                  quantity: Number(item.stockPosition.quantityBackordered),
                })
              : undefined,
          quantityOutOfStockMessage:
            data.site.settings?.inventory?.showOutOfStockMessage &&
            !!item.stockPosition?.quantityOutOfStock
              ? t('partiallyAvailable', {
                  quantity: item.quantity - Number(item.stockPosition.quantityOutOfStock),
                })
              : undefined,
          backorderMessage:
            data.site.settings?.inventory?.showBackorderMessage &&
            !!item.stockPosition?.quantityBackordered
              ? (item.stockPosition.backorderMessage ?? undefined)
              : undefined,
        };
      }
    }

    const catalogProduct = item.catalogProductWithOptionSelections;
    const price: Price =
      (catalogProduct && pricesTransformer(catalogProduct, format, taxIncluded ? 'INC' : 'EX')) ??
      format.number(item.listPrice.value, {
        style: 'currency',
        currency: item.listPrice.currencyCode,
      });

    return {
      typename: item.__typename,
      id: item.entityId,
      quantity: item.quantity,
      weightInPounds:
        item.__typename === 'CartPhysicalItem'
          ? getWeightInPounds(item.catalogProductWithOptionSelections?.weight)
          : 0,
      price,
      subtitle: item.selectedOptions
        .map((option) => {
          switch (option.__typename) {
            case 'CartSelectedMultipleChoiceOption':
            case 'CartSelectedCheckboxOption':
              return `${option.name}: ${option.value}`;

            case 'CartSelectedNumberFieldOption':
              return `${option.name}: ${option.number}`;

            case 'CartSelectedMultiLineTextFieldOption':
            case 'CartSelectedTextFieldOption':
              return `${option.name}: ${option.text}`;

            case 'CartSelectedDateFieldOption':
              return `${option.name}: ${format.dateTime(new Date(option.date.utc))}`;

            default:
              return '';
          }
        })
        .join(', '),
      title: item.name,
      image: item.image?.url ? { src: item.image.url, alt: item.name } : undefined,
      href: new URL(item.url).pathname,
      selectedOptions: item.selectedOptions,
      productEntityId: item.productEntityId,
      variantEntityId: item.variantEntityId,
      inventoryMessages,
    };
  });

  const totalCouponDiscount =
    checkout?.coupons.reduce((sum, coupon) => sum + coupon.discountedAmount.value, 0) ?? 0;

  const totalLineItemDiscount = [
    ...cart.lineItems.physicalItems,
    ...cart.lineItems.digitalItems,
  ].reduce((sum, item) => sum + item.discountedAmount.value, 0);

  const totalDiscount = cart.discountedAmount.value + totalLineItemDiscount;

  const giftCertificatesSummary =
    checkout?.giftCertificates.reduce<Array<{ code: string; used: number }>>((acc, c) => {
      acc.push({
        code: c.code,
        used: c.used.value,
      });

      return acc;
    }, []) ?? [];

  const shippingConsignment =
    checkout?.shippingConsignments?.find((consignment) => consignment.selectedShippingOption) ||
    checkout?.shippingConsignments?.[0];

  const shippingCountries = useFreightCart ? [] : await getShippingCountries();

  const countries = shippingCountries.map((country) => ({
    value: country.code,
    label: country.name,
  }));

  // These US states share the same abbreviation (AE), which causes issues:
  // 1. The shipping API uses abbreviations, so it can't distinguish between them
  // 2. React select dropdowns require unique keys, causing duplicate key warnings
  const blacklistedUSStates = new Set([
    'Armed Forces Africa',
    'Armed Forces Canada',
    'Armed Forces Middle East',
  ]);

  const statesOrProvinces = shippingCountries.map((country) => ({
    country: country.code,
    states: country.statesOrProvinces
      .filter((state) => country.code !== 'US' || !blacklistedUSStates.has(state.name))
      .map((state) => ({
        value: state.abbreviation,
        label: state.name,
      })),
  }));

  const showShippingForm =
    shippingConsignment?.address && !shippingConsignment.selectedShippingOption;

  const checkoutUrl = data.site.settings?.url.checkoutUrl;
  const freeShippingAmountRemaining = getFreeShippingAmountRemaining(checkout?.subtotal?.value);
  const estimate = (price?: number) =>
    estimatedCartTotal(
      (checkout?.grandTotal?.value ?? 0) -
        (useFreightCart ? (checkout?.shippingCostTotal?.value ?? 0) : 0),
      checkout?.fees ?? [],
      price,
    );
  const money = (value: number) =>
    format.number(value, { style: 'currency', currency: cart.currencyCode });
  const shippingOptions = shippingConsignment?.availableShippingOptions?.map((option) => ({
    label: option.description,
    value: option.entityId,
    price: money(residentialPrice ? option.costAfterDiscount.value : option.cost.value),
  }));
  const selectedShippingOption = shippingConsignment?.selectedShippingOption;
  const selectedQuote = residentialPrice
    ? shippingOptions?.find((option) => option.value === selectedShippingOption?.entityId)
    : undefined;
  const quoteMessage = SHOW_SHIPPING_QUOTE_MESSAGE ? SHIPPING_QUOTE_MESSAGE : undefined;
  const taxSubtitle =
    taxIncluded && checkout?.taxTotal
      ? t('CheckoutSummary.totalIncludesTax', {
          tax: format.number(checkout.taxTotal.value, {
            style: 'currency',
            currency: cart.currencyCode,
          }),
        })
      : undefined;

  return (
    <>
      <Slot label="Cart top content" snapshotId="cart-top-content" />
      <CartAnalyticsProvider data={Streamable.from(() => getAnalyticsData(cartId))}>
        {checkoutUrl ? <CheckoutPreconnect url={checkoutUrl} /> : null}
        {/* Keep this keyed by cart ID only so mutations preserve pending item updates. */}
        <CartComponent
          authenticationRequiredMessage={t('Errors.authenticationRequired')}
          cart={{
            lineItems: formattedLineItems,
            subtotal: checkout?.subtotal?.value ?? 0,
            currencyCode: cart.currencyCode,
            // Preserve the actual checkout total when we cannot check store settings.
            total: money(setting === undefined ? (checkout?.grandTotal?.value ?? 0) : estimate()),
            totalLabel: useFreightCart ? 'Estimated total' : t('CheckoutSummary.total'),
            totalSubtitle: useFreightCart
              ? 'Shipping and applicable taxes are confirmed at checkout.'
              : taxSubtitle,
            summaryItems: [
              {
                label: t('CheckoutSummary.subTotal'),
                value: format.number(checkout?.subtotal?.value ?? 0, {
                  style: 'currency',
                  currency: cart.currencyCode,
                }),
              },
              totalDiscount > 0
                ? {
                    label: t('CheckoutSummary.discounts'),
                    value: `-${format.number(totalDiscount, {
                      style: 'currency',
                      currency: cart.currencyCode,
                    })}`,
                  }
                : null,
              totalCouponDiscount > 0
                ? {
                    label: t('CheckoutSummary.CouponCode.couponCode'),
                    value: `-${format.number(totalCouponDiscount, {
                      style: 'currency',
                      currency: cart.currencyCode,
                    })}`,
                  }
                : null,
              ...giftCertificatesSummary.map((gc) => ({
                label: `${t('GiftCertificate.giftCertificate')} (${gc.code})`,
                value: `-${format.number(gc.used, {
                  style: 'currency',
                  currency: cart.currencyCode,
                })}`,
              })),
              !taxIncluded && checkout?.taxTotal
                ? {
                    label: useFreightCart ? 'Estimated tax' : t('CheckoutSummary.tax'),
                    value: format.number(checkout.taxTotal.value, {
                      style: 'currency',
                      currency: cart.currencyCode,
                    }),
                  }
                : null,
            ].filter(exists),
          }}
          checkoutAction={CHECKOUT_URL}
          checkoutAuthenticationRequired={isCheckoutAuthenticationRequired}
          checkoutLabel={t('proceedToCheckout')}
          checkoutMessage={
            setting === undefined
              ? 'Unable to verify delivery options. Reload the cart before checkout.'
              : quoteMessage
          }
          checkoutMessageTitle={
            setting !== undefined && SHOW_SHIPPING_QUOTE_MESSAGE
              ? 'Shipping Quotes Note'
              : undefined
          }
          couponCode={{
            action: updateCouponCode,
            couponCodes: checkout?.coupons.map((coupon) => coupon.code) ?? [],
            ctaLabel: t('CheckoutSummary.CouponCode.apply'),
            label: t('CheckoutSummary.CouponCode.couponCode'),
            removeLabel: t('CheckoutSummary.CouponCode.removeCouponCode'),
          }}
          decrementLineItemLabel={t('decrement')}
          deleteLineItemLabel={t('removeItem')}
          emptyState={{
            title: t('Empty.title'),
            subtitle: t('Empty.subtitle'),
            cta: { label: t('Empty.cta'), href: '/shop-all' },
          }}
          freeShippingBackgroundClass={
            process.env.FREE_SHIPPING_BACKGROUND_CLASS?.trim() || undefined
          }
          freeShippingMessage={
            freeShippingAmountRemaining !== undefined
              ? t('freeShippingMessage', {
                  amount: format.number(freeShippingAmountRemaining, {
                    style: 'currency',
                    currency: cart.currencyCode,
                  }),
                })
              : undefined
          }
          freeShippingTextClass={process.env.FREE_SHIPPING_TEXT_CLASS?.trim() || undefined}
          fulfillment={
            freightState
              ? {
                  initial: freightState,
                  saveAction: updateFulfillment.bind(null, cartId),
                  shippingOrigin,
                  pickup: pickupBilling
                    ? { initial: pickupBilling, saveAction: updatePickupBilling.bind(null, cartId) }
                    : undefined,
                }
              : undefined
          }
          giftCertificate={
            giftCertificatesEnabled
              ? {
                  action: updateGiftCertificate,
                  giftCertificateCodes: checkout?.giftCertificates.map((gc) => gc.code) ?? [],
                  ctaLabel: t('GiftCertificate.apply'),
                  label: t('GiftCertificate.giftCertificateCode'),
                  placeholder: tGiftCertificates('CheckBalance.inputPlaceholder'),
                  removeLabel: t('GiftCertificate.removeGiftCertificate'),
                }
              : undefined
          }
          incrementLineItemLabel={t('increment')}
          isAuthenticated={isAuthenticated}
          key={cart.entityId}
          lineItemAction={updateLineItem}
          lineItemActionPendingLabel={t('cartUpdateInProgress')}
          loyalty={
            <LoyaltyCart currency={cart.currencyCode} subtotal={checkout?.subtotal?.value ?? 0} />
          }
          minimumOrderSubtotal={getMinimumOrderSubtotal()}
          residentialDelivery={
            residentialPrice && !pickupSelected
              ? {
                  amount: money(residentialPrice),
                  total: money(estimate(residentialPrice)),
                  checked: previous > 0,
                  confirm: previous > 0 && previous !== residentialPrice,
                  saveAction: updateResidential.bind(null, cartId, residentialPrice),
                }
              : undefined
          }
          shipping={{
            action: updateShippingInfo,
            initializeAction:
              residentialPrice &&
              checkout &&
              !selectedShippingOption &&
              (checkout.shippingConsignments?.length ?? 0) <= 1
                ? defaultShipping.bind(null, cartId)
                : undefined,
            countries,
            states: statesOrProvinces,
            address: shippingConsignment?.address
              ? {
                  country: shippingConsignment.address.countryCode,
                  city:
                    shippingConsignment.address.city !== ''
                      ? (shippingConsignment.address.city ?? undefined)
                      : undefined,
                  state:
                    shippingConsignment.address.stateOrProvince !== ''
                      ? (shippingConsignment.address.stateOrProvince ?? undefined)
                      : undefined,
                  postalCode:
                    shippingConsignment.address.postalCode !== ''
                      ? (shippingConsignment.address.postalCode ?? undefined)
                      : undefined,
                }
              : undefined,
            shippingOptions,
            shippingOption: selectedShippingOption
              ? {
                  value: selectedShippingOption.entityId,
                  label: selectedShippingOption.description,
                  price: selectedQuote?.price ?? money(selectedShippingOption.cost.value),
                }
              : undefined,
            showShippingForm,
            shippingLabel: taxIncluded
              ? t('CheckoutSummary.Shipping.shippingExcludingTax')
              : t('CheckoutSummary.Shipping.shipping'),
            addLabel: t('CheckoutSummary.Shipping.add'),
            changeLabel: t('CheckoutSummary.Shipping.change'),
            countryLabel: t('CheckoutSummary.Shipping.country'),
            cityLabel: t('CheckoutSummary.Shipping.city'),
            stateLabel: t('CheckoutSummary.Shipping.state'),
            postalCodeLabel: t('CheckoutSummary.Shipping.postalCode'),
            updateShippingOptionsLabel: t('CheckoutSummary.Shipping.updatedShippingOptions'),
            viewShippingOptionsLabel: t('CheckoutSummary.Shipping.viewShippingOptions'),
            cancelLabel: t('CheckoutSummary.Shipping.cancel'),
            editAddressLabel: t('CheckoutSummary.Shipping.editAddress'),
            shippingOptionsLabel: t('CheckoutSummary.Shipping.shippingOptions'),
            updateShippingLabel: t('CheckoutSummary.Shipping.updateShipping'),
            addShippingLabel: t('CheckoutSummary.Shipping.addShipping'),
            noShippingOptionsLabel: t('CheckoutSummary.Shipping.noShippingOptions'),
          }}
          summaryTitle={t('CheckoutSummary.title')}
          title={t('title')}
        />
      </CartAnalyticsProvider>

      <Slot label="Cart bottom content" snapshotId="cart-bottom-content" />
      <CartViewed
        currencyCode={cart.currencyCode}
        lineItems={lineItems}
        subtotal={checkout?.subtotal?.value}
      />
    </>
  );
}
