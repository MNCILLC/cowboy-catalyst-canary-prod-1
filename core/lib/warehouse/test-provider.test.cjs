/* eslint-disable no-await-in-loop, no-restricted-syntax -- Isolated fixtures and local Redis lifecycle. */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test, beforeEach, after } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const ts = require('typescript');

const { redisClient } = require('./atomic/test-support.cjs');

const originalEnv = { ...process.env };
const originalFetch = global.fetch;

global.fetch = () => {
  throw new Error('External network forbidden');
};

after(() => {
  global.fetch = originalFetch;
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env, originalEnv);
});

const origin = 'https://checkout.example';
const sandboxOrigin = 'https://sandboxcatalystcheckout.mncillc.com';

let current;
let policy;
let reads;
let validations;
let channelScope;
let attempts;
let mutate;
let validationError;
let redisError;
let offlineCheckEnabled;
let providerMode;
let providerReads;
let deploymentMode;
let providerMutate;
let attemptClient;
let acceptedCardRows;
let acceptedMethodReads;
let channelPage;
const discoveryOnly = [
  'bigcommerce.store_credit',
  'bigcommerce.gift_certificate',
  'bigcommerce.manual_payment',
];
const channelMethodIds = ['bigpaypay.credit_card', 'bigcommerce_offline.cheque', ...discoveryOnly];
const cache = new Map();

function channelResponse(ids, next = null) {
  return {
    data: {
      site: {
        currency: { isDefault: true, isTransactional: true },
        paymentMethods: {
          edges: ids.map((entityId) => ({ node: { entityId } })),
          pageInfo: { hasNextPage: next !== null, endCursor: next },
        },
      },
    },
  };
}

function load(name) {
  if (cache.has(name)) return cache.get(name).exports;

  const file = path.join(__dirname, `${name}.ts`);
  const mod = new Module(file, module);

  cache.set(name, mod);

  mod.require = (id) => {
    if (id === 'server-only') return {};
    if (id === 'node:crypto') return require('node:crypto');
    if (id === 'node:util') return require('node:util');
    if (id === 'zod') return require('zod');
    if (id === '~/client/graphql') return { graphql: require('gql.tada').graphql };
    if (id === '~/client') return { client: { fetch: (request) => channelPage(request) } };
    if (id === './payment-attempt-server') return load('payment-attempt-server');
    if (id === './api')
      return {
        warehouseApi: async (endpoint) => {
          if (endpoint.startsWith('payments/methods?')) {
            assert.equal(endpoint, `payments/methods?checkout_id=${current.id}`);
            acceptedMethodReads += 1;
            assert.ok(acceptedCardRows, 'The preview lookup must be explicitly configured');

            return structuredClone(acceptedCardRows);
          }

          reads += 1;

          return structuredClone(current);
        },
      };
    if (id === './config')
      return {
        getWarehouseConfiguration: () => ({
          mode: deploymentMode,
          ...channelScope,
          warehouses: [
            { id: 'powell', pickupMethodId: 83, allowShipping: false },
            { id: 'forney', pickupMethodId: 84, allowShipping: true },
          ],
        }),
      };
    if (id === './validation')
      return {
        validateWarehouseCheckout: async () => {
          validations += 1;
          if (mutate) mutate();
          if (validationError) throw validationError;
        },
      };
    if (id === '@upstash/redis')
      return {
        Redis: class {
          async eval(...args) {
            if (attemptClient) return attemptClient.eval(...args);
            attempts += 1;
            if (redisError) throw redisError;

            return attempts === 1 ? 1 : 0;
          }
        },
      };
    if (
      [
        './test-provider',
        './test-provider-normal',
        './test-provider-normal-server',
        './test-provider-method',
        './sandbox-payment-discovery',
        './check-test',
        './authorization',
        './policy',
        './submission',
      ].includes(id)
    )
      return load(id.slice(2));
    throw new Error(`Forbidden dependency: ${id}`);
  };

  // eslint-disable-next-line no-underscore-dangle -- Compile only allowlisted modules, without env files/live transports.
  mod._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    file,
  );

  return mod.exports;
}

const pure = load('test-provider');
const { authorizeTestProvider } = load('test-provider-server');
const { submissionSnapshot } = load('submission');
const secret = 'synthetic-signing-secret-never-a-live-credential';

beforeEach(() => {
  delete process.env.WAREHOUSE_TEST_PROVIDER_POLICY;
  delete process.env.WAREHOUSE_CHECK_TEST_AUTHORIZATION;
  providerMutate = undefined;
  attemptClient = undefined;
  acceptedCardRows = undefined;
  acceptedMethodReads = 0;
  channelPage = () => channelResponse(channelMethodIds);
  deploymentMode = 'staging';
  channelScope = { storeHash: '3olkgrdpfq', channelId: 1912525, checkoutOrigins: [origin, sandboxOrigin] };
  delete process.env.WAREHOUSE_DIRECT_STANDARD_CARD_ENABLED;
  offlineCheckEnabled = false;
  providerMode = 'test';
  providerReads = 0;
  process.env.BIGCOMMERCE_STORE_HASH = '3olkgrdpfq';
  process.env.BIGCOMMERCE_ACCESS_TOKEN = 'synthetic-not-a-real-token';

  global.fetch = async (url, options) => {
    providerReads += 1;
    if (providerMutate) providerMutate();
    assert.equal(url, 'https://api.bigcommerce.com/stores/3olkgrdpfq/v2/payments/methods');
    assert.equal(options.method, 'GET');
    assert.equal(options.cache, 'no-store');
    if (providerMode === 'timeout') throw new Error('timeout');

    return {
      ok: providerMode !== 'error',
      json: async () => {
        if (providerMode === 'malformed') return {};
        if (providerMode === 'missing') return [];

        return [
          { code: 'bigpaypay', test_mode: providerMode === 'test' },
          ...(offlineCheckEnabled ? [{ code: 'cheque', test_mode: false }] : []),
        ];
      },
    };
  };

  policy = {
    methodId: 'bigpaypay',
    testMode: true,
    id: '11111111-1111-4111-8111-111111111111',
    storeHash: '3olkgrdpfq',
    channelId: 1912525,
    cartId: '22222222-2222-4222-8222-222222222222',
    customerId: 5,
    warehouseId: 'powell',
    revision: '33333333-3333-4333-8333-333333333333',
    productId: 91,
    variantId: 92,
    quantity: 1,
    grandTotal: 50,
    currency: 'USD',
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  };
  current = {
    id: policy.cartId,
    order_id: null,
    grand_total: 50,
    cart: {
      customer_id: 5,
      channel_id: 1912525,
      currency: { code: 'USD' },
      line_items: {
        physical_items: [{ id: 'item', product_id: 91, variant_id: 92, quantity: 1 }],
        digital_items: [],
        custom_items: [],
        gift_certificates: [],
      },
    },
    consignments: [
      { id: 'c', line_item_ids: ['item'], selected_pickup_option: { pickup_method_id: 83 } },
    ],
  };
  process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION = JSON.stringify(policy);
  process.env.WAREHOUSE_VALIDATION_SECRET = secret;
  process.env.WAREHOUSE_REDIS_NAMESPACE = 'synthetic-test-provider';
  reads = 0;
  validations = 0;
  attempts = 0;
  mutate = undefined;
  validationError = undefined;
  redisError = undefined;
});

const input = () => ({
  token: 'synthetic-validation-capability',
  origin,
  cartId: policy.cartId,
  revision: policy.revision,
  warehouseId: policy.warehouseId,
});
const claim = () => ({
  ...input(),
  submission: submissionSnapshot(current),
  claim: {
    token: pure.testProviderAuthorization(policy, origin, secret).token,
    methodId: 'bigpaypay',
    gatewayId: null,
    usesStoredInstrument: false,
    shouldSaveInstrument: false,
  },
});

test('missing policy stays blocked with no API or Redis activity', async () => {
  delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;
  assert.deepEqual(await authorizeTestProvider(input()), {});
  await assert.rejects(authorizeTestProvider(claim()), /unavailable/);
  assert.equal(reads + attempts + providerReads, 0);
});
test('expired/malformed/overlong grants fail closed', () => {
  for (const value of [
    '{}',
    'invalid',
    JSON.stringify({ ...policy, expiresAt: 0 }),
    JSON.stringify({ ...policy, methodId: 'cheque' }),
    JSON.stringify({ ...policy, testMode: false }),
    JSON.stringify({ ...policy, expiresAt: policy.expiresAt + 1000 }),
  ])
    assert.throws(() => pure.readTestProviderPolicy(value));
});
test('offer is read-only; one claim succeeds and reuse is rejected', async () => {
  const offer = await authorizeTestProvider(input());

  assert.equal(offer.testProviderAuthorization.methodId, 'bigpaypay');
  assert.equal(attempts, 0);
  assert.equal((await authorizeTestProvider(claim())).testProviderClaimed, true);
  assert.equal(validations, 1);
  await assert.rejects(authorizeTestProvider(claim()), /already has an attempt/);
});
test('token is bound to scope, method, origin and configured policy', async () => {
  for (const change of [
    { methodId: 'cheque' },
    { methodId: 'bigcommerce_payments_creditcards' },
    { gatewayId: 'other' },
    { token: 'forged' },
    { usesStoredInstrument: true },
    { shouldSaveInstrument: true },
  ])
    await assert.rejects(
      authorizeTestProvider({ ...claim(), claim: { ...claim().claim, ...change } }),
    );
  await assert.rejects(authorizeTestProvider({ ...claim(), origin: 'https://other.example' }));

  const old = claim();

  process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION = JSON.stringify({
    ...policy,
    id: '44444444-4444-4444-8444-444444444444',
  });
  await assert.rejects(authorizeTestProvider(old));
  assert.equal(attempts, 0);
});
test('wrong cart/revision/warehouse, customer, products, quantity, amount and currency cannot claim', async () => {
  for (const change of [
    { cartId: '55555555-5555-4555-8555-555555555555' },
    { revision: '55555555-5555-4555-8555-555555555555' },
    { warehouseId: 'east' },
  ])
    await assert.rejects(authorizeTestProvider({ ...claim(), ...change }));

  for (const edit of [
    (c) => (c.cart.customer_id = 6),
    (c) => (c.cart.channel_id = 99),
    (c) => (c.cart.currency.code = 'CAD'),
    (c) => (c.grand_total = 51),
    (c) => (c.order_id = 123),
    (c) => (c.cart.line_items.physical_items[0].product_id = 99),
    (c) => (c.cart.line_items.physical_items[0].quantity = 2),
    (c) => c.cart.line_items.digital_items.push({}),
  ]) {
    const before = structuredClone(current);

    edit(current);
    await assert.rejects(authorizeTestProvider(claim()));
    current = before;
  }

  assert.equal(attempts, 0);
});
test('strict snapshot, stock/revision revalidation and mid-validation changes precede claim', async () => {
  await assert.rejects(
    authorizeTestProvider({
      ...claim(),
      submission: { ...submissionSnapshot(current), grandTotal: 49 },
    }),
  );
  validationError = new Error('inventory conflict');
  await assert.rejects(authorizeTestProvider(claim()), /inventory/);
  validationError = undefined;
  mutate = () => (current.cart.customer_id = 6);
  await assert.rejects(authorizeTestProvider(claim()), /changed/);
  assert.equal(attempts, 0);
});
test('revocation while checking blocks before Redis', async () => {
  mutate = () => delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;
  await assert.rejects(authorizeTestProvider(claim()));
  assert.equal(attempts, 0);
});
test('uncertain claim cannot be retried as a new successful execution', async () => {
  redisError = new Error('lost reply after commit');
  await assert.rejects(authorizeTestProvider(claim()), /uncertain/);
  redisError = undefined;
  await assert.rejects(authorizeTestProvider(claim()), /already has an attempt/);
});

async function withPrivateRedis(verify) {
  const binary = process.env.ATOMIC_TEST_REDIS_SERVER;
  const cli = process.env.ATOMIC_TEST_REDIS_CLI;

  assert.ok(binary && cli, 'Explicit local Redis binaries required');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-provider-'));
  const socket = path.join(dir, 'redis.sock');
  const child = spawn(
    binary,
    [
      '--port',
      '0',
      '--unixsocket',
      socket,
      '--unixsocketperm',
      '700',
      '--dir',
      dir,
      '--save',
      '',
      '--appendonly',
      'no',
      '--maxmemory-policy',
      'noeviction',
    ],
    { stdio: 'ignore', env: { PATH: process.env.PATH } },
  );
  const client = redisClient(cli, socket);

  try {
    for (let n = 0; n < 100; n += 1) {
      try {
        if ((await client.command('PING')) === 'PONG') break;
      } catch {
        /* Wait for the private Unix socket. */
      }

      await delay(20);
    }

    assert.equal(await client.command('PING'), 'PONG');
    await verify(client, cli, socket);
  } finally {
    const exit = once(child, 'exit');

    child.kill('SIGTERM');
    await exit;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('real private Redis atomically admits one contender and never replays a claim', async () => {
  await withPrivateRedis(async (client, cli, socket) => {
    const outcomes = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        (i % 2 ? load('check-test').claimCheckTestAttempt : pure.claimTestProviderAttempt)(
          redisClient(cli, socket),
          'isolated',
          policy,
          'snapshot',
        ),
      ),
    );

    assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
    await assert.rejects(
      pure.claimTestProviderAttempt(
        client,
        'isolated',
        { ...policy, id: '66666666-6666-4666-8666-666666666666' },
        'new-grant',
      ),
    );

    setupNormal();

    const normalClaim = await normalClaimInput();

    attemptClient = redisClient(cli, socket);

    const normalOutcomes = await Promise.allSettled(
      Array.from({ length: 12 }, () => authorizeTestProvider(normalClaim)),
    );

    assert.equal(normalOutcomes.filter((x) => x.status === 'fulfilled').length, 1);
    await assert.rejects(authorizeTestProvider(normalClaim), /already/);
    await assert.rejects(
      pure.claimTestProviderAttempt(
        client,
        process.env.WAREHOUSE_REDIS_NAMESPACE,
        policy,
        'legacy-method',
      ),
      /already/,
    );
    attemptClient = undefined;

    // Simulate a committed write whose HTTP response is lost, using another synthetic cart.
    const other = { ...policy, cartId: '77777777-7777-4777-8777-777777777777' };

    await assert.rejects(
      pure.claimTestProviderAttempt(
        {
          eval: async (...args) => {
            await client.eval(...args);
            throw new Error('lost');
          },
        },
        'isolated',
        other,
        'snapshot',
      ),
      /uncertain/,
    );
    await assert.rejects(
      pure.claimTestProviderAttempt(client, 'isolated', other, 'snapshot'),
      /already/,
    );
  });
});

test('provider must be present and verified in test mode, including at claim time', async () => {
  for (const mode of ['live', 'missing', 'malformed', 'timeout', 'error']) {
    providerMode = mode;
    await assert.rejects(authorizeTestProvider(input()), /test mode/);
    await assert.rejects(authorizeTestProvider(claim()), /test mode/);
  }

  providerMode = 'test';

  mutate = () => {
    providerMode = 'live';
  };

  await assert.rejects(authorizeTestProvider(claim()), /test mode/);
  assert.equal(attempts, 0);
});
test('deployment, store, variant, extra items and policy changes fail closed', async () => {
  deploymentMode = 'development';
  await assert.rejects(authorizeTestProvider(claim()));
  delete process.env.WAREHOUSE_TEST_PROVIDER_POLICY;
  deploymentMode = 'staging';

  for (const change of [{ storeHash: 'other' }, { channelId: 99 }]) {
    process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION = JSON.stringify({ ...policy, ...change });
    await assert.rejects(authorizeTestProvider(claim()));
  }

  process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION = JSON.stringify(policy);

  for (const edit of [
    (c) => (c.cart.line_items.physical_items[0].variant_id = 100),
    (c) => c.cart.line_items.physical_items.push({ ...c.cart.line_items.physical_items[0] }),
    (c) => c.cart.line_items.custom_items.push({}),
    (c) => c.cart.line_items.gift_certificates.push({}),
  ]) {
    const before = structuredClone(current);

    edit(current);
    await assert.rejects(authorizeTestProvider(claim()));
    current = before;
  }

  const offer = await authorizeTestProvider(input());

  assert.equal(offer.testProviderAuthorization.testMode, true);

  const original = global.fetch;

  global.fetch = async (...args) => {
    const response = await original(...args);

    if (providerReads > 1) delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;

    return response;
  };

  await assert.rejects(authorizeTestProvider(claim()));
  assert.equal(attempts, 0);
});

const normal = load('test-provider-normal');

function setupNormal(overrides = {}) {
  delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;

  const configured = {
    enabled: true,
    version: 1,
    id: policy.id,
    methodId: 'bigpaypay',
    testMode: true,
    storeHash: '3olkgrdpfq',
    channelId: 1912525,
    origins: [origin],
    warehouseIds: ['powell', 'forney'],
    currencies: ['USD'],
    grantTtlSeconds: 300,
    ...overrides,
  };

  process.env.WAREHOUSE_TEST_PROVIDER_POLICY = JSON.stringify(configured);
  current.cart.line_items.physical_items = [
    { id: 'item', product_id: 91, variant_id: 92, quantity: 2 },
    { id: 'item-2', product_id: 93, variant_id: 94, quantity: 3 },
  ];
  current.consignments[0].line_item_ids = ['item', 'item-2'];

  return configured;
}

async function normalClaimInput(overrides = {}) {
  const request = { ...input(), ...overrides };
  const offer = await authorizeTestProvider(request);

  return {
    ...request,
    submission: submissionSnapshot(current),
    claim: {
      token: offer.testProviderAuthorization.token,
      methodId: 'bigpaypay',
      gatewayId: null,
      usesStoredInstrument: false,
      shouldSaveInstrument: false,
    },
  };
}

test('normal policy defaults off and explicit disable prevents legacy fallback', async () => {
  delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;
  assert.deepEqual(await authorizeTestProvider(input()), {});

  for (const encoded of ['', '{"enabled":false}']) {
    process.env.WAREHOUSE_TEST_PROVIDER_POLICY = encoded;
    assert.deepEqual(await authorizeTestProvider(input()), {});
    await assert.rejects(authorizeTestProvider(claim()));
  }

  assert.equal(reads + providerReads + attempts, 0);
});

test('normal policy rejects malformed, live-provider, excessive TTL and ambiguous policies', async () => {
  for (const changes of [
    { methodId: 'cheque' },
    { testMode: false },
    { grantTtlSeconds: 901 },
    { origins: ['http://localhost:3000'] },
    { maxLineItems: 101 },
    { maxQuantity: 0 },
    { maxGrandTotal: 0 },
  ]) {
    setupNormal(changes);
    await assert.rejects(authorizeTestProvider(input()));
  }

  for (const encoded of ['invalid', '{}', '{"enabled":false,"extra":true}']) {
    process.env.WAREHOUSE_TEST_PROVIDER_POLICY = encoded;
    await assert.rejects(authorizeTestProvider(input()));
  }

  for (const key of [
    'WAREHOUSE_TEST_PROVIDER_AUTHORIZATION',
    'WAREHOUSE_CHECK_TEST_AUTHORIZATION',
  ]) {
    setupNormal();
    process.env[key] = JSON.stringify(policy);
    await assert.rejects(authorizeTestProvider(input()));
    delete process.env[key];
  }

  assert.equal(reads + attempts, 0);
});

test('normal multi-item pickup grant is read-only and permits exactly one simulated claim', async () => {
  setupNormal();

  const request = await normalClaimInput();

  assert.ok(request.claim.token.length < 4096);
  assert.equal(attempts, 0);
  assert.equal((await authorizeTestProvider(request)).testProviderClaimed, true);
  await assert.rejects(authorizeTestProvider(request), /already/);
});

test('development requires an explicit normal policy and a test-mode provider', async () => {
  deploymentMode = 'development';
  delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;
  assert.deepEqual(await authorizeTestProvider(input()), {});
  setupNormal();
  providerMode = 'live';
  await assert.rejects(authorizeTestProvider(input()), /test mode/);
  providerMode = 'test';

  const request = await normalClaimInput();

  assert.equal(attempts, 0);
  assert.equal((await authorizeTestProvider(request)).testProviderClaimed, true);
  await assert.rejects(authorizeTestProvider(request), /already/);
});

test('hosted Sandbox Cowboy grants require explicit scope, test mode and a validated Powell cart', async () => {
  const request = { ...input(), origin: sandboxOrigin };
  const scope = { origins: [origin, sandboxOrigin] };

  offlineCheckEnabled = true;
  setupNormal(scope);

  const off = await authorizeTestProvider(request);

  assert.equal(off.testProviderAuthorization.methodId, 'bigpaypay');
  assert.equal(off.checkTestAuthorization, undefined);

  setupNormal({ ...scope, allowHostedSandboxCheck: true });

  const on = await authorizeTestProvider(request);

  assert.equal(on.checkTestAuthorization.methodId, 'cheque');
  assert.equal(on.testProviderAuthorization.methodId, 'bigpaypay');

  const check = {
    ...request,
    submission: submissionSnapshot(current),
    checkClaim: { methodId: 'cheque', gatewayId: null, token: on.checkTestAuthorization.token },
  };

  await assert.rejects(authorizeTestProvider({ ...check, origin }));
  await assert.rejects(
    authorizeTestProvider({
      ...check,
      checkClaim: { ...check.checkClaim, token: on.testProviderAuthorization.token },
    }),
  );
  validationError = new Error('Powell stock changed');
  await assert.rejects(authorizeTestProvider(check), /Powell stock changed/);
  validationError = undefined;
  providerMode = 'live';
  await assert.rejects(authorizeTestProvider(check), /test mode/);
  providerMode = 'test';
  offlineCheckEnabled = false;
  assert.equal((await authorizeTestProvider(request)).checkTestAuthorization, undefined);
  await assert.rejects(authorizeTestProvider(check), /Check is unavailable/);
  offlineCheckEnabled = true;
  deploymentMode = 'development';
  await assert.rejects(authorizeTestProvider(request));
  deploymentMode = 'staging';
  setupNormal({ ...scope, allowHostedSandboxCheck: false });
  await assert.rejects(authorizeTestProvider(check));
  assert.equal(attempts, 0);
});

test('hosted Powell discovery filters each mapped grant only when hosted Check is enabled', async () => {
  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { origins: [sandboxOrigin] };
  const request = { ...input(), origin: sandboxOrigin };
  let discoveryReads = 0;
  let visibleIds = [];

  offlineCheckEnabled = true;

  channelPage = ({ channelId }) => {
    assert.equal(channelId, String(policy.channelId));
    discoveryReads += 1;

    return channelResponse([...visibleIds, ...discoveryOnly]);
  };

  setupNormal({ ...scope, allowHostedSandboxCheck: false });

  const off = await authorizeWarehousePayment(request);

  assert.deepEqual(
    off.paymentAuthorizations.map((grant) => grant.methodId),
    ['bigpaypay'],
  );
  assert.equal(discoveryReads, 0);

  setupNormal({ ...scope, allowHostedSandboxCheck: true });

  const snapshot = submissionSnapshot(current);
  const expectedBinding = {
    origin: sandboxOrigin,
    cartId: current.id,
    revision: request.revision,
    warehouseId: 'powell',
    customerId: current.cart.customer_id,
    currency: 'USD',
    snapshotHash: normal.testProviderHash(snapshot),
  };

  assert.equal(snapshot.grandTotal, 50);
  assert.equal(snapshot.consignments[0].pickupMethodId, 83);

  for (const [ids, expectedMethods] of [
    [
      ['bigpaypay.credit_card', 'bigcommerce_offline.cheque'],
      ['bigpaypay', 'cheque'],
    ],
    [['bigpaypay.credit_card'], ['bigpaypay']],
    [['bigcommerce_offline.cheque'], ['cheque']],
    [[], []],
  ]) {
    visibleIds = ids;

    const { paymentAuthorizations } = await authorizeWarehousePayment(request);

    assert.deepEqual(
      paymentAuthorizations.map((grant) => grant.methodId),
      expectedMethods,
    );

    for (const { methodId, gatewayId, token } of paymentAuthorizations) {
      const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));

      assert.equal(gatewayId, null);
      assert.equal(payload.purpose, JSON.stringify(['warehouse-payment-v1', methodId, null]));
      assert.deepEqual(payload.binding, expectedBinding);
    }
  }

  assert.equal(discoveryReads, 4);
  assert.equal(attempts, 0);
});

test('local Check and card grants are method-bound and share one attempt per cart', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true });

  const offer = await authorizeTestProvider(input());
  const card = await normalClaimInput();
  const check = {
    ...input(),
    submission: submissionSnapshot(current),
    checkClaim: { token: offer.checkTestAuthorization.token, methodId: 'cheque', gatewayId: null },
  };

  assert.notEqual(offer.testProviderAuthorization.token, check.checkClaim.token);
  await assert.rejects(
    authorizeTestProvider({ ...card, claim: { ...card.claim, token: check.checkClaim.token } }),
  );
  await assert.rejects(
    authorizeTestProvider({
      ...check,
      checkClaim: { ...check.checkClaim, token: card.claim.token },
    }),
  );
  await assert.rejects(
    authorizeTestProvider({ ...check, checkClaim: { ...check.checkClaim, methodId: 'other' } }),
  );
  offlineCheckEnabled = false;
  assert.equal((await authorizeTestProvider(input())).checkTestAuthorization, undefined);
  await assert.rejects(authorizeTestProvider(check));
  offlineCheckEnabled = true;
  deploymentMode = 'staging';
  await assert.rejects(authorizeTestProvider(check));
  deploymentMode = 'development';
  assert.equal(attempts, 0);

  const records = new Map();

  attemptClient = {
    eval: async (_script, [key], [value]) => {
      if (records.has(key)) return 0;
      records.set(key, JSON.parse(value));

      return 1;
    },
  };

  const result = await authorizeTestProvider(check);

  assert.equal(result.checkTestClaimed, true);
  assert.equal(result.checkTestAuthorization.token, check.checkClaim.token);
  assert.equal(result.testProviderClaimed, undefined);
  await assert.rejects(authorizeTestProvider(card), /already/);
  assert.equal(records.size, 1);
  assert.equal(JSON.parse([...records.values()][0].fingerprint).methodId, 'cheque');
});

const localCardMapping = {
  v3Id: 'fixturepay.card',
  methodId: 'fixture-card',
  gatewayId: 'fixture-gateway',
};

const standardCardMapping = {
  v3Id: 'bigcommerce_payments.card',
  methodId: 'bigcommerce_payments_creditcards',
  gatewayId: null,
};

test('hosted standard card preview is scoped, default-off and grant-only', async () => {
  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { ...input(), origin: sandboxOrigin };
  const setup = (options) => setupNormal({ origins: [origin, sandboxOrigin], ...options });
  const offers = async () => (await authorizeWarehousePayment(scope)).paymentAuthorizations;
  const graphId = 'bigcommerce_payments.credit_card';
  const walletId = 'bigcommerce_payments.paypal';
  const walletRow = { id: walletId, type: 'paypal', test_mode: false };
  const cardRow = { id: standardCardMapping.v3Id, type: 'card', test_mode: false };
  const visibleIds = [graphId, walletId];

  channelPage = () => channelResponse(visibleIds);
  acceptedCardRows = [cardRow, walletRow];

  for (const options of [{}, { allowHostedSandboxCardPreview: false }]) {
    setup(options);
    assert.deepEqual(
      (await offers()).map((g) => g.methodId),
      ['bigpaypay'],
    );
  }

  assert.equal(acceptedMethodReads, 0);
  // Even a saved local claim opt-in must not make this hosted preview redeemable.
  setup({
    allowHostedSandboxCardPreview: true,
    localCardPreview: { ...standardCardMapping, allowClaim: true },
  });
  providerMode = 'missing';

  const grants = await offers();

  assert.deepEqual(
    grants.map(({ methodId, gatewayId }) => [methodId, gatewayId]),
    [[standardCardMapping.methodId, null]],
  );

  const attempt = {
    methodId: standardCardMapping.methodId,
    gatewayId: null,
    token: grants[0].token,
    usesStoredInstrument: false,
    shouldSaveInstrument: false,
  };

  providerMode = 'test';
  await assert.rejects(
    authorizeWarehousePayment({ ...scope, submission: submissionSnapshot(current) }, attempt),
    { code: 'TEST_PROVIDER_BLOCKED' },
  );
  await assert.rejects(authorizeWarehousePayment({ ...scope, origin }), {
    code: 'TEST_PROVIDER_BLOCKED',
  });

  const legacy = await authorizeTestProvider(scope);

  assert.equal(legacy.testProviderAuthorization.methodId, 'bigpaypay');
  assert.equal(acceptedMethodReads, 1);

  acceptedCardRows = [walletRow];
  assert.deepEqual(
    (await offers()).map((g) => g.methodId),
    ['bigpaypay'],
  );
  acceptedCardRows = [cardRow, walletRow];
  channelPage = () => channelResponse([walletId]);
  assert.deepEqual(
    (await offers()).map((g) => g.methodId),
    ['bigpaypay'],
  );
  assert.equal(acceptedMethodReads, 2);

  setup({ allowHostedSandboxCardPreview: true, allowHostedSandboxCheck: true });
  providerMode = 'live';
  offlineCheckEnabled = true;
  channelPage = () => channelResponse([graphId, ...channelMethodIds]);
  assert.deepEqual(
    (await offers()).map((g) => g.methodId),
    [standardCardMapping.methodId],
  );
  assert.equal(attempts, 0);
});

test('hosted card submission needs a fresh grant under the current policy and both discovery sources', async () => {
  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { ...input(), origin: sandboxOrigin };
  const { methodId, graphqlId, v3Id } = load('test-provider-normal').bigCommercePaymentsCard;
  const cardRow = { id: v3Id, type: 'card', test_mode: false };
  channelPage = () => channelResponse([graphqlId]);
  acceptedCardRows = [cardRow];
  const offer = async () =>
    (await authorizeWarehousePayment(scope)).paymentAuthorizations.find(
      (g) => g.methodId === methodId,
    );
  const claim = (grant, overrides = {}) =>
    authorizeWarehousePayment(
      { ...scope, submission: submissionSnapshot(current) },
      {
        token: grant.token,
        methodId,
        gatewayId: null,
        usesStoredInstrument: false,
        shouldSaveInstrument: false,
        ...overrides,
      },
    );
  const blocked = { code: 'TEST_PROVIDER_BLOCKED' };

  setupNormal({ origins: [sandboxOrigin], allowHostedSandboxCardPreview: true });
  const preview = await offer();
  assert.equal(preview.allowSubmission, undefined);
  await assert.rejects(claim(preview), blocked);

  setupNormal({ origins: [sandboxOrigin], allowHostedSandboxCardSubmission: true });
  const grant = await offer();
  assert.equal(grant.allowSubmission, true);
  assert.equal(grant.gatewayId, null);
  await assert.rejects(claim(preview), blocked);
  await assert.rejects(claim(grant, { methodId: 'bigcommerce_payments' }), blocked);
  await assert.rejects(claim(grant, { gatewayId: 'other' }), blocked);
  channelPage = () => channelResponse([]);
  await assert.rejects(claim(grant), blocked);
  channelPage = () => channelResponse([graphqlId]);
  acceptedCardRows = [];
  await assert.rejects(claim(grant), blocked);
  acceptedCardRows = [cardRow];
  setupNormal({ origins: [sandboxOrigin], allowHostedSandboxCardPreview: true });
  await assert.rejects(claim(grant), blocked);
  assert.equal(attempts, 0);

  setupNormal({ origins: [sandboxOrigin], allowHostedSandboxCardSubmission: true });
  assert.equal((await claim(await offer())).paymentClaimed, true);
  assert.equal(attempts, 1);
});

test('standard card preview requires both channel discovery and cart acceptance and excludes wallets', async () => {
  deploymentMode = 'development';
  // The observed card was offered without a Test provider on the same checkout.
  providerMode = 'missing';
  setupNormal({ localCardPreview: standardCardMapping });

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const graphId = 'bigcommerce_payments.credit_card';
  const walletIds = [
    'bigcommerce_payments.paypal',
    'bigcommerce_payments.venmo',
    'bigcommerce_payments.paypalcredit',
  ];
  const walletRows = walletIds.map((id) => ({ id, type: 'paypal', test_mode: false }));
  const cardRow = { id: standardCardMapping.v3Id, type: 'card', test_mode: false };
  const expectedChannel = String(current.cart.channel_id);

  for (const [listed, accepted] of [
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ]) {
    channelPage = ({ channelId }) => {
      assert.equal(channelId, expectedChannel);

      return channelResponse(listed ? [...walletIds, graphId] : walletIds);
    };

    acceptedCardRows = accepted ? [...walletRows, cardRow] : walletRows;

    const before = acceptedMethodReads;
    const { paymentAuthorizations: grants } = await authorizeWarehousePayment(input());

    assert.equal(acceptedMethodReads - before, listed ? 1 : 0);
    assert.deepEqual(
      grants.map(({ methodId, gatewayId }) => [methodId, gatewayId]),
      listed && accepted ? [[standardCardMapping.methodId, null]] : [],
    );

    if (grants.length) {
      const [grant] = grants;
      const payload = JSON.parse(Buffer.from(grant.token.split('.')[0], 'base64url').toString());

      assert.equal(grant.testMode, undefined);
      assert.equal(
        payload.purpose,
        JSON.stringify(['warehouse-payment-v1', standardCardMapping.methodId, null]),
      );
      assert.deepEqual(payload.binding, {
        origin,
        cartId: current.id,
        revision: policy.revision,
        warehouseId: 'powell',
        customerId: current.cart.customer_id,
        currency: 'USD',
        snapshotHash: normal.testProviderHash(submissionSnapshot(current)),
      });
    }
  }

  assert.equal(validations, 4);
  assert.equal(attempts, 0);
});

test('standard card preview fails closed on missing evidence, wrong row type, ambiguous rows or wrong currency', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({
    allowLocalCheck: true,
    localCardPreview: standardCardMapping,
    currencies: ['USD', 'CAD'],
  });

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const offered = async () =>
    (await authorizeWarehousePayment(input())).paymentAuthorizations.map((g) => g.methodId);
  const graphIds = [...channelMethodIds, 'bigcommerce_payments.credit_card'];
  const cardRow = { id: standardCardMapping.v3Id, type: 'card', test_mode: false };

  channelPage = () => channelResponse(graphIds);

  for (const rows of [
    undefined,
    [cardRow, cardRow],
    [{ ...cardRow, type: 'paypal' }],
    [{ ...cardRow, id: 'bigcommerce_payments.credit_card' }],
  ]) {
    acceptedCardRows = rows;
    assert.deepEqual(await offered(), ['bigpaypay', 'cheque']);
  }

  acceptedCardRows = [cardRow];
  assert.deepEqual(await offered(), ['bigpaypay', 'cheque', standardCardMapping.methodId]);
  providerMode = 'error';
  assert.deepEqual(await offered(), [standardCardMapping.methodId]);
  current.cart.currency.code = 'CAD';
  assert.deepEqual(await offered(), []);
  current.cart.currency.code = 'USD';

  channelPage = () => {
    throw new Error('channel unavailable');
  };

  assert.deepEqual(await offered(), []);
  validationError = new Error('Insufficient stock at Powell');
  await assert.rejects(offered, /Insufficient stock/);
  validationError = undefined;

  channelPage = () => {
    current.grand_total += 1;

    return channelResponse(graphIds);
  };

  await assert.rejects(offered, /checkout details changed/i);
  assert.equal(attempts, 0);
});

test('local preview settings alone cannot issue a hosted card grant or alias BigCommerce Payments', async () => {
  const { authorizeWarehousePayment } = load('test-provider-normal-server');

  channelPage = () => channelResponse([...channelMethodIds, 'bigcommerce_payments.credit_card']);
  acceptedCardRows = [{ id: standardCardMapping.v3Id, type: 'card', test_mode: false }];
  setupNormal({ localCardPreview: standardCardMapping });

  const offers = async (legacy = false) =>
    (await authorizeWarehousePayment(input(), undefined, legacy)).paymentAuthorizations.map(
      (g) => g.methodId,
    );

  assert.deepEqual(await offers(), ['bigpaypay']);
  deploymentMode = 'development';
  assert.deepEqual(await offers(true), ['bigpaypay']);
  setupNormal();
  assert.deepEqual(await offers(), ['bigpaypay']);
  assert.equal(acceptedMethodReads, 0);

  for (const change of [
    { ...standardCardMapping, allowClaim: 'true' },
    { ...standardCardMapping, gatewayId: 'fixture-gateway' },
    { ...localCardMapping, v3Id: standardCardMapping.v3Id },
    { ...localCardMapping, methodId: 'bigcommerce_payments_venmo' },
  ]) {
    setupNormal({ localCardPreview: change });
    await assert.rejects(offers, { code: 'TEST_PROVIDER_BLOCKED' });
  }

  assert.equal(attempts, 0);
});

test('a standard card claim requires the local opt-in and current GraphQL and V3 card evidence', async () => {
  deploymentMode = 'development';
  providerMode = 'missing';

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const graphId = 'bigcommerce_payments.credit_card';
  const row = { id: standardCardMapping.v3Id, type: 'card', test_mode: false };

  setupNormal({ localCardPreview: standardCardMapping });

  const scope = { ...input(), submission: submissionSnapshot(current) };
  const offer = async () => (await authorizeWarehousePayment(scope)).paymentAuthorizations[0];
  const attemptCard = (offered, changes = {}) =>
    authorizeWarehousePayment(scope, {
      token: offered.token,
      methodId: offered.methodId,
      gatewayId: null,
      usesStoredInstrument: false,
      shouldSaveInstrument: false,
      ...changes,
    });

  channelPage = () => channelResponse([graphId]);
  acceptedCardRows = [row];
  await assert.rejects(attemptCard(await offer()), { code: 'TEST_PROVIDER_BLOCKED' });

  setupNormal({ localCardPreview: { ...standardCardMapping, allowClaim: true } });

  const grant = await offer();

  channelPage = () => channelResponse(['bigcommerce_payments.paypal']);
  await assert.rejects(attemptCard(grant), { code: 'TEST_PROVIDER_BLOCKED' });
  channelPage = () => channelResponse([graphId]);
  acceptedCardRows = [];
  await assert.rejects(attemptCard(grant), { code: 'TEST_PROVIDER_BLOCKED' });
  acceptedCardRows = [row];
  await assert.rejects(attemptCard(grant, { gatewayId: 'wallet' }), {
    code: 'TEST_PROVIDER_BLOCKED',
  });
  await assert.rejects(attemptCard(grant, { methodId: 'bigcommerce_payments' }), {
    code: 'TEST_PROVIDER_BLOCKED',
  });
  deploymentMode = 'staging';
  await assert.rejects(attemptCard(grant), { code: 'TEST_PROVIDER_BLOCKED' });
  assert.equal(attempts, 0);
  deploymentMode = 'development';
  assert.equal((await attemptCard(grant)).paymentClaimed, true);
  assert.equal(attempts, 1);
});

test('local discovery grants only the two verified SDK IDs and rechecks a removed method before writing', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true });

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { ...input(), submission: submissionSnapshot(current) };
  const pages = [];

  channelPage = ({ channelId, variables, fetchOptions }) => {
    assert.equal(channelId, '1912525');
    assert.equal(fetchOptions.cache, 'no-store');
    pages.push(variables.after);

    return variables.after
      ? channelResponse(['bigcommerce_offline.cheque'])
      : channelResponse(['bigpaypay.credit_card', ...discoveryOnly], 'next');
  };

  const { paymentAuthorizations } = await authorizeWarehousePayment(scope);

  assert.deepEqual(pages, [undefined, 'next']);
  assert.deepEqual(
    paymentAuthorizations.map(({ methodId, gatewayId }) => [methodId, gatewayId]),
    [
      ['bigpaypay', null],
      ['cheque', null],
    ],
  );

  const check = paymentAuthorizations[1];
  const attempt = {
    methodId: check.methodId,
    gatewayId: null,
    token: check.token,
    usesStoredInstrument: false,
    shouldSaveInstrument: false,
  };

  for (const methodId of discoveryOnly) {
    await assert.rejects(authorizeWarehousePayment(scope, { ...attempt, methodId }), /unavailable/);
  }

  channelPage = () => channelResponse(['bigpaypay.credit_card', ...discoveryOnly]);
  await assert.rejects(authorizeWarehousePayment(scope, attempt), /unavailable/);
  assert.deepEqual(
    (await authorizeWarehousePayment(scope)).paymentAuthorizations.map((g) => g.methodId),
    ['bigpaypay'],
  );
  channelPage = () => channelResponse([...discoveryOnly, 'unverified.cheque', 'bigpaypay.other']);
  assert.deepEqual((await authorizeWarehousePayment(scope)).paymentAuthorizations, []);
  assert.equal(attempts, 0);
});

test('incomplete channel discovery and a different currency cannot authorize native methods', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true, currencies: ['USD', 'CAD'] });

  const { authorizeWarehousePayment } = load('test-provider-normal-server');

  channelPage = ({ variables }) => {
    if (variables.after) throw new Error('GraphQL unavailable');

    return channelResponse(channelMethodIds, 'next');
  };

  assert.deepEqual((await authorizeWarehousePayment(input())).paymentAuthorizations, []);
  channelPage = () => channelResponse(channelMethodIds);
  current.cart.currency.code = 'CAD';
  assert.deepEqual((await authorizeWarehousePayment(input())).paymentAuthorizations, []);
  assert.equal(attempts, 0);
});

test('a local card preview follows V3 removal without changing Check or Test eligibility', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;

  const mapping = localCardMapping;
  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const offered = async () => (await authorizeWarehousePayment(input())).paymentAuthorizations;
  const ids = (offers) => offers.map((offer) => offer.methodId);

  setupNormal({ allowLocalCheck: true });
  assert.deepEqual(ids(await offered()), ['bigpaypay', 'cheque']);
  setupNormal({ allowLocalCheck: true, localCardPreview: mapping });
  acceptedCardRows = [{ id: mapping.v3Id, type: 'card', test_mode: true }];

  const grants = await offered();

  assert.deepEqual(ids(grants), ['bigpaypay', 'cheque', mapping.methodId]);

  const preview = grants[2];

  assert.equal(preview.gatewayId, mapping.gatewayId);
  assert.equal(preview.testMode, true);
  await assert.rejects(
    authorizeWarehousePayment(
      { ...input(), submission: submissionSnapshot(current) },
      {
        methodId: preview.methodId,
        gatewayId: preview.gatewayId,
        token: preview.token,
        usesStoredInstrument: false,
        shouldSaveInstrument: false,
      },
    ),
    /unavailable/,
  );
  acceptedCardRows = [];
  assert.deepEqual(ids(await offered()), ['bigpaypay', 'cheque']);
  assert.equal(attempts, 0);
});

test('an opted-in local card writes one gateway-bound claim to private Redis for the Powell cart', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({
    allowLocalCheck: true,
    localCardPreview: { ...localCardMapping, allowClaim: true },
  });
  acceptedCardRows = [{ id: localCardMapping.v3Id, type: 'card', test_mode: true }];

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { ...input(), submission: submissionSnapshot(current) };
  const { paymentAuthorizations } = await authorizeWarehousePayment(scope);
  const card = paymentAuthorizations.find((offer) => offer.methodId === localCardMapping.methodId);
  const check = paymentAuthorizations.find((offer) => offer.methodId === 'cheque');
  const claimFor = ({ methodId, gatewayId, token }) => ({
    methodId,
    gatewayId,
    token,
    usesStoredInstrument: false,
    shouldSaveInstrument: false,
  });

  assert.equal(card.gatewayId, localCardMapping.gatewayId);
  await withPrivateRedis(async (client) => {
    attemptClient = client;
    assert.equal(await client.command('DBSIZE'), 0);

    const result = await authorizeWarehousePayment(scope, claimFor(card));

    assert.equal(result.paymentClaimed, true);
    assert.deepEqual(result.paymentAuthorizations, [card]);
    assert.equal(validations, 2);

    const key = load('check-test').testPaymentAttemptKey(
      process.env.WAREHOUSE_REDIS_NAMESPACE,
      policy,
    );
    const record = await client.command('GET', key);

    assert.deepEqual(JSON.parse(JSON.parse(record).fingerprint), {
      submission: scope.submission,
      methodId: card.methodId,
      gatewayId: card.gatewayId,
    });
    await assert.rejects(
      authorizeWarehousePayment(scope, claimFor(check)),
      /already has an attempt/,
    );
    assert.equal(await client.command('DBSIZE'), 1);
    assert.equal(await client.command('GET', key), record);
  });
});

test('a changed gateway, unavailable card, or inactive local opt-in denies a claim before Redis', async () => {
  deploymentMode = 'development';

  const mapping = { ...localCardMapping, allowClaim: true };

  setupNormal({ localCardPreview: mapping });

  const row = { id: mapping.v3Id, type: 'card', test_mode: true };

  acceptedCardRows = [row];

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { ...input(), submission: submissionSnapshot(current) };
  const { paymentAuthorizations } = await authorizeWarehousePayment(scope);
  const card = paymentAuthorizations.find((offer) => offer.methodId === mapping.methodId);
  const cardClaim = {
    methodId: card.methodId,
    gatewayId: card.gatewayId,
    token: card.token,
    usesStoredInstrument: false,
    shouldSaveInstrument: false,
  };
  const blocked = { status: 409, code: 'TEST_PROVIDER_BLOCKED' };

  await withPrivateRedis(async (client) => {
    let calls = 0;

    attemptClient = {
      eval: (...args) => {
        calls += 1;

        return client.eval(...args);
      },
    };
    await assert.rejects(
      authorizeWarehousePayment(scope, { ...cardClaim, gatewayId: 'other-gateway' }),
      blocked,
    );
    await assert.rejects(
      authorizeWarehousePayment(scope, { ...cardClaim, methodId: 'other-card' }),
      blocked,
    );
    setupNormal({ localCardPreview: { ...mapping, gatewayId: 'other-gateway' } });
    await assert.rejects(authorizeWarehousePayment(scope, cardClaim), blocked);
    await assert.rejects(
      authorizeWarehousePayment(scope, { ...cardClaim, gatewayId: 'other-gateway' }),
      blocked,
    );
    setupNormal({ localCardPreview: mapping });

    for (const rows of [[], [row, row], [{ ...row, test_mode: false }]]) {
      acceptedCardRows = rows;
      await assert.rejects(authorizeWarehousePayment(scope, cardClaim), blocked);
    }

    acceptedCardRows = [row];
    setupNormal({ localCardPreview: { ...mapping, allowClaim: false } });
    await assert.rejects(authorizeWarehousePayment(scope, cardClaim), blocked);
    setupNormal({ localCardPreview: mapping });
    await assert.rejects(authorizeWarehousePayment(scope, cardClaim, true), blocked);
    validationError = new Error('Insufficient stock at Powell');
    await assert.rejects(
      authorizeWarehousePayment(scope, cardClaim),
      /Insufficient stock at Powell/,
    );
    validationError = undefined;
    deploymentMode = 'staging';
    await assert.rejects(authorizeWarehousePayment(scope, cardClaim), blocked);
    assert.equal(calls, 0);
    assert.equal(await client.command('DBSIZE'), 0);
  });
});

test('a reordered Forney pickup still offers both methods without recording an attempt', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true });
  current.grand_total = 410.20;
  current.consignments[0].selected_pickup_option.pickup_method_id = 84;
  const scope = { ...input(), warehouseId: 'forney', submission: submissionSnapshot(current) };
  mutate = () => {
    current = Object.fromEntries(Object.entries(current).reverse());
    current.consignments[0].line_item_ids.reverse();
  };
  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const { paymentAuthorizations } = await authorizeWarehousePayment(scope);

  assert.deepEqual(paymentAuthorizations.map((g) => g.methodId).sort(), ['bigpaypay', 'cheque']);
  assert.equal(attempts, 0);
});

test('method-independent grants deny a removed method, a different method token, and a warehouse conflict before recording', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true });

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const { paymentAuthorizations } = await authorizeWarehousePayment(input());
  const check = paymentAuthorizations.find((grant) => grant.methodId === 'cheque');
  const card = paymentAuthorizations.find((grant) => grant.methodId === 'bigpaypay');
  const scope = { ...input(), submission: submissionSnapshot(current) };
  const attempt = {
    methodId: 'cheque',
    gatewayId: null,
    token: check.token,
    usesStoredInstrument: false,
    shouldSaveInstrument: false,
  };

  await assert.rejects(authorizeWarehousePayment(scope, { ...attempt, token: card.token }));
  await assert.rejects(authorizeWarehousePayment(scope, { ...attempt, methodId: 'unknown' }));
  await assert.rejects(authorizeWarehousePayment(scope, { ...attempt, gatewayId: 'other' }));
  offlineCheckEnabled = false;
  assert.deepEqual(
    (await authorizeWarehousePayment(input())).paymentAuthorizations.map((g) => g.methodId),
    ['bigpaypay'],
  );
  await assert.rejects(authorizeWarehousePayment(scope, attempt), /unavailable/);
  offlineCheckEnabled = true;
  validationError = new Error('Powell stock changed');
  await assert.rejects(authorizeWarehousePayment(scope, attempt), /Powell stock changed/);
  assert.equal(attempts, 0);
});

test('disabled single-attempt protection allows two checked submissions without a Redis claim', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true });
  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { ...input(), submission: submissionSnapshot(current), singleAttemptPerCart: false };
  const { paymentAuthorizations } = await authorizeWarehousePayment(scope);
  const { methodId, gatewayId, token } = paymentAuthorizations[0];
  const attempt = { methodId, gatewayId, token, usesStoredInstrument: false, shouldSaveInstrument: false };
  assert.equal((await authorizeWarehousePayment(scope, attempt)).paymentClaimed, true);
  assert.equal((await authorizeWarehousePayment(scope, attempt)).paymentClaimed, true);
  await assert.rejects(authorizeWarehousePayment(scope, { ...attempt, token: 'invalid' }));
  assert.equal(attempts, 0);
});
test('two independent normal payment submissions receive one acknowledgement for one Redis claim', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true });

  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const scope = { ...input(), submission: submissionSnapshot(current) };
  const { paymentAuthorizations } = await authorizeWarehousePayment(scope);

  assert.deepEqual(paymentAuthorizations.map((g) => g.methodId).sort(), ['bigpaypay', 'cheque']);

  await withPrivateRedis(async (client) => {
    const rendezvous = Promise.withResolvers();
    let arrived = 0;
    const timeout = setTimeout(() => rendezvous.reject(new Error('Missing contender')), 5000);

    try {
      attemptClient = {
        eval: async (...args) => {
          arrived += 1;
          if (arrived === 2) rendezvous.resolve();
          await rendezvous.promise;

          return client.eval(...args);
        },
      };

      const results = await Promise.allSettled(
        paymentAuthorizations.map(({ methodId, gatewayId, token }) =>
          authorizeWarehousePayment(scope, {
            methodId,
            gatewayId,
            token,
            usesStoredInstrument: false,
            shouldSaveInstrument: false,
          }),
        ),
      );

      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.match(results.find((r) => r.status === 'rejected').reason.message, /already/);

      const winner = results.find((r) => r.status === 'fulfilled').value;

      assert.equal(winner.paymentClaimed, true);
      assert.equal(winner.paymentAuthorizations.length, 1);
      assert.equal(await client.command('DBSIZE'), 1);

      const key = load('check-test').testPaymentAttemptKey(
        process.env.WAREHOUSE_REDIS_NAMESPACE,
        policy,
      );
      const record = JSON.parse(await client.command('GET', key));

      assert.deepEqual(JSON.parse(record.fingerprint), {
        submission: scope.submission,
        methodId: winner.paymentAuthorizations[0].methodId,
      });
    } finally {
      clearTimeout(timeout);
    }
  });
});

test('real private Redis permits one of two different local payment methods even if the winning reply is lost', async () => {
  deploymentMode = 'development';
  offlineCheckEnabled = true;
  setupNormal({ allowLocalCheck: true });

  const offer = await authorizeTestProvider(input());
  const card = await normalClaimInput();
  const check = {
    ...input(),
    submission: card.submission,
    checkClaim: {
      token: offer.checkTestAuthorization.token,
      methodId: 'cheque',
      gatewayId: null,
    },
  };

  await withPrivateRedis(async (client) => {
    const bothArrived = Promise.withResolvers();
    const timeout = setTimeout(
      () => bothArrived.reject(new Error('Both claims did not arrive')),
      5000,
    );

    timeout.unref();

    let arrivals = 0;
    let committedMethod;
    let writes = 0;

    attemptClient = {
      eval: async (script, keys, values) => {
        arrivals += 1;

        if (arrivals === 2) {
          clearTimeout(timeout);
          bothArrived.resolve();
        }

        await bothArrived.promise;

        const result = await client.eval(script, keys, values);

        if (result === 1) {
          writes += 1;
          committedMethod = JSON.parse(JSON.parse(values[0]).fingerprint).methodId;
          throw new Error('Lost Redis reply after recording the attempt');
        }

        return result;
      },
    };

    const outcomes = await Promise.allSettled([
      authorizeTestProvider(check),
      authorizeTestProvider(card),
    ]);

    assert.equal(arrivals, 2);
    assert.equal(writes, 1);
    assert.equal(await client.command('DBSIZE'), 1);

    const key = load('check-test').testPaymentAttemptKey(
      process.env.WAREHOUSE_REDIS_NAMESPACE,
      policy,
    );
    const record = await client.command('GET', key);
    const methods = ['cheque', 'bigpaypay'];

    for (const [index, outcome] of outcomes.entries()) {
      assert.equal(outcome.status, 'rejected');
      assert.match(
        outcome.reason.message,
        methods[index] === committedMethod ? /uncertain/ : /already/,
      );
    }

    assert.ok(methods.includes(committedMethod));
    assert.equal(JSON.parse(JSON.parse(record).fingerprint).methodId, committedMethod);
    assert.equal(await client.command('PTTL', key), -1);
    attemptClient = client;
    await assert.rejects(
      authorizeTestProvider(committedMethod === 'cheque' ? card : check),
      /already/,
    );
    assert.equal(await client.command('GET', key), record);
  });
});

test('Forney shipping and pickup qualify; Powell shipping does not', async () => {
  setupNormal();
  current.consignments[0] = {
    id: 'freight',
    line_item_ids: ['item', 'item-2'],
    selected_shipping_option: { id: 'freight-quote', type: 'shipping_byweight' },
  };
  assert.deepEqual(await authorizeTestProvider(input()), {});
  assert.ok(
    (await authorizeTestProvider({ ...input(), warehouseId: 'forney' })).testProviderAuthorization,
  );
  current.consignments[0] = {
    id: 'pickup',
    line_item_ids: ['item', 'item-2'],
    selected_pickup_option: { pickup_method_id: 84 },
  };
  assert.ok(
    (await authorizeTestProvider({ ...input(), warehouseId: 'forney' })).testProviderAuthorization,
  );
  assert.equal(attempts, 0);
});

test('authenticated guest cart can qualify but its grant cannot move to another customer', async () => {
  setupNormal();
  current.cart.customer_id = 0;

  const request = await normalClaimInput();

  current.cart.customer_id = 5;
  await assert.rejects(authorizeTestProvider(request));
  assert.equal(attempts, 0);
});

test('normal grant binds customer, items, quantities, totals, currency and fulfillment', async () => {
  setupNormal({ currencies: ['USD', 'CAD'] });

  const request = await normalClaimInput();

  for (const edit of [
    (c) => (c.cart.customer_id += 1),
    (c) => (c.cart.line_items.physical_items[0].quantity += 1),
    (c) => (c.cart.line_items.physical_items[0].product_id += 1),
    (c) => (c.cart.line_items.physical_items[0].variant_id += 1),
    (c) => (c.grand_total += 1),
    (c) => {
      c.cart.currency.code = 'CAD';
    },
    (c) => {
      c.consignments[0].id = 'changed';
    },
  ]) {
    const baseline = structuredClone(current);

    edit(current);
    await assert.rejects(
      authorizeTestProvider({ ...request, submission: submissionSnapshot(current) }),
    );
    current = baseline;
  }

  assert.equal(attempts, 0);
});

test('normal scope, method, wallet, stored instrument and forged token cannot bypass grant', async () => {
  setupNormal();

  const request = await normalClaimInput();

  for (const change of [
    { origin: 'https://other.example' },
    { warehouseId: 'forney' },
    { revision: '55555555-5555-4555-8555-555555555555' },
    { cartId: '55555555-5555-4555-8555-555555555555' },
  ]) {
    await assert.rejects(authorizeTestProvider({ ...request, ...change }));
  }

  for (const change of [
    { methodId: 'cheque' },
    { methodId: 'paypal' },
    { gatewayId: 'wallet' },
    { usesStoredInstrument: true },
    { shouldSaveInstrument: true },
    { token: 'forged' },
    { token: `${request.claim.token}x` },
  ]) {
    await assert.rejects(
      authorizeTestProvider({ ...request, claim: { ...request.claim, ...change } }),
    );
  }

  await assert.rejects(authorizeTestProvider({ ...request, submission: undefined }));
  assert.equal(attempts, 0);
});

test('invalid items, nonphysical items, incomplete fulfillment and existing orders fail closed', async () => {
  setupNormal();

  for (const edit of [
    (c) => {
      c.order_id = 123;
    },
    (c) => {
      c.cart.channel_id = 99;
    },
    (c) => {
      c.grand_total = 0;
    },
    (c) => {
      c.cart.line_items.physical_items[0].quantity = 0.5;
    },
    (c) => {
      c.cart.line_items.physical_items = [];
    },
    (c) => c.cart.line_items.digital_items.push({}),
    (c) => c.cart.line_items.custom_items.push({}),
    (c) => c.cart.line_items.gift_certificates.push({}),
    (c) => {
      c.consignments = [];
    },
    (c) => {
      c.consignments[0].line_item_ids = ['item'];
    },
  ]) {
    const baseline = structuredClone(current);

    edit(current);
    assert.deepEqual(await authorizeTestProvider(input()), {});
    current = baseline;
  }

  assert.equal(attempts, 0);
});

[
  ['line count', 26, 1, 260],
  ['total units', 1, 101, 1010],
  ['grand total', 1, 1, 25000.01],
].forEach(([label, lineCount, quantityPerLine, total]) => {
  test(`normal pickup grants carts above the former ${label} cap`, async () => {
    setupNormal();

    const items = Array.from({ length: lineCount }, (_, i) => ({
      id: `item-${i}`,
      product_id: i + 1,
      variant_id: 0,
      quantity: quantityPerLine,
    }));

    current.cart.line_items.physical_items = items;
    current.consignments[0].line_item_ids = items.map((item) => item.id);
    current.grand_total = total;

    const { testProviderAuthorization: grant } = await authorizeTestProvider(input());

    assert.equal(grant.methodId, 'bigpaypay');
    assert.equal(grant.testMode, true);

    const { binding } = JSON.parse(Buffer.from(grant.token.split('.')[0], 'base64url'));

    assert.equal(binding.snapshotHash, normal.testProviderHash(submissionSnapshot(current)));
    assert.equal(validations, 1);
    assert.equal(attempts, 0);
  });
});

test('previously saved cap fields are ignored and unrelated policy keys remain invalid', async () => {
  const configured = setupNormal();
  const legacy = { ...configured, maxLineItems: 2, maxQuantity: 5, maxGrandTotal: 948.38 };

  process.env.WAREHOUSE_TEST_PROVIDER_POLICY = JSON.stringify(legacy);
  current.cart.line_items.physical_items.push({
    id: 'third',
    product_id: 95,
    variant_id: 0,
    quantity: 101,
  });
  current.consignments[0].line_item_ids.push('third');
  current.grand_total = 25000.01;
  assert.deepEqual(normal.readNormalTestProviderPolicy(JSON.stringify(legacy)), configured);

  const { testProviderAuthorization: grant } = await authorizeTestProvider(input());

  assert.ok(grant);

  const payload = JSON.parse(Buffer.from(grant.token.split('.')[0], 'base64url'));

  assert.equal(payload.policyHash, normal.testProviderHash(configured));
  assert.throws(() =>
    normal.readNormalTestProviderPolicy(JSON.stringify({ ...legacy, unknown: true })),
  );
  assert.equal(attempts, 0);
});

test('normal grant expiry and policy generation/scope changes revoke outstanding grants', async () => {
  const configured = setupNormal();
  const request = await normalClaimInput();
  const data = JSON.parse(Buffer.from(request.claim.token.split('.')[0], 'base64url'));

  assert.throws(() =>
    normal.paymentAuthorization(
      configured,
      data.binding,
      { methodId: 'bigpaypay', gatewayId: null, testMode: true },
      secret,
      request.claim,
      true,
      data.expiresAt * 1000,
    ),
  );

  for (const changes of [
    { id: '44444444-4444-4444-8444-444444444444' },
    { grantTtlSeconds: 299 },
    { storeHash: 'wrong-fixture-store' },
    { channelId: 99 },
    { enabled: false },
  ]) {
    process.env.WAREHOUSE_TEST_PROVIDER_POLICY = JSON.stringify({ ...configured, ...changes });
    await assert.rejects(authorizeTestProvider(request));
  }

  delete process.env.WAREHOUSE_TEST_PROVIDER_POLICY;
  await assert.rejects(authorizeTestProvider(request));
  assert.equal(attempts, 0);
});

test('normal mid-validation stock, stale revision, checkout and policy failures cannot consume an attempt', async () => {
  setupNormal();

  const request = await normalClaimInput();

  for (const message of ['inventory conflict', 'stale revision', 'recovery unavailable']) {
    validationError = new Error(message);
    await assert.rejects(authorizeTestProvider(request));
  }

  validationError = undefined;

  mutate = () => {
    current.grand_total += 1;
  };

  await assert.rejects(authorizeTestProvider(request), /changed/);
  current.grand_total -= 1;

  mutate = () => {
    process.env.WAREHOUSE_TEST_PROVIDER_POLICY = '{"enabled":false}';
  };

  await assert.rejects(authorizeTestProvider(request));
  assert.equal(attempts, 0);
});

test('normal provider live, missing, malformed, unavailable and late revocation fail closed', async () => {
  setupNormal();

  const request = await normalClaimInput();

  for (const mode of ['live', 'missing', 'malformed', 'timeout', 'error']) {
    providerMode = mode;
    await assert.rejects(authorizeTestProvider(request));
  }

  providerMode = 'test';

  providerMutate = () => {
    delete process.env.WAREHOUSE_TEST_PROVIDER_POLICY;
  };

  await assert.rejects(authorizeTestProvider(request));
  assert.equal(attempts, 0);
});

test('normal lost claim response remains blocked on retry and policy rotation', async () => {
  setupNormal();

  const request = await normalClaimInput();

  redisError = new Error('lost response');
  await assert.rejects(authorizeTestProvider(request), /uncertain/);
  redisError = undefined;
  await assert.rejects(authorizeTestProvider(request), /already/);
  setupNormal({ id: '44444444-4444-4444-8444-444444444444' });
  await assert.rejects(authorizeTestProvider(await normalClaimInput()), /already/);
});

test('enabling normal policy during a legacy Test-provider claim revokes the legacy path', async () => {
  mutate = () => {
    process.env.WAREHOUSE_TEST_PROVIDER_POLICY = '{"enabled":false}';
  };

  await assert.rejects(authorizeTestProvider(claim()));
  assert.equal(attempts, 0);
});

test('normal grant expiring during provider lookup cannot consume a claim', async () => {
  setupNormal();

  const request = await normalClaimInput();
  const originalNow = Date.now;
  const expiredNow = originalNow() + 301000;

  providerMutate = () => {
    Date.now = () => expiredNow;
  };

  try {
    await assert.rejects(authorizeTestProvider(request));
    assert.equal(attempts, 0);
  } finally {
    Date.now = originalNow;
  }
});

test('100-line normal carts keep grants within the existing standalone transport contract', async () => {
  setupNormal();
  current.cart.line_items.physical_items = Array.from({ length: 100 }, (_, i) => ({
    id: `item-${i}`,
    product_id: i + 1,
    variant_id: 0,
    quantity: 1,
  }));
  current.consignments[0].line_item_ids = current.cart.line_items.physical_items.map(
    (item) => item.id,
  );

  const request = await normalClaimInput();

  assert.ok(request.claim.token.length < 4096);
  assert.equal(attempts, 0);
});

test('Direct standard card requires its own switch, both discoveries and a current cart-bound grant', async () => {
  const { authorizeWarehousePayment } = load('test-provider-normal-server');
  const { bigCommercePaymentsCard: card, directCardPolicy: direct } = load('test-provider-normal');
  delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;
  process.env.BIGCOMMERCE_STORE_HASH = direct.storeHash;
  channelScope = { ...direct, checkoutOrigins: [direct.origin] };
  Object.assign(current.cart, { id: current.id, channel_id: direct.channelId });
  const scope = { ...input(), origin: direct.origin };
  const offers = async () => (await authorizeWarehousePayment(scope)).paymentAuthorizations;
  const submit = (token, options = {}) =>
    authorizeWarehousePayment(
      { ...scope, submission: submissionSnapshot(current) },
      {
        token,
        methodId: card.methodId,
        gatewayId: null,
        usesStoredInstrument: false,
        shouldSaveInstrument: false,
        ...options,
      },
    );
  let graphCard = true;
  channelPage = ({ channelId }) => {
    assert.equal(channelId, String(direct.channelId));
    return channelResponse(
      graphCard ? [card.graphqlId, 'bigcommerce_payments.paypal'] : ['bigcommerce_payments.paypal'],
    );
  };
  acceptedCardRows = [{ id: card.v3Id, type: 'card', test_mode: false }];
  assert.deepEqual(await offers(), []);
  process.env.WAREHOUSE_DIRECT_STANDARD_CARD_ENABLED = 'true';
  process.env.WAREHOUSE_TEST_PROVIDER_POLICY = JSON.stringify({ enabled: false });
  current.billing_address = { country_code: 'US' };
  const [preview] = await offers();
  assert.equal(preview.methodId, card.methodId);
  assert.equal(preview.gatewayId, null);
  assert.equal(preview.allowSubmission, false);
  await assert.rejects(submit(preview.token));
  graphCard = false;
  assert.deepEqual(await offers(), []);
  graphCard = true;
  current.billing_address = { first_name: 'Shopper', address1: '1 Main St', city: 'Forney', country_code: 'US' };
  await assert.rejects(submit(preview.token));
  const [grant] = await offers();
  assert.equal(grant.methodId, card.methodId);
  assert.equal(grant.gatewayId, null);
  assert.equal(grant.allowSubmission, true);
  await assert.rejects(submit(grant.token, { methodId: 'bigcommerce_payments_paypal' }));
  await assert.rejects(submit(grant.token, { gatewayId: 'wallet' }));
  await assert.rejects(submit(grant.token, { usesStoredInstrument: true }));
  graphCard = false;
  assert.deepEqual(await offers(), []);
  graphCard = true;
  acceptedCardRows = [];
  assert.deepEqual(await offers(), []);
  await assert.rejects(submit(grant.token));
  acceptedCardRows = [{ id: card.v3Id, type: 'card', test_mode: false }];
  current.cart.customer_id++;
  await assert.rejects(submit(grant.token));
  current.cart.customer_id--;
  process.env.WAREHOUSE_DIRECT_STANDARD_CARD_ENABLED = 'false';
  await assert.rejects(submit(grant.token));
  process.env.WAREHOUSE_DIRECT_STANDARD_CARD_ENABLED = 'true';
  assert.equal(attempts, 0);
  assert.equal((await submit(grant.token)).paymentClaimed, true);
  assert.equal(attempts, 1);
  assert.equal(providerReads, 0);
});

for (const methodId of ['cheque', 'bankdeposit']) {
  test(`Direct ${methodId} requires both offline listings and shares one attempt with the card`, async () => {
    const { authorizeWarehousePayment } = load('test-provider-normal-server');
    const { bigCommercePaymentsCard: card, directCardPolicy: direct } = load('test-provider-normal');
    delete process.env.WAREHOUSE_TEST_PROVIDER_AUTHORIZATION;
    process.env.BIGCOMMERCE_STORE_HASH = direct.storeHash;
    process.env.WAREHOUSE_DIRECT_STANDARD_CARD_ENABLED = 'true';
    channelScope = { ...direct, checkoutOrigins: [direct.origin] };
    Object.assign(current.cart, { id: current.id, channel_id: direct.channelId });
    const scope = { ...input(), origin: direct.origin };
    const graph = new Set([card.graphqlId, 'bigcommerce_offline.cheque', 'bigcommerce_offline.bank_deposit', 'bigcommerce_payments.paypal']);
    current.billing_address = { first_name: 'Shopper', address1: '1 Main St', city: 'Forney', country_code: 'US' };
    const native = new Set(['cheque', 'bankdeposit', 'bigpaypay', 'bigcommerce_payments_paypal']);
    const graphId = methodId === 'cheque' ? 'bigcommerce_offline.cheque' : 'bigcommerce_offline.bank_deposit';
    channelPage = () => channelResponse([...graph]);
    global.fetch = async (url) => {
      assert.equal(url, `https://api.bigcommerce.com/stores/${direct.storeHash}/v2/payments/methods`);
      return Response.json([...native].map((code) => ({ code, test_mode: false })));
    };
    acceptedCardRows = [{ id: card.v3Id, type: 'card', test_mode: false }];
    const offers = async () => (await authorizeWarehousePayment(scope)).paymentAuthorizations;
    const [cardGrant, ...offline] = await offers();
    assert.equal(cardGrant.methodId, card.methodId);
    assert.deepEqual(offline.map((g) => [g.methodId, g.gatewayId, g.allowSubmission]), [
      ['cheque', null, true], ['bankdeposit', null, true],
    ]);
    const chosen = offline.find((g) => g.methodId === methodId);
    const other = offline.find((g) => g.methodId !== methodId);
    const submit = (grant, overrides = {}) => authorizeWarehousePayment(
      { ...scope, submission: submissionSnapshot(current) },
      { methodId: grant.methodId, gatewayId: null, token: grant.token, usesStoredInstrument: false, shouldSaveInstrument: false, ...overrides },
    );
    graph.delete(graphId);
    assert.deepEqual((await offers()).map((g) => g.methodId), [card.methodId, other.methodId]);
    await assert.rejects(submit(chosen));
    graph.add(graphId);
    native.delete(methodId);
    await assert.rejects(submit(chosen));
    native.add(methodId);
    acceptedCardRows = [];
    assert.deepEqual((await offers()).map((g) => g.methodId), ['cheque', 'bankdeposit']);
    acceptedCardRows = [{ id: card.v3Id, type: 'card', test_mode: false }];
    await assert.rejects(submit(chosen, { methodId: other.methodId }));
    await assert.rejects(submit(chosen, { gatewayId: 'wallet' }));
    await assert.rejects(submit(chosen, { methodId: 'bigcommerce_payments_paypal' }));
    assert.equal(attempts, 0);
    assert.equal((await submit(chosen)).paymentClaimed, true);
    await assert.rejects(submit(cardGrant));
    await assert.rejects(submit(other));
  });
}
