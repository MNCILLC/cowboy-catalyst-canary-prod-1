# Checkout payment help

The custom checkout reads `GET /api/checkout/payment-help` from the Catalyst origin already mapped to its checkout origin in the checkout warehouse deployment configuration. The response is `{storeHash, enabled, text}`. The checkout verifies that the hash matches its active store before rendering the existing information alert below the selected credit-card form. Other payment methods do not show it.

## Store metafields

Use BigCommerce **store** metafields with namespace `custom_checkout`:

| Key | Behavior |
| --- | --- |
| `card_payment_help_enabled` | Only the exact string `true` enables the notice. Missing, `false`, blank, or any other value disables it. |
| `card_payment_help_text` | Nonblank text overrides the message. Missing or whitespace-only text uses the fallback below. This does not enable the notice by itself. |

Fallback: If you have trouble with a card payment, don't worry. You can still place an order and reserve your stock. Just select 'Check' as your payment method and place your order. A sales rep will contact you to arrange payment.

Text is rendered as plain text, never HTML. No metafields are created by this implementation. Create/update them through your store metafield management process when ready to enable the notice.

## Server and checkout deployment

The reader uses the existing `BIGCOMMERCE_STORE_HASH` and `BIGCOMMERCE_ACCESS_TOKEN` server environment variables. The API account needs Store Information read access and permission to read these metafields (use `read` or the appropriate readable permission set if another API account creates them). Credentials and unrelated metafields are never returned to the browser.

The upstream API is [BigCommerce Store Metafields](https://docs.bigcommerce.com/developer/api-reference/rest/admin/management/store-information/v3/batch-metafields/get-store-metafields): `GET /stores/{store_hash}/v3/store/metafields`, filtered to the namespace and two keys. It is called with no cache and a three-second timeout. Missing credentials, non-success responses, invalid/ambiguous settings, and network errors disable the optional notice without preventing checkout. Reload checkout after changing a metafield. The checkout also bounds its fetch to five seconds and hides on invalid responses or store mismatches.

Deploy both the Catalyst endpoint and the checkout bundle for hosted use. Local development uses the existing deployment mapping to localhost. The Sandbox Cowboy checkout loader URL and all store checkout settings are unchanged. The public endpoint supports credential-free cross-origin GET/OPTIONS, bypasses the storefront preview gate only for these requests, and returns `Cache-Control: no-store`.

## Verification

From `core`: `npm run test:payment-help` and `npm run test:preview-access`.

The OpenAPI contract is `docs/checkout-payment-help.openapi.json`. Tests run the real reader with isolated upstream responses and the real route with a controlled reader. They do not write to BigCommerce. Frontend tests are in the custom-checkout repository at `packages/core/src/app/payment/CardPaymentHelp.test.tsx`.

Postman publication/simulation was unavailable in this environment (CLI keychain failure and API discovery 403); no Postman workspace was modified.
