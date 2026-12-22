import { useState, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/utils/cn';

/** One numbered card of the editor. */
export function StepCard({
  number,
  title,
  description,
  aside,
  children,
}: {
  number: number;
  title: string;
  description: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-border bg-card p-5 sm:p-7">
      <div className="mb-7 flex items-start gap-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background">
          {number}
        </span>
        <div className="flex-1">
          <h3 className="text-lg font-semibold leading-8 tracking-tight">{title}</h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {aside && <span className="pt-1.5 text-sm text-muted-foreground">{aside}</span>}
      </div>
      <div className="space-y-7">{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  action,
  htmlFor,
  error,
  required,
  children,
}: {
  label: string;
  hint?: ReactNode;
  action?: ReactNode;
  htmlFor?: string;
  error?: string;
  required?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <label htmlFor={htmlFor} className="font-semibold">
            {label}
            {required && <span className="ml-1.5 text-destructive">*</span>}
          </label>
          {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export interface RadioOption<T extends string> {
  value: T;
  label: string;
  description?: string;
}

/** Radio buttons drawn as bordered cards. */
export function RadioCards<T extends string>({
  label,
  options,
  value,
  onChange,
  stacked = false,
}: {
  label: string;
  options: RadioOption<T>[];
  value: T;
  onChange: (value: T) => void;
  stacked?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn('flex gap-2.5', stacked ? 'flex-col' : 'flex-col sm:flex-row sm:flex-wrap')}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3.5 transition-colors',
              'focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-card',
              selected ? 'border-foreground' : 'border-border hover:border-foreground/40',
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={label}
              checked={selected}
              onChange={() => onChange(option.value)}
            />
            <span
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                selected ? 'border-foreground' : 'border-border',
              )}
            >
              {selected && <span className="h-2.5 w-2.5 rounded-full bg-foreground" />}
            </span>
            <span>
              <span className="block leading-snug">{option.label}</span>
              {option.description && (
                <span className="block text-sm text-muted-foreground">{option.description}</span>
              )}
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function Pill({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'warn';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium',
        tone === 'warn'
          ? 'border-amber-600/30 text-amber-700 dark:text-amber-400'
          : 'border-border text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

/** A list of ToggleRows, with lines between them. */
export function RowGroup({ children }: { children: ReactNode }) {
  return <div className="-mb-5 divide-y divide-border border-t border-border">{children}</div>;
}

/** An optional step: icon, text and switch, with settings that unfold underneath. */
export function ToggleRow({
  icon: Icon,
  title,
  description,
  badge,
  checked,
  onChange,
  disabled = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  badge?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const expandable = checked && Boolean(children);

  return (
    <div className="py-5">
      <div className="flex items-center gap-4">
        <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground sm:flex">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span>{title}</span>
            {badge}
          </div>
          <p className="line-clamp-2 text-sm text-muted-foreground">{description}</p>
        </div>
        {expandable && (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} settings: ${title}`}
            className="rounded-lg p-2 text-muted-foreground hover:bg-accent"
          >
            <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
          </button>
        )}
        <Switch
          checked={checked}
          disabled={disabled}
          aria-label={title}
          onCheckedChange={(next) => {
            onChange(next);
            setOpen(next);
          }}
        />
      </div>
      {expandable && open && <div className="mt-4 space-y-4 sm:pl-[60px]">{children}</div>}
    </div>
  );
}

export function PillTabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string;
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex justify-center gap-2">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          aria-pressed={tab.value === value}
          onClick={() => onChange(tab.value)}
          className={cn(
            'rounded-full border border-foreground px-4 py-1.5 text-sm font-medium transition-colors',
            tab.value === value ? 'bg-foreground text-background' : 'hover:bg-accent',
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
