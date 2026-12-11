'use client';

import React, { FormEvent, useCallback, useEffect, useState } from 'react';
import { Loader2, Smartphone } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import type { LiveEventSummary } from './LiveEventsScreen';

interface LiveEventTicketPromptProps {
  event: LiveEventSummary;
  onRequestAuth: () => void;
  onPurchased: () => Promise<void>;
  onCancel: () => void;
  cancelLabel?: string;
}

interface TicketPaymentStatus {
  status: string;
  ticketPurchased: boolean;
  message?: string;
}

export function LiveEventTicketPrompt({
  event,
  onRequestAuth,
  onPurchased,
  onCancel,
  cancelLabel = 'Leave event',
}: LiveEventTicketPromptProps) {
  const { user, isAuthenticated } = useAuth();
  const [phone, setPhone] = useState(user?.phone || '');
  const [checkoutRequestId, setCheckoutRequestId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [paymentPending, setPaymentPending] = useState(false);
  const [ticketPurchased, setTicketPurchased] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const rejoinEvent = useCallback(async () => {
    try {
      await onPurchased();
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : 'Ticket paid, but could not reconnect');
    }
  }, [onPurchased]);

  useEffect(() => {
    if (!checkoutRequestId) return;
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const checkPayment = async () => {
      attempts += 1;
      try {
        const token = localStorage.getItem('auth_token');
        const response = await fetch(
          `/api/v1/live-events/${event.id}/ticket-status?checkoutRequestId=${encodeURIComponent(checkoutRequestId)}`,
          {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            cache: 'no-store',
          }
        );
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error || 'Could not check M-PESA payment status');
        }

        const status = result.data as TicketPaymentStatus;
        if (!active) return;
        if (status.ticketPurchased) {
          setPaymentPending(false);
          setTicketPurchased(true);
          setStatusMessage('Payment confirmed. Your ticket is active for this event.');
          await rejoinEvent();
          return;
        }
        if (status.status === 'FAILED' || status.status === 'CANCELLED') {
          setCheckoutRequestId(null);
          setPaymentPending(false);
          setError(status.message || 'M-PESA payment did not complete. You can try again.');
          return;
        }
        if (attempts >= 60) {
          setCheckoutRequestId(null);
          setPaymentPending(false);
          setError(
            status.status === 'COMPLETED'
              ? 'Payment was received, but ticket activation is delayed. Do not pay again; try rejoining or contact support.'
              : 'M-PESA confirmation timed out. If you approved the prompt, try rejoining shortly.'
          );
          return;
        }
        setStatusMessage(status.message || 'Approve the M-PESA prompt on your phone. Checking payment…');
        timer = setTimeout(() => void checkPayment(), 5_000);
      } catch (pollError) {
        if (!active) return;
        if (attempts >= 60) {
          setCheckoutRequestId(null);
          setPaymentPending(false);
          setError(pollError instanceof Error ? pollError.message : 'Could not confirm M-PESA payment');
          return;
        }
        timer = setTimeout(() => void checkPayment(), 5_000);
      }
    };

    void checkPayment();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [checkoutRequestId, event.id, rejoinEvent]);

  const startPayment = async (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (!isAuthenticated) {
      onRequestAuth();
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${event.id}/ticket-mpesa`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ phone }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not start M-PESA payment');
      }

      if (result.data.alreadyPurchased) {
        setTicketPurchased(true);
        await rejoinEvent();
        return;
      }
      if (!result.data.isLive || !result.data.checkoutRequestId) {
        throw new Error('M-PESA is unavailable right now. Please try again later.');
      }

      setStatusMessage(result.data.customerMessage || 'Approve the M-PESA prompt on your phone.');
      setPaymentPending(true);
      setCheckoutRequestId(result.data.checkoutRequestId);
    } catch (paymentError) {
      setError(paymentError instanceof Error ? paymentError.message : 'Could not start M-PESA payment');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#111622] p-5 text-left shadow-2xl">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-rose-500/15 p-2.5 text-rose-300">
          <Smartphone className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-white">Continue watching</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Pay KES {event.ticketPriceKes.toLocaleString()} once to watch the rest of this event and rejoin later.
          </p>
        </div>
      </div>

      {!isAuthenticated ? (
        <button
          onClick={onRequestAuth}
          className="mt-4 w-full rounded-xl bg-rose-500 px-4 py-3 text-xs font-bold text-white hover:bg-rose-400"
        >
          Sign in to preview or buy a ticket
        </button>
      ) : ticketPurchased ? (
        <button
          onClick={() => void rejoinEvent()}
          className="mt-4 w-full rounded-xl bg-emerald-500 px-4 py-3 text-xs font-bold text-white hover:bg-emerald-400"
        >
          Rejoin live event
        </button>
      ) : paymentPending ? (
        <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs text-amber-100">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{statusMessage || 'Waiting for M-PESA confirmation…'}</span>
          </div>
        </div>
      ) : (
        <form onSubmit={(formEvent) => void startPayment(formEvent)} className="mt-4 space-y-3">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-300">M-PESA phone number</span>
            <input
              type="tel"
              required
              minLength={9}
              maxLength={16}
              value={phone}
              onChange={(inputEvent) => setPhone(inputEvent.target.value)}
              placeholder="e.g. 0712345678"
              className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-rose-400/60"
            />
          </label>
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-3 text-xs font-bold text-white hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Pay KES {event.ticketPriceKes.toLocaleString()} with M-PESA
          </button>
        </form>
      )}

      {statusMessage && !paymentPending && !ticketPurchased && (
        <p className="mt-3 text-xs text-slate-400">{statusMessage}</p>
      )}
      {error && <p role="alert" className="mt-3 text-xs text-rose-300">{error}</p>}

      <button
        onClick={onCancel}
        disabled={isSubmitting}
        className="mt-3 w-full rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-white/[0.06] disabled:opacity-50"
      >
        {cancelLabel}
      </button>
    </div>
  );
}
