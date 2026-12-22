import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Clock,
  Heart,
  Link2,
  Mail,
  MessageCircle,
  MessagesSquare,
  MousePointerClick,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  UserPlus,
  UserRound,
  UserX,
} from 'lucide-react';
import {
  ANY_MEDIA_ID,
  automationSchema,
  DM_BUTTON_TEXT_MAX_CHARS,
  FOLLOW_UP_MIN_MINUTES,
  MatchType,
  NEXT_MEDIA_ID,
  PostType,
  TriggerType,
  type AutomationInput,
} from '@instaauto/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { KeywordInput } from '@/components/automations/KeywordInput';
import { MultiTextEditor } from '@/components/automations/MultiTextEditor';
import { ReplyMessageEditor } from '@/components/automations/ReplyMessageEditor';
import { InsightsPanel } from '@/components/automations/builder/InsightsPanel';
import { MediaPicker, type PickableMedia } from '@/components/automations/builder/MediaPicker';
import { PhonePreview, type PreviewStep } from '@/components/automations/builder/PhonePreview';
import {
  Field,
  Pill,
  PillTabs,
  RadioCards,
  RowGroup,
  StepCard,
  ToggleRow,
} from '@/components/automations/builder/parts';
import {
  countSteps,
  DEFAULT_PUBLIC_REPLIES,
  fromDto,
  needsOpening,
  newAutomation,
  realLinks,
  sanitize,
  showsOpening,
  TRIGGER_LABELS,
} from '@/components/automations/builder/flow';
import { useInstagramAccounts, usePosts, useReels, useStories } from '@/api/instagram';
import {
  useAutomation,
  useAutomationCapabilities,
  useCreateAutomation,
  useUpdateAutomation,
} from '@/api/automations';
import { useTemplates } from '@/api/templates';
import { extractErrorMessage } from '@/api/client';
import { ROUTES } from '@/constants/routes';

const baseResolver = zodResolver(automationSchema);

const TRIGGER_OPTIONS = [
  { value: TriggerType.COMMENT, label: 'Comment', description: 'On a post or reel' },
  { value: TriggerType.STORY_REPLY, label: 'Story reply', description: 'On one or every story' },
  { value: TriggerType.STORY_MENTION, label: 'Story mention', description: 'They tag you' },
  { value: TriggerType.DM, label: 'DM', description: 'They message you' },
];

const STEP_ONE_TEXT: Record<TriggerType, string> = {
  COMMENT: 'Pick the post and the words.',
  STORY_REPLY: 'Pick the story and the words.',
  STORY_MENTION: 'Runs whenever someone tags you in their story.',
  DM: 'Pick the words.',
};

const MATCH_HINTS: Record<MatchType, string> = {
  [MatchType.EXACT]: 'It has to be the whole thing: “Guide!” yes, “send me the guide” no.',
  [MatchType.CONTAINS]: 'Matches anywhere: “send me the guide” yes, and “guidebook” too.',
  [MatchType.ANY_KEYWORD]: 'Matches whole words: “send me the guide” yes, “guidebook” no.',
};

const FOLLOW_UP_DELAYS = [
  { minutes: FOLLOW_UP_MIN_MINUTES, label: '5 minutes later' },
  { minutes: 30, label: '30 minutes later' },
  { minutes: 60, label: '1 hour later' },
  { minutes: 240, label: '4 hours later' },
  { minutes: 720, label: '12 hours later' },
  { minutes: 1200, label: '20 hours later' },
];

type Target = 'any' | 'next' | 'specific';
type SidePanel = 'preview' | 'stats' | 'deliverability';

export default function AutomationBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const { data: existing, isError } = useAutomation(id);

  if (isError) {
    return <p className="text-muted-foreground">This automation couldn&apos;t be loaded.</p>;
  }
  if (id && !existing) return <Skeleton className="h-96 w-full rounded-3xl" />;
  // Keyed, so the form always starts from the right automation instead of being reset into it.
  return (
    <Builder
      key={id ?? 'new'}
      id={id}
      initial={existing && fromDto(existing)}
      wasActive={existing?.isActive ?? false}
    />
  );
}

function Builder({
  id,
  initial,
  wasActive,
}: {
  id: string | undefined;
  initial: AutomationInput | undefined;
  wasActive: boolean;
}) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedTrigger = searchParams.get('trigger') as TriggerType | null;

  const createAutomation = useCreateAutomation();
  const updateAutomation = useUpdateAutomation(id ?? '');
  const { data: accounts } = useInstagramAccounts();
  const { data: templates } = useTemplates();
  const { data: capabilities } = useAutomationCapabilities();

  const [panel, setPanel] = useState<SidePanel>('preview');
  const [previewStep, setPreviewStep] = useState<PreviewStep | null>(null);

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
    formState: { errors, submitCount },
  } = useForm<AutomationInput>({
    resolver: (values, context, options) => baseResolver(sanitize(values), context, options),
    defaultValues:
      initial ??
      newAutomation(
        requestedTrigger && requestedTrigger in TRIGGER_LABELS
          ? requestedTrigger
          : TriggerType.COMMENT,
      ),
  });
  const values = watch();
  const { triggerType } = values;
  const isComment = triggerType === TriggerType.COMMENT;
  const isStoryReply = triggerType === TriggerType.STORY_REPLY;

  const connected = accounts?.filter((a) => a.status === 'CONNECTED') ?? [];
  const accountId = values.instagramAccountId;
  const firstAccountId = connected[0]?.id;
  useEffect(() => {
    if (firstAccountId && !accountId) setValue('instagramAccountId', firstAccountId);
  }, [firstAccountId, accountId, setValue]);

  const [target, setTarget] = useState<Target>(() => {
    if (values.postType === PostType.ANY) return 'any';
    return values.postType === PostType.NEXT ? 'next' : 'specific';
  });
  const pickingPost = isComment && target === 'specific';
  const pickingStory = isStoryReply && target === 'specific';
  const reels = useReels(pickingPost ? accountId || undefined : undefined);
  const posts = usePosts(accountId || undefined, pickingPost);
  const stories = useStories(accountId || undefined, pickingStory);

  const media = useMemo(() => {
    if (pickingStory) {
      return (stories.data ?? []).map((s) => ({
        id: s.id,
        thumbnailUrl: s.thumbnailUrl,
        permalink: s.permalink,
        title: `Story from ${new Date(s.timestamp).toLocaleString()}`,
        caption: null,
        postType: PostType.STORY as PostType,
        isVideo: false,
        timestamp: s.timestamp,
      }));
    }
    const all = [
      ...(reels.data ?? []).map((r) => ({ ...r, postType: PostType.REEL as PostType })),
      ...(posts.data ?? []),
    ];
    return all
      .map((m) => ({ ...m, title: m.caption, isVideo: m.postType === PostType.REEL }))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [pickingStory, reels.data, posts.data, stories.data]);

  // An expired story, or a post further back than Instagram lists, still shows as the current pick.
  const pickable: (PickableMedia & Partial<(typeof media)[number]>)[] =
    values.reelThumbnailUrl && !media.some((m) => m.id === values.reelId)
      ? [
          {
            id: values.reelId,
            thumbnailUrl: values.reelThumbnailUrl,
            title: values.reelCaption ?? 'Current selection',
            isVideo: values.postType === PostType.REEL,
          },
          ...media,
        ]
      : media;

  const clearPost = (postType: PostType, reelId: string) => {
    setValue('postType', postType);
    setValue('reelId', reelId, { shouldValidate: submitCount > 0 });
    setValue('reelThumbnailUrl', null);
    setValue('reelPermalink', null);
    setValue('reelCaption', null);
  };

  const changeTarget = (next: Target) => {
    setTarget(next);
    if (next === 'any') clearPost(PostType.ANY, ANY_MEDIA_ID);
    else if (next === 'next') clearPost(PostType.NEXT, NEXT_MEDIA_ID);
    else clearPost(isStoryReply ? PostType.STORY : PostType.REEL, '');
  };

  const changeTrigger = (next: TriggerType) => {
    const { name, instagramAccountId, replyMessage, ctaLinkButtons, triggerKeywords } = getValues();
    setTarget('any');
    // Each trigger has its own sensible defaults, but never throw away what's been typed.
    reset({
      ...newAutomation(next),
      name,
      instagramAccountId,
      replyMessage,
      ctaLinkButtons,
      triggerKeywords,
    });
  };

  const save = (isActive: boolean) =>
    handleSubmit(
      async (data) => {
        try {
          if (id) await updateAutomation.mutateAsync({ ...data, isActive });
          else await createAutomation.mutateAsync({ ...data, isActive });
          toast.success(isActive ? 'Saved. Your automation is live.' : 'Saved and turned off.');
          navigate(ROUTES.automations);
        } catch (err) {
          toast.error(extractErrorMessage(err));
        }
      },
      () => toast.error('Something is missing. Check the fields marked in red.'),
    )();

  const isSaving = createAutomation.isPending || updateAutomation.isPending;
  const links = values.ctaLinkButtons ?? [];
  const hasLinks = realLinks(values).length > 0;
  const hasOpening = showsOpening(values);
  const steps = countSteps(values);
  const aiAvailable = capabilities?.aiAvailable ?? false;
  const conversationIncluded = capabilities?.conversationIncluded ?? false;
  const aiSetupNote = 'Not available yet: no AI provider is set up on the server.';
  const thing = isComment ? 'comment' : isStoryReply ? 'reply' : 'message';

  const setLink = (index: number, patch: Partial<(typeof links)[number]>) =>
    setValue(
      'ctaLinkButtons',
      links.map((l, i) => (i === index ? { ...l, ...patch } : l)),
      { shouldValidate: submitCount > 0 },
    );
  /** Highlights the matching bubble in the preview while its fields have focus. */
  const focusStep = (step: PreviewStep) => ({ onFocus: () => setPreviewStep(step) });
  const toggleStep = (
    field:
      | 'requireFollowBeforeCta'
      | 'askEmail'
      | 'askPhone'
      | 'followUpEnabled'
      | 'conversationEnabled',
    step: PreviewStep,
  ) => ({
    checked: values[field],
    onChange: (on: boolean) => {
      setValue(field, on, { shouldValidate: submitCount > 0 });
      setPreviewStep(on ? step : null);
    },
  });

  return (
    <div className="mx-auto max-w-[1500px] pb-16">
      <div className="sticky top-16 z-20 -mx-2 mb-4 flex flex-wrap items-center gap-3 bg-background/95 px-2 py-4 backdrop-blur">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Back to automations"
          onClick={() => navigate(ROUTES.automations)}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="min-w-0 flex-1 basis-3/4 sm:basis-0">
          <h2 className="text-xl font-semibold tracking-tight">
            {id ? 'Edit' : 'New'} {TRIGGER_LABELS[triggerType]} automation
          </h2>
          <p className="text-sm text-muted-foreground">
            {!id
              ? 'Nothing is sent until you go live.'
              : wasActive
                ? 'Live. Changes apply as soon as you save.'
                : 'Off. Nothing is sent until you turn it on.'}
          </p>
        </div>
        <Button variant="ghost" disabled={isSaving} onClick={() => save(false)}>
          {!id ? 'Save as draft' : wasActive ? 'Save and turn off' : 'Save and keep off'}
        </Button>
        <Button variant="gradient" size="lg" loading={isSaving} onClick={() => save(true)}>
          {!id ? 'Go live' : wasActive ? 'Save changes' : 'Save and turn on'}
        </Button>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] xl:gap-14">
        <form className="space-y-5" onSubmit={(e) => e.preventDefault()}>
          <StepCard number={1} title="When" description={STEP_ONE_TEXT[triggerType]}>
            <Field label="Automation name" htmlFor="name" error={errors.name?.message}>
              <Input id="name" placeholder="Free guide" {...register('name')} />
            </Field>

            {connected.length > 1 && (
              <Field label="Instagram account">
                <Controller
                  control={control}
                  name="instagramAccountId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={(v) => v && field.onChange(v)}>
                      <SelectTrigger aria-label="Instagram account">
                        <SelectValue placeholder="Select account" />
                      </SelectTrigger>
                      <SelectContent>
                        {connected.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            @{a.username}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>
            )}
            {errors.instagramAccountId && (
              <p className="text-sm text-destructive">
                <Link to={ROUTES.instagram} className="underline">
                  Connect an Instagram account
                </Link>{' '}
                first.
              </p>
            )}

            {!id && (
              <Field label="Start it with a">
                <RadioCards
                  label="Trigger"
                  value={triggerType}
                  onChange={changeTrigger}
                  options={TRIGGER_OPTIONS}
                />
              </Field>
            )}

            {(isComment || isStoryReply) && (
              <Field
                label={isComment ? 'When someone comments on' : 'When someone replies to'}
                error={
                  errors.reelId &&
                  (isComment ? 'Select a post or reel' : 'Select one of your stories')
                }
              >
                <RadioCards<Target>
                  label="Where it runs"
                  value={target}
                  onChange={changeTarget}
                  options={
                    isComment
                      ? [
                          {
                            value: 'any',
                            label: 'Any post or reel',
                            description: 'Past, present & future',
                          },
                          {
                            value: 'next',
                            label: 'Next post or reel',
                            description: 'The first one you publish from now, just that one',
                          },
                          { value: 'specific', label: 'A specific post or reel' },
                        ]
                      : [
                          {
                            value: 'any',
                            label: 'Every story',
                            description: 'Live now and all future ones',
                          },
                          { value: 'specific', label: 'A specific story' },
                        ]
                  }
                />
                {target === 'specific' && (
                  <MediaPicker
                    label={isComment ? 'Select post' : 'Select story'}
                    items={pickable}
                    isLoading={
                      pickingStory ? stories.isLoading : reels.isLoading || posts.isLoading
                    }
                    selectedId={values.reelId}
                    emptyText={
                      isComment
                        ? 'No posts or reels on this account yet.'
                        : 'You have no live story right now. Post one first, or choose “Every story”.'
                    }
                    onSelect={(item) => {
                      if (!item.postType) return; // already the current pick
                      setValue('postType', item.postType);
                      setValue('reelId', item.id, { shouldValidate: true });
                      // Instagram leaves these out for some media, e.g. with copyrighted audio.
                      setValue('reelThumbnailUrl', item.thumbnailUrl || null);
                      setValue('reelPermalink', item.permalink || null);
                      setValue('reelCaption', item.caption ?? null);
                    }}
                  />
                )}
              </Field>
            )}

            {triggerType !== TriggerType.STORY_MENTION && (
              <Field
                label={
                  !values.triggerOnAny && values.matchType === MatchType.EXACT
                    ? `When the whole ${thing} is`
                    : `When the ${thing} has`
                }
                error={errors.triggerKeywords?.message}
              >
                <RadioCards
                  label="Words"
                  value={values.triggerOnAny ? 'any' : 'keywords'}
                  onChange={(v) =>
                    setValue('triggerOnAny', v === 'any', { shouldValidate: submitCount > 0 })
                  }
                  options={[
                    { value: 'keywords', label: 'One of my keywords' },
                    { value: 'any', label: 'Anything' },
                  ]}
                />
                {!values.triggerOnAny && (
                  <>
                    <Controller
                      control={control}
                      name="triggerKeywords"
                      render={({ field }) => (
                        <KeywordInput value={field.value} onChange={field.onChange} />
                      )}
                    />
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Controller
                        control={control}
                        name="matchType"
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={(v) => v && field.onChange(v)}>
                            <SelectTrigger aria-label="How to match" className="sm:w-52">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={MatchType.CONTAINS}>Anywhere in it</SelectItem>
                              <SelectItem value={MatchType.ANY_KEYWORD}>As a whole word</SelectItem>
                              <SelectItem value={MatchType.EXACT}>The whole {thing}</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                      <p className="text-sm text-muted-foreground">
                        {MATCH_HINTS[values.matchType]}
                      </p>
                    </div>
                  </>
                )}
              </Field>
            )}

            {(isComment || (!values.triggerOnAny && triggerType !== TriggerType.STORY_MENTION)) && (
              <RowGroup>
                {!values.triggerOnAny && (
                  <ToggleRow
                    icon={Sparkles}
                    title="AI coverage"
                    badge={<Pill>Auto DM</Pill>}
                    description={
                      aiAvailable ? "Replies even if they don't type your word." : aiSetupNote
                    }
                    disabled={!aiAvailable && !values.aiCoverage}
                    checked={values.aiCoverage}
                    onChange={(on) => setValue('aiCoverage', on)}
                  />
                )}
                {isComment && (
                  <ToggleRow
                    icon={MessageCircle}
                    title="Reply to their comment publicly"
                    description={
                      values.publicReplyEnabled
                        ? `${values.publicReplyMessages.filter((m) => m.trim()).length} replies, rotated`
                        : 'Under their comment, as well as the DM'
                    }
                    checked={values.publicReplyEnabled}
                    onChange={(on) => {
                      setValue('publicReplyEnabled', on);
                      if (on && !values.publicReplyMessages.some((m) => m.trim())) {
                        setValue('publicReplyMessages', DEFAULT_PUBLIC_REPLIES);
                      }
                    }}
                  >
                    <Controller
                      control={control}
                      name="publicReplyMessages"
                      render={({ field }) => (
                        <MultiTextEditor
                          values={field.value}
                          onChange={field.onChange}
                          placeholder="Sent you a DM! 📩"
                        />
                      )}
                    />
                  </ToggleRow>
                )}
                {errors.publicReplyMessages && (
                  <p className="pt-2 text-sm text-destructive">
                    {errors.publicReplyMessages.message ?? 'Check your public replies.'}
                  </p>
                )}
              </RowGroup>
            )}
          </StepCard>

          <StepCard number={2} title="What they get" description="The DM with your link.">
            {isComment && (
              <div {...focusStep('opening')}>
                <Field
                  label="Opening message"
                  hint={
                    hasOpening
                      ? 'Sent first. Your link follows once they tap the button.'
                      : 'Off. They get your link straight away.'
                  }
                  htmlFor="followGateMessage"
                  error={errors.followGateMessage?.message}
                  action={
                    needsOpening(values) ? (
                      <span className="text-right text-sm text-muted-foreground">
                        Needed by the steps below
                      </span>
                    ) : (
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => setValue('openingEnabled', !values.openingEnabled)}
                      >
                        {values.openingEnabled ? 'Remove' : 'Add'}
                      </Button>
                    )
                  }
                >
                  {hasOpening && (
                    <>
                      <Textarea
                        id="followGateMessage"
                        rows={3}
                        maxLength={DM_BUTTON_TEXT_MAX_CHARS}
                        {...register('followGateMessage')}
                      />
                      <Input
                        aria-label="Opening button text"
                        className="sm:w-64"
                        maxLength={20}
                        placeholder="Send me the link"
                        {...register('openingButtonLabel')}
                      />
                    </>
                  )}
                </Field>
              </div>
            )}

            <div {...focusStep('link')}>
              <Field
                label="Link to send"
                action={
                  <Switch
                    aria-label="Link to send"
                    checked={links.length > 0}
                    onCheckedChange={(on) =>
                      setValue('ctaLinkButtons', on ? [{ label: '', url: '' }] : [])
                    }
                  />
                }
                error={
                  errors.ctaLinkButtons
                    ? 'Each link needs a full address (https://…) and a button text of up to 20 characters.'
                    : undefined
                }
              >
                {links.map((link, i) => (
                  <div key={i} className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-[2]">
                      <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        type="url"
                        aria-label="Link address"
                        className="pl-10"
                        placeholder="https://example.com/guide"
                        value={link.url}
                        onChange={(e) => setLink(i, { url: e.target.value })}
                      />
                    </div>
                    <div className="flex flex-1 gap-1">
                      <Input
                        aria-label="Button text"
                        maxLength={20}
                        placeholder="Button text"
                        value={link.label}
                        onChange={(e) => setLink(i, { label: e.target.value })}
                      />
                      {links.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Remove button"
                          onClick={() =>
                            setValue(
                              'ctaLinkButtons',
                              links.filter((_, idx) => idx !== i),
                            )
                          }
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
                {links.length > 0 && links.length < 3 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setValue('ctaLinkButtons', [...links, { label: '', url: '' }])}
                  >
                    <Plus className="h-4 w-4" /> Add button
                  </Button>
                )}
              </Field>
            </div>

            <div {...focusStep('link')}>
              <Field
                label="Message"
                required
                error={errors.replyMessage?.message}
                action={
                  templates &&
                  templates.length > 0 && (
                    <Select
                      value=""
                      onValueChange={(templateId) => {
                        const template = templates.find((t) => t.id === templateId);
                        if (!template) return;
                        setValue('replyMessage', template.content, {
                          shouldValidate: submitCount > 0,
                        });
                        setValue('templateId', template.id);
                      }}
                    >
                      <SelectTrigger aria-label="Use a template" className="w-44">
                        <SelectValue placeholder="Use a template" />
                      </SelectTrigger>
                      <SelectContent>
                        {templates.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )
                }
              >
                <Controller
                  control={control}
                  name="replyMessage"
                  render={({ field }) => (
                    <ReplyMessageEditor
                      value={field.value}
                      onChange={field.onChange}
                      hasButtons={hasLinks}
                    />
                  )}
                />
              </Field>
            </div>
          </StepCard>

          <StepCard
            number={3}
            title="More steps"
            description="Optional. Grow followers, collect leads."
            aside={steps > 0 ? `${steps} on` : undefined}
          >
            {isComment && values.requireFollowBeforeCta && !values.askEmail && !values.askPhone && (
              <p className="text-sm text-muted-foreground">
                Followers who have messaged you before get your link DM straight away, without the
                opening.
              </p>
            )}
            <RowGroup>
              <div {...focusStep('follow')}>
                <ToggleRow
                  icon={UserPlus}
                  title="A DM asking them to follow first"
                  description={
                    values.requireFollowBeforeCta
                      ? values.followAskMessage || 'Uses the standard text'
                      : 'Only followers get the link'
                  }
                  {...toggleStep('requireFollowBeforeCta', 'follow')}
                >
                  <Textarea
                    aria-label="Message asking them to follow"
                    rows={4}
                    maxLength={DM_BUTTON_TEXT_MAX_CHARS}
                    {...register('followAskMessage')}
                  />
                  <Input
                    aria-label="Follow button text"
                    className="sm:w-64"
                    maxLength={20}
                    placeholder="Follow me"
                    {...register('followButtonLabel')}
                  />
                  <p className="text-sm text-muted-foreground">
                    This button opens your profile. We add an “I&apos;m following ✅” button that
                    checks again.
                  </p>
                </ToggleRow>
              </div>
              <div {...focusStep('email')}>
                <ToggleRow
                  icon={Mail}
                  title="A DM asking for their email"
                  badge={<Pill tone="warn">Fewer people tap</Pill>}
                  description="Collect their email"
                  {...toggleStep('askEmail', 'email')}
                >
                  <Textarea
                    aria-label="Message asking for their email"
                    rows={2}
                    maxLength={DM_BUTTON_TEXT_MAX_CHARS}
                    {...register('emailPrompt')}
                  />
                  <p className="text-sm text-muted-foreground">
                    Find what you collect under Messages, in the Leads tab. We ask each person once.
                  </p>
                </ToggleRow>
              </div>
              <div {...focusStep('phone')}>
                <ToggleRow
                  icon={Phone}
                  title="A DM asking for their mobile number"
                  badge={<Pill tone="warn">Fewer people tap</Pill>}
                  description="Collect their number"
                  {...toggleStep('askPhone', 'phone')}
                >
                  <Textarea
                    aria-label="Message asking for their mobile number"
                    rows={2}
                    maxLength={DM_BUTTON_TEXT_MAX_CHARS}
                    {...register('phonePrompt')}
                  />
                </ToggleRow>
              </div>
            </RowGroup>

            {values.requireFollowBeforeCta && (
              <Field label="If they never follow">
                <RadioCards
                  label="If they never follow"
                  stacked
                  value={values.sendCtaIfNeverFollows ? 'send' : 'hold'}
                  onChange={(v) => setValue('sendCtaIfNeverFollows', v === 'send')}
                  options={[
                    {
                      value: 'send',
                      label: 'Send the link anyway',
                      description: isComment
                        ? 'After 22 hours, to people who tapped your opening'
                        : 'After 22 hours, while Instagram still allows it',
                    },
                    {
                      value: 'hold',
                      label: "Don't send the link",
                      description: 'Only followers get the link',
                    },
                  ]}
                />
              </Field>
            )}

            <RowGroup>
              <div {...focusStep('followUp')}>
                <ToggleRow
                  icon={Clock}
                  title="A follow-up DM if they don't click"
                  description={
                    hasLinks ? "If they don't tap the link" : 'Add a link in step 2 to use this'
                  }
                  disabled={!hasLinks && !values.followUpEnabled}
                  {...toggleStep('followUpEnabled', 'followUp')}
                >
                  <Textarea
                    aria-label="Follow-up message"
                    rows={2}
                    maxLength={DM_BUTTON_TEXT_MAX_CHARS}
                    {...register('followUpMessage')}
                  />
                  <Select
                    value={String(values.followUpDelayMinutes)}
                    onValueChange={(v) => v && setValue('followUpDelayMinutes', Number(v))}
                  >
                    <SelectTrigger aria-label="When to follow up" className="sm:w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FOLLOW_UP_DELAYS.map((d) => (
                        <SelectItem key={d.minutes} value={String(d.minutes)}>
                          {d.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-sm text-muted-foreground">
                    Sent once. Instagram only allows it within 24 hours of their last message or tap
                    {isComment && !hasOpening && ', so turn on the opening message as well'}.
                  </p>
                </ToggleRow>
              </div>
              <div {...focusStep('conversation')}>
                <ToggleRow
                  icon={MessagesSquare}
                  title="Conversation"
                  badge={<Pill>Pro</Pill>}
                  description={
                    !aiAvailable ? (
                      aiSetupNote
                    ) : conversationIncluded ? (
                      'Keeps talking after the first reply. Uses your notes.'
                    ) : (
                      <>
                        Keeps talking after the first reply.{' '}
                        <Link to={ROUTES.billing} className="underline">
                          Upgrade to Pro
                        </Link>
                      </>
                    )
                  }
                  disabled={(!aiAvailable || !conversationIncluded) && !values.conversationEnabled}
                  {...toggleStep('conversationEnabled', 'conversation')}
                >
                  <Textarea
                    aria-label="Notes for the AI"
                    rows={5}
                    maxLength={4000}
                    placeholder="What you offer, prices, opening hours, answers to common questions…"
                    {...register('conversationNotes')}
                  />
                  <p className="text-sm text-muted-foreground">
                    The AI only uses these notes and your message above. Up to 10 DMs per person a
                    day.
                  </p>
                </ToggleRow>
              </div>
            </RowGroup>

            <RowGroup>
              <ToggleRow
                icon={UserRound}
                title="Only once per person"
                description="They get this automation one time, however often they trigger it"
                checked={values.dmOncePerUser}
                onChange={(on) => setValue('dmOncePerUser', on)}
              />
              {isComment ? (
                <ToggleRow
                  icon={UserX}
                  title="Ignore my own comments"
                  description="Turn off to test it on yourself"
                  checked={values.ignoreCreatorComments}
                  onChange={(on) => setValue('ignoreCreatorComments', on)}
                />
              ) : (
                <ToggleRow
                  icon={Heart}
                  title="Like their message"
                  description="Adds a ❤️ before the reply"
                  checked={values.reactWithHeart}
                  onChange={(on) => setValue('reactWithHeart', on)}
                />
              )}
              {hasLinks && !values.followUpEnabled && (
                <ToggleRow
                  icon={MousePointerClick}
                  title="Count link clicks"
                  description="Links open through a short InstaAuto redirect"
                  checked={values.trackLinkClicks}
                  onChange={(on) => setValue('trackLinkClicks', on)}
                />
              )}
            </RowGroup>
          </StepCard>
        </form>

        <aside className="space-y-5 lg:sticky lg:top-44">
          <PillTabs<SidePanel>
            label="Side panel"
            value={panel}
            onChange={setPanel}
            tabs={[
              { value: 'preview', label: 'Preview' },
              { value: 'stats', label: 'Stats' },
              { value: 'deliverability', label: 'Deliverability' },
            ]}
          />
          {panel === 'preview' ? (
            <PhonePreview
              values={values}
              account={connected.find((a) => a.id === accountId)}
              step={previewStep}
            />
          ) : (
            <InsightsPanel automationId={id} view={panel} />
          )}
        </aside>
      </div>
    </div>
  );
}
