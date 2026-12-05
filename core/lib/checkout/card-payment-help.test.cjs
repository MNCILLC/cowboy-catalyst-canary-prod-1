const assert = require('node:assert/strict');
const { afterEach, beforeEach, test } = require('node:test');
const { loadTestModule } = require('../warehouse/mode-test-support.cjs');

const originalFetch = global.fetch;
const originalHash = process.env.BIGCOMMERCE_STORE_HASH;
const originalToken = process.env.BIGCOMMERCE_ACCESS_TOKEN;
const { getCardPaymentHelp, CARD_PAYMENT_HELP_FALLBACK } = loadTestModule(
  '../checkout/card-payment-help.ts', { 'server-only': {}, zod: require('zod') },
);
const field = (key, value) => ({ namespace: 'custom_checkout', key, value });
const enabled = (value = 'true') => field('card_payment_help_enabled', value);
const message = (value) => field('card_payment_help_text', value);
const reply = (data, status = 200) => { global.fetch = async () => Response.json({ data }, { status }); };
beforeEach(() => {
  process.env.BIGCOMMERCE_STORE_HASH = 'storea';
  process.env.BIGCOMMERCE_ACCESS_TOKEN = 'synthetic-token';
});
afterEach(() => {
  global.fetch = originalFetch;
  if (originalHash === undefined) delete process.env.BIGCOMMERCE_STORE_HASH;
  else process.env.BIGCOMMERCE_STORE_HASH = originalHash;
  if (originalToken === undefined) delete process.env.BIGCOMMERCE_ACCESS_TOKEN;
  else process.env.BIGCOMMERCE_ACCESS_TOKEN = originalToken;
});

test('only the exact true string enables the notice', async () => {
  for (const value of [undefined, '', 'false', 'TRUE', ' true ', '1', true, null]) {
    reply(value === undefined ? [] : [enabled(value)]);
    assert.deepEqual(await getCardPaymentHelp(), {
      storeHash: 'storea', enabled: false, text: CARD_PAYMENT_HELP_FALLBACK,
    }, String(value));
  }
  reply([enabled()]);
  assert.deepEqual(await getCardPaymentHelp(), {
    storeHash: 'storea', enabled: true, text: CARD_PAYMENT_HELP_FALLBACK,
  });
});

test('custom text is trimmed; absent and blank text use the existing fallback', async () => {
  for (const value of ['', '  \n  ']) {
    reply([enabled(), message(value)]);
    assert.equal((await getCardPaymentHelp()).text, CARD_PAYMENT_HELP_FALLBACK);
  }
  reply([enabled(), message('  Contact our sales team.  ')]);
  assert.equal((await getCardPaymentHelp()).text, 'Contact our sales team.');
  reply([message('Text alone does not enable this.')]);
  assert.equal((await getCardPaymentHelp()).enabled, false);
});

test('malformed, foreign and ambiguous metafields fail closed', async () => {
  for (const data of [null, {}, [enabled(), enabled()],
    [enabled(), message('a'), message('b')],
    [{ ...enabled(), namespace: 'other' }], [enabled(), message(false)]]) {
    reply(data);
    assert.equal((await getCardPaymentHelp()).enabled, false);
  }
});

test('HTTP errors, timeouts, network failures and invalid JSON do not block checkout', async () => {
  for (const status of [401, 403, 429, 500]) {
    reply([enabled()], status);
    assert.equal((await getCardPaymentHelp()).enabled, false);
  }
  for (const error of [new Error('unavailable'), new DOMException('Timed out', 'TimeoutError')]) {
    global.fetch = async () => { throw error; };
    assert.equal((await getCardPaymentHelp()).enabled, false);
  }
  global.fetch = async () => new Response('not json');
  assert.equal((await getCardPaymentHelp()).enabled, false);
});

test('reads only the configured store and keys, with server credentials and no cache', async () => {
  let calls = 0;
  global.fetch = async (input, options) => {
    calls++;
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.bigcommerce.com');
    assert.equal(url.pathname, '/stores/storea/v3/store/metafields');
    assert.equal(url.searchParams.get('namespace'), 'custom_checkout');
    assert.equal(url.searchParams.get('key:in'), 'card_payment_help_enabled,card_payment_help_text');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers['X-Auth-Token'], 'synthetic-token');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({ data: [enabled()] });
  };
  assert.equal((await getCardPaymentHelp()).enabled, true);
  assert.equal((await getCardPaymentHelp()).enabled, true);
  assert.equal(calls, 2);
  delete process.env.BIGCOMMERCE_ACCESS_TOKEN;
  assert.equal((await getCardPaymentHelp()).enabled, false);
  assert.equal(calls, 2);
});

test('public route exposes only resolved settings, accepts no store selector and is not cached', async () => {
  let calls = 0;
  const settings = { storeHash: 'storea', enabled: false, text: CARD_PAYMENT_HELP_FALLBACK };
  const route = loadTestModule('../../app/api/checkout/payment-help/route.ts', {
    '~/lib/checkout/card-payment-help': { getCardPaymentHelp: async () => { calls++; return settings; } },
  });
  const preflight = route.OPTIONS();
  assert.equal(preflight.status, 204);
  assert.equal(calls, 0);
  const response = await route.GET(new Request('https://store.example/api/checkout/payment-help?storeHash=other'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.equal(response.headers.get('access-control-allow-credentials'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), settings);
  assert.equal(calls, 1);
});
