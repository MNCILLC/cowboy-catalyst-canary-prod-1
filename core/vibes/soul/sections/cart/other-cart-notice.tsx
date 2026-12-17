'use client';

import { Clock3, Info } from 'lucide-react';
import { useActionState, useEffect } from 'react';

import { Button } from '@/vibes/soul/primitives/button';
import { useRouter } from '~/i18n/routing';
import type { OtherCartSummary } from '~/lib/loyalty/server';

interface Props {
  action: (redemptionIds: string[]) => Promise<{ success: boolean; message: string }>;
  summary: OtherCartSummary;
}

const time = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'America/Chicago',
  timeZoneName: 'short',
});

export function OtherCartNotice({ action, summary }: Props) {
  const router = useRouter();
  const { eligible, protectedCarts, unavailable } = summary;
  const ids = eligible.map(({ id }) => id);
  const [state, release, pending] = useActionState(action.bind(null, ids), {
    success: false,
    message: '',
  });
  const total = eligible.reduce((sum, item) => sum + item.points, 0);
  const next = protectedCarts[0]?.until;

  useEffect(() => {
    // Refresh the read-only notice when protection expires. Only the form
    // submission below may remove a discount.
    if (!next) return;

    const timer = window.setTimeout(
      () => router.refresh(),
      Math.max(1000, next - Date.now() + 1000),
    );

    return () => window.clearTimeout(timer);
  }, [next, router]);

  if (!total && !next && !unavailable && !state.message) return null;

  return (
    <section
      aria-label="Points on other carts"
      className="my-5 space-y-3 rounded-xl border border-[hsl(var(--contrast-200))] bg-[hsl(var(--contrast-100)/30%)] p-5 text-sm"
    >
      {total > 0 && (
        <>
          <h3 className="flex items-start gap-2 text-base font-semibold">
            <Info aria-hidden="true" className="mt-0.5 shrink-0" size={18} />
            {total.toLocaleString('en-US')} points reserved on{' '}
            {eligible.length === 1 ? 'another cart' : `${eligible.length} other carts`}
          </h3>
          <p>
            To use these points here, remove the loyalty discount from{' '}
            {eligible.length === 1 ? 'that cart' : 'those carts'}. Your current cart will stay the
            same.
          </p>
          <form action={release}>
            <Button
              disabled={pending}
              loading={pending}
              size="small"
              type="submit"
              variant="secondary"
            >
              {pending ? 'Releasing points…' : 'Release Points from Other Carts'}
            </Button>
          </form>
        </>
      )}
      {protectedCarts.map(({ points, until }, index) => (
        <p className="flex items-start gap-2" key={`${until}-${index}`}>
          <Clock3 aria-hidden="true" className="mt-0.5 shrink-0" size={16} />
          <span>
            {points.toLocaleString('en-US')} points on another cart are protected during checkout
            until <time dateTime={new Date(until).toISOString()}>{time.format(until)}</time>.
          </span>
        </p>
      ))}
      {unavailable > 0 && (
        <p>
          We can’t verify {unavailable.toLocaleString('en-US')} points reserved on other carts yet.
          Try again later.
        </p>
      )}
      {state.message !== '' && <p role={state.success ? 'status' : 'alert'}>{state.message}</p>}
    </section>
  );
}
