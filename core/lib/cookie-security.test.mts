import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { NextResponse } from 'next/server.js';
import ts from 'typescript';

function load(path: string, globals: Record<string, unknown>) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports: Record<string, unknown> = {};

  runInNewContext(outputText, { exports, ...globals });

  return exports;
}

test('the first Google tag command secures cookies before initialization can write them', () => {
  const window = { dataLayer: [] as ArrayLike<string>[] };
  const document = {
    getElementById: () => null,
    createElement: () => ({}),
    body: {
      appendChild: (script: { innerHTML: string }) => runInNewContext(script.innerHTML, { window }),
    },
    head: { appendChild: () => {} },
  };
  const { GoogleAnalyticsProvider } = load('./analytics/providers/google-analytics/index.ts', {
    window,
    document,
  }) as typeof import('./analytics/providers/google-analytics/index.ts');

  new GoogleAnalyticsProvider({ gaId: 'G-TEST' }).initialize();

  const commands = window.dataLayer.map((args) => Array.from(args));

  assert.deepEqual(commands[0], ['set', 'cookie_flags', 'SameSite=Lax;Secure']);
  assert.equal(commands[1]?.[0], 'js');
  assert.deepEqual(commands[2], ['config', 'G-TEST']);
});

test('redirects with explicit or pending cookies are private and cookie-free responses keep their policy', () => {
  const { preventCookieCaching } = load('../proxies/compose-proxies.ts', {
    require: (name: string) => {
      assert.equal(name, 'next/server');
      return { NextResponse };
    },
  }) as typeof import('../proxies/compose-proxies.ts');

  for (const mode of ['explicit', 'pending', 'none']) {
    const response = NextResponse.redirect('https://store.example/login', 302);

    response.headers.set('Cache-Control', 'public, max-age=60');

    if (mode === 'explicit')
      response.cookies.set('example', 'value', { secure: true, httpOnly: true });

    const result = preventCookieCaching(response, mode === 'pending');

    assert.equal(result.status, 302);
    assert.equal(result.headers.get('location'), 'https://store.example/login');
    assert.equal(result.headers.has('set-cookie'), mode === 'explicit');
    assert.equal(
      result.headers.get('cache-control'),
      mode === 'none' ? 'public, max-age=60' : 'private, no-store',
    );
  }
});
