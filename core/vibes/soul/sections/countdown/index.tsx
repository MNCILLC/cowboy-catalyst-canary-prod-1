'use client';

import { clsx } from 'clsx';
import { useEffect, useId, useState } from 'react';

import styles from './countdown.module.css';
import { getRemainingTime, parseLocalTarget } from './time';

export interface CountdownProps {
  className?: string;
  title?: string;
  targetDate?: string;
  targetTime?: string;
  appearance?: 'old-west';
}

const units = ['days', 'hours', 'minutes', 'seconds'] as const;

function FlipCard({ value, label }: { value: string; label: string }) {
  const [frame, setFrame] = useState({ current: value, previous: value });

  // Updating this component during render keeps the two flap faces in sync with each tick.
  if (frame.current !== value) setFrame({ current: value, previous: frame.current });

  const animate = frame.previous !== '--' && frame.current !== '--' && frame.previous !== value;

  return (
    <div className={styles.unit}>
      <div className={styles.card} data-digits={Math.max(value.length, frame.previous.length)}>
        <div className={clsx(styles.half, styles.top)}>
          <span>{value}</span>
        </div>
        <div className={clsx(styles.half, styles.bottom)}>
          <span>{value}</span>
        </div>
        {animate && (
          <div className={styles.flaps} key={`${frame.previous}-${value}`}>
            <div className={clsx(styles.half, styles.top, styles.flipTop)}>
              <span>{frame.previous}</span>
            </div>
            <div className={clsx(styles.half, styles.bottom, styles.waitingBottom)}>
              <span>{frame.previous}</span>
            </div>
            <div className={clsx(styles.half, styles.bottom, styles.flipBottom)}>
              <span>{value}</span>
            </div>
          </div>
        )}
        <i className={styles.hingeLeft} />
        <i className={styles.hingeRight} />
      </div>
      <span className={styles.label}>{label}</span>
    </div>
  );
}

export function Countdown({
  className,
  title = 'The countdown is on',
  targetDate = '',
  targetTime = '00:00',
  appearance = 'old-west',
}: CountdownProps) {
  const headingId = useId();
  const [clock, setClock] = useState<{ target: number | null; now: number; input: string }>();
  const input = `${targetDate}/${targetTime}`;

  useEffect(() => {
    // Resolve only in the browser, so server timezone and hydration cannot change the deadline.
    const deadline = parseLocalTarget(targetDate, targetTime);
    const update = () => setClock({ target: deadline, now: Date.now(), input });

    update();
    if (deadline === null || deadline <= Date.now()) return;

    const interval = window.setInterval(() => {
      update();
      if (Date.now() >= deadline) window.clearInterval(interval);
    }, 1000);

    // Recalculate from the wall clock after a background tab wakes up; never decrement a counter.
    document.addEventListener('visibilitychange', update);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
    };
  }, [input, targetDate, targetTime]);

  const ready = clock?.input === input;
  const target = ready ? clock.target : null;
  const remaining = ready && target !== null ? getRemainingTime(target, clock.now) : null;
  const expired = ready && target !== null && clock.now >= target;
  const accessibleTime = remaining
    ? units.map((unit) => `${remaining[unit]} ${unit}`).join(', ')
    : 'Countdown not configured';

  let status = '\u00a0';

  if (ready && target === null) {
    status = 'Set a valid target date and time in the countdown settings.';
  } else if (expired) {
    status = 'The wait is over!';
  }

  return (
    <section
      aria-label={title ? undefined : 'Countdown'}
      aria-labelledby={title ? headingId : undefined}
      className={clsx(styles.root, className)}
      data-countdown-style={appearance}
    >
      <div className={styles.scene}>
        <div aria-hidden="true" className={styles.landscape} />
        <div className={styles.content}>
          <div aria-hidden="true" className={styles.ornament}>
            <span />★<span />
          </div>
          {Boolean(title) && (
            <h2 className={styles.title} id={headingId}>
              {title}
            </h2>
          )}
          <div aria-label={accessibleTime} aria-live="off" role="timer">
            <div aria-hidden="true" className={styles.clock} key={input}>
              {units.map((unit) => (
                <FlipCard
                  key={unit}
                  label={unit}
                  value={remaining ? String(remaining[unit]).padStart(2, '0') : '--'}
                />
              ))}
            </div>
          </div>
          <p className={styles.status} role="status">
            {status}
          </p>
        </div>
      </div>
    </section>
  );
}
