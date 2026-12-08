'use client';

import { clsx } from 'clsx';
import { type CSSProperties, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import styles from './countdown-ofo.module.css';
import { getRemainingTime, parseLocalTarget } from './time';

type CountdownOfoFont = Pick<CSSProperties, 'fontFamily' | 'fontWeight' | 'fontStyle'>;

export interface CountdownOfoProps {
  className?: string;
  title?: string;
  titleColor?: string;
  titleFont?: CountdownOfoFont;
  titleFontSize?: number;
  labelColor?: string;
  labelFont?: CountdownOfoFont;
  labelFontSize?: number;
  numberColor?: string;
  numberOpacity?: number;
  numberFont?: CountdownOfoFont;
  numberFontSize?: number;
  numberEffect?: 'none' | 'painted';
  tileBackgroundImage?: string;
  tileSize?: number;
  centerTilesVertically?: boolean;
  tileSpacing?: number;
  targetDate?: string;
  targetTime?: string;
  showSeconds?: boolean;
  appearance?: 'old-west' | 'modern-digital' | '70s-flip';
  flip?: 'style-default' | 'none' | 'half' | 'full';
  transparentBackground?: boolean;
  backgroundImage?: string;
  bannerHeight?: string | number;
  minHeight?: string;
  aspectRatio?: string;
  bannerCornerRadius?: number;
  bannerBorderColor?: string;
  bannerBorderThickness?: number;
}

const units = ['days', 'hours', 'minutes', 'seconds'] as const;

function resolveFlip(appearance: CountdownOfoProps['appearance'], flip: CountdownOfoProps['flip']) {
  if (flip && flip !== 'style-default') return flip;

  return appearance === 'modern-digital' ? 'none' : 'half';
}

function getFontSize(size?: number): number | undefined {
  return size != null && Number.isFinite(size) && size > 0 ? size : undefined;
}

function getNonNegativeSize(size: number, fallback = 0): number {
  return Number.isFinite(size) ? Math.max(0, size) : fallback;
}

function getTileCenter(tile: HTMLElement, content: HTMLElement): number {
  let center = tile.offsetHeight / 2;
  let element: HTMLElement | null = tile;

  // Use layout coordinates so the previous fit transform cannot affect the measurement.
  while (element && element !== content) {
    center += element.offsetTop;

    const parent: Element | null = element.offsetParent;

    element = parent instanceof HTMLElement ? parent : null;
  }

  return center;
}

function measureBannerFit(scene: HTMLElement, content: HTMLElement, centeredTile?: HTMLElement) {
  const naturalHeight = content.offsetHeight;
  const sceneStyle = getComputedStyle(scene);
  const paddingTop = parseFloat(sceneStyle.paddingTop);
  const paddingBottom = parseFloat(sceneStyle.paddingBottom);

  if (centeredTile) {
    const tileCenter = getTileCenter(centeredTile, content);
    const upperSpace = Math.max(0, scene.clientHeight / 2 - paddingTop);
    const lowerSpace = Math.max(0, scene.clientHeight / 2 - paddingBottom);
    const centeredScale = Math.min(
      1,
      upperSpace / Math.max(1, tileCenter),
      lowerSpace / Math.max(1, naturalHeight - tileCenter),
    );

    return { scale: centeredScale, offset: upperSpace - tileCenter * centeredScale };
  }

  const availableHeight = Math.max(0, scene.clientHeight - paddingTop - paddingBottom);
  const scale = naturalHeight > 0 ? Math.min(1, availableHeight / naturalHeight) : 1;

  return { scale, offset: Math.max(0, (availableHeight - naturalHeight * scale) / 2) };
}

function useBannerFit(
  bannerHeight?: string | number,
  configuredMinHeight?: string,
  configuredAspectRatio?: string,
  centerTilesVertically = false,
) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const tileRowRef = useRef<HTMLDivElement>(null);
  const parsedHeight = Number(bannerHeight);
  const height = Number.isFinite(parsedHeight) && parsedHeight > 0 ? parsedHeight : undefined;
  const minHeight = configuredMinHeight?.trim() || undefined;
  const aspectRatio = configuredAspectRatio?.trim() || undefined;
  const hasSizing = height !== undefined || minHeight !== undefined || aspectRatio !== undefined;
  const fitEnabled = hasSizing || centerTilesVertically;
  const [fit, setFit] = useState({ scale: 1, offset: 0 });

  useLayoutEffect(() => {
    const scene = sceneRef.current;
    const content = contentRef.current;

    if (!fitEnabled || !scene || !content) return;

    const updateFit = () => {
      const tile = centerTilesVertically
        ? tileRowRef.current?.querySelector<HTMLElement>('[data-digits]')
        : undefined;
      const { scale, offset } = measureBannerFit(scene, content, tile ?? undefined);

      setFit((previous) =>
        previous.scale === scale && previous.offset === offset ? previous : { scale, offset },
      );
    };

    updateFit();

    // Refit after width, text, font, or background settings change the natural layout.
    const observer = new ResizeObserver(updateFit);

    observer.observe(scene);
    observer.observe(content);
    if (tileRowRef.current) observer.observe(tileRowRef.current);

    return () => observer.disconnect();
  }, [fitEnabled, height, minHeight, aspectRatio, centerTilesVertically]);

  return {
    sceneRef,
    contentRef,
    tileRowRef,
    sizeStyle: { height, minHeight, aspectRatio },
    contentStyle: fitEnabled ? { transform: `scale(${fit.scale})`, top: fit.offset } : undefined,
  };
}

function FlipCard({
  value,
  label,
  labelColor,
  labelFont,
  labelFontSize,
  numberColor,
  numberOpacity = 100,
  numberFont,
  numberFontSize,
  numberEffect,
  tileBackgroundImage,
  paintFilterId,
  flip,
}: {
  value: string;
  label: string;
  labelColor?: string;
  labelFont?: CountdownOfoFont;
  labelFontSize?: number;
  numberColor?: string;
  numberOpacity?: number;
  numberFont?: CountdownOfoFont;
  numberFontSize?: number;
  numberEffect?: 'none' | 'painted';
  tileBackgroundImage?: string;
  flip: 'none' | 'half' | 'full';
  paintFilterId: string;
}) {
  const [frame, setFrame] = useState({ current: value, previous: value });

  // Updating this component during render keeps the two flap faces in sync with each tick.
  if (frame.current !== value) setFrame({ current: value, previous: frame.current });

  const animate =
    flip !== 'none' &&
    frame.previous !== '--' &&
    frame.current !== '--' &&
    frame.previous !== value;
  const tileImage = tileBackgroundImage?.trim();
  const cardStyle: CSSProperties & {
    '--countdown-ofo-tile-image'?: string;
    '--countdown-ofo-paint-filter'?: string;
    '--countdown-ofo-number-opacity'?: number;
  } = {
    ...numberFont,
    color: numberColor,
    '--countdown-ofo-number-opacity': Number.isFinite(numberOpacity)
      ? Math.min(100, Math.max(0, numberOpacity)) / 100
      : 1,
    fontSize: getFontSize(numberFontSize),
    '--countdown-ofo-tile-image': tileImage ? `url(${JSON.stringify(tileImage)})` : undefined,
    '--countdown-ofo-paint-filter':
      numberEffect === 'painted' ? `url("#${paintFilterId}")` : undefined,
  };

  return (
    <div className={styles.unit}>
      <div
        className={clsx(styles.card, numberEffect === 'painted' && styles.painted)}
        data-digits={Math.max(value.length, frame.previous.length)}
        style={cardStyle}
      >
        {flip !== 'half' ? (
          <>
            <div className={styles.fullFace}>
              <span className={styles.numeral}>{value}</span>
            </div>
            {animate && (
              <div
                className={clsx(styles.fullFace, styles.fullFall)}
                key={`${frame.previous}-${value}`}
                onAnimationStart={(event) => {
                  const tile = event.currentTarget;
                  const scene = tile.closest(`.${styles.scene}`);
                  const card = tile.parentElement;

                  if (!scene || !card) return;

                  // Keep the tile opaque until it exits the scene, including the first mobile row.
                  const cardBounds = card.getBoundingClientRect();
                  const scale = card.offsetWidth > 0 ? cardBounds.width / card.offsetWidth : 1;
                  const distance =
                    (scene.getBoundingClientRect().bottom - cardBounds.top + 8) / (scale || 1);

                  tile.style.setProperty('--countdown-ofo-fall-distance', `${distance}px`);
                }}
              >
                <span className={styles.numeral}>{frame.previous}</span>
              </div>
            )}
          </>
        ) : (
          <>
            <div className={clsx(styles.half, styles.top)}>
              <span className={styles.numeral}>{value}</span>
            </div>
            <div className={clsx(styles.half, styles.bottom)}>
              <span className={styles.numeral}>{value}</span>
            </div>
            {animate && (
              <div className={styles.flaps} key={`${frame.previous}-${value}`}>
                <div className={clsx(styles.half, styles.top, styles.flipTop)}>
                  <span className={styles.numeral}>{frame.previous}</span>
                </div>
                <div className={clsx(styles.half, styles.bottom, styles.waitingBottom)}>
                  <span className={styles.numeral}>{frame.previous}</span>
                </div>
                <div className={clsx(styles.half, styles.bottom, styles.flipBottom)}>
                  <span className={styles.numeral}>{value}</span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <span
        className={styles.label}
        style={{ ...labelFont, color: labelColor, fontSize: getFontSize(labelFontSize) }}
      >
        {label}
      </span>
    </div>
  );
}

export function CountdownOfo({
  className,
  title = 'The countdown is on',
  titleColor,
  titleFont,
  titleFontSize,
  labelColor,
  labelFont,
  labelFontSize,
  numberColor,
  numberOpacity = 100,
  numberFont,
  numberFontSize,
  numberEffect = 'none',
  tileBackgroundImage,
  tileSize = 75,
  centerTilesVertically = false,
  tileSpacing,
  targetDate = '',
  targetTime = '00:00',
  showSeconds = true,
  appearance = 'old-west',
  flip: configuredFlip,
  transparentBackground = false,
  backgroundImage = '',
  bannerHeight,
  minHeight,
  aspectRatio,
  bannerCornerRadius = 0,
  bannerBorderColor,
  bannerBorderThickness = 1,
}: CountdownOfoProps) {
  const flip = resolveFlip(appearance, configuredFlip);
  const { sceneRef, contentRef, tileRowRef, sizeStyle, contentStyle } = useBannerFit(
    bannerHeight,
    minHeight,
    aspectRatio,
    centerTilesVertically,
  );
  const headingId = useId();
  const paintFilterId = `${headingId}-paint`;
  const bannerImage = backgroundImage.trim();
  const bannerStyle: CSSProperties & {
    '--countdown-ofo-banner-radius': string;
    '--countdown-ofo-banner-border-color'?: string;
    '--countdown-ofo-tile-size': string;
  } = {
    '--countdown-ofo-banner-radius': `${getNonNegativeSize(bannerCornerRadius)}px`,
    '--countdown-ofo-banner-border-color': bannerBorderColor,
    '--countdown-ofo-tile-size': `${Math.min(100, Math.max(10, getNonNegativeSize(tileSize, 75)))}%`,
    borderWidth: getNonNegativeSize(bannerBorderThickness, 1),
    ...sizeStyle,
    backgroundImage:
      bannerImage && !transparentBackground ? `url(${JSON.stringify(bannerImage)})` : undefined,
  };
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
  const visibleUnits = units.filter((unit) => showSeconds || unit !== 'seconds');
  const accessibleTime = remaining
    ? visibleUnits.map((unit) => `${remaining[unit]} ${unit}`).join(', ')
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
      className={clsx(
        styles.root,
        styles.scene,
        Boolean(bannerImage) && styles.imageBackground,
        transparentBackground && styles.transparent,
        className,
      )}
      data-countdown-ofo-effect={numberEffect}
      data-countdown-ofo-flip={flip}
      data-countdown-ofo-style={appearance}
      ref={sceneRef}
      style={bannerStyle}
    >
      {numberEffect === 'painted' && (
        <svg
          aria-hidden="true"
          className={styles.effectDefinitions}
          focusable="false"
          height="0"
          width="0"
        >
          <defs>
            <filter
              colorInterpolationFilters="sRGB"
              height="110%"
              id={paintFilterId}
              width="110%"
              x="-5%"
              y="-5%"
            >
              <feTurbulence
                baseFrequency="0.035 0.25"
                numOctaves="2"
                result="brushNoise"
                seed="7"
                type="fractalNoise"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="brushNoise"
                scale="1"
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
      )}
      <div aria-hidden="true" className={styles.landscape} />
      <div className={styles.content} ref={contentRef} style={contentStyle}>
        {Boolean(title) && (
          <h2
            className={styles.title}
            id={headingId}
            style={{ ...titleFont, color: titleColor, fontSize: getFontSize(titleFontSize) }}
          >
            {title}
          </h2>
        )}
        <div aria-label={accessibleTime} aria-live="off" role="timer">
          <div
            aria-hidden="true"
            className={clsx(styles.clock, !showSeconds && styles.clockWithoutSeconds)}
            key={`${input}/${flip}`}
            ref={tileRowRef}
            style={{ gap: tileSpacing == null ? undefined : getNonNegativeSize(tileSpacing) }}
          >
            {visibleUnits.map((unit) => (
              <FlipCard
                flip={flip}
                key={unit}
                label={unit}
                labelColor={labelColor}
                labelFont={labelFont}
                labelFontSize={labelFontSize}
                numberColor={numberColor}
                numberEffect={numberEffect}
                numberFont={numberFont}
                numberFontSize={numberFontSize}
                numberOpacity={numberOpacity}
                paintFilterId={paintFilterId}
                tileBackgroundImage={tileBackgroundImage}
                value={remaining ? String(remaining[unit]).padStart(2, '0') : '--'}
              />
            ))}
          </div>
        </div>
        <p className={styles.status} role="status">
          {status}
        </p>
      </div>
    </section>
  );
}
