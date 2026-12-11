'use client';

import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  VideoTrack,
  useRoomContext,
  useTrackToggle,
  useTracks,
} from '@livekit/components-react';
import { isTrackReference } from '@livekit/components-core';
import { RoomEvent, Track } from 'livekit-client';
import { ArrowLeft, Loader2, MessageCircle, Mic, MicOff, Send, Video, VideoOff } from 'lucide-react';
import { useSocket } from '@/context/SocketContext';
import type { LiveEventSummary } from './LiveEventsScreen';
import { LiveEventTicketPrompt } from './LiveEventTicketPrompt';

export interface LiveEventRoomAccess {
  ticketRequired: boolean;
  ticketPurchased: boolean;
  ticketPriceKes: number;
  previewEndsAt: string | null;
}

export interface LiveEventRoomSession {
  event: LiveEventSummary;
  token: string;
  serverUrl: string;
  isHost: boolean;
  access: LiveEventRoomAccess;
}

interface LiveChatMessage {
  id: string;
  eventId: string;
  content: string;
  createdAt: string;
  user: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
  };
}

interface LiveChatActionResult {
  success: boolean;
  error?: string;
}

interface LiveEventRoomProps {
  session: LiveEventRoomSession;
  isAuthenticated: boolean;
  onRequestAuth: () => void;
  onClose: () => void;
  onEnded: () => void;
  onTicketPurchased: (eventId: string) => Promise<void>;
}

function LiveVideoStage({ hostName }: { hostName: string }) {
  const tracks = useTracks([Track.Source.Camera]);
  const videoTracks = tracks.filter(isTrackReference);

  return (
    <div className="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden rounded-2xl bg-black sm:min-h-[360px]">
      {videoTracks.length > 0 ? (
        videoTracks.map((track) => (
          <VideoTrack
            key={`${track.participant.identity}-${track.publication.trackSid}`}
            trackRef={track}
            className="h-full w-full object-contain"
          />
        ))
      ) : (
        <div className="px-6 text-center">
          <Video className="mx-auto h-10 w-10 text-slate-600" />
          <p className="mt-3 text-sm font-semibold text-slate-300">{hostName}&apos;s camera will appear here</p>
          <p className="mt-1 text-xs text-slate-500">Waiting for the live video track</p>
        </div>
      )}
      <div className="absolute left-3 top-3 rounded-full bg-black/70 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-rose-300">
        Live · not recorded
      </div>
    </div>
  );
}

function HostControls() {
  const { toggle: toggleCamera, enabled: cameraEnabled } = useTrackToggle({
    source: Track.Source.Camera,
  });
  const { toggle: toggleMicrophone, enabled: microphoneEnabled } = useTrackToggle({
    source: Track.Source.Microphone,
  });

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => void toggleMicrophone()}
        aria-label={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
          microphoneEnabled
            ? 'border-white/10 bg-white/[0.06] text-white hover:bg-white/10'
            : 'border-rose-500/30 bg-rose-500/15 text-rose-200'
        }`}
      >
        {microphoneEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
      </button>
      <button
        onClick={() => void toggleCamera()}
        aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
          cameraEnabled
            ? 'border-white/10 bg-white/[0.06] text-white hover:bg-white/10'
            : 'border-rose-500/30 bg-rose-500/15 text-rose-200'
        }`}
      >
        {cameraEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
      </button>
    </div>
  );
}

function LiveEventRoomInner({
  session,
  isAuthenticated,
  onRequestAuth,
  onClose,
  onEnded,
  onTicketPurchased,
}: LiveEventRoomProps) {
  const room = useRoomContext();
  const { socket } = useSocket();
  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [messageDraft, setMessageDraft] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [isEnding, setIsEnding] = useState(false);
  const intentionallyLeaving = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const [previewSecondsRemaining, setPreviewSecondsRemaining] = useState<number | null>(() => {
    if (!session.access.ticketRequired || session.access.ticketPurchased || !session.access.previewEndsAt) return null;
    return Math.max(0, Math.ceil((new Date(session.access.previewEndsAt).getTime() - Date.now()) / 1000));
  });
  const previewExpiredRef = useRef(previewSecondsRemaining === 0);

  useEffect(() => {
    if (!session.access.ticketRequired || session.access.ticketPurchased || !session.access.previewEndsAt) return;
    const timer = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.ceil((new Date(session.access.previewEndsAt!).getTime() - Date.now()) / 1000)
      );
      if (remaining === 0) previewExpiredRef.current = true;
      setPreviewSecondsRemaining(remaining);
    }, 1000);
    return () => clearInterval(timer);
  }, [session.access.previewEndsAt, session.access.ticketPurchased, session.access.ticketRequired]);

  const reconnectAfterPurchase = useCallback(
    () => onTicketPurchased(session.event.id),
    [onTicketPurchased, session.event.id]
  );

  const sendMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = messageDraft.trim();
    if (!content || content.length > 500) return;
    if (!socket?.connected) {
      setChatError('Chat is reconnecting. Please try again shortly.');
      return;
    }

    socket.emit(
      'live-event:chat:send',
      { eventId: session.event.id, content },
      (result: LiveChatActionResult) => {
        if (!result.success) {
          setChatError(result.error || 'Could not send message');
          return;
        }
        setMessageDraft('');
        setChatError(null);
      }
    );
  };

  const closeRoom = useCallback(async () => {
    if (intentionallyLeaving.current) return;
    intentionallyLeaving.current = true;
    setIsEnding(true);

    if (session.isHost) {
      try {
        const token = localStorage.getItem('auth_token');
        const response = await fetch(`/api/v1/live-events/${session.event.id}/end`, {
          method: 'POST',
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          intentionallyLeaving.current = false;
          setIsEnding(false);
          setRoomError(result.error || 'Could not end the live event');
          return;
        }
        await room.disconnect();
        onEnded();
      } catch (error) {
        intentionallyLeaving.current = false;
        setIsEnding(false);
        setRoomError(error instanceof Error ? error.message : 'Could not end the live event');
      }
      return;
    }

    await room.disconnect();
    onClose();
  }, [onClose, onEnded, room, session.event.id, session.isHost]);

  const handleUnexpectedDisconnect = useCallback(async () => {
    if (intentionallyLeaving.current) return;
    if (!session.isHost) {
      if (session.access.ticketRequired && !session.access.ticketPurchased && previewExpiredRef.current) return;
      onClose();
      return;
    }

    intentionallyLeaving.current = true;
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${session.event.id}/end`, {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) {
        console.error('[Live Event Disconnect] Could not mark the event ended');
      }
    } catch (error) {
      console.error('[Live Event Disconnect Error]:', error);
    } finally {
      onEnded();
    }
  }, [
    onClose,
    onEnded,
    session.access.ticketPurchased,
    session.access.ticketRequired,
    session.event.id,
    session.isHost,
  ]);

  useEffect(() => {
    const handleDisconnected = () => {
      void handleUnexpectedDisconnect();
    };
    room.on(RoomEvent.Disconnected, handleDisconnected);
    return () => {
      room.off(RoomEvent.Disconnected, handleDisconnected);
    };
  }, [handleUnexpectedDisconnect, room]);

  useEffect(() => {
    if (!isAuthenticated || !socket) return;
    let active = true;

    const loadChat = async () => {
      try {
        const token = localStorage.getItem('auth_token');
        const response = await fetch(`/api/v1/live-events/${session.event.id}/chat`, {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error || 'Could not load live chat');
        }
        if (active) setMessages(result.data);
      } catch (error) {
        if (active) setChatError(error instanceof Error ? error.message : 'Could not load live chat');
      }
    };

    const joinChat = () => {
      socket.emit('live-event:chat:join', { eventId: session.event.id }, (result: LiveChatActionResult) => {
        if (!result.success && active) {
          setChatError(result.error || 'Could not join live chat');
        }
      });
    };
    const receiveMessage = (message: LiveChatMessage) => {
      if (message.eventId !== session.event.id) return;
      setMessages((current) => (current.some((item) => item.id === message.id) ? current : [...current, message]));
    };

    socket.on('live-event:chat:message', receiveMessage);
    socket.on('connect', joinChat);
    void loadChat().then(() => {
      if (active && socket.connected) joinChat();
    });

    return () => {
      active = false;
      socket.emit('live-event:chat:leave', { eventId: session.event.id });
      socket.off('live-event:chat:message', receiveMessage);
      socket.off('connect', joinChat);
    };
  }, [isAuthenticated, session.event.id, socket]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-3 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button onClick={() => void closeRoom()} aria-label="Leave live event" className="rounded-xl p-2 text-slate-300 hover:bg-white/10 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-white">{session.event.title}</h2>
            <p className="truncate text-[11px] text-slate-400">
              Hosted by {session.event.host.displayName}
              {session.isHost ? ' · You are live' : ''}
            </p>
            {!session.isHost && previewSecondsRemaining !== null && previewSecondsRemaining > 0 && (
              <p className="mt-1 text-[10px] font-semibold text-amber-300">
                Free preview: {Math.ceil(previewSecondsRemaining / 60)} min remaining
              </p>
            )}
          </div>
        </div>
        {session.isHost ? (
          <button
            onClick={() => void closeRoom()}
            disabled={isEnding}
            className="shrink-0 rounded-xl bg-rose-500 px-3 py-2 text-[11px] font-bold text-white transition hover:bg-rose-400 disabled:opacity-60"
          >
            {isEnding ? 'Ending…' : 'End event'}
          </button>
        ) : (
          <span className="shrink-0 rounded-full bg-rose-500/15 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-rose-300">
            Live
          </span>
        )}
      </header>

      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="flex min-h-[300px] flex-col gap-3">
          <LiveVideoStage hostName={session.event.host.displayName} />
          {session.isHost && <HostControls />}
          {roomError && <p role="alert" className="text-xs text-rose-300">{roomError}</p>}
        </section>

        <aside className="flex min-h-[280px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025]">
          <div className="flex items-center gap-2 border-b border-white/[0.08] px-4 py-3">
            <MessageCircle className="h-4 w-4 text-rose-300" />
            <h3 className="text-xs font-bold text-white">Live chat</h3>
            <span className="ml-auto text-[10px] text-slate-500">Cleared when event ends</span>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-3">
            {messages.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">No messages yet. Say hello!</p>
            ) : (
              messages.map((message) => (
                <div key={message.id} className="flex items-start gap-2">
                  {message.user.avatarUrl ? (
                    <img src={message.user.avatarUrl} alt="" className="h-7 w-7 rounded-full object-cover" />
                  ) : (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-bold text-slate-300">
                      {message.user.displayName.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="truncate text-[11px] font-semibold text-slate-200">{message.user.displayName}</span>
                      <time className="shrink-0 text-[9px] text-slate-600">
                        {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </time>
                    </div>
                    <p className="break-words text-xs leading-relaxed text-slate-300">{message.content}</p>
                  </div>
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          {!isAuthenticated ? (
            <div className="border-t border-white/[0.08] p-3">
              <button onClick={onRequestAuth} className="w-full rounded-xl border border-white/10 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-white/[0.06] hover:text-white">
                Sign in to join the chat
              </button>
            </div>
          ) : (
            <form onSubmit={sendMessage} className="border-t border-white/[0.08] p-3">
              <div className="flex items-center gap-2">
                <input
                  value={messageDraft}
                  onChange={(event) => setMessageDraft(event.target.value)}
                  maxLength={500}
                  placeholder={socket?.connected ? 'Write a message…' : 'Connecting to chat…'}
                  disabled={!socket?.connected}
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-xs text-white outline-none focus:border-rose-400/60 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!messageDraft.trim() || !socket?.connected}
                  aria-label="Send message"
                  className="rounded-xl bg-rose-500 p-2.5 text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
              {chatError && <p role="alert" className="mt-2 text-[10px] text-rose-300">{chatError}</p>}
              <p className="mt-1.5 text-right text-[9px] text-slate-600">{messageDraft.length}/500</p>
            </form>
          )}
        </aside>
      </div>
      {previewSecondsRemaining === 0 && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
          <LiveEventTicketPrompt
            event={session.event}
            onRequestAuth={onRequestAuth}
            onPurchased={reconnectAfterPurchase}
            onCancel={() => void closeRoom()}
          />
        </div>
      )}
    </div>
  );
}

export function LiveEventRoom(props: LiveEventRoomProps & { connectionKey: number }) {
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0A0D17]">
      {!connected && !connectionError && (
        <div className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-black/80 px-4 py-2 text-xs text-white">
          <Loader2 className="h-4 w-4 animate-spin text-rose-300" />
          Connecting to live video…
        </div>
      )}
      {connectionError && (
        <div role="alert" className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          {connectionError}
        </div>
      )}
      <LiveKitRoom
        key={props.connectionKey}
        token={props.session.token}
        serverUrl={props.session.serverUrl}
        connect
        video={props.session.isHost}
        audio={props.session.isHost}
        onConnected={() => {
          setConnected(true);
          setConnectionError(null);
        }}
        onDisconnected={() => {
          setConnected(false);
        }}
        onError={(error) => {
          setConnectionError(error.message || 'Could not connect to live video');
        }}
        style={{ height: '100%', minHeight: 0 }}
      >
        <RoomAudioRenderer />
        <LiveEventRoomInner {...props} />
      </LiveKitRoom>
    </div>
  );
}
