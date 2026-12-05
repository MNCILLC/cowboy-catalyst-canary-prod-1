import 'server-only';

import { z } from 'zod';

export const CARD_PAYMENT_HELP_FALLBACK =
  "If you have trouble with a card payment, don't worry. You can still place an order and reserve your stock. Just select 'Check' as your payment method and place your order. A sales rep will contact you to arrange payment.";

const namespace = 'custom_checkout';
const enabledKey = 'card_payment_help_enabled';
const textKey = 'card_payment_help_text';
const responseSchema = z.object({
  data: z.array(z.object({ namespace: z.string(), key: z.string(), value: z.string() })).max(2),
});

export async function getCardPaymentHelp() {
  const storeHash = process.env.BIGCOMMERCE_STORE_HASH ?? '';
  const token = process.env.BIGCOMMERCE_ACCESS_TOKEN;
  const hidden = { storeHash, enabled: false, text: CARD_PAYMENT_HELP_FALLBACK };

  if (!/^[a-z0-9]+$/.test(storeHash) || !token) return hidden;

  try {
    const query = new URLSearchParams({
      namespace,
      'key:in': `${enabledKey},${textKey}`,
      limit: '3',
      include_fields: 'namespace,key,value',
    });
    const response = await fetch(
      `https://api.bigcommerce.com/stores/${storeHash}/v3/store/metafields?${query}`,
      {
        method: 'GET',
        headers: { 'X-Auth-Token': token, Accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      },
    );

    if (!response.ok) return hidden;

    const { data } = responseSchema.parse(await response.json());
    const enabled = data.filter(
      (field) => field.namespace === namespace && field.key === enabledKey,
    );
    const messages = data.filter((field) => field.namespace === namespace && field.key === textKey);

    // Only one unambiguous, explicitly enabled setting may show the notice.
    if (enabled.length !== 1 || enabled[0]?.value !== 'true' || messages.length > 1) return hidden;

    return {
      storeHash,
      enabled: true,
      text: messages[0]?.value.trim() || CARD_PAYMENT_HELP_FALLBACK,
    };
  } catch {
    // This optional presentation setting must never prevent checkout.
    return hidden;
  }
}
