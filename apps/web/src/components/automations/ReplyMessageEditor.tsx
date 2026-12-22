import { useRef } from 'react';
import {
  DM_BUTTON_TEXT_MAX_CHARS,
  DM_TEXT_MAX_BYTES,
  dmTextProblem,
  TEMPLATE_VARIABLES,
  utf8ByteLength,
} from '@instaauto/shared';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/utils/cn';
import { Badge } from '@/components/ui/badge';

interface ReplyMessageEditorProps {
  value: string;
  onChange: (value: string) => void;
  /** Instagram's limit is lower, and counted differently, for messages with buttons. */
  hasButtons?: boolean;
}

export function ReplyMessageEditor({
  value,
  onChange,
  hasButtons = false,
}: ReplyMessageEditorProps) {
  const used = hasButtons ? [...value].length : utf8ByteLength(value);
  const limit = hasButtons ? DM_BUTTON_TEXT_MAX_CHARS : DM_TEXT_MAX_BYTES;
  const overLimit = dmTextProblem(value, hasButtons) !== null;
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const insertVariable = (variable: string) => {
    const textarea = textareaRef.current;
    if (!textarea) {
      onChange(`${value}${variable}`);
      return;
    }
    const start = textarea.selectionStart ?? value.length;
    const end = textarea.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${variable}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + variable.length, start + variable.length);
    });
  };

  return (
    <div className="space-y-3">
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        aria-label="Message"
        maxLength={1000}
        placeholder={"Hi {{username}} 👋\nHere's your free guide"}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground">Insert variable:</span>
        {TEMPLATE_VARIABLES.map((v) => (
          <Badge
            key={v.key}
            variant="outline"
            className="cursor-pointer hover:bg-accent"
            title={v.description}
            onClick={() => insertVariable(v.key)}
          >
            {v.key}
          </Badge>
        ))}
        <span
          className={cn(
            'ml-auto text-xs',
            overLimit ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {used}/{limit} {hasButtons ? 'characters' : 'bytes'}
        </span>
      </div>
    </div>
  );
}
