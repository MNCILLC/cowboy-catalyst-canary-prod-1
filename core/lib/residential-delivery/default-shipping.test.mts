import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import * as policy from './policy.ts';

const pickup = { entityId: 'warehouse', type: 'pickupinstore', costAfterDiscount: { value: 0 } };
const flat = { entityId: 'fixed', type: 'shipping_perorder', costAfterDiscount: { value: 449 } };
const free = { entityId: 'free', type: 'shipping_freeshipping', costAfterDiscount: { value: 0 } };

function fixture() {
  const quote = {
    entityId: 'shipment',
    availableShippingOptions: [pickup, flat],
    selectedShippingOption: null as typeof flat | null,
  };
  const cart = {
    entityId: 'cart',
    currencyCode: 'USD',
    lineItems: { physicalItems: [{ entityId: 'line', quantity: 2 }] },
  };
  const checkout = { entityId: 'cart', version: 1, shippingConsignments: [] as (typeof quote)[] };
  const settings = { enabled: true, countries: [{ code: 'US' }], fail: false };
  const writes: unknown[] = [];
  const dependencies: Record<string, unknown> = {
    'next/navigation': { unstable_rethrow: () => undefined },
    'next/cache': { revalidateTag: () => undefined },
    '~/auth': { getSessionCustomerAccessToken: async () => undefined },
    '~/client/tags': { TAGS: { checkout: 'checkout' } },
    '~/client/graphql': { graphql: (doc: string) => doc },
    '~/client': {
      client: {
        fetch: async ({ variables: { input } }: any) => {
          writes.push(structuredClone(input));
          if (settings.fail) throw new Error('Rate request failed');
          checkout.version++;
          if (input.data.consignments) {
            checkout.shippingConsignments = [quote];
            return { data: { checkout: { addCheckoutShippingConsignments: { checkout } } } };
          }
          quote.selectedShippingOption =
            quote.availableShippingOptions.find(
              (option) => option.entityId === input.data.shippingOptionEntityId,
            ) ?? null;
          return { data: { checkout: { selectCheckoutShippingOption: { checkout } } } };
        },
      },
    },
    '~/lib/cart': { getCartId: async () => 'cart' },
    '~/lib/residential-delivery/policy': policy,
    '~/lib/residential-delivery/server': {
      deliveryPrice: async () => (settings.enabled ? 150 : null),
    },
    '../page-data': {
      getCart: async () => ({ site: { cart, checkout } }),
      getShippingCountries: async () => settings.countries,
    },
  };

  function load(name: string) {
    const source = new URL(
      '../../app/[locale]/(default)/cart/_actions/' + name + '.ts',
      import.meta.url,
    );
    const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const exports: Record<string, (id: string) => Promise<void>> = {};
    runInNewContext(outputText, { exports, require: (key: string) => dependencies[key] });
    return exports;
  }

  dependencies['./add-shipping-cost'] = load('add-shipping-cost');
  dependencies['./add-shipping-info'] = load('add-shipping-info');
  const { defaultShipping } = load('default-shipping');

  return { cart, checkout, quote, settings, writes, defaultShipping };
}

test('first visit requests a country-only estimate and selects the quoted flat rate once', async () => {
  const { defaultShipping, writes } = fixture();
  await defaultShipping('cart');
  await defaultShipping('cart');
  assert.deepEqual(writes, [
    {
      checkoutEntityId: 'cart',
      version: 1,
      data: {
        consignments: [
          {
            address: { countryCode: 'US', shouldSaveAddress: false },
            lineItems: [{ lineItemEntityId: 'line', quantity: 2 }],
          },
        ],
      },
    },
    {
      checkoutEntityId: 'cart',
      version: 2,
      consignmentEntityId: 'shipment',
      data: { shippingOptionEntityId: 'fixed' },
    },
  ]);
});

test('an existing destination is reused and free delivery wins over flat rate and pickup', async () => {
  const { defaultShipping, checkout, quote, writes } = fixture();
  quote.availableShippingOptions.push(free);
  checkout.shippingConsignments = [quote];
  await defaultShipping('cart');
  assert.equal(writes.length, 1);
  assert.equal(quote.selectedShippingOption, free);
});

test('never replaces a saved choice or chooses pickup when no delivery quote is available', async () => {
  const { defaultShipping, checkout, quote, writes } = fixture();
  checkout.shippingConsignments = [quote];
  for (const method of [pickup, flat, free]) {
    quote.selectedShippingOption = method;
    await defaultShipping('cart');
  }
  quote.selectedShippingOption = null;
  quote.availableShippingOptions = [pickup];
  await defaultShipping('cart');
  assert.deepEqual(writes, []);
});

test('disabled, unrelated, ambiguous and digital carts are left alone', async () => {
  const { defaultShipping, settings, cart, checkout, quote, writes } = fixture();
  await defaultShipping('other');
  settings.enabled = false;
  await defaultShipping('cart');
  settings.enabled = true;
  checkout.shippingConsignments = [quote, quote];
  await defaultShipping('cart');
  checkout.shippingConsignments = [];
  settings.countries.push({ code: 'CA' });
  await defaultShipping('cart');
  settings.countries.pop();
  cart.lineItems.physicalItems = [];
  await defaultShipping('cart');
  assert.deepEqual(writes, []);
});

test('a failed country estimate lets the manual shipping form take over', async () => {
  const { defaultShipping, settings, writes } = fixture();
  settings.fail = true;
  await defaultShipping('cart');
  assert.equal(writes.length, 1);
});
