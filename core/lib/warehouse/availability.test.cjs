const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test, beforeEach } = require('node:test');
const ts = require('typescript');

let enabled;
let context;
let requests;
let fail;
let malformed;
let paginated;
let inventoryOverride;
const warehouse = {
  id: 'forney',
  label: 'Ship/Pickup from Forney, TX',
  locationId: 11,
  allowShipping: true,
};
const pickupWarehouse = {
  id: 'powell',
  label: 'Pickup from Powell, WY',
  locationId: 22,
  allowShipping: false,
};

function compile(name, dependencies) {
  const file = path.join(__dirname, name);
  const compiled = new Module(file, module);

  compiled.require = (id) => {
    if (Object.hasOwn(dependencies, id)) return dependencies[id];
    if (id === 'zod') return require('zod');
    throw new Error(`Unexpected dependency: ${id}`);
  };

  // eslint-disable-next-line no-underscore-dangle -- Execute the actual module with explicit fixtures, never live APIs.
  compiled._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    file,
  );

  return compiled.exports;
}

const policy = compile('availability-policy.ts', {});
const { getWarehouseAvailability } = compile('availability.ts', {
  'server-only': {},
  react: { cache: (fn) => fn },
  './availability-policy': policy,
  './config': { warehousePreviewEnabled: () => enabled },
  './locations': {
    getWarehouseLocations: async () => ({
      publicLocations: new Map([
        [11, { address: { cityState: 'Forney, TX' } }],
        [22, { address: { cityState: 'Powell, WY' } }],
      ]),
    }),
  },
  './server': {
    getWarehouseContext: async () => {
      if (context instanceof Error) throw context;

      return context;
    },
  },
  './api': {
    warehouseApi: async (url) => {
      requests.push(url);
      if (fail) throw new Error('private upstream details must not reach shopper');

      const params = new URL(url, 'https://test.invalid').searchParams;

      if (url.startsWith('catalog/products'))
        return params
          .get('id:in')
          .split(',')
          .map(Number)
          .map((id) => ({
            id,
            type: 'physical',
            inventory_tracking: paginated ? 'variant' : 'product',
          }));
      if (inventoryOverride) return inventoryOverride(url);
      if (malformed)
        return [{ identity: { product_id: 1, variant_id: null }, available_to_sell: 'bad' }];
      if (paginated)
        return Number(params.get('page')) === 1
          ? Array.from({ length: 250 }, (_, i) => ({
              identity: { product_id: 1, variant_id: i + 1 },
              available_to_sell: 0,
            }))
          : [{ identity: { product_id: 1, variant_id: 251 }, available_to_sell: 6 }];

      return params
        .get('product_id:in')
        .split(',')
        .map(Number)
        .map((id) => ({
          identity: { product_id: id, variant_id: null },
          available_to_sell: url.includes('/11/') ? 4 : 0,
        }));
    },
  },
});

beforeEach(() => {
  enabled = true;
  context = { warehouse };
  requests = [];
  fail = false;
  malformed = false;
  paginated = false;
  inventoryOverride = undefined;
});
test('off mode does not read inventory and leaves existing UI untouched', async () => {
  enabled = false;
  assert.equal((await getWarehouseAvailability([1]))(1), undefined);
  assert.equal(requests.length, 0);
});
test('no selection prompts for a warehouse without fetching catalog inventory', async () => {
  context = {};

  const result = (await getWarehouseAvailability([1]))(1);

  assert.equal(result.selectionRequired, 'warehouse');
  assert.equal(result.canPurchase, false);
  assert.equal(requests.length, 0);
});
['true', 'false', undefined].forEach((flag) => {
  test(`warehouse page and card stock messages with ENABLE_IN_STOCK_MESSAGE=${flag ?? 'unset'}`, async (t) => {
    const original = process.env.ENABLE_IN_STOCK_MESSAGE;

    t.after(() => {
      if (original === undefined) delete process.env.ENABLE_IN_STOCK_MESSAGE;
      else process.env.ENABLE_IN_STOCK_MESSAGE = original;
    });
    if (flag === undefined) delete process.env.ENABLE_IN_STOCK_MESSAGE;
    else process.env.ENABLE_IN_STOCK_MESSAGE = flag;

    const north = (await getWarehouseAvailability([1]))(1);
    const expected = flag === 'true' ? 'IN STOCK · Forney, TX' : '4 available · Forney, TX';

    assert.equal(north.message, expected);
    assert.equal(policy.warehouseCardDisplay(north).stockDisplayData.stockLevelMessage, expected);
    assert.equal(north.quantity, 4);
    assert.equal(north.canPurchase, true);

    context = { warehouse: pickupWarehouse };

    const south = (await getWarehouseAvailability([1]))(1);

    assert.equal(south.message, 'Out of stock · Powell, WY');
    assert.equal(south.canPurchase, false);
  });
});
test('batches cards and reads the authoritative location again on a new request', async () => {
  const first = await getWarehouseAvailability([2, 1, 2]);

  assert.equal(requests.length, 2);
  assert.equal(first(1).quantity, 4);
  assert.match(requests[1], /locations\/11\/items.*product_id:in=1,2/);
  context = { warehouse: pickupWarehouse };

  const second = await getWarehouseAvailability([1]);

  assert.equal(second(1).quantity, 0);
  assert.equal(second(1).message, 'Out of stock · Powell, WY');
});
test('stock messages omit the location suffix when no public city or state is available', async () => {
  context = { warehouse: { ...warehouse, locationId: 33 } };

  const availability = await getWarehouseAvailability([1]);

  assert.equal(availability(1).message, 'Out of stock');
  paginated = true;

  const variants = await getWarehouseAvailability([1]);

  assert.equal(variants(1).message, 'Options available. Choose options to check stock.');
});
test('pagination reaches a selected variant beyond the first inventory page', async () => {
  paginated = true;

  const result = await getWarehouseAvailability([1]);

  assert.equal(result(1, 251).quantity, 6);
  assert.equal(result(1, 1).quantity, 0);
  assert.equal(requests.length, 3);
});
test('large collections are split into bounded batches', async () => {
  const result = await getWarehouseAvailability(Array.from({ length: 51 }, (_, i) => i + 1));

  assert.equal(requests.length, 4);
  assert.equal(result(51).quantity, 4);
});
test('API failures, malformed stock and missing session authority never use aggregate stock', async () => {
  fail = true;
  assert.deepEqual((await getWarehouseAvailability([1]))(1), policy.unknownAvailability());
  fail = false;
  malformed = true;
  assert.deepEqual((await getWarehouseAvailability([1]))(1), policy.unknownAvailability());
  context = new Error('private cart details');
  assert.deepEqual((await getWarehouseAvailability([1]))(1), policy.unknownAvailability());
});

test('location inventory parser preserves backorder copy through the page and card display path', async () => {
  inventoryOverride = (url) => [
    {
      identity: { product_id: 1, variant_id: null },
      available_to_sell: 50,
      total_inventory_onhand: 0,
      settings: {
        is_in_stock: true,
        safety_stock: 0,
        backorder_limit: 50,
        backorder_message: {
          id: 1,
          name: 'Standard Backorder',
          message: url.includes('/11/') ? 'Ships in 2–3 weeks' : 'Ships next month',
        },
      },
    },
  ];

  const forney = (await getWarehouseAvailability([1]))(1);

  assert.equal(forney.message, 'Ships in 2–3 weeks · Forney, TX');
  assert.equal(forney.canPurchase, true);
  assert.equal(
    policy.warehouseCardDisplay(forney).stockDisplayData.stockLevelMessage,
    forney.message,
  );
  context = { warehouse: pickupWarehouse };

  const powell = (await getWarehouseAvailability([1]))(1);

  assert.equal(powell.message, 'Ships next month · Powell, WY');
});

[
  { total_inventory_onhand: 'bad' },
  { total_inventory_onhand: 0, settings: { safety_stock: -1 } },
  { total_inventory_onhand: 0, settings: { backorder_message: { message: 123 } } },
].forEach((extra, index) => {
  test(`invalid inventory display fields fail closed (case ${index + 1})`, async () => {
    inventoryOverride = () => [
      {
        identity: { product_id: 1, variant_id: null },
        available_to_sell: 50,
        ...extra,
      },
    ];
    assert.deepEqual((await getWarehouseAvailability([1]))(1), policy.unknownAvailability());
  });
});

['true', 'false', undefined].forEach((flag) => {
  test(`pickup-only shows on-hand quantities while shipping retains its messaging (flag ${flag ?? 'unset'})`, async (t) => {
    const original = process.env.ENABLE_IN_STOCK_MESSAGE;

    t.after(() => {
      if (original === undefined) delete process.env.ENABLE_IN_STOCK_MESSAGE;
      else process.env.ENABLE_IN_STOCK_MESSAGE = original;
    });
    if (flag === undefined) delete process.env.ENABLE_IN_STOCK_MESSAGE;
    else process.env.ENABLE_IN_STOCK_MESSAGE = flag;
    inventoryOverride = () => [
      {
        identity: { product_id: 1, variant_id: null },
        available_to_sell: 50,
        total_inventory_onhand: 15,
        settings: { safety_stock: 3 },
      },
    ];
    context = { warehouse: pickupWarehouse };

    const pickup = (await getWarehouseAvailability([1]))(1);

    assert.equal(pickup.message, '12 available for pickup · Powell, WY');
    assert.equal(pickup.status, 'success');
    assert.equal(pickup.canPurchase, true);
    assert.equal(pickup.quantity, 50);
    assert.equal(
      policy.warehouseCardDisplay(pickup).stockDisplayData.stockLevelMessage,
      pickup.message,
    );
    context = { warehouse };

    const shipping = (await getWarehouseAvailability([1]))(1);

    assert.equal(
      shipping.message,
      flag === 'true' ? 'IN STOCK · Forney, TX' : '12 available · Forney, TX',
    );
  });
});

test('pickup-only does not present unknown on-hand stock as a pickup quantity', async () => {
  context = { warehouse: pickupWarehouse };
  inventoryOverride = () => [
    {
      identity: { product_id: 1, variant_id: null },
      available_to_sell: 50,
    },
  ];

  const result = (await getWarehouseAvailability([1]))(1);

  assert.equal(result.message, 'Stock level unavailable · Powell, WY');
  assert.equal(result.status, undefined);
  assert.equal(result.canPurchase, true);
});

test('pickup counts use the selected variant and never combine option quantities', async () => {
  context = { warehouse: pickupWarehouse };
  paginated = true;
  inventoryOverride = () => [
    {
      identity: { product_id: 1, variant_id: 10 },
      available_to_sell: 30,
      total_inventory_onhand: 3,
    },
    {
      identity: { product_id: 1, variant_id: 11 },
      available_to_sell: 20,
      total_inventory_onhand: 8,
    },
  ];

  const result = await getWarehouseAvailability([1]);

  assert.equal(result(1).message, 'Options available · Powell, WY. Choose options to check stock.');
  assert.equal(result(1, 10).message, '3 available for pickup · Powell, WY');
  assert.equal(result(1, 11).message, '8 available for pickup · Powell, WY');
});
