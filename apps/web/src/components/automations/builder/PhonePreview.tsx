import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BatteryFull,
  Heart,
  House,
  MessageCircle,
  Search,
  Send,
  SignalHigh,
  SquarePlus,
  Wifi,
} from 'lucide-react';
import type { AutomationInput, InstagramAccountDto } from '@instaauto/shared';
import { cn } from '@/utils/cn';
import { realLinks, showsOpening } from './flow';
import { PillTabs } from './parts';

/** The part of the flow being edited, which the preview outlines and scrolls to. */
export type PreviewStep =
  'opening' | 'follow' | 'email' | 'phone' | 'link' | 'followUp' | 'conversation';

type Screen = 'post' | 'comment' | 'dm';

// The phone always shows Instagram's light look, whatever theme the app is in.
function Incoming({ text, buttons = [] }: { text: string; buttons?: string[] }) {
  return (
    <div className="max-w-[85%] space-y-1.5">
      <p className="whitespace-pre-wrap break-words rounded-2xl rounded-bl-md bg-[#f2f2f2] px-3.5 py-2.5">
        {text || '…'}
      </p>
      {buttons.map((label, i) => (
        <p
          key={i}
          className="truncate rounded-full border border-[#e4e4e4] px-3 py-2 text-center font-medium text-[#1f66e5]"
        >
          {label || 'Button'}
        </p>
      ))}
    </div>
  );
}

function Outgoing({ children }: { children: ReactNode }) {
  return (
    <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl rounded-br-md bg-[#2b7fff] px-3.5 py-2 font-medium text-white">
      {children}
    </p>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="py-1 text-center text-xs text-[#8a8a8a]">{children}</p>;
}

function fill(text: string | null | undefined, caption: string | null | undefined): string {
  return (text ?? '')
    .replace(/\{\{\s*(username|first_name)\s*\}\}/g, 'jane_travels')
    .replace(/\{\{\s*reel_title\s*\}\}/g, caption?.split('\n')[0]?.slice(0, 80) ?? 'your post');
}

function Thumbnail({ url, className }: { url: string | null | undefined; className?: string }) {
  return (
    <div className={cn('overflow-hidden bg-gradient-to-br from-[#f3efe6] to-[#ddd5c4]', className)}>
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          className="h-full w-full object-cover"
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </div>
  );
}

export function PhonePreview({
  values,
  account,
  step,
}: {
  values: AutomationInput;
  account: InstagramAccountDto | undefined;
  step: PreviewStep | null;
}) {
  const [screen, setScreen] = useState<Screen>('dm');
  const scroller = useRef<HTMLDivElement>(null);
  const { triggerType } = values;
  const isStory = triggerType === 'STORY_REPLY' || triggerType === 'STORY_MENTION';

  // Editing a message brings its bubble into view, without moving the page itself.
  useEffect(() => {
    if (!step) return;
    setScreen('dm');
    requestAnimationFrame(() => {
      const box = scroller.current;
      const target = box?.querySelector<HTMLElement>(`[data-step="${step}"]`);
      if (box && target) box.scrollTo({ top: target.offsetTop - 60, behavior: 'smooth' });
    });
  }, [step]);

  const username = account?.username ?? 'your_account';
  const example = values.triggerOnAny ? 'love this!' : values.triggerKeywords[0] || 'guide';
  const text = (value: string | null | undefined) => fill(value, values.reelCaption);
  const links = realLinks(values);
  const opening = showsOpening(values);

  const block = (name: PreviewStep, children: ReactNode) => (
    <div
      data-step={name}
      className={cn(
        '-m-1.5 rounded-3xl border-2 p-1.5 transition-colors',
        step === name ? 'border-[#f4502a]/50' : 'border-transparent',
      )}
    >
      {children}
    </div>
  );

  const tabs: { value: Screen; label: string }[] =
    triggerType === 'COMMENT'
      ? [
          { value: 'post', label: 'Post' },
          { value: 'comment', label: 'Comment' },
          { value: 'dm', label: 'DM' },
        ]
      : isStory
        ? [
            { value: 'post', label: 'Story' },
            { value: 'dm', label: 'DM' },
          ]
        : [];

  return (
    <div className="space-y-4">
      <div className="mx-auto flex h-[680px] max-h-[calc(100vh-15rem)] min-h-[440px] w-full max-w-[370px] flex-col overflow-hidden rounded-[3rem] border-[12px] border-[#12110d] dark:border-[#3a3830] bg-white text-sm text-[#111] shadow-2xl shadow-black/15">
        <div className="flex items-center justify-between px-6 pb-1 pt-3 font-semibold">
          9:41
          <span className="flex items-center gap-1.5">
            <SignalHigh className="h-4 w-4" />
            <Wifi className="h-4 w-4" />
            <BatteryFull className="h-4 w-4" />
          </span>
        </div>
        <div className="flex items-center gap-2.5 border-b border-[#e8e8e8] px-4 py-2.5">
          <Thumbnail url={account?.profilePictureUrl} className="h-9 w-9 rounded-full" />
          <span className="truncate text-base font-semibold">{username}</span>
        </div>

        <div ref={scroller} className="relative flex-1 overflow-y-auto scrollbar-thin">
          {screen === 'post' && (
            <div className="flex h-full flex-col">
              <Thumbnail url={values.reelThumbnailUrl} className="min-h-0 flex-1" />
              {!isStory && (
                <div className="space-y-1.5 p-4">
                  <div className="flex gap-3">
                    <Heart className="h-5 w-5" />
                    <MessageCircle className="h-5 w-5" />
                    <Send className="h-5 w-5" />
                  </div>
                  <p className="line-clamp-3">
                    <b>{username}</b>{' '}
                    {values.reelCaption ??
                      (values.postType === 'NEXT'
                        ? 'The next post or reel you publish'
                        : 'Any post or reel on your account')}
                  </p>
                </div>
              )}
            </div>
          )}

          {screen === 'comment' && (
            <div className="space-y-4 p-4">
              <p className="text-center font-semibold">Comments</p>
              <div className="flex gap-2.5">
                <Thumbnail url={null} className="h-8 w-8 shrink-0 rounded-full" />
                <p>
                  <b>jane_travels</b>
                  <br />
                  {example}
                </p>
              </div>
              {values.publicReplyEnabled ? (
                <div className="ml-10 flex gap-2.5">
                  <Thumbnail
                    url={account?.profilePictureUrl}
                    className="h-8 w-8 shrink-0 rounded-full"
                  />
                  <p>
                    <b>{username}</b>
                    <br />
                    {text(values.publicReplyMessages?.find((m) => m.trim())) || '…'}
                  </p>
                </div>
              ) : (
                <Note>No public reply. They only get the DM.</Note>
              )}
            </div>
          )}

          {screen === 'dm' && (
            <div className="space-y-3 p-4">
              {triggerType === 'STORY_REPLY' && (
                <div className="space-y-1.5">
                  <Note>Replied to your story</Note>
                  <Thumbnail
                    url={values.reelThumbnailUrl}
                    className="ml-auto h-24 w-16 rounded-xl"
                  />
                  <Outgoing>{example}</Outgoing>
                </div>
              )}
              {triggerType === 'STORY_MENTION' && (
                <div className="space-y-1.5">
                  <Note>Mentioned you in their story</Note>
                  <Thumbnail url={null} className="ml-auto h-24 w-16 rounded-xl" />
                </div>
              )}
              {triggerType === 'DM' && <Outgoing>{example}</Outgoing>}
              {values.reactWithHeart && triggerType !== 'COMMENT' && (
                <p className="!-mt-1 text-right text-xs">❤️</p>
              )}

              {opening &&
                block(
                  'opening',
                  <Incoming
                    text={text(values.followGateMessage)}
                    buttons={[values.openingButtonLabel || 'Send me the link']}
                  />,
                )}
              {opening && (
                <Outgoing>Tapped “{values.openingButtonLabel || 'Send me the link'}”</Outgoing>
              )}

              {values.requireFollowBeforeCta && (
                <>
                  {block(
                    'follow',
                    <Incoming
                      text={text(values.followAskMessage)}
                      buttons={[values.followButtonLabel || 'Follow me', "I'm following ✅"]}
                    />,
                  )}
                  <Outgoing>Follows you</Outgoing>
                </>
              )}
              {values.askEmail && (
                <>
                  {block('email', <Incoming text={text(values.emailPrompt)} />)}
                  <Outgoing>jane@example.com</Outgoing>
                </>
              )}
              {values.askPhone && (
                <>
                  {block('phone', <Incoming text={text(values.phonePrompt)} />)}
                  <Outgoing>+353 87 123 4567</Outgoing>
                </>
              )}

              {block(
                'link',
                <Incoming
                  text={text(values.replyMessage) || 'Your message'}
                  buttons={links.map((l) => l.label)}
                />,
              )}

              {values.followUpEnabled && links.length > 0 && (
                <>
                  <Note>No tap on the link</Note>
                  {block(
                    'followUp',
                    <Incoming
                      text={text(values.followUpMessage)}
                      buttons={links.map((l) => l.label)}
                    />,
                  )}
                </>
              )}

              <Outgoing>thanks! one more question</Outgoing>
              {block(
                'conversation',
                values.conversationEnabled ? (
                  <Incoming text="An AI reply based on your notes" />
                ) : (
                  <Note>No reply. Conversation is off.</Note>
                ),
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#e8e8e8] px-6 py-3.5">
          <House className="h-6 w-6 fill-current" />
          <Search className="h-6 w-6" />
          <SquarePlus className="h-6 w-6" />
          <Heart className="h-6 w-6" />
          <span className="h-6 w-6 rounded-full bg-[#e4405f]" />
        </div>
      </div>
      {tabs.length > 0 && (
        <PillTabs label="Preview screen" tabs={tabs} value={screen} onChange={setScreen} />
      )}
    </div>
  );
}
