'use client';

import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { CalendarHeart, Clock3, Loader2, Radio, Share2, Volume2, VolumeX, X } from 'lucide-react';
import { isTrackReference } from '@livekit/components-core';
import { LiveKitRoom, RoomAudioRenderer, VideoTrack, useRoomContext, useTracks } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { useAuth } from '@/context/AuthContext';
import { LiveEventRoom, type LiveEventRoomSession } from './LiveEventRoom';
import { LiveEventTicketPrompt } from './LiveEventTicketPrompt';
import { shareLiveEvent } from '@/utils/live-event-sharing';

export interface LiveEventSummary {
  id: string;
  title: string;
  description: string | null;
  status: 'SCHEDULED' | 'LIVE';
  ticketPriceKes: number;
  freePreviewMinutes: number;
  requestTiers?: Array<{ id: string; label: string; priceKes: number }>;
  scheduledAt: string;
  startedAt: string | null;
  endedAt: string | null;
  host: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
  };
}

export interface LiveEventDatePartner {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isVerified: boolean;
  companionRateKes: number | null;
}

class LiveEventRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

function formatEventDate(date: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(date));
}

function normalizeLiveEvent(event: LiveEventSummary): LiveEventSummary {
  return { ...event, requestTiers: event.requestTiers ?? [] };
}

function LiveEventPreviewPlayer({
  event,
  onOpen,
  onAudioError,
}: {
  event: LiveEventSummary;
  onOpen: () => void;
  onAudioError: (message: string) => void;
}) {
  const room = useRoomContext();
  const tracks = useTracks([Track.Source.Camera]).filter(isTrackReference);
  const videoTrack = tracks.find((track) => !track.participant.isLocal);
  const [soundEnabled, setSoundEnabled] = useState(false);

  const toggleSound = async (clickEvent: React.MouseEvent<HTMLButtonElement>) => {
    clickEvent.stopPropagation();
    if (!soundEnabled) {
      try {
        await room.startAudio();
        setSoundEnabled(true);
      } catch {
        onAudioError('Could not enable live audio. Tap the speaker again to retry.');
      }
      return;
    }
    setSoundEnabled(false);
  };

  return (
    <>
      {videoTrack ? (
        <VideoTrack trackRef={videoTrack} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 text-xs text-slate-300">
          Waiting for live video…
        </div>
      )}
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${event.host.displayName}'s live and comments`}
        className="absolute inset-0 z-10"
      />
      <button
        type="button"
        onClick={(clickEvent) => void toggleSound(clickEvent)}
        aria-label={soundEnabled ? 'Mute live preview' : 'Unmute live preview'}
        aria-pressed={soundEnabled}
        title={soundEnabled ? 'Mute preview' : 'Unmute preview'}
        className="absolute right-3 top-3 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/65 text-white backdrop-blur transition hover:bg-black/85"
      >
        {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
      </button>
      <RoomAudioRenderer muted={!soundEnabled} />
    </>
  );
}

function LiveEventInlinePreview({
  event,
  canPreview,
  onOpen,
  onShare,
  onBookDate,
  isHost,
  isBooking,
  embedded,
}: {
  event: LiveEventSummary;
  canPreview: boolean;
  onOpen: () => void;
  onShare: () => void;
  onBookDate: () => void;
  isHost: boolean;
  isBooking: boolean;
  embedded: boolean;
}) {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const isIntersectingRef = useRef(false);
  const [isVisible, setIsVisible] = useState(false);
  const [connection, setConnection] = useState<{ token: string; url: string } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const updatePreviewVisibility = useCallback(() => {
    const shouldPreview = canPreview &&
      isIntersectingRef.current &&
      document.visibilityState === 'visible';
    setIsVisible((visible) => visible === shouldPreview ? visible : shouldPreview);
    if (!shouldPreview) {
      setConnection(null);
      setPreviewError(null);
    }
  }, [canPreview]);

  useEffect(() => {
    const element = previewRef.current;
    if (!element || !canPreview) return;

    const observer = new IntersectionObserver(([entry]) => {
      isIntersectingRef.current = entry.isIntersecting && entry.intersectionRatio >= 0.2;
      updatePreviewVisibility();
    }, { threshold: [0, 0.2] });
    const handleVisibilityChange = () => updatePreviewVisibility();
    observer.observe(element);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [canPreview, updatePreviewVisibility]);

  useEffect(() => {
    if (!isVisible) return;

    let active = true;
    const loadPreview = async () => {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${event.id}/token`, {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.data?.token || !result.data?.url) {
        throw new Error(result.error || 'Live preview is unavailable');
      }
      if (active) {
        setConnection({ token: result.data.token, url: result.data.url });
        setPreviewError(null);
      }
    };

    void loadPreview().catch((error: unknown) => {
      if (active) {
        setPreviewError(error instanceof Error ? error.message : 'Live preview is unavailable');
      }
    });
    return () => {
      active = false;
    };
  }, [event.id, isVisible]);

  const previewMessage = !canPreview
    ? 'Your live is in progress'
    : previewError || (isVisible ? 'Connecting to live video…' : 'Live preview');

  return (
    <div
      ref={previewRef}
      className={`relative w-full overflow-hidden bg-slate-950 ${embedded ? 'aspect-[4/5] sm:aspect-video' : 'aspect-video'}`}
    >
      {connection && isVisible ? (
        <LiveKitRoom
          token={connection.token}
          serverUrl={connection.url}
          connect
          video={false}
          audio={false}
          onError={(error) => setPreviewError(error.message || 'Could not connect to live preview')}
          style={{ height: '100%', width: '100%' }}
        >
          <LiveEventPreviewPlayer
            event={event}
            onOpen={onOpen}
            onAudioError={setPreviewError}
          />
        </LiveKitRoom>
      ) : (
        <>
          <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-slate-800 via-slate-950 to-black px-4 text-center text-xs text-slate-300">
            <span>{previewMessage}</span>
          </div>
          <button
            type="button"
            onClick={onOpen}
            aria-label={`Open ${event.host.displayName}'s live and comments`}
            className="absolute inset-0 z-10"
          />
          <button
            type="button"
            disabled={!canPreview}
            aria-label="Live preview is muted"
            title="Preview audio is available while it plays"
            className="absolute right-3 top-3 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/65 text-white/60 backdrop-blur disabled:cursor-default"
          >
            <VolumeX className="h-4 w-4" />
          </button>
        </>
      )}
      <span className="pointer-events-none absolute left-3 top-3 z-20 rounded-full bg-rose-600/90 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-white">
        Live
      </span>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3 pb-3 pt-14">
        <p className="mb-2 line-clamp-2 text-sm font-bold text-white">
          {event.title || 'Live now'}
        </p>
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={(clickEvent) => {
              clickEvent.stopPropagation();
              onShare();
            }}
            aria-label={`Share ${event.title || `${event.host.displayName}'s live`}`}
            title="Share live"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-black/55 px-2.5 py-2 text-[10px] font-semibold text-white backdrop-blur transition hover:bg-black/75 sm:px-3 sm:text-xs"
          >
            <Share2 className="h-4 w-4" />
            <span>Share</span>
          </button>
          {!isHost && (
            <button
              type="button"
              onClick={(clickEvent) => {
                clickEvent.stopPropagation();
                onBookDate();
              }}
              disabled={isBooking}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300/40 bg-black/55 px-2.5 py-2 text-[10px] font-bold text-rose-100 backdrop-blur transition hover:bg-black/75 disabled:cursor-not-allowed disabled:opacity-60 sm:px-3 sm:text-xs"
            >
              {isBooking
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <CalendarHeart className="h-4 w-4" />}
              <span>Book a date</span>
            </button>
          )}
          <button
            type="button"
            onClick={(clickEvent) => {
              clickEvent.stopPropagation();
              onOpen();
            }}
            className="rounded-xl bg-rose-500 px-3 py-2 text-[10px] font-bold text-white transition hover:bg-rose-400 sm:px-4 sm:text-xs"
          >
            {isHost ? 'Rejoin live' : 'Watch live'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function LiveEventsScreen({
  onRequestAuth,
  onBookDate,
  onOpenProfile,
  isCreateOpen,
  onCreateOpenChange,
  embedded = false,
}: {
  onRequestAuth: () => void;
  onBookDate: (partner: LiveEventDatePartner) => void;
  onOpenProfile: (userId: string) => void;
  isCreateOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  embedded?: boolean;
}) {
  const { user, isAuthenticated } = useAuth();
  const liveIntroStorageKey = `socilalink:live-feed-intro-dismissed:${user?.id ?? 'guest'}`;
  const [showLiveIntro, setShowLiveIntro] = useState(false);
  const liveIntroRef = useRef<HTMLElement | null>(null);
  const [events, setEvents] = useState<LiveEventSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<LiveEventRoomSession | null>(null);
  const [sessionKey, setSessionKey] = useState(0);
  const [ticketEvent, setTicketEvent] = useState<LiveEventSummary | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [ticketPriceKes, setTicketPriceKes] = useState('');
  const [freePreviewMinutes, setFreePreviewMinutes] = useState('5');
  const [title, setTitle] = useState('');
  const [requestTiers, setRequestTiers] = useState<Array<{ label: string; priceKes: string }>>([]);
  const [bookingEventId, setBookingEventId] = useState<string | null>(null);
  const [shareMessage, setShareMessage] = useState<string | null>(null);
  const deepLinkAttemptedRef = useRef<string | null>(null);

  const dismissLiveIntro = useCallback(() => {
    localStorage.setItem(liveIntroStorageKey, 'true');
    setShowLiveIntro(false);
  }, [liveIntroStorageKey]);

  useEffect(() => {
    if (!embedded) return;

    const frameId = window.requestAnimationFrame(() => {
      setShowLiveIntro(localStorage.getItem(liveIntroStorageKey) !== 'true');
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [embedded, liveIntroStorageKey]);

  useEffect(() => {
    if (!embedded || !showLiveIntro) return;

    const feed = liveIntroRef.current?.closest<HTMLElement>('[data-moments-feed-scroll]');
    if (!feed) return;

    const dismissOnScroll = () => {
      if (feed.scrollTop > 0) dismissLiveIntro();
    };

    dismissOnScroll();
    feed.addEventListener('scroll', dismissOnScroll, { passive: true });
    return () => feed.removeEventListener('scroll', dismissOnScroll);
  }, [dismissLiveIntro, embedded, showLiveIntro]);

  const loadEvents = useCallback(async () => {
    try {
      const response = await fetch('/api/v1/live-events', { credentials: 'include', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not load live events');
      }
      if (!Array.isArray(result.data)) {
        throw new Error('Live events response is invalid');
      }
      const nextEvents: LiveEventSummary[] = result.data.map((event: LiveEventSummary) => normalizeLiveEvent(event));
      setEvents(nextEvents);
      setSession((current) => {
        if (!current) return current;
        const updatedEvent = nextEvents.find((event) => event.id === current.event.id);
        return updatedEvent ? { ...current, event: updatedEvent } : current;
      });
      const sharedEventId = embedded
        ? new URLSearchParams(window.location.search).get('liveEventId')
        : null;
      const sharedEvent = sharedEventId
        ? nextEvents.find((event) => event.id === sharedEventId)
        : undefined;
      setError(sharedEventId && (!sharedEvent || sharedEvent.status !== 'LIVE')
        ? 'This live event is no longer available.'
        : null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load live events');
    } finally {
      setLoading(false);
    }
  }, [embedded]);

  const requestEventToken = useCallback(async (eventId: string) => {
    const token = localStorage.getItem('auth_token');
    const response = await fetch(`/api/v1/live-events/${eventId}/token`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new LiveEventRequestError(result.error || 'Could not join live event', result.code);
    }
    return result.data;
  }, []);

  const connectToEvent = useCallback(async (event: LiveEventSummary) => {
    const access = await requestEventToken(event.id);
    setSession({
      event,
      token: access.token,
      serverUrl: access.url,
      isHost: event.host.id === user?.id,
      access: access.access,
    });
    setSessionKey((key) => key + 1);
    setTicketEvent(null);
  }, [requestEventToken, user?.id]);

  const reconnectAfterPurchase = useCallback(async (eventId: string) => {
    const access = await requestEventToken(eventId);
    setSession((current) => current && current.event.id === eventId
      ? { ...current, token: access.token, serverUrl: access.url, access: access.access }
      : current);
    setSessionKey((key) => key + 1);
  }, [requestEventToken]);

  const connectTicketEvent = useCallback(
    () => ticketEvent ? connectToEvent(ticketEvent) : Promise.resolve(),
    [connectToEvent, ticketEvent]
  );

  useEffect(() => {
    const initialLoad = setTimeout(() => void loadEvents(), 0);
    const timer = setInterval(() => void loadEvents(), 15_000);
    return () => {
      clearTimeout(initialLoad);
      clearInterval(timer);
    };
  }, [loadEvents]);

  const submitLiveEvent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isAuthenticated) {
      onRequestAuth();
      return;
    }
    if (requestTiers.some((tier) => !tier.label.trim() || !tier.priceKes)) {
      setError('Complete or remove each paid request priority before starting the event.');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch('/api/v1/live-events', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          title,
          ticketPriceKes: ticketPriceKes === '' ? 0 : Number(ticketPriceKes),
          freePreviewMinutes: Number(ticketPriceKes) > 0 ? Number(freePreviewMinutes) : 0,
          requestTiers: requestTiers.map((tier) => ({
            label: tier.label.trim(),
            priceKes: Number(tier.priceKes),
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not start live event');
      }

      setSession({
        event: normalizeLiveEvent(result.data.event),
        token: result.data.token,
        serverUrl: result.data.url,
        isHost: true,
        access: result.data.access,
      });
      setSessionKey((key) => key + 1);
      onCreateOpenChange(false);
      setTitle('');
      setTicketPriceKes('');
      setFreePreviewMinutes('5');
      setRequestTiers([]);
      await loadEvents();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not start live event');
    } finally {
      setIsSubmitting(false);
    }
  };

  const startEvent = async (event: LiveEventSummary) => {
    setError(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${event.id}/start`, {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not start event');
      }
      setSession({
        event: normalizeLiveEvent(result.data.event),
        token: result.data.token,
        serverUrl: result.data.url,
        isHost: true,
        access: result.data.access,
      });
      setSessionKey((key) => key + 1);
      await loadEvents();
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : 'Could not start event');
    }
  };

  const watchEvent = useCallback(async (event: LiveEventSummary) => {
    setError(null);
    try {
      await connectToEvent(event);
    } catch (watchError) {
      if (watchError instanceof LiveEventRequestError && watchError.code === 'TICKET_REQUIRED') {
        setTicketEvent(event);
        return;
      }
      if (watchError instanceof LiveEventRequestError && watchError.code === 'SIGN_IN_REQUIRED') {
        onRequestAuth();
        return;
      }
      setError(watchError instanceof Error ? watchError.message : 'Could not join live event');
    }
  }, [connectToEvent, onRequestAuth]);

  useEffect(() => {
    if (!embedded || loading || typeof window === 'undefined') return;
    const eventId = new URLSearchParams(window.location.search).get('liveEventId');
    if (!eventId || deepLinkAttemptedRef.current === eventId) return;

    const event = events.find((candidate) => candidate.id === eventId);
    if (!event || event.status !== 'LIVE') return;
    deepLinkAttemptedRef.current = eventId;
    const timer = window.setTimeout(() => void watchEvent(event), 0);
    return () => window.clearTimeout(timer);
  }, [embedded, events, loading, watchEvent]);

  const shareEvent = async (event: LiveEventSummary) => {
    setShareMessage(null);
    setError(null);
    try {
      const result = await shareLiveEvent(event);
      if (result === 'copied') setShareMessage('Live link copied.');
      if (result === 'shared') setShareMessage('Live shared.');
    } catch (shareError) {
      setError(shareError instanceof Error ? shareError.message : 'Could not share this live event');
    }
  };

  const bookDateWithHost = async (event: LiveEventSummary) => {
    if (!isAuthenticated) {
      onRequestAuth();
      return;
    }
    if (event.host.id === user?.id || bookingEventId) return;

    setBookingEventId(event.id);
    setError(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/profiles/${encodeURIComponent(event.host.id)}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.data) {
        throw new Error(result.error || 'Could not load the host profile for date booking');
      }

      const profile = result.data;
      onBookDate({
        id: profile.userId || event.host.id,
        username: profile.username || event.host.username,
        displayName: profile.displayName || event.host.displayName,
        avatarUrl: profile.avatarUrl ?? event.host.avatarUrl,
        isVerified: Boolean(profile.isVerified),
        companionRateKes: profile.companionRateKes ?? null,
      });
    } catch (bookingError) {
      setError(bookingError instanceof Error
        ? bookingError.message
        : 'Could not open date booking for this host');
    } finally {
      setBookingEventId(null);
    }
  };

  const cancelEvent = async (eventId: string) => {
    setError(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${eventId}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not cancel scheduled event');
      }
      await loadEvents();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'Could not cancel scheduled event');
    }
  };

  if (session) {
    const room = (
      <LiveEventRoom
        session={session}
        connectionKey={sessionKey}
        isAuthenticated={isAuthenticated}
        onRequestAuth={onRequestAuth}
        onClose={() => {
          setSession(null);
          void loadEvents();
        }}
        onEnded={() => {
          setSession(null);
          void loadEvents();
        }}
        onTicketPurchased={reconnectAfterPurchase}
        onStageAccepted={({ token, serverUrl, mediaMode }) => {
          setSession((current) => current
            ? { ...current, token, serverUrl, stageMode: mediaMode }
            : current);
          setSessionKey((key) => key + 1);
        }}
        onEventUpdated={(updatedEvent) => {
          setSession((current) => current && current.event.id === updatedEvent.id
            ? { ...current, event: updatedEvent }
            : current);
          setEvents((current) => current.map((event) => event.id === updatedEvent.id ? updatedEvent : event));
        }}
        onBookDate={() => void bookDateWithHost(session.event)}
        onOpenProfile={onOpenProfile}
        onShareEvent={() => shareLiveEvent(session.event)}
      />
    );
    return embedded ? <div className="fixed inset-0 z-[60]">{room}</div> : room;
  }

  const visibleEvents = embedded
    ? events.filter((event) => event.status === 'LIVE' || event.host.id === user?.id)
    : events;

  return (
    <div className={embedded ? 'w-full' : 'h-full overflow-y-auto px-3 py-4 sm:px-5'}>
      <div className={`mx-auto max-w-3xl ${embedded ? 'space-y-3' : 'space-y-5'}`}>
        {(!embedded || showLiveIntro) && (
          <section
            ref={liveIntroRef}
            className={`relative ${embedded ? 'pr-12' : ''} ${embedded ? '' : 'rounded-3xl border border-white/10'} bg-gradient-to-br from-rose-500/15 via-slate-900/80 to-slate-950 p-5 sm:p-7`}
          >
            {embedded && (
              <button
                type="button"
                onClick={dismissLiveIntro}
                aria-label="Dismiss live introduction"
                className="absolute right-3 top-3 rounded-full p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-rose-300">
                  <Radio className="h-5 w-5" />
                  <span className="text-xs font-bold uppercase tracking-[0.2em]">{embedded ? 'Live moments' : 'SociLaLink Live'}</span>
                </div>
                <h2 className="text-2xl font-black text-white sm:text-3xl">{embedded ? 'Live now' : 'Live events, together'}</h2>
                <p className="max-w-xl text-sm leading-relaxed text-slate-300">
                  {embedded
                    ? 'Tap a live to watch and open its comments. Scroll the moments feed to find other streams.'
                    : 'Ticketed events include a free preview; free events have no viewing limit. Streams are never recorded.'}
                </p>
              </div>
              {!embedded && <button
                onClick={() => {
                  if (!isAuthenticated) {
                    onRequestAuth();
                    return;
                  }
                  setError(null);
                  onCreateOpenChange(true);
                }}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-2xl bg-rose-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-rose-950/30 transition hover:bg-rose-400"
              >
                <Radio className="h-4 w-4" />
                Go live
              </button>}
            </div>
          </section>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss error" className="text-rose-300 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {shareMessage && (
          <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">
            {shareMessage}
          </p>
        )}

        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-white">{embedded ? 'Happening now' : 'Live events'}</h3>
            {!embedded && (
              <p className="mt-1 text-xs text-slate-400">Anyone can watch free streams, ticketed previews, and read comments. Sign in to comment or buy a ticket.</p>
            )}
          </div>
          {loading && <Loader2 className="h-5 w-5 animate-spin text-rose-300" />}
        </div>

        {!loading && visibleEvents.length === 0 && (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-5 py-10 text-center">
            <Radio className="mx-auto h-8 w-8 text-slate-500" />
            <h4 className="mt-3 font-semibold text-slate-200">{embedded ? 'No lives right now' : 'No live events yet'}</h4>
            <p className="mt-1 text-sm text-slate-400">{embedded ? 'Active streams will appear here.' : 'Start one and invite the community to watch.'}</p>
          </div>
        )}

        <div className="grid gap-3">
          {visibleEvents.map((event) => {
            const isHost = event.host.id === user?.id;
            return (
              <article
                key={event.id}
                className={`overflow-hidden ${embedded && event.status === 'LIVE' ? '' : 'rounded-2xl border border-white/10 bg-white/[0.035]'} ${event.status === 'LIVE' ? '' : 'p-4 sm:p-5'}`}
              >
                {event.status === 'LIVE' ? (
                  <LiveEventInlinePreview
                    event={event}
                    canPreview={!isHost}
                    isHost={isHost}
                    isBooking={bookingEventId === event.id}
                    onOpen={() => void watchEvent(event)}
                    onShare={() => void shareEvent(event)}
                    onBookDate={() => void bookDateWithHost(event)}
                    embedded={embedded}
                  />
                ) : (
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                          <Clock3 className="h-3 w-3" />
                          Upcoming
                        </span>
                        {isHost && <span className="text-[10px] font-semibold text-slate-500">Your event</span>}
                      </div>
                      {event.title && <h4 className="truncate text-base font-bold text-white">{event.title}</h4>}
                      {event.description && <p className="mt-1 line-clamp-2 text-sm text-slate-400">{event.description}</p>}
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span>Hosted by {event.host.displayName}</span>
                        <span>{formatEventDate(event.scheduledAt)}</span>
                        <span>
                          {event.ticketPriceKes > 0
                            ? `Ticket KES ${event.ticketPriceKes.toLocaleString()}`
                            : 'Free event'}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {isHost ? (
                        <>
                          <button
                            onClick={() => void startEvent(event)}
                            className="rounded-xl bg-rose-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-rose-400"
                          >
                            Start live
                          </button>
                          <button
                            onClick={() => void cancelEvent(event.id)}
                            className="rounded-xl border border-white/10 px-3 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-rose-400/40 hover:text-rose-200"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-slate-500">Not live yet</span>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>

      {isCreateOpen && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={(event) => void submitLiveEvent(event)}
            className="w-full max-w-md space-y-4 rounded-3xl border border-white/10 bg-[#10141f] p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-white">Start a live event</h3>
                <p className="mt-1 text-xs text-slate-400">Your event starts as soon as you submit.</p>
              </div>
              <button type="button" onClick={() => onCreateOpenChange(false)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-300">Caption (optional)</span>
              <input
                autoFocus
                maxLength={100}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-rose-400/60"
                placeholder="What are you sharing?"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-300">Ticket price (KES, optional)</span>
              <input
                type="number"
                min={0}
                max={150000}
                step={1}
                value={ticketPriceKes}
                onChange={(event) => setTicketPriceKes(event.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-rose-400/60"
                placeholder="Leave blank for a free event"
              />
            </label>
            {Number(ticketPriceKes) > 0 ? (
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-300">Free preview (minutes)</span>
                <input
                  required
                  type="number"
                  min={1}
                  max={60}
                  step={1}
                  value={freePreviewMinutes}
                  onChange={(event) => setFreePreviewMinutes(event.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-rose-400/60"
                  placeholder="1-60"
                />
                <span className="block text-[10px] text-slate-500">Ticketed viewers can watch free for this long before buying a ticket.</span>
              </label>
            ) : (
              <p className="text-[10px] text-slate-500">Free event: viewers can watch without a preview limit.</p>
            )}
            <section className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="text-xs font-semibold text-slate-200">Paid request priorities (optional)</h4>
                  <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
                    Add up to three tiers. Higher-priced requests appear first; you receive 60% when completed.
                  </p>
                </div>
                {requestTiers.length < 3 && (
                  <button
                    type="button"
                    onClick={() => setRequestTiers((current) => [...current, { label: '', priceKes: '' }])}
                    className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1.5 text-[10px] font-semibold text-slate-300 hover:bg-white/[0.06]"
                  >
                    Add tier
                  </button>
                )}
              </div>
              {requestTiers.map((tier, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    aria-label={`Priority ${index + 1} name`}
                    required
                    maxLength={24}
                    value={tier.label}
                    onChange={(event) => setRequestTiers((current) => current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, label: event.target.value } : item
                    ))}
                    placeholder={`Priority ${index + 1}`}
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-xs text-white outline-none focus:border-rose-400/60"
                  />
                  <input
                    aria-label={`Priority ${index + 1} price in KES`}
                    required
                    type="number"
                    min={1}
                    max={150000}
                    step={1}
                    value={tier.priceKes}
                    onChange={(event) => setRequestTiers((current) => current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, priceKes: event.target.value } : item
                    ))}
                    placeholder="KES"
                    className="w-24 rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-xs text-white outline-none focus:border-rose-400/60"
                  />
                  <button
                    type="button"
                    aria-label={`Remove priority ${index + 1}`}
                    onClick={() => setRequestTiers((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white/[0.06] hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </section>
            <p className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 text-xs leading-relaxed text-slate-400">
              Live streams are not recorded, and chat is cleared when the event ends.
            </p>
            {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => onCreateOpenChange(false)} className="rounded-xl px-4 py-2.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.06]">
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Start live
              </button>
            </div>
          </form>
        </div>
      )}
      {ticketEvent && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-md space-y-4 rounded-3xl border border-white/10 bg-[#10141f] p-5 shadow-2xl sm:p-6">
            <button
              onClick={() => setTicketEvent(null)}
              aria-label="Close ticket prompt"
              className="absolute right-4 top-4 rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="pr-8">
              <h3 className="text-lg font-bold text-white">{ticketEvent.title}</h3>
              <p className="mt-1 text-xs text-slate-400">The free preview is over or this event has no preview.</p>
            </div>
            <LiveEventTicketPrompt
              event={ticketEvent}
              onRequestAuth={onRequestAuth}
              onPurchased={connectTicketEvent}
              onCancel={() => setTicketEvent(null)}
              cancelLabel="Not now"
            />
          </div>
        </div>
      )}
    </div>
  );
}
