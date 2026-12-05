import { getCardPaymentHelp } from '~/lib/checkout/card-payment-help';

export const runtime = 'nodejs';

// Public presentation text only. Credentials and other metafields never leave the server.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Cache-Control': 'no-store',
};

export async function GET() {
  return Response.json(await getCardPaymentHelp(), { headers });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}
