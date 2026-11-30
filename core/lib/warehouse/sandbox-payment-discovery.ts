import 'server-only';

import { client } from '~/client';
import { graphql } from '~/client/graphql';

import { bigCommercePaymentsCard } from './test-provider-normal';

const paymentMethodsQuery = graphql(`
  query WarehouseSandboxPaymentMethods($after: String) {
    site {
      currency(currencyCode: USD) {
        isDefault
        isTransactional
      }
      paymentMethods(first: 50, after: $after) {
        edges {
          node {
            entityId
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`);

// Exact Storefront entity IDs and corresponding SDK method IDs observed on the USD channel.
const sdkMethodIds = new Map([
  ['bigcommerce_offline.cheque', 'cheque'],
  ['bigcommerce_offline.bank_deposit', 'bankdeposit'],
  ['bigpaypay.credit_card', 'bigpaypay'],
  [bigCommercePaymentsCard.graphqlId, bigCommercePaymentsCard.methodId],
]);

export async function discoverSandboxPaymentMethods(channelId: number, cartCurrency: string) {
  const discovered = new Set<string>();

  if (cartCurrency !== 'USD') return discovered;

  const cursors = new Set<string>();
  const signal = AbortSignal.timeout(5000);
  let after: string | undefined;

  try {
    for (;;) {
      // eslint-disable-next-line no-await-in-loop -- Each page uses the preceding page's cursor.
      const { data } = await client.fetch({
        document: paymentMethodsQuery,
        channelId: String(channelId),
        variables: { after },
        fetchOptions: { cache: 'no-store', signal },
      });
      const { currency, paymentMethods } = data.site;

      // The channel query uses the default currency and has no currency argument.
      if (!currency?.isDefault || !currency.isTransactional || !paymentMethods?.edges)
        return new Set<string>();

      paymentMethods.edges.forEach(({ node }) => {
        const methodId = sdkMethodIds.get(node.entityId);

        if (methodId) discovered.add(methodId);
      });

      const { hasNextPage, endCursor } = paymentMethods.pageInfo;

      if (!hasNextPage) return discovered;
      if (!endCursor || cursors.has(endCursor)) return new Set<string>();
      cursors.add(endCursor);
      after = endCursor;
    }
  } catch {
    // An incomplete channel read cannot establish eligibility for a mapped method.
    return new Set<string>();
  }
}
