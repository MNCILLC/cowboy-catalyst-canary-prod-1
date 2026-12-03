const assert = require('node:assert/strict');
const { test } = require('node:test');
const { z } = require('zod');

const { loadTestModule } = require('../warehouse/mode-test-support.cjs');

const policy = loadTestModule('../cart/minimum-order-policy.ts', { zod: { z } });
const { minimumOrderSubtotalForLocation } = policy;
const settings = JSON.stringify([
  { locationId: 1, minimumOrderSubtotal: 50 },
  { locationId: 2, minimumOrderSubtotal: 100.25 },
  { locationId: 3, minimumOrderSubtotal: 0 },
]);

function setup({ context, enabled = true, value = settings, failure } = {}) {
  let calls = 0;
  const { getMinimumOrderSubtotal } = loadTestModule('../cart/minimum-order.ts', {
    'server-only': {},
    'next/navigation': { unstable_rethrow() {} },
    '~/client/graphql': { graphql: (query) => query },
    '~/client': {
      client: {
        fetch: async ({ document, fetchOptions }) => {
          calls += 1;
          assert.match(document, /namespace: "custom_site"/);
          assert.match(document, /keys: \["minimum_order_subtotals"\]/);
          assert.equal(fetchOptions.cache, 'no-store');
          if (failure) throw failure;

          return {
            data: { store: { metafields: { edges: value ? [{ node: { value } }] : [] } } },
          };
        },
      },
    },
    '~/lib/warehouse/config': { warehousePreviewEnabled: () => enabled },
    '~/lib/warehouse/server': {
      getWarehouseContext: async () => {
        if (context instanceof Error) throw context;

        return context ?? { cartId: 'cart', warehouse: { id: 'forney', locationId: 1 } };
      },
    },
    './minimum-order-policy': policy,
  });

  return { getMinimumOrderSubtotal, calls: () => calls };
}

test('location IDs select distinct amounts, including decimals and explicit zero', () => {
  assert.equal(minimumOrderSubtotalForLocation(settings, 1), 50);
  assert.equal(minimumOrderSubtotalForLocation(settings, 2), 100.25);
  assert.equal(minimumOrderSubtotalForLocation(settings, 3), 0);
});

test('missing, malformed, unmatched, and ambiguous settings have no minimum', () => {
  [undefined, '', 'not JSON', 'null', '{}', '[]'].forEach((value) => {
    assert.equal(minimumOrderSubtotalForLocation(value, 1), 0);
  });
  [undefined, 0, -1, 4, 1.5, NaN, Infinity].forEach((locationId) => {
    assert.equal(minimumOrderSubtotalForLocation(settings, locationId), 0);
  });
  [-1, '50', null, true].forEach((minimumOrderSubtotal) => {
    assert.equal(
      minimumOrderSubtotalForLocation(JSON.stringify([{ locationId: 1, minimumOrderSubtotal }]), 1),
      0,
    );
  });
  assert.equal(
    minimumOrderSubtotalForLocation('[{"locationId":"1","minimumOrderSubtotal":50}]', 1),
    0,
  );
  assert.equal(
    minimumOrderSubtotalForLocation(
      '[{"locationId":1,"minimumOrderSubtotal":50},{"locationId":1,"minimumOrderSubtotal":75}]',
      1,
    ),
    0,
  );
  assert.equal(
    minimumOrderSubtotalForLocation('[null,{"locationId":1,"minimumOrderSubtotal":50}]', 1),
    50,
  );
});

test('resolver follows the picker location, not warehouse string ID or legacy environment', async (t) => {
  const previous = process.env.MINIMUM_ORDER_SUBTOTAL;

  process.env.MINIMUM_ORDER_SUBTOTAL = '9999';
  t.after(() => {
    if (previous === undefined) delete process.env.MINIMUM_ORDER_SUBTOTAL;
    else process.env.MINIMUM_ORDER_SUBTOTAL = previous;
  });
  await Promise.all(
    [
      [1, 50],
      [2, 100.25],
      [3, 0],
      [4, 0],
    ].map(async ([locationId, amount]) => {
      const resolver = setup({
        context: { cartId: 'cart', warehouse: { id: 'unrelated', locationId } },
      });

      assert.equal(await resolver.getMinimumOrderSubtotal('cart'), amount);
      assert.equal(resolver.calls(), 1);
    }),
  );
  assert.equal(await setup({ value: '' }).getMinimumOrderSubtotal('cart'), 0);
});

test('unknown or unavailable selections and disabled warehouses do not fetch a minimum', async () => {
  await Promise.all(
    [
      { enabled: false },
      { context: { cartId: 'cart', warehouse: undefined } },
      { context: { cartId: 'another-cart', warehouse: { locationId: 1 } } },
      { context: new Error('Location unavailable') },
    ].map(async (options) => {
      const resolver = setup(options);

      assert.equal(await resolver.getMinimumOrderSubtotal('cart'), 0);
      assert.equal(resolver.calls(), 0);
    }),
  );
});

test('metafield API failures are not mistaken for an absent setting', async () => {
  const resolver = setup({ failure: new Error('API unavailable') });

  await assert.rejects(resolver.getMinimumOrderSubtotal('cart'), /API unavailable/);
});
