import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  describeWarehouseAvailability as describe,
  warehouseCardDisplay,
  unknownAvailability,
} from './availability-policy.ts';

const product = { id: 1, type: 'physical', inventory_tracking: 'product' };
const row = (quantity: number, variantId: number | null = null, productId = 1) => ({
  identity: { product_id: productId, variant_id: variantId },
  available_to_sell: quantity,
});
test('uses only the requested product and never borrows stock from another warehouse response', () => {
  assert.equal(describe(product, [row(8), row(100, null, 2)], 'North').quantity, 8);
  assert.equal(describe(product, [], 'South').canPurchase, false);
  assert.match(describe(product, [], 'South').message, /Out of stock.*South/);
});
test('zero, missing, negative and disabled stock cannot be purchased', () => {
  for (const items of [
    [],
    [row(0)],
    [row(-4)],
    [{ ...row(50), settings: { is_in_stock: false } }],
  ]) {
    assert.equal(describe(product, items, 'North').canPurchase, false);
  }
});
test('invalid or ambiguous stock is unknown, never an affirmative stock claim', () => {
  for (const items of [[row(NaN)], [row(Infinity)], [row(4), row(5)]]) {
    assert.deepEqual(describe(product, items, 'North'), unknownAvailability());
  }
});
test('variant cards require selection and do not sum counts', () => {
  const variants = { ...product, inventory_tracking: 'variant' };
  const items = [row(2, 10), row(0, 11), row(7, 12)];
  const summary = describe(variants, items, 'North');
  assert.equal(summary.quantity, undefined);
  assert.equal(summary.canPurchase, false);
  assert.equal(summary.selectionRequired, 'options');
  assert.match(summary.message, /Options available/);
  assert.equal(describe(variants, items, 'North', 10).quantity, 2);
  assert.equal(describe(variants, items, 'North', 11).canPurchase, false);
  assert.equal(describe(variants, items, 'North', 99).canPurchase, false);
  assert.equal(warehouseCardDisplay(summary).isInStock, undefined);
});
test('untracked physical products fail closed; digital products need no stock', () => {
  assert.equal(
    describe({ ...product, inventory_tracking: 'none' }, [], 'North').canPurchase,
    false,
  );
  assert.equal(describe({ ...product, type: 'digital' }, [], 'North').canPurchase, true);
  assert.equal(describe(undefined, [row(99)], 'North').canPurchase, false);
});
test('warehouse display replaces aggregate and backorder claims while off mode is unchanged', () => {
  assert.deepEqual(warehouseCardDisplay(undefined), {});
  const display = warehouseCardDisplay(describe(product, [row(3)], 'North'));
  assert.equal(display.stockDisplayData?.backorderAvailabilityPrompt, null);
  assert.equal(display.useEnhancedStockDisplay, true);
  assert.match(display.inventoryMessage ?? '', /3 available.*North/);
});

const backorderRow = {
  ...row(50),
  total_inventory_onhand: 0,
  settings: {
    is_in_stock: true,
    safety_stock: 0,
    backorder_message: { message: 'Ships in 2–3 weeks' },
  },
};

test('backorder-only stock uses the location message on pages and cards, with either stock label flag', () => {
  for (const flag of [true, false]) {
    const availability = describe(product, [backorderRow], 'Forney, TX', undefined, flag);
    assert.equal(availability.message, 'Ships in 2–3 weeks · Forney, TX');
    assert.equal(availability.status, undefined);
    assert.equal(availability.canPurchase, true);
    assert.equal(availability.quantity, 50);
    const card = warehouseCardDisplay(availability);
    assert.equal(card.inventoryMessage, availability.message);
    assert.equal(card.stockDisplayData?.stockLevelMessage, availability.message);
    assert.equal(card.stockDisplayData?.stockLevelStatus, undefined);
  }
});

test('missing or blank backorder copy uses a generic message, including negative and safety-stock-only on hand', () => {
  for (const onHand of [-3, 0, 2]) {
    for (const message of [undefined, null, '', '  ']) {
      const item = {
        ...backorderRow,
        total_inventory_onhand: onHand,
        settings: { safety_stock: 2, backorder_message: { message } },
      };
      assert.equal(describe(product, [item], undefined).message, 'Available for backorder');
    }
  }
});

test('ready-to-ship stock does not show backorder copy or count backorder capacity as on hand', () => {
  const item = {
    ...backorderRow,
    total_inventory_onhand: 5,
    settings: {
      ...backorderRow.settings,
      safety_stock: 2,
    },
  };
  const availability = describe(product, [item], 'Forney, TX');
  assert.equal(availability.message, '3 available · Forney, TX');
  assert.equal(availability.status, 'success');
  assert.equal(availability.quantity, 50);
  assert.equal(
    describe(product, [item], 'Forney, TX', undefined, true).message,
    'IN STOCK · Forney, TX',
  );
});

test('sold-out and disabled rows never advertise backorder availability from stale copy', () => {
  for (const item of [
    { ...backorderRow, available_to_sell: 0 },
    { ...backorderRow, settings: { ...backorderRow.settings, is_in_stock: false } },
  ]) {
    const availability = describe(product, [item], 'North');
    assert.equal(availability.message, 'Out of stock · North');
    assert.equal(availability.canPurchase, false);
  }
});

test('backorder promises stay with the selected product, variant and warehouse', () => {
  const variants = { ...product, inventory_tracking: 'variant' };
  const items = [
    { ...backorderRow, identity: row(50, 10).identity },
    {
      ...backorderRow,
      identity: row(50, 11).identity,
      settings: {
        backorder_message: { message: 'Ships next month' },
      },
    },
    { ...backorderRow, identity: row(50, 12, 2).identity },
  ];
  assert.equal(describe(variants, items, 'North', 10).message, 'Ships in 2–3 weeks · North');
  assert.equal(describe(variants, items, 'North', 11).message, 'Ships next month · North');
  assert.equal(describe(variants, items, 'North', 12).message, 'Out of stock · North');
  assert.equal(describe(variants, [], 'South', 10).message, 'Out of stock · South');
  assert.equal(
    describe(variants, items, 'North').message,
    'Options available · North. Choose options to check stock.',
  );
});

test('invalid on-hand inventory cannot produce an affirmative stock message', () => {
  assert.deepEqual(
    describe(product, [{ ...backorderRow, total_inventory_onhand: NaN }], 'North'),
    unknownAvailability(),
  );
});
