'use client';

import React, { FormEvent, useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Send, Smartphone, Wallet, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

interface LiveEventRequestTier {
  id: string;
  label: string;
  priceKes: number;
}

interface LiveEventPaidRequest {
  id: string;
  content: string;
  amountKes: number;
  status: 'PENDING_PAYMENT' | 'PENDING' | 'COMPLETED' | 'REFUNDED' | 'FAILED';
  createdAt: string;
  tierLabel: string;
  viewer: {
    id: string;
    displayName: string;
    avatarUrl: string | null;
  };
}

interface LiveEventPaidRequestsPanelProps {
  eventId: string;
  tiers: LiveEventRequestTier[];
  isHost: boolean;
  isAuthenticated: boolean;
  onRequestAuth: () => void;
}

export function LiveEventPaidRequestsPanel({
  eventId,
  tiers,
  isHost,
  isAuthenticated,
  onRequestAuth,
}: LiveEventPaidRequestsPanelProps) {
  const { user } = useAuth();
  const [requests, setRequests] = useState<LiveEventPaidRequest[]>([]);
  const [tierId, setTierId] = useState(tiers[0]?.id || '');
  const [content, setContent] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'wallet' | 'stk'>('wallet');
  const [phone, setPhone] = useState(user?.phone || '');
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(isAuthenticated && tiers.length > 0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const selectedTierId = tiers.some((tier) => tier.id === tierId)
    ? tierId
    : tiers[0]?.id || '';

  const loadRequests = useCallback(async () => {
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${eventId}/paid-requests`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not load paid requests');
      }

      const rows = result.data as LiveEventPaidRequest[];
      setRequests(rows);
      if (pendingRequestId) {
        const pending = rows.find((request) => request.id === pendingRequestId);
        if (pending?.status === 'PENDING') {
          setPendingRequestId(null);
          setMessage('M-PESA payment confirmed. Your request is in the queue.');
        } else if (pending?.status === 'FAILED') {
          setPendingRequestId(null);
          setMessage('M-PESA payment did not complete. You can try again.');
        }
      }
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load paid requests');
    } finally {
      setIsLoading(false);
    }
  }, [eventId, pendingRequestId]);

  useEffect(() => {
    if (!isAuthenticated || tiers.length === 0) return;
    const initialLoad = setTimeout(() => void loadRequests(), 0);
    const timer = setInterval(() => void loadRequests(), 5_000);
    return () => {
      clearTimeout(initialLoad);
      clearInterval(timer);
    };
  }, [isAuthenticated, loadRequests, tiers.length]);

  const submitRequest = async (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (!isAuthenticated) {
      onRequestAuth();
      return;
    }
    if (!selectedTierId || content.trim().length < 3) return;

    setIsSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${eventId}/paid-requests`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          tierId: selectedTierId,
          content: content.trim(),
          paymentMethod,
          ...(paymentMethod === 'stk' ? { phone } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not send paid request');
      }

      setContent('');
      if (result.data.paymentMethod === 'stk') {
        setPendingRequestId(result.data.requestId);
        setMessage(result.data.customerMessage || 'Approve the STK prompt. Your request will be queued after payment confirmation.');
      } else {
        setMessage('Paid request sent. The creator can now see it in the priority queue.');
        await loadRequests();
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not send paid request');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resolveRequest = async (request: LiveEventPaidRequest, status: 'COMPLETED' | 'DECLINED') => {
    setResolvingId(request.id);
    setError(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${eventId}/paid-requests/${request.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ status }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not update paid request');
      }
      await loadRequests();
      setMessage(status === 'COMPLETED' ? 'Request marked done.' : 'Request declined and refunded to the viewer’s wallet.');
    } catch (resolveError) {
      setError(resolveError instanceof Error ? resolveError.message : 'Could not update paid request');
    } finally {
      setResolvingId(null);
    }
  };

  const statusLabel = (status: LiveEventPaidRequest['status']) => {
    if (status === 'PENDING') return 'Waiting for creator';
    if (status === 'COMPLETED') return 'Done';
    if (status === 'REFUNDED') return 'Refunded';
    if (status === 'FAILED') return 'Payment failed';
    return 'Waiting for payment';
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!isHost && tiers.length > 0 && (
        <form onSubmit={(event) => void submitRequest(event)} className="space-y-2 border-b border-white/[0.08] p-3">
          {!isAuthenticated ? (
            <button
              type="button"
              onClick={onRequestAuth}
              className="w-full rounded-xl border border-white/10 py-2.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.06]"
            >
              Sign in to send a paid request
            </button>
          ) : (
            <>
              <select
                value={selectedTierId}
                onChange={(event) => setTierId(event.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-xs text-white outline-none focus:border-rose-400/60"
              >
                {tiers.map((tier) => (
                  <option key={tier.id} value={tier.id}>
                    {tier.label} · KES {tier.priceKes.toLocaleString()}
                  </option>
                ))}
              </select>
              <textarea
                required
                minLength={3}
                maxLength={300}
                value={content}
                onChange={(event) => setContent(event.target.value)}
                placeholder="What would you like the creator to do?"
                rows={2}
                className="w-full resize-none rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-xs text-white outline-none focus:border-rose-400/60"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-pressed={paymentMethod === 'wallet'}
                  onClick={() => setPaymentMethod('wallet')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-semibold ${
                    paymentMethod === 'wallet' ? 'border-rose-400/50 text-white' : 'border-white/10 text-slate-400'
                  }`}
                >
                  <Wallet className="h-3.5 w-3.5" />
                  Wallet
                </button>
                <button
                  type="button"
                  aria-pressed={paymentMethod === 'stk'}
                  onClick={() => setPaymentMethod('stk')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-semibold ${
                    paymentMethod === 'stk' ? 'border-rose-400/50 text-white' : 'border-white/10 text-slate-400'
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  M-PESA
                </button>
              </div>
              {paymentMethod === 'stk' && (
                <input
                  type="tel"
                  required
                  minLength={9}
                  maxLength={16}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="M-PESA phone number"
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-xs text-white outline-none focus:border-rose-400/60"
                />
              )}
              <button
                type="submit"
                disabled={isSubmitting || !!pendingRequestId || !content.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-500 px-3 py-2.5 text-xs font-bold text-white hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting || pendingRequestId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send request
              </button>
            </>
          )}
        </form>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Priority queue</h4>
          {!isHost && <span className="text-[9px] text-slate-600">Highest paid first</span>}
        </div>
        {message && <p className="text-[10px] text-emerald-300">{message}</p>}
        {isLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-4 w-4 animate-spin text-slate-500" /></div>
        ) : requests.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            {tiers.length ? 'No paid requests yet.' : 'The creator has not set up paid request priorities.'}
          </p>
        ) : (
          requests.map((request) => (
            <article key={request.id} className="rounded-xl border border-white/[0.08] bg-black/20 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold text-rose-200">{request.tierLabel}</p>
                  <p className="mt-1 break-words text-xs leading-relaxed text-white">{request.content}</p>
                </div>
                <span className="shrink-0 rounded-lg bg-rose-500/10 px-2 py-1 text-[10px] font-bold text-rose-200">
                  KES {request.amountKes.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="truncate text-[10px] text-slate-500">{request.viewer.displayName}</span>
                <span className={`shrink-0 text-[9px] ${
                  request.status === 'PENDING' ? 'text-amber-300' :
                    request.status === 'COMPLETED' ? 'text-emerald-300' : 'text-slate-500'
                }`}>
                  {statusLabel(request.status)}
                </span>
              </div>
              {isHost && request.status === 'PENDING' && (
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={resolvingId === request.id}
                    onClick={() => void resolveRequest(request, 'COMPLETED')}
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500/15 py-1.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    {resolvingId === request.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                    Done
                  </button>
                  <button
                    type="button"
                    disabled={resolvingId === request.id}
                    onClick={() => void resolveRequest(request, 'DECLINED')}
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-white/[0.04] py-1.5 text-[10px] font-semibold text-slate-300 hover:bg-white/[0.08] disabled:opacity-50"
                  >
                    <X className="h-3 w-3" />
                    Decline & refund
                  </button>
                </div>
              )}
            </article>
          ))
        )}
        {error && <p role="alert" className="text-[10px] text-rose-300">{error}</p>}
      </div>
    </div>
  );
}
