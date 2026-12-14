import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

import * as policy from './policy.ts';

const id = 'd3867453-0ac2-400e-8376-0c552c56c522';
const feeId = '06728401-2db6-49cc-a7ee-b7e4c5105fe2';

function fixture() {
  const settings = {
    enabled: 'true',
    settingsUnavailable: false,
    price: '',
    method: 'shipping_flatrate',
    physical: true,
    fail: false,
  };
  let value: string | undefined;
  const fees: Array<{ id: string; source: string; cost: { value: number } }> = [];
  const writes: string[] = [];
  const messages: string[] = [];
  const noop = async () => undefined;
  let freightCalls = 0;
  const legacy = async () => {
    freightCalls++;
    if (settings.enabled === 'true') assert.fail('Freight was called');
  };
  const dependencies: Record<string, unknown> = {
    'server-only': {},
    zod: { z },
    './policy': policy,
    '~/auth': { getSessionCustomerAccessToken: noop },
    '~/lib/cart': { getCartId: async () => id },
    '~/client/graphql': { graphql: (doc: string) => doc },
    '~/client': {
      client: {
        fetch: async ({ document, variables }: any) => {
          if (document.includes('query ResidentialDelivery')) {
            const cart = {
              entityId: id,
              currencyCode: 'USD',
              lineItems: { physicalItems: settings.physical ? [{}] : [] },
              metafields: { edges: value === undefined ? [] : [{ node: { entityId: 41, value } }] },
            };
            const checkout = {
              entityId: id,
              fees: [...fees],
              shippingConsignments: [{ selectedShippingOption: { type: settings.method } }],
            };
            return { data: { site: { cart, checkout } } };
          }
          if (document.includes('query CheckoutEligibilityQuery'))
            return {
              data: { site: { checkout: { subtotal: { value: 1000, currencyCode: 'USD' } } } },
            };
          if (document.includes('mutation CheckoutRedirectMutation'))
            return {
              data: {
                cart: {
                  createCartRedirectUrls: {
                    errors: [],
                    redirectUrls: { redirectedCheckoutUrl: 'hosted' },
                  },
                },
              },
            };
          const op = value === undefined ? 'createCartMetafield' : 'updateCartMetafield';
          assert.ok(document.includes(op));
          assert.equal(variables.input.data.key, 'residential_delivery');
          assert.equal(variables.input.cartEntityId, id);
          value = variables.input.data.value;
          return { data: { cart: { [op]: { errors: [], metafield: { entityId: 41, value } } } } };
        },
      },
    },
    '@bigcommerce/catalyst-client': { BigCommerceAuthError: class extends Error {} },
    'next/navigation': { unstable_rethrow: () => undefined },
    'next/server': {},
    'next-intl/server': { getTranslations: noop },
    '~/channels.config': { getChannelIdFromLocale: () => 1 },
    '~/i18n/routing': { redirect: ({ href }: { href: string }) => href },
    '~/lib/analytics/bigcommerce': { getVisitIdCookie: noop, getVisitorIdCookie: noop },
    '~/lib/cart/minimum-order': { getMinimumOrderSubtotal: () => 0 },
    '~/lib/checkout-authentication': { isCheckoutAuthenticationRequired: false },
    '~/lib/consent-manager/cookies/server': { getConsentCookie: noop },
    '~/lib/freight-cart/server': {
      assertCartShipping: legacy,
      CartShippingError: class extends Error {},
    },
    '~/lib/pickup-checkout/server': { preparePickupCheckout: legacy },
    '~/lib/pickup-checkout/policy': { PickupCheckoutError: class extends Error {} },
    '~/lib/loyalty/server': {
      assertLoyaltyCheckout: noop,
      LoyaltyCheckoutError: class extends Error {},
    },
    '~/lib/pro-use/server': { assertProUseCart: noop },
    '~/lib/pro-use/policy': { ProUseRequiredError: class extends Error {} },
    '~/lib/server-toast': { serverToast: { error: (message: string) => messages.push(message) } },
  };
  async function management(url: string, init: RequestInit) {
    assert.ok(url.startsWith('https://api.bigcommerce.com/stores/test/v3/'));
    if (settings.settingsUnavailable) return Response.json({}, { status: 503 });
    if (url.includes('/store/metafields?'))
      return Response.json({
        data: [
          { namespace: 'ofo', key: 'residential_delivery_enabled', value: settings.enabled },
          { namespace: 'ofo', key: 'residential_delivery_fee', value: settings.price },
        ],
      });
    assert.ok(url.endsWith('/checkouts/' + id + '/fees'));
    if (settings.fail) return Response.json({}, { status: 503 });
    const body = JSON.parse(String(init.body));
    writes.push(String(init.method));
    if (init.method === 'DELETE') {
      assert.deepEqual(body.ids, [feeId]);
      fees.length = 0;
    } else {
      const fee = body.fees[0];
      assert.equal(fee.source, 'OFO_RDC');
      if (init.method === 'PUT') {
        assert.equal(fee.id, feeId);
        fees.length = 0;
      }
      fees.push({ source: fee.source, id: feeId, cost: { value: fee.cost } });
    }
    return Response.json({});
  }
  function load(path: string) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports: any = {};
    runInNewContext(code, {
      exports,
      require: (name: string) => {
        assert.ok(name in dependencies, name);
        return dependencies[name];
      },
      process: { env: { BIGCOMMERCE_ACCESS_TOKEN: 'synthetic', BIGCOMMERCE_STORE_HASH: 'test' } },
      fetch: management,
      AbortSignal,
      console,
    });
    return exports;
  }
  const server = load('./server.ts');
  dependencies['~/lib/residential-delivery/server'] = server;
  const route = load('../../app/[locale]/(default)/checkout/route.ts');
  const checkout = () =>
    route.GET(
      { nextUrl: new URL('https://example.test/checkout'), headers: new Headers() },
      { params: Promise.resolve({ locale: 'en' }) },
    );
  return {
    settings,
    fees,
    writes,
    checkout,
    save: server.saveResidential,
    value: () => value,
    freightCalls: () => freightCalls,
    messages,
  };
}

test('a store switch alone saves the fee, restores it on free shipping and redirects without freight', async () => {
  const h = fixture();
  assert.equal(await h.checkout(), 'hosted');
  await h.save(id, true, 150);
  assert.equal(h.value(), '15000');
  assert.equal(await h.checkout(), 'hosted');
  assert.deepEqual(h.writes, ['POST']);
  h.settings.settingsUnavailable = true;
  assert.equal(await h.checkout(), '/cart');
  assert.deepEqual(h.writes, ['POST']);
  h.settings.settingsUnavailable = false;
  h.settings.method = 'shipping_freeshipping';
  h.fees.length = 0;
  assert.equal(await h.checkout(), 'hosted');
  assert.equal(h.fees[0].cost.value, 150);
  await h.save(id, false, 150);
  assert.equal(h.value(), '0');
  assert.equal(h.fees.length, 0);
  assert.equal(h.freightCalls(), 0);
});

test('pickup, digital carts and disabling the setting clear stale charges', async () => {
  for (const change of [
    { method: 'shipping_pickupinstore' },
    { physical: false },
    { enabled: 'false' },
  ]) {
    const h = fixture();
    await h.save(id, true, 150);
    Object.assign(h.settings, change);
    assert.equal(await h.checkout(), 'hosted');
    assert.equal(h.value(), '0');
    assert.equal(h.fees.length, 0);
    assert.equal(h.freightCalls(), change.enabled === 'false' ? 2 : 0);
  }
});

test('checkout fails closed after a partial save or price change, then recovers without duplicates', async () => {
  const h = fixture();
  await assert.rejects(() => h.save('another-cart', true, 150));
  await assert.rejects(() => h.save(id, true, 1));
  assert.equal(h.value(), undefined);
  h.settings.fail = true;
  await assert.rejects(() => h.save(id, true, 150));
  assert.equal(await h.checkout(), '/cart');
  h.settings.fail = false;
  await h.save(id, true, 150);
  h.settings.price = '125.55';
  assert.equal(await h.checkout(), '/cart');
  await h.save(id, true, 125.55);
  assert.equal(await h.checkout(), 'hosted');
  assert.equal(h.fees.length, 1);
  assert.equal(h.fees[0].cost.value, 125.55);
  assert.deepEqual(h.writes, ['POST', 'PUT']);
});
