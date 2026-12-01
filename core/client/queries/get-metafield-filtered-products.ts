import 'server-only';

import { removeEdgesAndNodes } from '@bigcommerce/catalyst-client';
import { cache } from 'react';

import { client } from '~/client';
import { graphql, VariablesOf } from '~/client/graphql';
import { getMetafieldFilters } from '~/client/queries/get-metafield-filters';
import { CurrencyCode } from '~/components/header/fragment';
import { ProductCardFragment } from '~/components/product-card/fragment';
import {
  getMetafieldSelections,
  matchesMetafieldSelections,
  paginateMetafieldMatches,
  productFilterDefinitions,
} from '~/lib/product-metafield-filters';
import { isAvailableToShip } from '~/lib/stock-filters';
import { getWarehouseAvailability } from '~/lib/warehouse/availability';

const MatchProductsQuery = graphql(`
  query MatchMetafieldProducts(
    $filters: SearchProductsFiltersInput!
    $sort: SearchProductsSortInput
    $after: String
    $keys: [String!]
    $includeInventory: Boolean!
    $includeMetafields: Boolean!
  ) {
    site {
      search {
        searchProducts(filters: $filters, sort: $sort) {
          products(first: 50, after: $after) {
            pageInfo {
              hasNextPage
              endCursor
            }
            edges {
              node {
                entityId
                inventory @include(if: $includeInventory) {
                  isInStock
                  aggregated {
                    availableOnHand
                  }
                }
                metafields(namespace: "custom_product", keys: $keys, first: 50)
                  @include(if: $includeMetafields) {
                  edges {
                    node {
                      key
                      value
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`);

const CardsQuery = graphql(
  `
    query MetafieldFilteredProductCards($ids: [Int!], $first: Int!, $currencyCode: currencyCode) {
      site {
        products(entityIds: $ids, first: $first) {
          edges {
            node {
              ...ProductCardFragment
            }
          }
        }
      }
    }
  `,
  [ProductCardFragment],
);

type SearchVariables = VariablesOf<typeof MatchProductsQuery>;

const getCandidates = cache(
  async (
    filters: SearchVariables['filters'],
    sort: SearchVariables['sort'],
    availableToShip: boolean,
    includeMetafields: boolean,
    customerAccessToken?: string,
  ) => {
    const products: Array<{ entityId: number; metafields: Array<{ key: string; value: string }> }> =
      [];
    let after: string | undefined;

    // Filter lightweight candidates before pagination so counts and pages stay accurate.
    // Cards/prices are fetched only for the selected page.
    // Use Storefront search so channel/customer visibility and native filters still apply.
    for (;;) {
      // Cursor pagination must run sequentially.
      // eslint-disable-next-line no-await-in-loop
      const response = await client.fetch({
        document: MatchProductsQuery,
        variables: {
          filters,
          sort,
          after,
          keys: productFilterDefinitions.map(({ productKey }) => productKey),
          includeInventory: availableToShip,
          includeMetafields,
        },
        customerAccessToken,
        fetchOptions: customerAccessToken ? { cache: 'no-store' } : { next: { revalidate: 300 } },
      });
      const connection = response.data.site.search.searchProducts.products;

      products.push(
        ...removeEdgesAndNodes(connection)
          .filter((product) => !availableToShip || isAvailableToShip(product.inventory))
          .map((product) => ({
            entityId: product.entityId,
            metafields: product.metafields ? removeEdgesAndNodes(product.metafields) : [],
          })),
      );
      if (!connection.pageInfo.hasNextPage) break;

      if (!connection.pageInfo.endCursor || connection.pageInfo.endCursor === after) {
        throw new Error('Unable to paginate product filter candidates.');
      }

      after = connection.pageInfo.endCursor;
    }

    return products;
  },
);

export async function getMetafieldFilteredProducts(
  filters: SearchVariables['filters'],
  sort: SearchVariables['sort'],
  selections: ReturnType<typeof getMetafieldSelections>,
  pagination: { after?: string | null; before?: string | null; limit?: number | null },
  { availableToShip, warehouseInStock }: { availableToShip: boolean; warehouseInStock: boolean },
  currencyCode?: CurrencyCode,
  customerAccessToken?: string,
) {
  const [candidates, metafieldFilters] = await Promise.all([
    getCandidates(filters, sort, availableToShip, selections.length > 0, customerAccessToken),
    selections.length > 0 ? getMetafieldFilters() : [],
  ]);
  let ids = candidates
    .filter((product) =>
      matchesMetafieldSelections(product.metafields, selections, metafieldFilters),
    )
    .map((product) => product.entityId);

  if (warehouseInStock) {
    const availabilityFor = await getWarehouseAvailability(ids);

    ids = ids.filter((id) => {
      const availability = availabilityFor(id);

      // Variant cards require an option selection even when a variant is in stock.
      return availability?.canPurchase || availability?.selectionRequired === 'options';
    });
  }

  const { ids: pageIds, ...page } = paginateMetafieldMatches(ids, pagination);

  if (!pageIds.length) return { ...page, items: [] };

  const response = await client.fetch({
    document: CardsQuery,
    variables: { ids: pageIds, first: pageIds.length, currencyCode },
    customerAccessToken,
    fetchOptions: customerAccessToken ? { cache: 'no-store' } : { next: { revalidate: 300 } },
  });
  const cards = new Map(
    removeEdgesAndNodes(response.data.site.products).map((product) => [product.entityId, product]),
  );

  return {
    ...page,
    items: pageIds.flatMap((id) => {
      const card = cards.get(id);

      return card ? [card] : [];
    }),
  };
}
