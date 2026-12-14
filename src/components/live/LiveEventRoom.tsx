'use client';

import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useParticipants,
  VideoTrack,
  useRoomContext,
  useTracks,
} from '@livekit/components-react';
import { isTrackReference } from '@livekit/components-core';
import { RoomEvent, Track, type Participant } from 'livekit-client';
import { ArrowLeft, CalendarHeart, Check, LayoutGrid, Loader2, Maximize2, MessageCircle, Mic, Plus, Send, Settings2, Share2, UsersRound, Video, X } from 'lucide-react';
import { useSocket } from '@/context/SocketContext';
import type { LiveEventSummary } from './LiveEventsScreen';
import { LiveEventHostControls } from './LiveEventHostControls';
import { LiveEventPaidRequestsPanel } from './LiveEventPaidRequestsPanel';
import { LiveEventSettingsDialog } from './LiveEventSettingsDialog';
import { LiveEventTicketPrompt } from './LiveEventTicketPrompt';
import type { LiveEventShareResult } from '@/utils/live-event-sharing';

const EMPTY_REQUEST_TIERS: NonNullable<LiveEventSummary['requestTiers']> = [];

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
  stageMode?: 'audio' | 'video';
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
  onBookDate: () => void;
  onOpenProfile: (userId: string) => void;
  onShareEvent: () => Promise<LiveEventShareResult>;
  onEventUpdated: (event: LiveEventSummary) => void;
  onStageAccepted: (stage: {
    token: string;
    serverUrl: string;
    mediaMode: 'audio' | 'video';
  }) => void;
}

interface PaidRequestPrompt {
  id: string;
  afterMessageId: string;
}

interface LiveEventStageInvitation {
  eventId: string;
  eventTitle: string;
  hostName: string;
}

interface LiveEventStageActionResult {
  success: boolean;
  error?: string;
  seats?: number;
  token?: string;
  serverUrl?: string;
  mediaMode?: 'audio' | 'video';
}

type LiveEventStageLayout = 'spotlight' | 'grid' | 'filmstrip';

interface LiveEventStageLayoutConfig {
  eventId: string;
  capacity: number;
  layout: LiveEventStageLayout;
  featuredParticipantId: string;
}

function randomPaidRequestPromptInterval() {
  return Math.floor(Math.random() * 16) + 5;
}

function LiveVideoStage({
  hostName,
  hostId,
  isHost,
  isStagePublisher,
  stageSeats,
  stageCapacity,
  layout,
  featuredParticipantId,
  onFeatureParticipant,
  showInviteSlots,
  onInviteGuest,
  onRemoveGuest,
  removingViewerIds,
  className = '',
}: {
  hostName: string;
  hostId: string;
  isHost: boolean;
  isStagePublisher: boolean;
  stageSeats: number;
  stageCapacity: number;
  layout: LiveEventStageLayout;
  featuredParticipantId: string;
  onFeatureParticipant: (participantId: string) => void;
  showInviteSlots: boolean;
  onInviteGuest: () => void;
  onRemoveGuest: (userId: string) => void;
  removingViewerIds: Set<string>;
  className?: string;
}) {
  const tracks = useTracks([Track.Source.Camera, Track.Source.Microphone]).filter(isTrackReference);
  const roomParticipants = useParticipants();
  const participants = [...new Map(
    tracks.map((track) => [track.participant.identity, track.participant])
  ).values()];
  const localParticipant = roomParticipants.find((participant) => participant.isLocal);
  if (
    isStagePublisher &&
    localParticipant &&
    !participants.some((participant) => participant.identity === localParticipant.identity)
  ) {
    participants.push(localParticipant);
  }

  const stageParticipants: {
    identity: string;
    name: string;
    participant?: Participant;
    isSpeaking: boolean;
  }[] = participants.slice(0, 6).map((participant) => ({
    identity: participant.identity,
    name: participant.name || hostName,
    participant,
    isSpeaking: participant.isSpeaking,
  }));
  if (!stageParticipants.some((participant) => participant.identity === hostId)) {
    stageParticipants.unshift({
      identity: `host-${hostId}`,
      name: hostName,
      participant: undefined,
      isSpeaking: false,
    });
  }
  if (
    isStagePublisher &&
    localParticipant &&
    !stageParticipants.some((participant) => participant.identity === localParticipant.identity)
  ) {
    stageParticipants.push({
      identity: localParticipant.identity,
      name: localParticipant.name || 'You',
      participant: localParticipant,
      isSpeaking: localParticipant.isSpeaking,
    });
  }

  const visibleParticipants = stageParticipants.slice(0, 6);
  const pendingInviteCount = isHost
    ? Math.max(0, stageSeats - visibleParticipants.length)
    : 0;
  const occupiedSeats = Math.min(6, Math.max(stageSeats, visibleParticipants.length + pendingInviteCount));
  const availableSeats = showInviteSlots ? Math.max(0, stageCapacity - occupiedSeats) : 0;
  const featuredParticipant = visibleParticipants.find(
    (participant) => participant.identity === featuredParticipantId
  ) || visibleParticipants.find((participant) => participant.identity === hostId)
    || visibleParticipants[0];
  const sideParticipants = visibleParticipants.filter(
    (participant) => participant.identity !== featuredParticipant.identity
  );
  const hasSideContent = sideParticipants.length + pendingInviteCount + availableSeats > 0;

  const renderParticipant = (participant: typeof visibleParticipants[number], featured: boolean) => {
    const track = tracks.find((candidate) =>
      candidate.participant.identity === participant.identity &&
      candidate.source === Track.Source.Camera
    );

    return (
      <div
        key={participant.identity}
        className="relative h-full min-h-0 w-full overflow-hidden rounded-xl border border-white/10 bg-slate-900"
      >
        {track && !track.publication.isMuted ? (
          <VideoTrack
            trackRef={track}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800 to-slate-950">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-lg font-bold text-white">
              {(participant.name || hostName).slice(0, 1).toUpperCase()}
            </span>
            <span className="max-w-[85%] truncate text-xs font-semibold text-slate-200">
              {participant.name || hostName}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
              {participant.participant ? (
                <>
                  <Mic className="h-3 w-3" />
                  Audio only
                </>
              ) : (
                'Waiting for video'
              )}
            </span>
          </div>
        )}
        {participant.isSpeaking && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 animate-pulse rounded-xl border-2 border-emerald-300 shadow-[inset_0_0_20px_rgba(52,211,153,0.2)]"
          />
        )}
        <span className="absolute bottom-2 left-2 z-20 max-w-[80%] truncate rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
          {participant.name || hostName}
        </span>
        <div className="absolute right-2 top-2 z-30 flex gap-1.5">
          {!featured && layout !== 'grid' && (
            <button
              type="button"
              onClick={() => onFeatureParticipant(participant.identity)}
              aria-label={`Show ${participant.name || 'participant'} in the large screen`}
              title="Show large"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white transition hover:bg-black"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          )}
          {isHost && participant.identity !== hostId && (
            <button
              type="button"
              onClick={() => onRemoveGuest(participant.identity)}
              disabled={removingViewerIds.has(participant.identity)}
              aria-label={`Remove ${participant.name || 'guest'} from the stage`}
              title="Remove from stage"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {removingViewerIds.has(participant.identity)
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <X className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>
    );
  };

  const sideTiles = (
    <>
      {sideParticipants.map((participant) => renderParticipant(participant, false))}
      {Array.from({ length: pendingInviteCount }, (_, index) => (
        <div
          key={`pending-invite-${index}`}
          className="flex min-h-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-amber-300/30 bg-amber-400/[0.04] text-center text-amber-100/80"
        >
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="px-2 text-[10px] font-semibold">Waiting for reply</span>
        </div>
      ))}
      {Array.from({ length: availableSeats }, (_, index) => (
        isHost ? (
          <button
            key={`available-seat-${index}`}
            type="button"
            onClick={onInviteGuest}
            aria-label="Invite a guest to the stage"
            className="flex min-h-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-white/[0.03] text-slate-300 transition hover:border-rose-300/60 hover:bg-rose-500/[0.08] hover:text-white"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/[0.05]">
              <Plus className="h-5 w-5" />
            </span>
            <span className="text-[10px] font-semibold">Invite guest</span>
          </button>
        ) : (
          <div
            key={`available-seat-${index}`}
            aria-label="Open stage seat"
            className="flex min-h-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 bg-white/[0.02] text-slate-500"
          >
            <UsersRound className="h-5 w-5" />
            <span className="text-[10px] font-medium">Open seat</span>
          </div>
        )
      ))}
    </>
  );

  return (
    <div className={`min-h-0 overflow-hidden bg-black ${className}`}>
      {layout === 'grid' && hasSideContent ? (
        <div className="grid h-full min-h-0 w-full grid-cols-2 auto-rows-fr content-center gap-1.5 overflow-y-auto overscroll-contain p-1.5 sm:grid-cols-3 sm:gap-2 sm:p-2">
          {visibleParticipants.map((participant) =>
            renderParticipant(participant, participant.identity === featuredParticipant.identity)
          )}
          {Array.from({ length: pendingInviteCount }, (_, index) => (
            <div key={`pending-grid-${index}`} className="flex min-h-0 aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-amber-300/30 bg-amber-400/[0.04] text-center text-amber-100/80">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="px-2 text-[10px] font-semibold">Waiting for reply</span>
            </div>
          ))}
          {Array.from({ length: availableSeats }, (_, index) => (
            isHost ? (
              <button key={`available-grid-${index}`} type="button" onClick={onInviteGuest} aria-label="Invite a guest to the stage" className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-white/[0.03] text-slate-300 transition hover:border-rose-300/60 hover:bg-rose-500/[0.08] hover:text-white">
                <Plus className="h-5 w-5" />
                <span className="text-[10px] font-semibold">Invite guest</span>
              </button>
            ) : (
              <div key={`available-grid-${index}`} aria-label="Open stage seat" className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 bg-white/[0.02] text-slate-500">
                <UsersRound className="h-5 w-5" />
                <span className="text-[10px] font-medium">Open seat</span>
              </div>
            )
          ))}
        </div>
      ) : hasSideContent ? (
        <div className={`grid h-full min-h-0 w-full gap-1.5 p-1.5 sm:gap-2 sm:p-2 ${layout === 'spotlight' ? 'grid-rows-[minmax(0,1fr)_minmax(0,1fr)] md:grid-cols-2 md:grid-rows-1' : 'grid-rows-[minmax(0,1fr)_minmax(5rem,0.28fr)] md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:grid-rows-1'}`}>
          {renderParticipant(featuredParticipant, true)}
          <div className={`grid min-h-0 gap-1.5 overflow-auto overscroll-contain sm:gap-2 ${layout === 'spotlight' ? 'grid-cols-2 auto-rows-fr content-center' : 'grid-flow-col auto-cols-[minmax(5.5rem,1fr)] md:grid-flow-row md:auto-cols-auto md:grid-cols-1 md:auto-rows-fr'}`}>
            {sideTiles}
          </div>
        </div>
      ) : (
        <div className="h-full min-h-0 p-1.5 sm:p-2">
          {renderParticipant(featuredParticipant, true)}
        </div>
      )}
      <div className="absolute left-2 top-2 rounded-full bg-black/70 px-2.5 py-1 text-[9px] font-black uppercase tracking-wider text-rose-300 sm:left-3 sm:top-3 sm:px-3 sm:py-1.5 sm:text-[10px]">
        Live · not recorded
      </div>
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
  onBookDate,
  onOpenProfile,
  onShareEvent,
  onEventUpdated,
  onStageAccepted,
}: LiveEventRoomProps) {
  const room = useRoomContext();
  const { socket } = useSocket();
  const participants = useParticipants();
  const requestTiers = session.event.requestTiers ?? EMPTY_REQUEST_TIERS;
  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [activeChatPanel, setActiveChatPanel] = useState<'chat' | 'requests'>('chat');
  const isShowingRequests = requestTiers.length > 0 && activeChatPanel === 'requests';
  const [messageDraft, setMessageDraft] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [shareResult, setShareResult] = useState<LiveEventShareResult | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [commentsVisible, setCommentsVisible] = useState(true);
  const [isInvitePanelOpen, setIsInvitePanelOpen] = useState(false);
  const [isStageLayoutPanelOpen, setIsStageLayoutPanelOpen] = useState(false);
  const [stageSeats, setStageSeats] = useState(1);
  const [stageCapacity, setStageCapacity] = useState(6);
  const [stageLayout, setStageLayout] = useState<LiveEventStageLayout>('spotlight');
  const [featuredParticipantId, setFeaturedParticipantId] = useState(session.event.host.id);
  const [stageLayoutError, setStageLayoutError] = useState<string | null>(null);
  const [invitedViewerIds, setInvitedViewerIds] = useState<Set<string>>(new Set());
  const [invitingViewerIds, setInvitingViewerIds] = useState<Set<string>>(new Set());
  const [removingViewerIds, setRemovingViewerIds] = useState<Set<string>>(new Set());
  const [stageInviteError, setStageInviteError] = useState<string | null>(null);
  const [stageInvitation, setStageInvitation] = useState<LiveEventStageInvitation | null>(null);
  const [isRespondingToStageInvite, setIsRespondingToStageInvite] = useState(false);
  const [paidRequestPrompts, setPaidRequestPrompts] = useState<PaidRequestPrompt[]>([]);
  const intentionallyLeaving = useRef(false);
  const stageLayoutUpdateSequenceRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const floatingMessagesEndRef = useRef<HTMLDivElement | null>(null);
  const shouldFollowMessagesRef = useRef(true);
  const latestMessageCreatedAtRef = useRef<string | null>(null);
  const knownMessageIdsRef = useRef(new Set<string>());
  const hasLoadedChatHistoryRef = useRef(false);
  const requestTiersRef = useRef(requestTiers);
  const commentsSincePaidPromptRef = useRef(0);
  const nextPaidPromptIntervalRef = useRef(randomPaidRequestPromptInterval());
  const [previewSecondsRemaining, setPreviewSecondsRemaining] = useState<number | null>(() => {
    if (!session.access.ticketRequired || session.access.ticketPurchased || !session.access.previewEndsAt) return null;
    return Math.max(0, Math.ceil((new Date(session.access.previewEndsAt).getTime() - Date.now()) / 1000));
  });
  const previewExpiredRef = useRef(previewSecondsRemaining === 0);

  useEffect(() => {
    requestTiersRef.current = requestTiers;
  }, [requestTiers]);

  useEffect(() => {
    if (
      session.stageMode ||
      !session.access.ticketRequired ||
      session.access.ticketPurchased ||
      !session.access.previewEndsAt
    ) return;
    const timer = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.ceil((new Date(session.access.previewEndsAt!).getTime() - Date.now()) / 1000)
      );
      if (remaining === 0) previewExpiredRef.current = true;
      setPreviewSecondsRemaining(remaining);
    }, 1000);
    return () => clearInterval(timer);
  }, [
    session.access.previewEndsAt,
    session.access.ticketPurchased,
    session.access.ticketRequired,
    session.stageMode,
  ]);

  const reconnectAfterPurchase = useCallback(
    () => onTicketPurchased(session.event.id),
    [onTicketPurchased, session.event.id]
  );

  useEffect(() => {
    if (!socket) return;

    const receiveInvitation = (invitation: LiveEventStageInvitation) => {
      if (invitation.eventId === session.event.id) setStageInvitation(invitation);
    };
    const receiveStageStatus = (status: {
      eventId: string;
      userId: string;
      status: 'joined' | 'declined' | 'left';
      seats: number;
    }) => {
      if (status.eventId !== session.event.id) return;
      setStageSeats(status.seats);
      if (status.status === 'joined') {
        setInvitedViewerIds((current) => new Set(current).add(status.userId));
      } else {
        setInvitedViewerIds((current) => {
          const next = new Set(current);
          next.delete(status.userId);
          return next;
        });
      }
    };
    const receiveStageLayout = (config: LiveEventStageLayoutConfig) => {
      if (config.eventId !== session.event.id) return;
      setStageCapacity(config.capacity);
      setStageLayout(config.layout);
      setFeaturedParticipantId(config.featuredParticipantId);
      setStageLayoutError(null);
    };

    socket.on('live-event:stage:invitation', receiveInvitation);
    socket.on('live-event:stage:status', receiveStageStatus);
    socket.on('live-event:stage:layout', receiveStageLayout);
    return () => {
      socket.off('live-event:stage:invitation', receiveInvitation);
      socket.off('live-event:stage:status', receiveStageStatus);
      socket.off('live-event:stage:layout', receiveStageLayout);
    };
  }, [session.event.id, socket]);

  const inviteViewerToStage = (userId: string) => {
    if (!socket?.connected) {
      setStageInviteError('Reconnecting to live chat. Please try again.');
      return;
    }

    setStageInviteError(null);
    setInvitingViewerIds((current) => new Set(current).add(userId));
    socket.timeout(8000).emit(
      'live-event:stage:invite',
      { eventId: session.event.id, userId },
      (timeoutError: Error | null, result: LiveEventStageActionResult) => {
        setInvitingViewerIds((current) => {
          const next = new Set(current);
          next.delete(userId);
          return next;
        });
        if (timeoutError) {
          setStageInviteError('The invite request timed out. Check your connection and try again.');
          return;
        }
        if (!result?.success) {
          setStageInviteError(result?.error || 'Could not invite this viewer');
          return;
        }
        setStageSeats(result.seats ?? stageSeats + 1);
        setInvitedViewerIds((current) => new Set(current).add(userId));
      }
    );
  };

  const openStageInvitePanel = () => {
    setStageInviteError(null);
    setIsInvitePanelOpen(true);
  };

  const updateStageLayout = (
    updates: Partial<Pick<LiveEventStageLayoutConfig, 'capacity' | 'layout' | 'featuredParticipantId'>>
  ) => {
    if (!session.isHost) return;
    if (!socket?.connected) {
      setStageLayoutError('Reconnecting to live chat. Please try again.');
      return;
    }

    const previous = {
      capacity: stageCapacity,
      layout: stageLayout,
      featuredParticipantId,
    };
    const next = { ...previous, ...updates };
    const requestSequence = ++stageLayoutUpdateSequenceRef.current;
    setStageCapacity(next.capacity);
    setStageLayout(next.layout);
    setFeaturedParticipantId(next.featuredParticipantId);
    setStageLayoutError(null);
    socket.timeout(8000).emit(
      'live-event:stage:layout:update',
      { eventId: session.event.id, ...next },
      (timeoutError: Error | null, result: LiveEventStageActionResult) => {
        if (!timeoutError && result?.success) return;
        setStageLayoutError(timeoutError
          ? 'Saving the stage layout timed out. Check your connection and try again.'
          : result?.error || 'Could not save the stage layout');
        if (requestSequence === stageLayoutUpdateSequenceRef.current) {
          setStageCapacity(previous.capacity);
          setStageLayout(previous.layout);
          setFeaturedParticipantId(previous.featuredParticipantId);
        }
      }
    );
  };

  const featureStageParticipant = (participantId: string) => {
    setFeaturedParticipantId(participantId);
    if (session.isHost) updateStageLayout({ featuredParticipantId: participantId });
  };

  const removeStageViewer = (userId: string) => {
    if (!session.isHost) return;
    if (!socket?.connected) {
      setRoomError('Reconnecting to live chat. Please try again.');
      return;
    }

    setRoomError(null);
    setRemovingViewerIds((current) => new Set(current).add(userId));
    socket.timeout(8000).emit(
      'live-event:stage:remove',
      { eventId: session.event.id, userId },
      (timeoutError: Error | null, result: LiveEventStageActionResult) => {
        setRemovingViewerIds((current) => {
          const next = new Set(current);
          next.delete(userId);
          return next;
        });
        if (timeoutError) {
          setRoomError('Removing the guest timed out. Check your connection and try again.');
          return;
        }
        if (!result?.success) {
          setRoomError(result?.error || 'Could not remove this guest from the stage');
          return;
        }
        setStageSeats(result.seats ?? Math.max(1, stageSeats - 1));
        setInvitedViewerIds((current) => {
          const next = new Set(current);
          next.delete(userId);
          return next;
        });
      }
    );
  };

  const respondToStageInvitation = (mediaMode?: 'audio' | 'video') => {
    if (!socket?.connected || !stageInvitation) {
      setStageInviteError('Reconnecting to live chat. Please try again.');
      return;
    }

    setIsRespondingToStageInvite(true);
    setStageInviteError(null);
    socket.emit(
      'live-event:stage:respond',
      {
        eventId: stageInvitation.eventId,
        accept: !!mediaMode,
        ...(mediaMode ? { mediaMode } : {}),
      },
      (result: LiveEventStageActionResult) => {
        if (!result.success) {
          setStageInviteError(result.error || 'Could not respond to the invitation');
          setIsRespondingToStageInvite(false);
          if (result.error?.includes('expired') || result.error?.includes('ended')) {
            setStageInvitation(null);
          }
          return;
        }

        setStageInvitation(null);
        setIsRespondingToStageInvite(false);
        if (mediaMode && result.token && result.serverUrl && result.mediaMode) {
          intentionallyLeaving.current = true;
          onStageAccepted({
            token: result.token,
            serverUrl: result.serverUrl,
            mediaMode: result.mediaMode,
          });
        }
      }
    );
  };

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

    if (session.stageMode) {
      socket?.emit('live-event:stage:leave', { eventId: session.event.id });
    }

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
  }, [onClose, onEnded, room, session.event.id, session.isHost, session.stageMode, socket]);

  const handleUnexpectedDisconnect = useCallback(() => {
    if (intentionallyLeaving.current) return;
    if (
      !session.isHost &&
      !session.stageMode &&
      session.access.ticketRequired &&
      !session.access.ticketPurchased &&
      previewExpiredRef.current
    ) return;
    intentionallyLeaving.current = true;
    onClose();
  }, [
    onClose,
    session.access.ticketPurchased,
    session.access.ticketRequired,
    session.isHost,
    session.stageMode,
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
    let active = true;
    let loading = false;
    let pollingTimer: ReturnType<typeof setInterval> | null = null;

    const appendMessages = (incoming: LiveChatMessage[], countForPaidPrompt = true) => {
      if (!active || !incoming.length) return;
      const newestCreatedAt = incoming[incoming.length - 1].createdAt;
      if (
        !latestMessageCreatedAtRef.current ||
        newestCreatedAt > latestMessageCreatedAtRef.current
      ) {
        latestMessageCreatedAtRef.current = newestCreatedAt;
      }
      const additions = incoming.filter((message) => !knownMessageIdsRef.current.has(message.id));
      if (!additions.length) return;
      additions.forEach((message) => knownMessageIdsRef.current.add(message.id));

      if (countForPaidPrompt && requestTiersRef.current.length) {
        const newPrompts: PaidRequestPrompt[] = [];
        for (const message of additions) {
          commentsSincePaidPromptRef.current += 1;
          if (commentsSincePaidPromptRef.current >= nextPaidPromptIntervalRef.current) {
            newPrompts.push({
              id: `paid-request-prompt-${message.id}`,
              afterMessageId: message.id,
            });
            commentsSincePaidPromptRef.current = 0;
            nextPaidPromptIntervalRef.current = randomPaidRequestPromptInterval();
          }
        }
        if (newPrompts.length) {
          setPaidRequestPrompts((current) => [...current, ...newPrompts]);
        }
      }

      setMessages((current) => [...current, ...additions].sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)
      ));
    };

    const loadChat = async (since?: string) => {
      if (loading) return;
      loading = true;
      try {
        const token = localStorage.getItem('auth_token');
        const cursor = since ? `?since=${encodeURIComponent(since)}` : '';
        const response = await fetch(`/api/v1/live-events/${session.event.id}/chat${cursor}`, {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error || 'Could not load live chat');
        }
        if (!Array.isArray(result.data)) throw new Error('Invalid live chat history response');
        if (active) {
          setChatError(null);
          appendMessages(result.data, hasLoadedChatHistoryRef.current);
          hasLoadedChatHistoryRef.current = true;
        }
      } catch (error) {
        if (active) setChatError(error instanceof Error ? error.message : 'Could not load live chat');
      } finally {
        loading = false;
      }
    };

    const joinChat = () => {
      if (!socket || !isAuthenticated) return;
      socket.emit('live-event:chat:join', { eventId: session.event.id }, (result: LiveChatActionResult) => {
        if (!result.success && active) {
          setChatError(result.error || 'Could not join live chat');
        }
      });
      void loadChat(latestMessageCreatedAtRef.current || undefined);
    };
    const receiveMessage = (message: LiveChatMessage) => {
      if (message.eventId !== session.event.id) return;
      appendMessages([message], hasLoadedChatHistoryRef.current);
    };

    if (isAuthenticated && socket) {
      socket.on('live-event:chat:message', receiveMessage);
      socket.on('connect', joinChat);
    }
    void loadChat().then(() => {
      if (active && isAuthenticated && socket?.connected) joinChat();
    });
    if (!isAuthenticated) {
      pollingTimer = setInterval(() => {
        void loadChat(latestMessageCreatedAtRef.current || undefined);
      }, 5_000);
    }

    return () => {
      active = false;
      if (pollingTimer) clearInterval(pollingTimer);
      if (socket) {
        socket.emit('live-event:chat:leave', { eventId: session.event.id });
        socket.off('live-event:chat:message', receiveMessage);
        socket.off('connect', joinChat);
      }
    };
  }, [isAuthenticated, session.event.id, socket]);

  useEffect(() => {
    if (!shouldFollowMessagesRef.current) return;
    if (messagesEndRef.current?.offsetParent) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    if (floatingMessagesEndRef.current?.offsetParent) {
      floatingMessagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages]);

  const overlayVisibilityClass = controlsVisible
    ? 'pointer-events-auto opacity-100'
    : 'pointer-events-none opacity-0';

  const handleShareEvent = async () => {
    setIsSharing(true);
    setRoomError(null);
    try {
      const result = await onShareEvent();
      setShareResult(result);
    } catch (shareError) {
      setRoomError(shareError instanceof Error ? shareError.message : 'Could not share this live event');
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <div
      className="relative flex h-full min-h-0 flex-col overflow-hidden"
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest('button,input,textarea,select,a,form,[role="dialog"],[data-live-comments],[data-live-stage-invites],[data-live-stage-layout]')) return;
        if (isSettingsOpen || stageInvitation) return;
        setControlsVisible((visible) => !visible);
      }}
    >
      <header className={`absolute inset-x-0 top-0 z-20 flex shrink-0 items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/55 to-transparent px-2.5 pb-5 pt-[max(0.75rem,env(safe-area-inset-top))] transition-opacity duration-200 sm:gap-3 sm:px-5 sm:pb-6 sm:pt-3 lg:relative lg:inset-auto lg:z-auto lg:border-b lg:border-white/10 lg:bg-transparent lg:px-5 lg:py-3 ${overlayVisibilityClass} lg:pointer-events-auto lg:opacity-100`}>
        <div className="flex min-w-0 items-center gap-3">
          <button onClick={() => void closeRoom()} aria-label="Leave live event" className="rounded-xl p-2 text-slate-300 hover:bg-white/10 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            {session.event.title && (
              <h2 className="truncate text-[13px] font-bold text-white sm:text-sm">{session.event.title}</h2>
            )}
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onOpenProfile(session.event.host.id);
              }}
              aria-label={`View ${session.event.host.displayName}'s profile`}
              className="flex min-w-0 items-center gap-1.5 text-left text-[11px] text-slate-300 transition hover:text-white"
            >
              {session.event.host.avatarUrl ? (
                <img
                  src={session.event.host.avatarUrl}
                  alt=""
                  className="h-6 w-6 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-bold text-white">
                  {session.event.host.displayName.charAt(0).toUpperCase()}
                </span>
              )}
              <span className="truncate">{session.event.host.displayName}</span>
            </button>
            {!session.isHost && previewSecondsRemaining !== null && previewSecondsRemaining > 0 && (
              <p className="mt-1 text-[10px] font-semibold text-amber-300">
                Free preview: {Math.ceil(previewSecondsRemaining / 60)} min remaining
              </p>
            )}
          </div>
        </div>
        {session.isHost ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsInvitePanelOpen((open) => !open);
                  setStageInviteError(null);
                }}
                aria-expanded={isInvitePanelOpen}
                aria-label={`Invite viewers to the stage, ${stageSeats} of ${stageCapacity} places used`}
                title="Invite viewers to the stage"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/35 px-2.5 py-2 text-[10px] font-bold text-slate-200 transition hover:bg-white/10 hover:text-white sm:px-3 sm:text-xs"
              >
                <UsersRound className="h-4 w-4" />
                <span>{stageSeats}/{stageCapacity}</span>
              </button>
              {isInvitePanelOpen && (
                <div
                  data-live-stage-invites
                  className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-[60] mx-auto max-h-[calc(100dvh-env(safe-area-inset-top)-5rem)] overflow-y-auto rounded-2xl border border-white/10 bg-[#0A0D17]/95 p-3 shadow-2xl backdrop-blur-xl lg:absolute lg:inset-x-auto lg:right-0 lg:top-full lg:z-30 lg:mt-2 lg:max-h-[min(32rem,calc(100dvh-6rem))] lg:w-80 lg:mx-0"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-white">Invite a viewer</p>
                      <p className="mt-0.5 text-[10px] text-slate-400">Up to 6 people on stage, including you.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsInvitePanelOpen(false)}
                      aria-label="Close stage invitations"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="max-h-[min(40dvh,22rem)] space-y-1 overflow-y-auto">
                    {participants
                      .filter((participant) =>
                        !participant.isLocal &&
                        !participant.identity.startsWith('guest-') &&
                        !invitedViewerIds.has(participant.identity)
                      )
                      .map((participant) => (
                        <div key={participant.identity} className="flex items-center justify-between gap-2 rounded-xl px-2 py-2 hover:bg-white/[0.05]">
                          <span className="min-w-0 truncate text-xs font-medium text-slate-200">
                            {participant.name || 'Viewer'}
                          </span>
                          <button
                            type="button"
                            onClick={() => inviteViewerToStage(participant.identity)}
                            disabled={stageSeats >= stageCapacity || invitingViewerIds.has(participant.identity)}
                            className="shrink-0 rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-[10px] font-bold text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {invitingViewerIds.has(participant.identity) ? 'Sending…' : 'Invite'}
                          </button>
                        </div>
                      ))}
                    {participants.filter((participant) =>
                      !participant.isLocal &&
                      !participant.identity.startsWith('guest-') &&
                      !invitedViewerIds.has(participant.identity)
                    ).length === 0 && (
                      <p className="px-2 py-3 text-center text-[11px] text-slate-400">
                        Signed-in viewers will appear here when they join.
                      </p>
                    )}
                  </div>
                  {stageSeats >= stageCapacity && (
                    <p className="mt-2 text-[10px] font-semibold text-amber-200">The stage is full at {stageCapacity} people.</p>
                  )}
                  {stageInviteError && (
                    <p role="alert" className="mt-2 text-[10px] text-rose-300">{stageInviteError}</p>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleShareEvent()}
              disabled={isSharing}
              aria-label={shareResult === 'copied' ? 'Live link copied' : 'Share live event'}
              title={shareResult === 'copied' ? 'Live link copied' : 'Share live event'}
              className="rounded-xl border border-white/15 bg-black/35 p-2 text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
            >
              {shareResult === 'copied' ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsInvitePanelOpen(false);
                  setIsStageLayoutPanelOpen((open) => !open);
                  setStageLayoutError(null);
                }}
                aria-expanded={isStageLayoutPanelOpen}
                aria-label="Configure stage layout"
                title="Configure stage layout"
                className="rounded-xl border border-white/15 bg-black/35 p-2 text-slate-200 transition hover:bg-white/10 hover:text-white"
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              {isStageLayoutPanelOpen && (
                <div
                  data-live-stage-layout
                  className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.25rem)] z-[60] mx-auto max-h-[calc(100dvh-env(safe-area-inset-top)-5rem)] overflow-y-auto rounded-2xl border border-white/10 bg-[#0A0D17]/95 p-4 shadow-2xl backdrop-blur-xl lg:absolute lg:inset-x-auto lg:right-0 lg:top-full lg:z-30 lg:mt-2 lg:w-80 lg:mx-0"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-white">Stage layout</p>
                      <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                        Changes apply to everyone watching.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsStageLayoutPanelOpen(false)}
                      aria-label="Close stage layout settings"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <fieldset className="mt-4">
                    <legend className="text-xs font-semibold text-slate-200">People on stage</legend>
                    <div className="mt-2 grid grid-cols-5 gap-1.5">
                      {[2, 3, 4, 5, 6].map((capacity) => (
                        <button
                          key={capacity}
                          type="button"
                          onClick={() => updateStageLayout({ capacity })}
                          disabled={capacity < stageSeats}
                          aria-pressed={stageCapacity === capacity}
                          className={`rounded-lg border px-2 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${stageCapacity === capacity ? 'border-rose-400 bg-rose-500/20 text-white' : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'}`}
                        >
                          {capacity}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[10px] text-slate-500">Includes you. Current stage: {stageSeats}/{stageCapacity}.</p>
                  </fieldset>

                  <fieldset className="mt-4">
                    <legend className="text-xs font-semibold text-slate-200">Split style</legend>
                    <div className="mt-2 grid gap-2">
                      {([
                        ['spotlight', 'Spotlight', 'One large tile with the others beside it.'],
                        ['grid', 'Equal grid', 'Give each person the same size tile.'],
                        ['filmstrip', 'Filmstrip', 'Large featured tile with a scrollable strip.'],
                      ] as const).map(([layout, label, description]) => (
                        <button
                          key={layout}
                          type="button"
                          onClick={() => updateStageLayout({ layout })}
                          aria-pressed={stageLayout === layout}
                          className={`rounded-xl border px-3 py-2 text-left transition ${stageLayout === layout ? 'border-rose-400/70 bg-rose-500/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'}`}
                        >
                          <span className="block text-xs font-semibold text-white">{label}</span>
                          <span className="mt-0.5 block text-[10px] text-slate-400">{description}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  {stageLayoutError && (
                    <p role="alert" className="mt-3 text-xs text-rose-300">{stageLayoutError}</p>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              aria-label="Edit live event settings"
              title="Edit live event settings"
              className="rounded-xl border border-white/15 bg-black/35 p-2 text-slate-200 transition hover:bg-white/10 hover:text-white"
            >
              <Settings2 className="h-4 w-4" />
            </button>
            <button
              onClick={() => void closeRoom()}
              disabled={isEnding}
              className="rounded-xl bg-rose-500 px-3 py-2 text-[11px] font-bold text-white transition hover:bg-rose-400 disabled:opacity-60 sm:px-4"
            >
              {isEnding ? 'Ending…' : <><span className="sm:hidden">End</span><span className="hidden sm:inline">End event</span></>}
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleShareEvent()}
              disabled={isSharing}
              aria-label={shareResult === 'copied' ? 'Live link copied' : 'Share live event'}
              title={shareResult === 'copied' ? 'Live link copied' : 'Share live event'}
              className="rounded-xl border border-white/15 bg-black/35 p-2 text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
            >
              {shareResult === 'copied' ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onBookDate}
              title={`Book a date with ${session.event.host.displayName}`}
              aria-label={`Book a date with ${session.event.host.displayName}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/30 bg-black/35 px-2.5 py-2 text-[10px] font-bold text-rose-200 transition hover:bg-rose-500/15 sm:px-3 sm:text-xs"
            >
              <CalendarHeart className="h-4 w-4" />
              <span>Book date</span>
            </button>
            <span className="rounded-full bg-rose-500/15 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-rose-300">
              Live
            </span>
          </div>
        )}
      </header>

      <div className="relative grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-3 lg:p-4">
        <section className="absolute inset-0 min-h-0 overflow-hidden bg-black lg:relative lg:flex lg:flex-col lg:gap-3 lg:overflow-visible lg:bg-transparent">
          <LiveVideoStage
            hostName={session.event.host.displayName}
            hostId={session.event.host.id}
            isHost={session.isHost}
            isStagePublisher={session.isHost || !!session.stageMode}
            stageSeats={stageSeats}
            stageCapacity={stageCapacity}
            layout={stageLayout}
            featuredParticipantId={featuredParticipantId}
            onFeatureParticipant={featureStageParticipant}
            showInviteSlots={isInvitePanelOpen}
            onInviteGuest={openStageInvitePanel}
            onRemoveGuest={removeStageViewer}
            removingViewerIds={removingViewerIds}
            className="absolute inset-0 rounded-none lg:relative lg:aspect-auto lg:min-h-[360px] lg:flex-1 lg:rounded-2xl"
          />
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-[1] h-36 bg-gradient-to-b from-black/60 to-transparent lg:hidden" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-[55%] bg-gradient-to-t from-black/90 via-black/45 to-transparent lg:hidden" />
          {(session.isHost || session.stageMode) && (
            <LiveEventHostControls floating controlsVisible={controlsVisible} />
          )}
          <button
            type="button"
            onClick={() => setCommentsVisible((visible) => !visible)}
            aria-label={commentsVisible ? 'Hide comments' : 'Show comments'}
            aria-pressed={commentsVisible}
            title={commentsVisible ? 'Hide comments' : 'Show comments'}
            className="absolute left-3 top-[calc(env(safe-area-inset-top)+6rem)] z-20 flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white shadow-lg backdrop-blur-md transition hover:bg-black/75 lg:hidden"
          >
            <MessageCircle className="h-4 w-4" />
          </button>
          {roomError && (
            <p role="alert" className="absolute left-3 right-[4.5rem] top-20 z-20 rounded-xl border border-rose-400/20 bg-black/75 p-3 text-xs text-rose-200 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0 lg:text-rose-300">
              {roomError}
            </p>
          )}

          <div className={`absolute inset-x-0 bottom-0 z-10 flex flex-col gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] transition-opacity duration-200 lg:hidden ${overlayVisibilityClass}`}>
            {requestTiers.length > 0 && (
              <div className="flex w-fit items-center gap-1 rounded-full border border-white/10 bg-black/45 p-1 backdrop-blur-md">
                <button
                  type="button"
                  aria-pressed={!isShowingRequests}
                  onClick={() => setActiveChatPanel('chat')}
                  className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${!isShowingRequests ? 'bg-white/15 text-white' : 'text-slate-300'}`}
                >
                  Chat
                </button>
                <button
                  type="button"
                  aria-pressed={isShowingRequests}
                  onClick={() => setActiveChatPanel('requests')}
                  className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${isShowingRequests ? 'bg-white/15 text-white' : 'text-slate-300'}`}
                >
                  Requests
                </button>
              </div>
            )}

            {!isShowingRequests ? (
              <>
                <div
                  role="log"
                  aria-label="Live chat messages"
                  aria-live="polite"
                  aria-relevant="additions"
                  data-live-comments
                  onScroll={(event) => {
                    const element = event.currentTarget;
                    shouldFollowMessagesRef.current =
                      element.scrollHeight - element.scrollTop - element.clientHeight <= 48;
                  }}
                  className={`max-h-[34dvh] flex-col justify-end gap-1.5 overflow-y-auto overscroll-contain pr-12 ${commentsVisible ? 'flex' : 'hidden'}`}
                >
                  {messages.length === 0 ? (
                    <p className="w-fit text-[11px] text-slate-200 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                      No comments yet.
                    </p>
                  ) : (
                    messages.flatMap((message) => [
                      <p key={message.id} className="w-fit max-w-full break-words text-[12px] leading-snug text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                        <span className="font-bold text-rose-200">{message.user.displayName}</span>
                        <span className="text-white/90"> {message.content}</span>
                      </p>,
                      ...paidRequestPrompts
                        .filter((prompt) => prompt.afterMessageId === message.id)
                        .map((prompt) => (
                          <div key={prompt.id} role="status" className="w-fit max-w-full rounded-xl border border-rose-300/20 bg-black/55 px-3 py-2 text-[10px] text-white shadow-lg backdrop-blur-md">
                            <span className="font-bold text-rose-200">Paid requests</span>
                            <span className="text-white/85"> · Want to make a request?</span>
                            <button
                              type="button"
                              onClick={() => setActiveChatPanel('requests')}
                              className="ml-2 font-bold text-rose-200 underline underline-offset-2"
                            >
                              View prices
                            </button>
                          </div>
                        )),
                    ])
                  )}
                  <div ref={floatingMessagesEndRef} />
                </div>

                {!isAuthenticated ? (
                  <button
                    onClick={onRequestAuth}
                    className="w-full rounded-full border border-white/15 bg-black/55 px-4 py-3 text-left text-xs font-semibold text-slate-200 backdrop-blur-md"
                  >
                    Sign in to comment
                  </button>
                ) : (
                  <form onSubmit={sendMessage} className="flex items-center gap-2 rounded-full border border-white/15 bg-black/55 p-1.5 pl-4 shadow-lg backdrop-blur-md">
                    <input
                      value={messageDraft}
                      onChange={(event) => setMessageDraft(event.target.value)}
                      maxLength={500}
                      placeholder={socket?.connected ? 'Add a comment…' : 'Connecting to chat…'}
                      disabled={!socket?.connected}
                      aria-label="Write a live chat message"
                      className="min-w-0 flex-1 bg-transparent py-2 text-xs text-white outline-none placeholder:text-white/65 disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      disabled={!messageDraft.trim() || !socket?.connected}
                      aria-label="Send message"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </form>
                )}
                {chatError && <p role="alert" className="rounded-lg bg-black/65 px-3 py-1.5 text-[10px] text-rose-200">{chatError}</p>}
              </>
            ) : (
              <div className="flex h-[52dvh] min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0A0D17]/90 shadow-xl backdrop-blur-xl">
                <LiveEventPaidRequestsPanel
                  eventId={session.event.id}
                  tiers={requestTiers}
                  isHost={session.isHost}
                  isAuthenticated={isAuthenticated}
                  onRequestAuth={onRequestAuth}
                />
              </div>
            )}
          </div>
        </section>

        <aside className="hidden min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025] lg:flex">
          <div className="flex border-b border-white/[0.08]">
            <button
              type="button"
              aria-pressed={!isShowingRequests}
              onClick={() => setActiveChatPanel('chat')}
              className={`flex flex-1 items-center justify-center gap-2 px-3 py-2.5 text-xs font-bold sm:py-3 ${
                !isShowingRequests ? 'text-white' : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <MessageCircle className="h-4 w-4 text-rose-300" />
              Chat
            </button>
            {requestTiers.length > 0 && (
              <button
                type="button"
                aria-pressed={isShowingRequests}
                onClick={() => setActiveChatPanel('requests')}
                className={`flex flex-1 items-center justify-center gap-2 px-3 py-2.5 text-xs font-bold sm:py-3 ${
                  isShowingRequests ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Paid requests
              </button>
            )}
          </div>

          {!isShowingRequests ? (
            <>
              <div
                onScroll={(event) => {
                  const element = event.currentTarget;
                  shouldFollowMessagesRef.current =
                    element.scrollHeight - element.scrollTop - element.clientHeight <= 48;
                }}
                className="flex-1 space-y-2.5 overflow-y-auto p-2.5 sm:space-y-3 sm:p-3"
              >
                {messages.length === 0 ? (
                  <p className="py-5 text-center text-xs text-slate-500">
                    No comments yet.
                  </p>
                ) : (
                  messages.flatMap((message) => [
                    <div key={message.id} className="flex items-start gap-2">
                      {message.user.avatarUrl ? (
                        <img src={message.user.avatarUrl} alt="" className="h-6 w-6 rounded-full object-cover sm:h-7 sm:w-7" />
                      ) : (
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-bold text-slate-300 sm:h-7 sm:w-7">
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
                    </div>,
                    ...paidRequestPrompts
                      .filter((prompt) => prompt.afterMessageId === message.id)
                      .map((prompt) => (
                        <div key={prompt.id} role="status" className="ml-8 rounded-xl border border-rose-300/15 bg-rose-500/[0.06] p-2.5">
                          <p className="text-[10px] font-bold text-rose-200">Paid requests</p>
                          <p className="mt-1 text-[10px] text-slate-300">Want to make a request?</p>
                          <button
                            type="button"
                            onClick={() => setActiveChatPanel('requests')}
                            className="mt-1 text-[10px] font-bold text-rose-200 underline underline-offset-2"
                          >
                            View prices
                          </button>
                        </div>
                      )),
                  ])
                )}
                <div ref={messagesEndRef} />
              </div>

              {!isAuthenticated ? (
                <div className="border-t border-white/[0.08] p-2.5 sm:p-3">
                  <button onClick={onRequestAuth} className="w-full rounded-xl border border-white/10 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-white/[0.06] hover:text-white">
                    Sign in to comment
                  </button>
                </div>
              ) : (
                <form onSubmit={sendMessage} className="border-t border-white/[0.08] p-2.5 sm:p-3">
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
            </>
          ) : (
            <LiveEventPaidRequestsPanel
              eventId={session.event.id}
              tiers={requestTiers}
              isHost={session.isHost}
              isAuthenticated={isAuthenticated}
              onRequestAuth={onRequestAuth}
            />
          )}
        </aside>
      </div>
      {previewSecondsRemaining === 0 && !session.stageMode && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
          <LiveEventTicketPrompt
            event={session.event}
            onRequestAuth={onRequestAuth}
            onPurchased={reconnectAfterPurchase}
            onCancel={() => void closeRoom()}
          />
        </div>
      )}
      {stageInvitation && (
        <div className="absolute inset-0 z-40 flex items-center justify-center overflow-y-auto bg-black/75 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm sm:p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="live-stage-invite-title"
            className="my-auto max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/10 bg-[#0A0D17] p-4 shadow-2xl sm:p-5"
          >
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/15 text-rose-200">
              <UsersRound className="h-5 w-5" />
            </div>
            <h3 id="live-stage-invite-title" className="text-base font-bold text-white">
              Join {stageInvitation.hostName} on stage?
            </h3>
            {stageInvitation.eventTitle && (
              <p className="mt-1 truncate text-xs text-slate-400">{stageInvitation.eventTitle}</p>
            )}
            <p className="mt-3 text-xs leading-relaxed text-slate-300">
              Choose how you want to join. You can mute or turn off your camera after joining.
            </p>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => respondToStageInvitation('audio')}
                disabled={isRespondingToStageInvite}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-3 text-xs font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-50"
              >
                <Mic className="h-4 w-4" />
                Audio only
              </button>
              <button
                type="button"
                onClick={() => respondToStageInvitation('video')}
                disabled={isRespondingToStageInvite}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500 px-3 py-3 text-xs font-bold text-white hover:bg-rose-400 disabled:opacity-50"
              >
                <Video className="h-4 w-4" />
                Join with video
              </button>
            </div>
            {stageInviteError && (
              <p role="alert" className="mt-3 text-xs text-rose-300">{stageInviteError}</p>
            )}
            <button
              type="button"
              onClick={() => respondToStageInvitation()}
              disabled={isRespondingToStageInvite}
              className="mt-3 w-full rounded-xl px-3 py-2 text-xs font-semibold text-slate-400 hover:bg-white/[0.05] hover:text-white disabled:opacity-50"
            >
              Not now
            </button>
          </section>
        </div>
      )}
      {isSettingsOpen && session.isHost && (
        <LiveEventSettingsDialog
          event={session.event}
          onClose={() => setIsSettingsOpen(false)}
          onSaved={onEventUpdated}
        />
      )}
    </div>
  );
}

export function LiveEventRoom(props: LiveEventRoomProps & { connectionKey: number }) {
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean | null>(null);

  useEffect(() => {
    if (!connected || !props.session.isHost) return;

    let active = true;
    const sendHeartbeat = async () => {
      try {
        const token = localStorage.getItem('auth_token');
        const response = await fetch(`/api/v1/live-events/${props.session.event.id}/heartbeat`, {
          method: 'POST',
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const result = await response.json();
        if (active && (!response.ok || !result.success)) {
          console.error('[Live Event Host Heartbeat Error]:', result.error || 'Could not update host presence');
        }
      } catch (error) {
        if (active) console.error('[Live Event Host Heartbeat Error]:', error);
      }
    };

    void sendHeartbeat();
    const timer = window.setInterval(() => void sendHeartbeat(), 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [connected, props.session.event.id, props.session.isHost]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 1023px)');
    const updateViewport = () => setIsMobileViewport(mediaQuery.matches);
    updateViewport();
    mediaQuery.addEventListener('change', updateViewport);
    return () => mediaQuery.removeEventListener('change', updateViewport);
  }, []);

  if (isMobileViewport === null) return null;

  const room = (
    <div className={`${isMobileViewport ? 'fixed inset-0 z-40' : 'relative h-full'} flex min-h-0 flex-col overflow-hidden bg-[#0A0D17] ${isMobileViewport ? '' : 'rounded-2xl border border-white/10'}`}>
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
        video={props.session.isHost || props.session.stageMode === 'video'}
        audio={props.session.isHost || !!props.session.stageMode}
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

  return isMobileViewport ? createPortal(room, document.body) : room;
}
