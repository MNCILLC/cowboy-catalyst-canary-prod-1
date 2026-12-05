/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
'use client';

import { clsx } from 'clsx';
import { parseAsString, useQueryStates } from 'nuqs';
import { useOptimistic, useSyncExternalStore, useTransition } from 'react';

import { Checkbox } from '@/vibes/soul/form/checkbox';
import { RangeInput } from '@/vibes/soul/form/range-input';
import { ToggleGroup } from '@/vibes/soul/form/toggle-group';
import { Stream, Streamable, useStreamable } from '@/vibes/soul/lib/streamable';
import { Accordion, AccordionItem } from '@/vibes/soul/primitives/accordion';
import { Button } from '@/vibes/soul/primitives/button';
import { CursorPaginationInfo } from '@/vibes/soul/primitives/cursor-pagination';
import { ProductFiringAngleIcon } from '@/vibes/soul/primitives/product-firing-angle-icon';
import { Rating } from '@/vibes/soul/primitives/rating';
import { Link } from '~/components/link';

import { clearAppliedFilters } from './applied-filters-state';
import {
  getFilterExpansionSnapshot,
  getServerFilterExpansionSnapshot,
  parseFilterExpansion,
  saveFilterExpansion,
  subscribeToFilterExpansion,
} from './filter-expansion-state';
import { getFilterParsers } from './filter-parsers';

export interface LinkGroupFilter {
  type: 'link-group';
  label: string;
  links: Array<{ label: string; href: string }>;
}

export interface ToggleGroupFilter {
  type: 'toggle-group';
  paramName: string;
  label: string;
  options: Array<{ label: string; appliedLabel?: string; value: string; disabled?: boolean }>;
}

export interface CheckboxGroupFilter extends Omit<ToggleGroupFilter, 'type' | 'options'> {
  type: 'checkbox-group';
  options: Array<{
    label: string;
    appliedLabel?: string;
    value: string;
    disabled?: boolean;
    swatchColor?: string;
  }>;
}

export interface RatingFilter {
  type: 'rating';
  paramName: string;
  label: string;
  disabled?: boolean;
}

export interface RangeFilter {
  type: 'range';
  label: string;
  minParamName: string;
  maxParamName: string;
  min?: number;
  max?: number;
  minLabel?: string;
  maxLabel?: string;
  minPrepend?: React.ReactNode;
  maxPrepend?: React.ReactNode;
  minPlaceholder?: string;
  maxPlaceholder?: string;
  disabled?: boolean;
}

export type Filter =
  | CheckboxGroupFilter
  | ToggleGroupFilter
  | RangeFilter
  | RatingFilter
  | LinkGroupFilter;

interface Props {
  className?: string;
  defaultExpanded?: boolean;
  filters: Streamable<Filter[]>;
  resetFiltersLabel?: Streamable<string>;
  paginationInfo?: Streamable<CursorPaginationInfo>;
  rangeFilterApplyLabel?: Streamable<string>;
}

type InnerProps = Props & { filters: Filter[] };

function getParamCountLabel(params: Record<string, string | null | string[]>, key: string) {
  const value = params[key];

  if (Array.isArray(value) && value.length > 0) return `(${value.length})`;

  return '';
}

export function FiltersPanel({
  className,
  defaultExpanded,
  filters: streamableFilters,
  resetFiltersLabel,
  rangeFilterApplyLabel,
}: Props) {
  return (
    <Stream fallback={<FiltersSkeleton />} value={streamableFilters}>
      {(filters) => (
        <FiltersPanelInner
          className={className}
          defaultExpanded={defaultExpanded}
          filters={filters}
          rangeFilterApplyLabel={rangeFilterApplyLabel}
          resetFiltersLabel={resetFiltersLabel}
        />
      )}
    </Stream>
  );
}

export function FiltersPanelInner({
  className,
  defaultExpanded = false,
  filters,
  resetFiltersLabel: streamableResetFiltersLabel,
  rangeFilterApplyLabel: streamableRangeFilterApplyLabel,
  paginationInfo: streamablePaginationInfo,
}: InnerProps) {
  const resetFiltersLabel = useStreamable(streamableResetFiltersLabel) ?? 'Reset filters';
  const rangeFilterApplyLabel = useStreamable(streamableRangeFilterApplyLabel);
  const paginationInfo = useStreamable(streamablePaginationInfo);
  const startCursorParamName = paginationInfo?.startCursorParamName ?? 'before';
  const endCursorParamName = paginationInfo?.endCursorParamName ?? 'after';
  const [params, setParams] = useQueryStates(
    {
      ...getFilterParsers(filters),
      [startCursorParamName]: parseAsString,
      [endCursorParamName]: parseAsString,
    },
    {
      shallow: false,
      history: 'push',
    },
  );
  const [isPending, startTransition] = useTransition();
  const [optimisticParams, setOptimisticParams] = useOptimistic(params);
  const expansionSnapshot = useSyncExternalStore(
    subscribeToFilterExpansion,
    getFilterExpansionSnapshot,
    getServerFilterExpansionSnapshot,
  );
  const expansionPreferences = parseFilterExpansion(expansionSnapshot);
  const accordionItems = filters
    .filter((filter) => filter.type !== 'link-group')
    .map((filter, index) => {
      // Parameter names stay stable across pages and translated display labels.
      const key =
        filter.type === 'range'
          ? JSON.stringify([filter.minParamName, filter.maxParamName])
          : filter.paramName;

      return {
        key,
        value: key,
        filter,
        expanded: expansionPreferences[key] ?? (defaultExpanded || index === 0),
      };
    });

  if (filters.length === 0) return null;

  const linkGroupFilters = filters.filter(
    (filter): filter is LinkGroupFilter => filter.type === 'link-group',
  );

  return (
    <div className={clsx('space-y-5', className)} data-pending={isPending ? true : null}>
      {linkGroupFilters.map((linkGroup, index) => (
        <div key={index.toString()}>
          <h3 className="py-4 font-mono text-sm uppercase text-contrast-400">{linkGroup.label}</h3>
          <ul>
            {linkGroup.links.map((link, linkIndex) => (
              <li className="py-2" key={linkIndex.toString()}>
                <Link
                  className="font-body text-base font-medium text-contrast-500 transition-colors duration-300 ease-out hover:text-foreground"
                  href={link.href}
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <Accordion
        onValueChange={(items) => {
          const expanded = new Set(items);

          // Save only deliberate changes, leaving defaults for untouched filters.
          saveFilterExpansion(
            Object.fromEntries(
              accordionItems
                .filter((item) => item.expanded !== expanded.has(item.value))
                .map((item) => [item.key, expanded.has(item.value)]),
            ),
          );
        }}
        type="multiple"
        value={accordionItems.filter((item) => item.expanded).map((item) => item.value)}
      >
        {accordionItems.map((accordionItem) => {
          const { key, value, filter } = accordionItem;

          switch (filter.type) {
            case 'checkbox-group':
              return (
                <AccordionItem
                  key={key}
                  title={`${filter.label}${getParamCountLabel(optimisticParams, filter.paramName)}`}
                  value={value}
                >
                  <div className="max-h-72 space-y-3 overflow-y-auto px-1 py-1">
                    {filter.options.map((option) => (
                      <Checkbox
                        checked={
                          optimisticParams[filter.paramName]?.includes(option.value) ?? false
                        }
                        disabled={option.disabled}
                        key={option.value}
                        label={
                          <span className="inline-flex items-center gap-2">
                            {option.swatchColor != null && (
                              <span
                                aria-hidden="true"
                                className="h-4 w-4 shrink-0 rounded-sm border border-contrast-300"
                                style={{ backgroundColor: option.swatchColor }}
                              />
                            )}
                            {filter.paramName === 'mf_spreads' && (
                              <ProductFiringAngleIcon
                                decorative
                                label={option.label}
                                value={option.value}
                              />
                            )}
                            {option.label}
                          </span>
                        }
                        onCheckedChange={(checked) => {
                          startTransition(async () => {
                            const selected = new Set<string>(
                              optimisticParams[filter.paramName] ?? [],
                            );

                            if (checked === true) selected.add(option.value);
                            else selected.delete(option.value);

                            const nextParams = {
                              ...optimisticParams,
                              [filter.paramName]: selected.size ? Array.from(selected) : null,
                              [startCursorParamName]: null,
                              [endCursorParamName]: null,
                            };

                            setOptimisticParams(nextParams);
                            await setParams(nextParams);
                          });
                        }}
                      />
                    ))}
                  </div>
                </AccordionItem>
              );

            case 'toggle-group':
              return (
                <AccordionItem
                  key={key}
                  title={`${filter.label}${getParamCountLabel(optimisticParams, filter.paramName)}`}
                  value={value}
                >
                  <ToggleGroup
                    onValueChange={(toggleGroupValues) => {
                      startTransition(async () => {
                        const nextParams = {
                          ...optimisticParams,
                          [startCursorParamName]: null,
                          [endCursorParamName]: null,
                          [filter.paramName]:
                            toggleGroupValues.length === 0 && filter.paramName !== 'stock'
                              ? null
                              : toggleGroupValues,
                        };

                        setOptimisticParams(nextParams);
                        await setParams(nextParams);
                      });
                    }}
                    options={filter.options}
                    type="multiple"
                    value={optimisticParams[filter.paramName] ?? []}
                  />
                </AccordionItem>
              );

            case 'range':
              return (
                <AccordionItem key={key} title={filter.label} value={value}>
                  <RangeInput
                    applyLabel={rangeFilterApplyLabel}
                    disabled={filter.disabled}
                    max={filter.max}
                    maxLabel={filter.maxLabel}
                    maxName={filter.maxParamName}
                    maxPlaceholder={filter.maxPlaceholder}
                    maxPrepend={filter.maxPrepend}
                    min={filter.min}
                    minLabel={filter.minLabel}
                    minName={filter.minParamName}
                    minPlaceholder={filter.minPlaceholder}
                    minPrepend={filter.minPrepend}
                    onChange={({ min, max }) => {
                      startTransition(async () => {
                        const nextParams = {
                          ...optimisticParams,
                          [filter.minParamName]: min,
                          [filter.maxParamName]: max,
                          [startCursorParamName]: null,
                          [endCursorParamName]: null,
                        };

                        setOptimisticParams(nextParams);
                        await setParams(nextParams);
                      });
                    }}
                    value={{
                      min: optimisticParams[filter.minParamName] ?? null,
                      max: optimisticParams[filter.maxParamName] ?? null,
                    }}
                  />
                </AccordionItem>
              );

            case 'rating':
              return (
                <AccordionItem key={key} title={filter.label} value={value}>
                  <div className="space-y-3">
                    {[5, 4, 3, 2, 1].map((rating) => (
                      <Checkbox
                        checked={
                          optimisticParams[filter.paramName]?.includes(rating.toString()) ?? false
                        }
                        disabled={filter.disabled}
                        key={rating}
                        label={<Rating rating={rating} showRating={false} />}
                        onCheckedChange={(checked) =>
                          startTransition(async () => {
                            const ratings = new Set(optimisticParams[filter.paramName]);

                            if (checked === true) ratings.add(rating.toString());
                            else ratings.delete(rating.toString());

                            const nextParams = {
                              ...optimisticParams,
                              [filter.paramName]: Array.from(ratings),
                              [startCursorParamName]: null,
                              [endCursorParamName]: null,
                            };

                            setOptimisticParams(nextParams);
                            await setParams(nextParams);
                          })
                        }
                      />
                    ))}
                  </div>
                </AccordionItem>
              );

            default:
              return null;
          }
        })}
      </Accordion>

      <Button
        onClick={() => {
          startTransition(async () => {
            const nextParams = clearAppliedFilters(filters, [
              startCursorParamName,
              endCursorParamName,
            ]);

            setOptimisticParams(nextParams);
            await setParams(nextParams);
          });
        }}
        size="small"
        variant="secondary"
      >
        {resetFiltersLabel}
      </Button>
    </div>
  );
}

export function FiltersSkeleton() {
  return (
    <div className="space-y-5">
      <AccordionSkeleton>
        <ToggleGroupSkeleton options={4} seed={2} />
      </AccordionSkeleton>
      <AccordionSkeleton>
        <ToggleGroupSkeleton options={3} seed={1} />
      </AccordionSkeleton>
      <AccordionSkeleton>
        <RangeSkeleton />
      </AccordionSkeleton>
      {/* Reset Filters Button */}
      <div className="h-10 w-[10ch] animate-pulse rounded-full bg-contrast-100" />
    </div>
  );
}

function AccordionSkeleton({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <div className="items-start py-3 font-mono text-sm uppercase last:flex @md:py-4">
        <div className="inline-flex h-[1lh] items-center">
          <div className="h-2 w-[10ch] flex-1 animate-pulse rounded-sm bg-contrast-100" />
        </div>
      </div>
      <div className="pb-5">{children}</div>
    </div>
  );
}

function ToggleGroupSkeleton({ options, seed = 0 }: { options: number; seed?: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: options }, (_, i) => {
        const width = Math.floor(((i * 3 + 7 + seed) % 8) + 6);

        return (
          <div
            className="h-12 w-[var(--width)] animate-pulse rounded-full bg-contrast-100 px-4"
            key={i}
            // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
            style={{ '--width': `${width}ch` } as React.CSSProperties}
          />
        );
      })}
    </div>
  );
}

function RangeSkeleton() {
  return (
    <div className="flex items-center gap-2">
      <div className="h-12 w-[10ch] animate-pulse rounded-lg bg-contrast-100" />
      <div className="h-12 w-[10ch] animate-pulse rounded-lg bg-contrast-100" />
      <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-contrast-100" />
    </div>
  );
}
