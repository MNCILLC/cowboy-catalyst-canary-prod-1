# Minimum order subtotals by location

Configure a **store-level** BigCommerce metafield with namespace `custom_site`,
key `minimum_order_subtotals`, and permission set `read_and_sf_access` or
`write_and_sf_access` so the Storefront GraphQL API can read it.

The metafield value is a JSON-encoded array. Each entry uses a numeric BigCommerce
Inventory location ID (not the warehouse string ID) and a nonnegative numeric
subtotal amount in currency units, using the same cart currency comparison as before:

```json
[
  { "locationId": 1, "minimumOrderSubtotal": 50 },
  { "locationId": 2, "minimumOrderSubtotal": 50 },
  { "locationId": 3, "minimumOrderSubtotal": 50 }
]
```

The cart and server checkout route use the selected warehouse's location ID.
Changing warehouses refreshes the cart and its minimum. Checkout reads the
metafield again without a persistent cache, so direct checkout navigation also
checks the current minimum.

A missing metafield, missing/unavailable selection, disabled warehouse mode,
unmatched location, or invalid JSON uses zero (no minimum). Invalid entries are
ignored; duplicate valid entries for the selected location also use zero.
Metafield API errors remain errors, rather than being treated as missing settings.
Existing warehouse, authentication, inventory, and other checkout checks still apply.

`MINIMUM_ORDER_SUBTOTAL` is no longer read and can be removed from deployment
configuration. There is no environment-variable fallback.

Run `pnpm --filter @bigcommerce/catalyst-makeswift test:minimum-order` for the
location lookup and server checkout regression tests.
