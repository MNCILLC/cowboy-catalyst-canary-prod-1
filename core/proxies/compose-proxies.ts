import { type NextProxy, NextResponse } from 'next/server';

export type ProxyFactory = (proxy: NextProxy) => NextProxy;

export const composeProxies = (
  firstProxyWrapper: ProxyFactory,
  ...otherProxyWrappers: ProxyFactory[]
): NextProxy => {
  const proxies = otherProxyWrappers.reduce(
    (accumulatedProxies, nextProxy) => (proxy) => accumulatedProxies(nextProxy(proxy)),
    firstProxyWrapper,
  );

  return proxies(() => {
    return NextResponse.next();
  });
};

// Next.js appends cookies() mutations after the proxy returns. Callers must also
// account for writes that aren't visible in the Set-Cookie headers yet.
export function preventCookieCaching<T extends Awaited<ReturnType<NextProxy>>>(
  response: T,
  hasPendingCookies: boolean,
): T {
  if (response && (hasPendingCookies || response.headers.has('set-cookie'))) {
    response.headers.set('Cache-Control', 'private, no-store');
  }

  return response;
}
