# Store announcement

Edit the BigCommerce **store** metafield `custom_site.announcement_banner`.
Use namespace `custom_site`, key `announcement_banner` and storefront read
permission (`write_and_sf_access` or `read_and_sf_access`).

The value can contain plain text with line breaks or HTML, for example:

```html
<strong>Shipping update</strong> · <a href="/shipping/">View deadlines</a>
```

The storefront sanitizes the value on the server. It supports paragraphs, line
breaks, basic emphasis and links. It strips custom styles, scripts and images.
To hide the notice, remove the field or set its value to `<!-- hidden -->`.
There is no automatic expiration. The server revalidates the field every 60
seconds. Refresh an open page to pick up changes.

The announcement takes priority over the Makeswift banner and uses its theme
colors. If the field is empty or unavailable, the existing Makeswift settings
apply. Checkout redirects directly to BigCommerce and renders no header.
