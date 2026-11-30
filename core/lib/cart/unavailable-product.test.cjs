const assert = require('node:assert/strict');
const { test } = require('node:test');

const { loadTestModule } = require('../warehouse/mode-test-support.cjs');

const { BigCommerceGQLError } = loadTestModule('../../../packages/client/src/gql-error.ts', {});

function loadCart(response) {
  const { getCart } = loadTestModule('../../app/[locale]/(default)/cart/page-data.ts', {
    '@bigcommerce/catalyst-client': { BigCommerceGQLError },
    react: { cache: (fn) => fn },
    '~/auth': { getSessionCustomerAccessToken: async () => 'shopper-token' },
    '~/client': {
      client: {
        fetch: async ({ variables, customerAccessToken, errorPolicy }) => {
          assert.equal(customerAccessToken, 'shopper-token');
          assert.equal(variables.cartId, 'saved-cart');
          assert.equal(errorPolicy, 'auth');

          return response;
        },
      },
    },
    '~/client/fragments/pricing': {},
    '~/client/graphql': { graphql: (query) => query },
    '~/client/revalidate-target': {},
    '~/client/tags': { TAGS: {} },
  });

  return getCart({ cartId: 'saved-cart' });
}

['physicalItems', 'digitalItems'].forEach((collection) => {
  test(`preserves unavailable and available ${collection} plus checkout totals`, async () => {
    const lines = [
      {
        entityId: 'line-to-remove',
        name: 'Retired product',
        quantity: 1,
        catalogProductWithOptionSelections: null,
      },
      {
        entityId: 'current-line',
        name: 'Current product',
        quantity: 2,
        catalogProductWithOptionSelections: { entityId: 3 },
      },
    ];
    const data = {
      site: {
        cart: { lineItems: { [collection]: lines } },
        checkout: { grandTotal: { value: 8 } },
      },
    };
    const errors = [
      {
        message: 'Product is no longer available',
        path: ['site', 'cart', 'lineItems', collection, 0, 'catalogProductWithOptionSelections'],
      },
    ];

    assert.equal(await loadCart({ data, errors }), data);
    await assert.rejects(loadCart({ data: { site: { cart: null } }, errors }), BigCommerceGQLError);
    await assert.rejects(
      loadCart({
        data,
        errors: [
          ...errors,
          { message: 'Failed to read total', path: ['site', 'checkout', 'grandTotal'] },
        ],
      }),
      BigCommerceGQLError,
    );
    await assert.rejects(
      loadCart({ data, errors: [{ ...errors[0], message: 'Internal error' }] }),
      BigCommerceGQLError,
    );
  });
});
