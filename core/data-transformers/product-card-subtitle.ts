import { removeEdgesAndNodes } from '@bigcommerce/catalyst-client';
import { ResultOf } from 'gql.tada';

import { ProductCardFragment } from '~/components/product-card/fragment';

type CardProduct = Pick<ResultOf<typeof ProductCardFragment>, 'brand' | 'packingFields'>;

export function getProductCardSubtitle(product: CardProduct) {
  const brand = product.brand?.name.trim();
  const packing = removeEdgesAndNodes(product.packingFields).at(0)?.value.trim();

  return [brand, packing].filter(Boolean).join('\u2003') || undefined;
}
