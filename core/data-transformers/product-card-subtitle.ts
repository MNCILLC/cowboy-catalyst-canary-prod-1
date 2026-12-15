import { removeEdgesAndNodes } from '@bigcommerce/catalyst-client';
import { ResultOf } from 'gql.tada';

import { ProductPackingFragment } from '~/client/fragments/product-packing';

type SubtitleProduct = ResultOf<typeof ProductPackingFragment> & {
  brand: { name: string } | null;
};

export function getProductCardSubtitle(product: SubtitleProduct) {
  const brand = product.brand?.name.trim();
  const packing = removeEdgesAndNodes(product.packingFields).at(0)?.value.trim();

  return [brand, packing].filter(Boolean).join('\u2003') || undefined;
}
