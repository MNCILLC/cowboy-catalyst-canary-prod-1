import { graphql } from '~/client/graphql';

export const ProductPackingFragment = graphql(`
  fragment ProductPackingFragment on Product {
    packingFields: customFields(names: ["packing", "Packing", "PACKING"], first: 1) {
      edges {
        node {
          value
        }
      }
    }
  }
`);
