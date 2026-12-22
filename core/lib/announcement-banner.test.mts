import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sanitizeAnnouncement } from './announcement-banner.ts';

test('no space is reserved for a missing, empty, or stripped announcement', () => {
  for (const value of [
    undefined,
    null,
    '',
    '  ',
    '<!-- hidden -->',
    '<p>&nbsp;<br></p>',
    '<script>alert(1)</script>',
  ]) {
    assert.equal(sanitizeAnnouncement(value), null);
  }
});

test('plain text keeps line breaks and literal comparison signs', () => {
  assert.equal(sanitizeAnnouncement(' A & B\n2 < 3 '), 'A &amp; B\n2 &lt; 3');
});

test('keeps formatted text and links but removes unsafe attributes and scripts', () => {
  assert.equal(
    sanitizeAnnouncement(
      '<strong onclick="alert(1)">Today</strong> <a href="/shipping/">Details</a><script>alert(1)</script>',
    ),
    '<strong>Today</strong> <a href="/shipping/">Details</a>',
  );
  assert.equal(sanitizeAnnouncement('<a href="javascript:alert(1)">Details</a>'), '<a>Details</a>');
});
