import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getRemainingTime, parseLocalTarget } from '../vibes/soul/sections/countdown-ofo/time.ts';

test('target uses local wall-clock time, with optional seconds', () => {
  assert.equal(parseLocalTarget('2027-07-04', '21:30'), new Date(2027, 6, 4, 21, 30).getTime());
  assert.equal(
    parseLocalTarget('2027-07-04', '21:30:15'),
    new Date(2027, 6, 4, 21, 30, 15).getTime(),
  );
});

test('rejects invalid dates, malformed inputs, and out-of-range time', () => {
  [
    ['', '12:00'],
    ['2027-02-29', '12:00'],
    ['2027-04-31', '12:00'],
    ['2027-13-01', '12:00'],
    ['2027-00-01', '12:00'],
    ['2027-01-00', '12:00'],
    ['2027-07-04', '24:00'],
    ['2027-07-04', '12:60'],
    ['2027-07-04', '12:00:60'],
    ['07/04/2027', '12:00'],
    ['2027-07-04', '12:00Z'],
  ].forEach(([date, time]) => {
    assert.equal(parseLocalTarget(date ?? '', time ?? ''), null, `${date} ${time}`);
  });
  assert.notEqual(parseLocalTarget('2028-02-29', '12:00'), null);
});

test('counts through unit rollovers and stops exactly at zero', () => {
  assert.deepEqual(getRemainingTime(90061000, 0), { days: 1, hours: 1, minutes: 1, seconds: 1 });
  assert.deepEqual(getRemainingTime(86400000, 0), { days: 1, hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(getRemainingTime(86400000, 1000), {
    days: 0,
    hours: 23,
    minutes: 59,
    seconds: 59,
  });
  assert.deepEqual(getRemainingTime(1000, 999), { days: 0, hours: 0, minutes: 0, seconds: 1 });
  assert.deepEqual(getRemainingTime(1000, 1000), { days: 0, hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(getRemainingTime(1000, 999999), { days: 0, hours: 0, minutes: 0, seconds: 0 });
});

test('recalculates after suspended tabs and preserves days above 99', () => {
  const target = 125 * 86400000;

  assert.equal(getRemainingTime(target, 0).days, 125);
  assert.deepEqual(getRemainingTime(target, target - 5000), {
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 5,
  });
});

test('local daylight-saving transitions are handled explicitly', (context) => {
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== 'America/Chicago') {
    context.skip('This case exercises America/Chicago daylight-saving transitions.');

    return;
  }

  assert.equal(parseLocalTarget('2027-03-14', '02:30'), null);
  assert.equal(parseLocalTarget('2027-11-07', '01:30'), Date.parse('2027-11-07T01:30:00-05:00'));
});
