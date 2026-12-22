import { CircleAlert, CircleCheck } from 'lucide-react';
import type { AutomationInsightsDto } from '@instaauto/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { useAutomationInsights } from '@/api/automations';
import { formatNumber } from '@/utils/format';

function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.min(100, Math.round((part / whole) * 100))}%` : '–';
}

function Stats({ data }: { data: AutomationInsightsDto }) {
  const rows: [string, number, string?][] = [
    ['Times triggered', data.triggers],
    ['People reached', data.peopleReached],
    ['DMs sent', data.dmsSent],
    [
      'Link clicks',
      data.linkClicks,
      `${percent(data.linkClicks, data.peopleReached)} of people reached`,
    ],
    ['Emails and numbers collected', data.leads],
    ['Part-way through', data.waiting, 'Waiting for a tap, a follow or an answer'],
  ];
  return (
    <dl className="divide-y divide-border">
      {rows.map(([label, value, hint]) => (
        <div key={label} className="flex items-center justify-between gap-4 py-3.5">
          <dt>
            {label}
            {hint && <span className="block text-sm text-muted-foreground">{hint}</span>}
          </dt>
          <dd className="text-xl font-semibold tabular-nums">{formatNumber(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

const DAY_MS = 86_400_000;

function Deliverability({ data }: { data: AutomationInsightsDto }) {
  const attempted = data.sentLast7Days + data.failedLast7Days;
  const daysLeft = data.tokenExpiresAt
    ? Math.floor((new Date(data.tokenExpiresAt).getTime() - Date.now()) / DAY_MS)
    : null;
  const checks: { ok: boolean; title: string; detail: string }[] = [
    {
      ok: data.accountConnected,
      title: 'Instagram connection',
      detail: data.accountConnected
        ? daysLeft === null
          ? 'Connected'
          : `Connected. Access renews automatically, ${Math.max(0, daysLeft)} days left.`
        : 'Disconnected. Reconnect the account to send DMs again.',
    },
    {
      ok: data.failedLast7Days === 0,
      title: 'Delivery in the last 7 days',
      detail:
        attempted === 0
          ? 'Nothing sent yet'
          : `${percent(data.sentLast7Days, attempted)} delivered, ${data.failedLast7Days} failed`,
    },
    {
      ok: data.dmLimit === -1 || data.dmsUsedThisPeriod < data.dmLimit,
      title: 'Plan limit',
      detail:
        data.dmLimit === -1
          ? 'Unlimited DMs'
          : `${formatNumber(data.dmsUsedThisPeriod)} of ${formatNumber(data.dmLimit)} DMs used this period`,
    },
  ];
  return (
    <div className="space-y-5">
      {checks.map((check) => (
        <div key={check.title} className="flex gap-3">
          {check.ok ? (
            <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-label="OK" />
          ) : (
            <CircleAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
              aria-label="Needs attention"
            />
          )}
          <div>
            <p>{check.title}</p>
            <p className="text-sm text-muted-foreground">{check.detail}</p>
          </div>
        </div>
      ))}
      {data.lastError && (
        <div className="rounded-2xl bg-muted p-4 text-sm">
          <p className="font-medium">Last error</p>
          <p className="break-words text-muted-foreground">{data.lastError}</p>
        </div>
      )}
    </div>
  );
}

export function InsightsPanel({
  automationId,
  view,
}: {
  automationId: string | undefined;
  view: 'stats' | 'deliverability';
}) {
  const { data, isLoading, isError } = useAutomationInsights(automationId);
  return (
    <div className="rounded-3xl border border-border bg-card p-6">
      {!automationId && (
        <p className="text-sm text-muted-foreground">
          Numbers show up here once the automation is saved and running.
        </p>
      )}
      {isLoading && <Skeleton className="h-64 w-full" />}
      {isError && (
        <p className="text-sm text-muted-foreground">
          Couldn&apos;t load this right now. Try again in a moment.
        </p>
      )}
      {data && (view === 'stats' ? <Stats data={data} /> : <Deliverability data={data} />)}
    </div>
  );
}
