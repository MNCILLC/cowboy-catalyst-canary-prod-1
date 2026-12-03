const { NextRequest, NextResponse } = require('next/server');
const assert = require('node:assert/strict');
const { afterEach, beforeEach, test } = require('node:test');
const { renderToStaticMarkup } = require('react-dom/server');

const { hostedEnv, loadTestModule, warehouse } = require('./mode-test-support.cjs');

const originalEnv = process.env;
let locations;
let locationReads;
let pickerContext;

beforeEach((t) => {
  process.env = { ...hostedEnv, BIGCOMMERCE_ACCESS_TOKEN: 'synthetic-token' };
  locations = [{ id: warehouse.locationId, enabled: true }];
  locationReads = 0;
  pickerContext = { cartId: null, revision: null };
  t.mock.method(global, 'fetch', (url, options) => {
    const endpoint = new URL(url);

    assert.equal(endpoint.origin, 'https://api.bigcommerce.com');
    assert.equal(endpoint.pathname, '/stores/synthetic-a/v3/inventory/locations');
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, 'no-store');
    locationReads += 1;
    if (locations === null) return Response.json({}, { status: 503 });

    return Response.json({ data: locations });
  });
});
afterEach(() => {
  process.env = originalEnv;
});

const config = loadTestModule('config.ts', {
  'server-only': {},
  './configuration': loadTestModule('configuration.ts', { zod: require('zod') }),
});
const react = { react: require('react'), 'react/jsx-runtime': require('react/jsx-runtime') };
const policy = loadTestModule('policy.ts', {});
const authorization = loadTestModule('authorization.ts', {
  'node:crypto': require('node:crypto'),
  zod: require('zod'),
  './policy': policy,
});
const locationLookup = loadTestModule('locations.ts', {
  '~/lib/map-section/address': loadTestModule('../map-section/address.ts', {}),
  'server-only': {},
  'next/navigation': { unstable_rethrow() {} },
  react: react.react,
  zod: require('zod'),
  './api': loadTestModule('api.ts', { 'server-only': {}, './authorization': authorization }),
  './authorization': authorization,
  './config': config,
});
const pickerPath = '../../components/warehouse-picker/';
const { WarehousePicker } = loadTestModule(`${pickerPath}index.tsx`, {
  ...react,
  '~/lib/warehouse/config': config,
  '~/lib/warehouse/authorization': authorization,
  '~/lib/warehouse/locations': locationLookup,
  '~/lib/warehouse/policy': policy,
  '~/lib/warehouse/server': {
    getWarehouseContext: async () => pickerContext,
  },
  './actions': {},
  './availability-scope': loadTestModule(`${pickerPath}availability-scope.tsx`, react),
  './picker': loadTestModule(`${pickerPath}picker.tsx`, {
    ...react,
    '@radix-ui/react-select': require('@radix-ui/react-select'),
    '@/vibes/soul/primitives/badge': loadTestModule('../../vibes/soul/primitives/badge/index.tsx', {
      ...react,
      clsx: require('clsx'),
    }),
    'lucide-react': {
      Warehouse: () => null,
      ChevronDown: () => null,
      MapPin: () => null,
      Check: () => null,
    },
    '~/i18n/routing': { useRouter: () => ({ refresh() {} }) },
    '~/lib/warehouse/policy': policy,
    './actions': {},
    './selection-attempt': {},
  }),
});

async function renderStorefront() {
  const layout = await WarehousePicker({
    renderHeader: (picker) => react.react.createElement('header', null, picker),
    children: 'Storefront',
  });

  return renderToStaticMarkup(layout);
}

async function pickerOptions() {
  let options;

  await WarehousePicker({
    renderHeader(picker) {
      options = picker?.props.warehouses;

      return null;
    },
  });

  return options;
}

let prepared = 0;
let signed = 0;
let failStock = false;
let destination = 'https://checkout.invalid/session-sync?jwt=synthetic';

class PolicyError extends Error {}

const dependencies = {
  '~/lib/warehouse/local-checkout': { assertWarehouseCheckoutReady: async () => {} },
  '@bigcommerce/catalyst-client': { BigCommerceAuthError: TypeError },
  'next/navigation': { unstable_rethrow() {} },
  'next/server': { NextResponse },
  'next-intl/server': { getTranslations: async () => (key) => key },
  '~/auth': { getSessionCustomerAccessToken: async () => 'synthetic-session' },
  '~/channels.config': { getChannelIdFromLocale: () => 37 },
  '~/client': {
    client: {
      fetch: async ({ document }) =>
        document.includes('CheckoutEligibilityQuery')
          ? { data: { site: { checkout: { subtotal: { value: 100, currencyCode: 'USD' } } } } }
          : {
              data: {
                cart: {
                  createCartRedirectUrls: {
                    errors: [],
                    redirectUrls: {
                      redirectedCheckoutUrl: destination,
                    },
                  },
                },
              },
            },
    },
  },
  '~/client/graphql': { graphql: (value) => value },
  '~/i18n/routing': {
    redirect: ({ href }) => new Response(null, { status: 302, headers: { location: href } }),
  },
  '~/lib/analytics/bigcommerce': {
    getVisitIdCookie: async () => '',
    getVisitorIdCookie: async () => '',
  },
  '~/lib/cart': { getCartId: async () => '11111111-1111-4111-8111-111111111111' },
  '~/lib/cart/minimum-order': { getMinimumOrderSubtotal: async () => 0 },
  '~/lib/checkout-authentication': { isCheckoutAuthenticationRequired: true },
  '~/lib/consent-manager/cookies/server': { getConsentCookie: async () => ({}) },
  '~/lib/freight-cart/server': {
    assertCartShipping: async () => undefined,
    CartShippingError: PolicyError,
  },
  '~/lib/loyalty/server': {
    assertLoyaltyCheckout: async () => {},
    LoyaltyCheckoutError: PolicyError,
  },
  '~/lib/pickup-checkout/policy': { PickupCheckoutError: PolicyError },
  '~/lib/pickup-checkout/server': { preparePickupCheckout: async () => {} },
  '~/lib/pro-use/policy': { ProUseRequiredError: PolicyError },
  '~/lib/pro-use/server': { assertProUseCart: async () => {} },
  '~/lib/server-toast': { serverToast: { error: async () => {}, warning: async () => {} } },
  '~/lib/warehouse/config': config,
  '~/lib/warehouse/policy': { WarehouseError: PolicyError },
  '~/lib/warehouse/server': {
    prepareWarehousePreview: async () => {
      prepared += 1;
      if (failStock) throw new PolicyError('Stock failure');

      return { record: { cartId: '11111111-1111-4111-8111-111111111111' }, warehouse: {} };
    },
  },
  '~/lib/warehouse/validation': {
    createValidationAccess: () => {
      signed += 1;

      return { token: 'synthetic' };
    },
  },
};

const { GET } = loadTestModule('../../app/[locale]/(default)/checkout/route.ts', dependencies);

const run = (search = '') =>
  GET(new NextRequest(`https://store.invalid/checkout/${search}`), {
    params: Promise.resolve({ locale: 'en' }),
  });

['new-cart', undefined].forEach((activeCart) => {
  test(`Checkout rejects a stale displayed cart when the active cart is ${activeCart ?? 'empty'}`, async (t) => {
    t.mock.method(dependencies['~/lib/cart'], 'getCartId', async () => activeCart);

    const warning = t.mock.method(dependencies['~/lib/server-toast'].serverToast, 'warning');
    const fetch = t.mock.method(dependencies['~/client'].client, 'fetch');
    const prepare = t.mock.method(dependencies['~/lib/pro-use/server'], 'assertProUseCart');
    const before = prepared;
    const query = '?displayedCartId=old-cart&cartId=old-cart';

    const response = await run(query);

    assert.equal(response.headers.get('location'), '/cart');
    assert.deepEqual(
      warning.mock.calls.map((call) => call.arguments),
      [['activeCartChanged']],
    );
    assert.equal(prepare.mock.callCount(), 0);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(prepared, before);
  });
});

test('Checkout uses the matching displayed cart even when a different cartId is supplied', async (t) => {
  const cart = '11111111-1111-4111-8111-111111111111';
  const fetch = t.mock.method(dependencies['~/client'].client, 'fetch');
  const response = await run(`?displayedCartId=${cart}&cartId=other-cart`);

  assert.equal(response.status, 303);
  assert.deepEqual(
    fetch.mock.calls.map((call) => call.arguments[0].variables.cartId),
    [cart, cart],
  );
});

test('a direct B2B checkout link still uses its requested cart', async (t) => {
  process.env.WAREHOUSE_MODE = 'off';

  const fetch = t.mock.method(dependencies['~/client'].client, 'fetch');
  const response = await run('?cartId=b2b-cart');

  assert.equal(response.headers.get('location'), destination);
  assert.deepEqual(
    fetch.mock.calls.map((call) => call.arguments[0].variables.cartId),
    ['b2b-cart', 'b2b-cart'],
  );
});

test('a recovered cart starts checking only an enabled shipping origin without a confirmation button', async () => {
  const origin = {
    ...warehouse,
    id: 'south',
    label: 'South',
    pickupLabel: 'Pickup from Forney, TX',
    allowShipping: true,
    locationId: 1,
    pickupMethodId: 12,
  };

  process.env.WAREHOUSE_CONFIG = JSON.stringify([warehouse, origin]);
  pickerContext = { cartId: 'cart', revision: null };
  locations[0].storefront_visibility = true;
  locations[0].address = { city: 'Powell', state: 'WY' };
  locations.push({
    id: origin.locationId,
    enabled: true,
    storefront_visibility: true,
    address: { city: 'Forney', state: 'TX' },
  });

  const recovery = await renderStorefront();

  assert.match(recovery, /aria-label="Shopping warehouse, South"/);
  assert.match(recovery, />Ship or Pickup<\/span><span[^>]*>Forney, TX<\/span>/);
  assert.match(recovery, /Checking cart availability/);
  assert.doesNotMatch(recovery, /Confirm warehouse/);
  locations[1].enabled = false;

  const disabled = await renderStorefront();

  assert.doesNotMatch(disabled, /Shopping warehouse, South|Confirm warehouse/);
  assert.match(disabled, />Choose warehouse<\/span>/);
  locations[1].enabled = true;
  pickerContext = { ...pickerContext, warehouse, revision: 'saved' };

  const saved = await renderStorefront();

  assert.match(saved, /aria-label="Shopping warehouse, North"/);
  assert.match(saved, />Pickup at<\/span><span[^>]*>Powell, WY<\/span>/);
  assert.doesNotMatch(saved, /Confirm warehouse/);
});

test('the map link uses only the selected warehouse’s public street address', async () => {
  const second = { ...warehouse, id: 'south', locationId: 72, pickupMethodId: 93 };

  process.env.WAREHOUSE_CONFIG = JSON.stringify([warehouse, second]);

  const address = {
    address1: '12 North & West St',
    address2: 'Unit #4',
    city: 'North',
    state: 'TX',
    zip: '75000',
    country_code: 'US',
  };

  locations = [
    {
      id: second.locationId,
      label: 'South Warehouse',
      enabled: true,
      storefront_visibility: true,
      address: { ...address, address1: '42 South St', address2: null, city: 'South' },
    },
    {
      id: warehouse.locationId,
      label: 'North Warehouse',
      enabled: true,
      storefront_visibility: true,
      address,
    },
  ];

  const mapUrl = async () => {
    const html = await renderStorefront();
    const href = /href="(https:\/\/www\.google\.com\/maps\/search\/[^"]+)"/.exec(html)?.[1];

    return href ? new URL(href.replaceAll('&amp;', '&')) : null;
  };

  assert.deepEqual(
    (await pickerOptions()).map(({ name, address: publicAddress }) => [
      name,
      publicAddress?.formatted,
    ]),
    [
      ['North Warehouse', '12 North & West St, Unit #4, North, TX 75000, US'],
      ['South Warehouse', '42 South St, South, TX 75000, US'],
    ],
  );
  assert.equal(await mapUrl(), null);
  pickerContext.warehouse = warehouse;

  const north = await mapUrl();

  assert.equal(north.searchParams.get('api'), '1');
  assert.equal(north.searchParams.get('query'), '12 North & West St, Unit #4, North, TX 75000, US');
  assert.match(await renderStorefront(), /title="North, TX Warehouse"/);
  pickerContext.warehouse = second;
  assert.equal((await mapUrl()).searchParams.get('query'), '42 South St, South, TX 75000, US');
  assert.match(await renderStorefront(), /title="South, TX Warehouse"/);
  locations[0].storefront_visibility = false;

  const hidden = (await pickerOptions()).find(({ id }) => id === second.id);

  assert.equal(hidden.name, second.label);
  assert.equal(hidden.address, undefined);
  assert.equal(await mapUrl(), null);
  assert.doesNotMatch(await renderStorefront(), /South, TX|Collect North/);
  locations[0].storefront_visibility = true;
  locations[0].address.address1 = ' ';
  assert.equal(await mapUrl(), null);
  assert.match(await renderStorefront(), />South, TX<\/span>/);
  delete locations[0].address;
  assert.equal(await mapUrl(), null);
  assert.match(await renderStorefront(), /aria-label="Shopping warehouse, South Warehouse"/);
});

test('one running storefront reflects Powell being disabled and re-enabled on the next render', async () => {
  process.env.WAREHOUSE_CONFIG = JSON.stringify([
    {
      ...warehouse,
      id: 'forney',
      locationId: 1,
      pickupMethodId: 1,
      label: 'Ship/Pickup in Forney, TX',
    },
    { ...warehouse, id: 'powell', locationId: 2, pickupMethodId: 2, label: 'Pickup in Powell, WY' },
  ]);

  const powell = { id: 2, enabled: true };

  // An enabled but unconfigured location may never add an option or change the configured order.
  locations = [{ id: 3, enabled: true }, powell, { id: 1, enabled: true }];

  const options = async () => (await pickerOptions()).map(({ id, name }) => [id, name]);
  const forneyOption = ['forney', 'Ship/Pickup in Forney, TX'];
  const powellOption = ['powell', 'Pickup in Powell, WY'];

  assert.deepEqual(await options(), [forneyOption, powellOption]);
  powell.enabled = false;
  assert.deepEqual(await options(), [forneyOption]);
  powell.enabled = true;
  assert.deepEqual(await options(), [forneyOption, powellOption]);
  locations = [{ id: 1, enabled: true }];
  assert.deepEqual(await options(), [forneyOption]);
  assert.equal(locationReads, 4);
});

[[], [{ id: warehouse.locationId, enabled: false }], null].forEach((response) => {
  test(`unavailable locations (${JSON.stringify(response)}) show a message while the storefront still renders`, async () => {
    locations = response;

    const html = await renderStorefront();

    assert.doesNotMatch(html, /warehouse-choice/);
    assert.match(html, /No shopping warehouses are available/);
    assert.match(html, /Storefront/);
  });
});

['multi-location', 'staging'].forEach((mode) => {
  test(`${mode} renders the picker and redirects to the validated checkout URL`, async () => {
    process.env.WAREHOUSE_MODE = mode;

    const html = await renderStorefront();

    assert.match(
      html,
      /<header>.*<button[^>]+role="combobox"[^>]+id="warehouse-choice".*<\/header>Storefront$/,
    );

    const before = prepared;
    const signatures = signed;
    const response = await run();

    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), destination);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
    assert.equal(prepared, before + 1);
    assert.equal(signed, signatures);
  });
});

['staging', 'preview', 'development'].forEach((warehouseMode) => {
  test(`explicit ${warehouseMode} rehearsals retain the protected v2 JSON handoff`, async () => {
    process.env.WAREHOUSE_MODE = warehouseMode;
    if (warehouseMode !== 'staging') process.env.NODE_ENV = 'development';
    if (warehouseMode === 'development')
      process.env.WAREHOUSE_VALIDATION_BASE_URL = 'http://localhost:3000';

    const before = prepared;
    const signatures = signed;
    const response = await run('?handoff=json');

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store');

    const handoff = await response.json();

    assert.equal(handoff.protocol, 'warehouse-preview-v2');
    assert.equal(handoff.warehouseCheckout.preview, true);
    assert.equal(handoff.warehouseCheckout.cartId, '11111111-1111-4111-8111-111111111111');
    assert.equal(handoff.warehouseCheckout.validation.token, 'synthetic');
    assert.equal(handoff.checkoutUrl, destination);
    assert.equal(prepared, before + 1);
    assert.equal(signed, signatures + 1);
  });
});

['off', undefined].forEach((mode) => {
  test(`${mode ?? 'unset'} omits the picker and uses the standard BigCommerce checkout handoff`, async () => {
    if (mode === undefined) delete process.env.WAREHOUSE_MODE;
    else process.env.WAREHOUSE_MODE = mode;
    process.env.NODE_ENV = 'development';
    process.env.WAREHOUSE_PREVIEW_ENABLED = 'true';
    assert.equal(await renderStorefront(), '<header></header>Storefront');

    const before = prepared;
    const signatures = signed;
    const responses = await Promise.all([run(), run('?handoff=json')]);

    responses.forEach((response) => {
      assert.equal(response.status, 302);
      assert.equal(response.headers.get('location'), destination);
    });
    assert.equal(prepared, before);
    assert.equal(signed, signatures);
    assert.equal(locationReads, 0);
  });
});

['', '?handoff=json'].forEach((search) => {
  test(`warehouse and origin failures block ${search || 'ordinary navigation'}`, async () => {
    const expected = destination;

    try {
      failStock = true;
      assert.equal((await run(search)).headers.get('location'), '/cart');
      failStock = false;
      destination = 'https://unexpected.invalid/checkout';
      assert.equal((await run(search)).headers.get('location'), '/cart');
    } finally {
      failStock = false;
      destination = expected;
    }
  });
});

test('only opted-in local and hosted shopper handoffs attach the initialization reference', async (t) => {
  process.env = {
    ...hostedEnv,
    NODE_ENV: 'development',
    WAREHOUSE_MODE: 'development',
    WAREHOUSE_ONE_CLICK_ENABLED: 'true',
    WAREHOUSE_VALIDATION_BASE_URL: 'http://localhost:3000',
  };

  let published = 0;
  const deps = {
    ...dependencies,
    '~/lib/warehouse/one-click': {
      beginCheckoutHandoff: async () => async (state, dest) => {
        published += 1;
        assert.equal(state.record.cartId, '11111111-1111-4111-8111-111111111111');
        dest.hash = 'warehouseHandoff=some-public-id';
      },
    },
  };

  t.mock.method(
    deps['~/lib/cart'],
    'getCartId',
    async () => '11111111-1111-4111-8111-111111111111',
  );

  const route = loadTestModule('../../app/[locale]/(default)/checkout/route.ts', deps);
  const request = async (q) =>
    route.GET(new NextRequest(`http://localhost:3000/checkout/?${q}`), {
      params: Promise.resolve({ locale: 'en' }),
    });
  const res = await request('displayedCartId=11111111-1111-4111-8111-111111111111');

  assert.equal(res.status, 303);
  assert.equal(new URL(res.headers.get('location')).hash, '#warehouseHandoff=some-public-id');
  assert.equal((await request('handoff=json')).status, 200);
  assert.equal(published, 1);

  async function checkHosted(mode) {
    process.env = { ...hostedEnv, WAREHOUSE_MODE: mode };

    const handoff = () => request('displayedCartId=11111111-1111-4111-8111-111111111111');
    const previous = published;

    assert.equal(new URL((await handoff()).headers.get('location')).hash, '');
    assert.equal(published, previous);
    process.env.WAREHOUSE_ONE_CLICK_ENABLED = 'true';
    assert.equal(
      new URL((await handoff()).headers.get('location')).hash,
      '#warehouseHandoff=some-public-id',
    );
    assert.equal(published, previous + 1);
  }

  await checkHosted('multi-location');
  await checkHosted('staging');
});

test('checkout awaits the selected cart minimum and blocks redirect below it', async (t) => {
  t.mock.method(
    dependencies['~/lib/cart/minimum-order'],
    'getMinimumOrderSubtotal',
    async (cartId) => {
      assert.equal(cartId, '11111111-1111-4111-8111-111111111111');

      return 100.01;
    },
  );

  const fetch = t.mock.method(dependencies['~/client'].client, 'fetch');
  const toast = t.mock.method(dependencies['~/lib/server-toast'].serverToast, 'error');
  const response = await run();

  assert.equal(response.headers.get('location'), '/cart');
  assert.equal(toast.mock.calls[0].arguments[0], 'minimumOrderNotMet');
  assert.equal(fetch.mock.calls.length, 1);
  assert.match(fetch.mock.calls[0].arguments[0].document, /CheckoutEligibilityQuery/);
});

[0, 50, 100].forEach((minimum) => {
  test(`checkout permits a subtotal of 100 with a minimum of ${minimum}`, async (t) => {
    t.mock.method(
      dependencies['~/lib/cart/minimum-order'],
      'getMinimumOrderSubtotal',
      async () => minimum,
    );

    const fetch = t.mock.method(dependencies['~/client'].client, 'fetch');

    await run();

    assert.ok(
      fetch.mock.calls.some(({ arguments: [request] }) =>
        request.document.includes('CheckoutRedirectMutation'),
      ),
    );
  });
});
