# OFO residential delivery

Set the BigCommerce **store** metafield `ofo.residential_delivery_enabled` to
`true` to enable the standalone checkbox in USD carts with physical items.
Omit the key or set it to `false` to disable it. The optional store metafield
`ofo.residential_delivery_fee` accepts a positive USD amount with up to two
decimal places. Missing or invalid amounts default to $150.

On first opening a physical cart with no chosen method, the storefront
uses an existing destination or the store's sole shipping country to request
an estimate. It selects eligible free shipping first, then flat rate. A saved
method always wins. Without an eligible quote the normal estimator remains
available. No ZIP code is assumed and residential delivery remains opt-in.

The standard shipping estimator remains available. Native warehouse pickup
clears the choice. Fixed and free shipping both retain the fee. While enabled,
the cart and checkout bypass Freight fulfillment and pickup preparation.
No Freight credentials, carrier configuration, or database migration are required.
The existing server-side BigCommerce token needs store metafield read and
Checkouts modify access. Keep it off the client.

Catalyst records the selected fee in cents (zero for unchecked) in cart
metafield `bc_storefront.residential_delivery`. It prices the choice on the
server and reconciles a single custom BigCommerce fee with source `OFO_RDC`
on save and before redirect. The completed order fee identifies residential
orders in Freight. The fee does not count toward the free-shipping threshold.

Before rollout, test a fixed rate and free shipping in a sandbox, remove the
fee after returning to the cart, switch to pickup, then verify a completed
residential order in Freight. Changes made in hosted checkout after redirect
are outside the storefront guard.
