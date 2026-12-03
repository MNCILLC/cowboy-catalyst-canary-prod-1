import 'server-only';

import { unstable_rethrow as rethrow } from 'next/navigation';

import { client } from '~/client';
import { graphql } from '~/client/graphql';
import { warehousePreviewEnabled } from '~/lib/warehouse/config';
import { getWarehouseContext } from '~/lib/warehouse/server';

import { minimumOrderSubtotalForLocation } from './minimum-order-policy';

const MinimumOrderSubtotalsQuery = graphql(`
  query MinimumOrderSubtotalsQuery {
    store {
      metafields(namespace: "custom_site", keys: ["minimum_order_subtotals"], first: 1) {
        edges {
          node {
            value
          }
        }
      }
    }
  }
`);

export async function getMinimumOrderSubtotal(cartId: string) {
  if (!warehousePreviewEnabled()) return 0;

  let context: Awaited<ReturnType<typeof getWarehouseContext>>;

  try {
    context = await getWarehouseContext();
  } catch (error) {
    rethrow(error);

    // An unavailable selection has no minimum. Existing warehouse checkout
    // validation still independently enforces stock and warehouse eligibility.
    return 0;
  }

  // Use the same server-owned selection as the picker, only for this cart.
  if (context.cartId !== cartId || !context.warehouse) return 0;

  const { data } = await client.fetch({
    document: MinimumOrderSubtotalsQuery,
    fetchOptions: { cache: 'no-store' },
  });

  return minimumOrderSubtotalForLocation(
    data.store.metafields.edges?.[0]?.node.value,
    context.warehouse.locationId,
  );
}
