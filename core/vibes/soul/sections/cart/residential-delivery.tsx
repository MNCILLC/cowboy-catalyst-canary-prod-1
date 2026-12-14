'use client';

import { useEffect, useState } from 'react';

import { Button } from '@/vibes/soul/primitives/button';

export interface ResidentialProps {
  amount: string;
  total: string;
  checked: boolean;
  confirm: boolean;
  saveAction: (checked: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
}

export function useResidentialDelivery(option?: ResidentialProps) {
  const [edit, setEdit] = useState<{
    amount: string;
    checked: boolean;
    error?: string;
    pending: boolean;
  }>();

  // Clear edits on pickup so switching back to delivery uses the saved cart.
  useEffect(() => {
    if (!option) setEdit(undefined);
  }, [option]);

  const state = option && edit?.amount === option.amount ? edit : undefined;
  const checked = state?.checked ?? option?.checked ?? false;
  const pending = state?.pending ?? false;
  const confirm = option?.confirm && !state;

  async function save(next: boolean) {
    if (!option || pending) return;

    const change = { amount: option.amount, checked: next };

    setEdit({ ...change, pending: true });

    try {
      const result = await option.saveAction(next);

      if (!result.ok) {
        setEdit({ ...change, pending: false, error: result.error });

        return;
      }

      setEdit({ ...change, pending: false });
    } catch {
      setEdit({
        ...change,
        pending: false,
        error: 'Unable to save residential delivery. Please retry.',
      });
    }
  }

  return {
    pending,
    blocked: pending || Boolean(state?.error || confirm),
    total: checked ? option?.total : undefined,
    control: option && (
      <div className="py-4">
        <dt>
          <label className="flex cursor-pointer items-center gap-3 text-sm">
            <input
              checked={checked}
              className="h-4 w-4 shrink-0 accent-current"
              disabled={pending}
              onChange={(event) => save(event.target.checked)}
              type="checkbox"
            />
            <span>Residential Delivery (+{option.amount})</span>
          </label>
        </dt>
        <dd aria-live="polite" className="text-sm">
          {checked && (
            <div className="mt-3 flex justify-between">
              <span>Residential Delivery</span>
              <span>{option.amount}</span>
            </div>
          )}
          {pending && <p className="mt-2">Saving residential delivery…</p>}
          {confirm && (
            <p className="mt-2">
              The fee changed. Confirm the new amount or uncheck Residential Delivery.
            </p>
          )}
          {state?.error !== undefined && (
            <p className="mt-2" role="alert">
              {state.error}
            </p>
          )}
          {(state?.error !== undefined || confirm) && (
            <Button
              className="mt-2"
              onClick={() => save(checked)}
              size="small"
              type="button"
              variant="secondary"
            >
              {confirm ? 'Confirm fee' : 'Retry'}
            </Button>
          )}
        </dd>
      </div>
    ),
  };
}
