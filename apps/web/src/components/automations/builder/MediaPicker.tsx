import { useState } from 'react';
import { Check, ImageOff, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/utils/cn';

export interface PickableMedia {
  id: string;
  thumbnailUrl: string;
  title: string;
  isVideo: boolean;
}

const COLLAPSED_COUNT = 5;

/** A row of square thumbnails that opens up to everything. */
export function MediaPicker<T extends PickableMedia>({
  label,
  items,
  isLoading,
  selectedId,
  onSelect,
  emptyText,
}: {
  label: string;
  items: T[];
  isLoading: boolean;
  selectedId: string;
  onSelect: (item: T) => void;
  emptyText: string;
}) {
  const [showAll, setShowAll] = useState(false);
  // The current pick stays visible even when it's older than the first few.
  const selected = items.find((item) => item.id === selectedId);
  const first = items.slice(0, COLLAPSED_COUNT);
  const collapsed =
    selected && !first.includes(selected)
      ? [selected, ...first.slice(0, COLLAPSED_COUNT - 1)]
      : first;
  const visible = showAll ? items : collapsed;

  return (
    <div className="rounded-2xl border border-border bg-muted/50 p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{label}</p>
        {items.length > COLLAPSED_COUNT && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : 'Show all'}
          </Button>
        )}
      </div>
      {!isLoading && items.length === 0 && (
        <p className="py-4 text-sm text-muted-foreground">{emptyText}</p>
      )}
      <div className="grid max-h-[26rem] grid-cols-3 gap-2 overflow-y-auto p-0.5 scrollbar-thin sm:grid-cols-5">
        {isLoading &&
          Array.from({ length: COLLAPSED_COUNT }, (_, i) => (
            <Skeleton key={i} className="aspect-square rounded-2xl" />
          ))}
        {visible.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.title}
            aria-label={item.title || 'Untitled post'}
            aria-pressed={item.id === selectedId}
            onClick={() => onSelect(item)}
            className={cn(
              'relative aspect-square overflow-hidden rounded-2xl border bg-muted',
              item.id === selectedId ? 'border-foreground ring-1 ring-foreground' : 'border-border',
            )}
          >
            <ImageOff className="absolute inset-0 m-auto h-5 w-5 text-muted-foreground/50" />
            {item.thumbnailUrl && (
              <img
                src={item.thumbnailUrl}
                alt=""
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover"
                onError={(e) => (e.currentTarget.hidden = true)}
              />
            )}
            {item.isVideo && (
              <Play className="absolute right-2 top-2 h-4 w-4 fill-white text-white drop-shadow" />
            )}
            {item.id === selectedId && (
              <span className="absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-lg bg-foreground text-background">
                <Check className="h-4 w-4" />
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
