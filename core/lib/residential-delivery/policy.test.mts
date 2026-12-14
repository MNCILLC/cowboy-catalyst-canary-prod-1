import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  estimatedCartTotal,
  feeMatches,
  reconcileFee,
  residentialPrice,
  residentialSource,
  savedPrice,
  isWarehousePickup,
} from './policy.ts';

const settings = (enabled: string, price = '') => [
  { namespace: 'ofo', key: 'residential_delivery_enabled', value: enabled },
  { namespace: 'ofo', key: 'residential_delivery_fee', value: price },
];
test('residential mode is explicit and scoped to the store namespace', () => {
  assert.equal(residentialPrice([]), null);
  assert.equal(
    residentialPrice(settings('true').map((field) => ({ ...field, namespace: 'other' }))),
    null,
  );
  assert.equal(residentialPrice(settings('false')), null);
  assert.equal(residentialPrice(settings('1')), null);
  for (const price of ['', '0', '-99', '15.999', 'NaN', '1e5', '10000000'])
    assert.equal(residentialPrice(settings('true', price)), 150);
  assert.equal(residentialPrice(settings(' TRUE ', '125.55')), 125.55);
});

test('free and fixed shipping estimates include the same residential fee exactly once', () => {
  const fees = [
    { source: residentialSource, cost: { value: 150 } },
    { source: 'other', cost: { value: 10 } },
  ];
  for (const shipping of [0, 39.95]) {
    const total = 1000 + 10 + shipping + 150;
    assert.equal(estimatedCartTotal(total, fees, 150), 1160 + shipping);
    assert.equal(estimatedCartTotal(total, fees, 125.55), 1135.55 + shipping);
    assert.equal(estimatedCartTotal(total, fees), 1010 + shipping);
    assert.equal(estimatedCartTotal(1000 + shipping, [], 150), 1150 + shipping);
  }
  assert.equal(estimatedCartTotal(0, fees, 150), 0);
});

test('only native pickup suppresses the fee, including when shipping is free', () => {
  assert.equal(isWarehousePickup('shipping_pickupinstore'), true);
  assert.equal(isWarehousePickup('shipping_freeshipping'), false);
  assert.equal(isWarehousePickup('shipping_flatrate'), false);
  assert.equal(savedPrice('15000'), 150);
  assert.equal(savedPrice('0'), 0);
  assert.equal(savedPrice(undefined), 0);
  assert.throws(() => savedPrice('NaN'));
});

test('fee reconciliation preserves unrelated fees, removes duplicates and retries safely', async () => {
  const item = {
    id: 'd3867453-0ac2-400e-8376-0c552c56c522',
    source: residentialSource,
    cost: { value: 150 },
  };
  const other = { ...item, source: 'OTHER', id: 'other' };
  const duplicate = { ...item, id: '06728401-2db6-49cc-a7ee-b7e4c5105fe2' };
  const changes: unknown[] = [];
  const write = async (method: string, body: unknown) => {
    changes.push({ method, body });
  };
  await reconcileFee([other], 15000, write);
  const fee = {
    type: 'custom_fee',
    name: 'OFO_RDC',
    source: residentialSource,
    display_name: 'Residential Delivery',
    cost: 150,
  };
  assert.deepEqual(changes, [{ method: 'POST', body: { fees: [fee] } }]);
  await reconcileFee([item, other], 15000, write);
  assert.equal(changes.length, 1);
  assert.equal(feeMatches([item, duplicate], 15000), false);
  await reconcileFee([item, other, duplicate], 12555, write);
  assert.deepEqual(changes.slice(1), [
    { method: 'DELETE', body: { ids: [duplicate.id] } },
    { method: 'PUT', body: { fees: [{ ...fee, id: item.id, cost: 125.55 }] } },
  ]);
  await reconcileFee([other, item], 0, write);
  assert.deepEqual(changes.at(-1), { method: 'DELETE', body: { ids: [item.id] } });
  await assert.rejects(
    () =>
      reconcileFee([item], 0, async () => {
        throw new Error('network');
      }),
    /network/,
  );
});
