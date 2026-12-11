'use client';

import React, { FormEvent, useCallback, useEffect, useState } from 'react';
import { Clock3, Loader2, Radio, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { LiveEventRoom, type LiveEventRoomSession } from './LiveEventRoom';
import { LiveEventTicketPrompt } from './LiveEventTicketPrompt';

export interface LiveEventSummary {
  id: string;
  title: string;
  description: string | null;
  status: 'SCHEDULED' | 'LIVE';
  ticketPriceKes: number;
  freePreviewMinutes: number;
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

export function LiveEventsScreen({ onRequestAuth }: { onRequestAuth: () => void }) {
  const { user, isAuthenticated } = useAuth();
  const [events, setEvents] = useState<LiveEventSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<LiveEventRoomSession | null>(null);
  const [sessionKey, setSessionKey] = useState(0);
  const [ticketEvent, setTicketEvent] = useState<LiveEventSummary | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [ticketPriceKes, setTicketPriceKes] = useState('');
  const [freePreviewMinutes, setFreePreviewMinutes] = useState('');
  const [title, setTitle] = useState('');

  const loadEvents = useCallback(async () => {
    try {
      const response = await fetch('/api/v1/live-events', { credentials: 'include', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not load live events');
      }
      setEvents(result.data);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load live events');
    } finally {
      setLoading(false);
    }
  }, []);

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
          freePreviewMinutes: Number(freePreviewMinutes),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not start live event');
      }

      setSession({
        event: result.data.event,
        token: result.data.token,
        serverUrl: result.data.url,
        isHost: true,
        access: result.data.access,
      });
      setSessionKey((key) => key + 1);
      setIsCreateOpen(false);
      setTitle('');
      setTicketPriceKes('');
      setFreePreviewMinutes('');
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
        event: result.data.event,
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

  const watchEvent = async (event: LiveEventSummary) => {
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
    return (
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
      />
    );
  }

  return (
    <div className="h-full overflow-y-auto px-3 py-4 sm:px-5">
      <div className="mx-auto max-w-3xl space-y-5">
        <section className="rounded-3xl border border-white/10 bg-gradient-to-br from-rose-500/15 via-slate-900/80 to-slate-950 p-5 sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-rose-300">
                <Radio className="h-5 w-5" />
                <span className="text-xs font-bold uppercase tracking-[0.2em]">SociLaLink Live</span>
              </div>
              <h2 className="text-2xl font-black text-white sm:text-3xl">Live events, together</h2>
              <p className="max-w-xl text-sm leading-relaxed text-slate-300">
                Go live instantly with an optional ticket price and a free preview. Streams are never recorded.
              </p>
            </div>
            <button
              onClick={() => {
                if (!isAuthenticated) {
                  onRequestAuth();
                  return;
                }
                setError(null);
                setIsCreateOpen(true);
              }}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-2xl bg-rose-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-rose-950/30 transition hover:bg-rose-400"
            >
              <Radio className="h-4 w-4" />
              Go live
            </button>
          </div>
        </section>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss error" className="text-rose-300 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-white">Live events</h3>
            <p className="mt-1 text-xs text-slate-400">Sign in to preview or buy access to ticketed events.</p>
          </div>
          {loading && <Loader2 className="h-5 w-5 animate-spin text-rose-300" />}
        </div>

        {!loading && events.length === 0 && (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-5 py-10 text-center">
            <Radio className="mx-auto h-8 w-8 text-slate-500" />
            <h4 className="mt-3 font-semibold text-slate-200">No live events yet</h4>
            <p className="mt-1 text-sm text-slate-400">Start one and invite the community to watch.</p>
          </div>
        )}

        <div className="grid gap-3">
          {events.map((event) => {
            const isHost = event.host.id === user?.id;
            return (
              <article key={event.id} className="rounded-2xl border border-white/10 bg-white/[0.035] p-4 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="mb-2 flex items-center gap-2">
                      {event.status === 'LIVE' ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-rose-300">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                          Live now
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                          <Clock3 className="h-3 w-3" />
                          Upcoming
                        </span>
                      )}
                      {isHost && <span className="text-[10px] font-semibold text-slate-500">Your event</span>}
                    </div>
                    <h4 className="truncate text-base font-bold text-white">{event.title}</h4>
                    {event.description && <p className="mt-1 line-clamp-2 text-sm text-slate-400">{event.description}</p>}
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                      <span>Hosted by {event.host.displayName}</span>
                      <span>{formatEventDate(event.status === 'LIVE' && event.startedAt ? event.startedAt : event.scheduledAt)}</span>
                      <span>
                        {event.ticketPriceKes > 0
                          ? `Ticket KES ${event.ticketPriceKes.toLocaleString()}`
                          : 'Free event'}
                      </span>
                      {event.ticketPriceKes > 0 && (
                        <span>
                          {event.freePreviewMinutes > 0
                            ? `${event.freePreviewMinutes}-minute free preview`
                            : 'No free preview'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {event.status === 'LIVE' ? (
                      <button
                        onClick={() => void watchEvent(event)}
                        className="rounded-xl bg-rose-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-rose-400"
                      >
                        {isHost ? 'Rejoin live' : 'Watch live'}
                      </button>
                    ) : isHost ? (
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
              <button type="button" onClick={() => setIsCreateOpen(false)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-300">Caption</span>
              <input
                autoFocus
                required
                minLength={3}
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
              <span className="block text-[10px] text-slate-500">Required. For ticketed events, viewers pay after this free preview.</span>
            </label>
            <p className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 text-xs leading-relaxed text-slate-400">
              Live streams are not recorded, and chat is cleared when the event ends.
            </p>
            {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setIsCreateOpen(false)} className="rounded-xl px-4 py-2.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.06]">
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
