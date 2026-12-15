'use client';

import React, { FormEvent, useCallback, useEffect, useState } from 'react';
import { Loader2, Smartphone } from 'lucide-react';
import Image from 'next/image';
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

type PaymentMethod = 'manual' | 'qr' | 'stk';

export function LiveEventTicketPrompt({
  event,
  onRequestAuth,
  onPurchased,
  onCancel,
  cancelLabel = 'Leave event',
}: LiveEventTicketPromptProps) {
  const { user, isAuthenticated } = useAuth();
  const [phone, setPhone] = useState(user?.phone || '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('manual');
  const [checkoutRequestId, setCheckoutRequestId] = useState<string | null>(null);
  const [manualPaymentReference, setManualPaymentReference] = useState<string | null>(null);
  const [paybillNumber, setPaybillNumber] = useState<string | null>(null);
  const [paymentQrCode, setPaymentQrCode] = useState<string | null>(null);
  const [qrCodeError, setQrCodeError] = useState<string | null>(null);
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
    if (!checkoutRequestId && !manualPaymentReference) return;
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const statusQuery = checkoutRequestId
      ? `checkoutRequestId=${encodeURIComponent(checkoutRequestId)}`
      : `paymentReference=${encodeURIComponent(manualPaymentReference || '')}`;

    const checkPayment = async () => {
      attempts += 1;
      try {
        const token = localStorage.getItem('auth_token');
        const response = await fetch(
          `/api/v1/live-events/${event.id}/ticket-status?${statusQuery}`,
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
        if (attempts >= 180) {
          setCheckoutRequestId(null);
          setManualPaymentReference(null);
          setPaybillNumber(null);
          setPaymentPending(false);
          setError(
            status.status === 'COMPLETED'
              ? 'Payment was received, but ticket activation is delayed. Do not pay again; try rejoining or contact support.'
              : 'Payment confirmation is taking longer than expected. If you have paid, do not pay again; try rejoining shortly.'
          );
          return;
        }
        setStatusMessage(
          status.message ||
            (manualPaymentReference
              ? 'Waiting for Paybill confirmation…'
              : 'Approve the M-PESA prompt on your phone. Checking payment…')
        );
        timer = setTimeout(() => void checkPayment(), 5_000);
      } catch (pollError) {
        if (!active) return;
        if (attempts >= 180) {
          setCheckoutRequestId(null);
          setManualPaymentReference(null);
          setPaybillNumber(null);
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
  }, [checkoutRequestId, event.id, manualPaymentReference, rejoinEvent]);

  const startPayment = async (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (!isAuthenticated) {
      onRequestAuth();
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setStatusMessage(null);
    setPaymentQrCode(null);
    setQrCodeError(null);
    try {
      const token = localStorage.getItem('auth_token');
      const usesPaybill = paymentMethod !== 'stk';
      const response = await fetch(
        `/api/v1/live-events/${event.id}/${usesPaybill ? 'ticket-c2b' : 'ticket-mpesa'}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(
            usesPaybill ? { includeQrCode: paymentMethod === 'qr' } : { phone }
          ),
        }
      );
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not start M-PESA payment');
      }

      if (result.data.alreadyPurchased) {
        setTicketPurchased(true);
        await rejoinEvent();
        return;
      }

      if (usesPaybill) {
        if (!result.data.paymentReference || !result.data.paybillNumber) {
          throw new Error('Manual M-PESA payment details are unavailable right now.');
        }
        setManualPaymentReference(result.data.paymentReference);
        setPaybillNumber(String(result.data.paybillNumber));
        const qrCode = typeof result.data.qrCode === 'string' ? result.data.qrCode : null;
        const qrError = typeof result.data.qrCodeError === 'string' ? result.data.qrCodeError : null;
        setPaymentQrCode(qrCode);
        setQrCodeError(qrError);
        setStatusMessage(
          paymentMethod === 'qr' && qrCode
            ? 'Scan this QR code with M-PESA, then confirm the payment.'
            : 'Pay using the Paybill and account number below. We will confirm your ticket automatically.'
        );
      } else {
        if (!result.data.isLive || !result.data.checkoutRequestId) {
          throw new Error('M-PESA is unavailable right now. Please try again later.');
        }
        setStatusMessage(result.data.customerMessage || 'Approve the M-PESA prompt on your phone.');
        setCheckoutRequestId(result.data.checkoutRequestId);
      }

      setPaymentPending(true);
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
          Sign in to buy a ticket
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
          {manualPaymentReference && paybillNumber && (
            <dl className="mt-3 space-y-2 border-t border-amber-200/10 pt-3">
              <div className="flex justify-between gap-3">
                <dt className="text-amber-100/70">Paybill</dt>
                <dd className="font-bold text-white">{paybillNumber}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-amber-100/70">Account number</dt>
                <dd className="font-mono font-bold tracking-wider text-white">{manualPaymentReference}</dd>
              </div>
              {paymentQrCode && (
                <div className="flex justify-center rounded-xl bg-white p-2">
                  <Image
                    src={`data:image/png;base64,${paymentQrCode}`}
                    alt="M-PESA Paybill QR code"
                    width={192}
                    height={192}
                    unoptimized
                    className="h-48 w-48"
                  />
                </div>
              )}
              {qrCodeError && (
                <p role="alert" className="text-amber-200">
                  {qrCodeError} You can still pay using the Paybill and account number above.
                </p>
              )}
              <p className="text-amber-100/70">
                Pay KES {event.ticketPriceKes.toLocaleString()} using M-PESA Pay Bill. Your ticket activates after Safaricom confirms the payment.
              </p>
            </dl>
          )}
        </div>
      ) : (
        <>
          <div className="mt-4 flex rounded-xl border border-white/10 bg-black/20 p-1" role="group" aria-label="M-PESA payment method">
            {(['manual', 'qr', 'stk'] as const).map((method) => (
              <button
                key={method}
                type="button"
                aria-pressed={paymentMethod === method}
                onClick={() => setPaymentMethod(method)}
                className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                  paymentMethod === method
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {method === 'manual' ? 'Paybill' : method === 'qr' ? 'Scan QR' : 'STK prompt'}
              </button>
            ))}
          </div>
          <form onSubmit={(formEvent) => void startPayment(formEvent)} className="mt-3 space-y-3">
            {paymentMethod !== 'stk' ? (
              <p className="text-xs leading-relaxed text-slate-400">
                {paymentMethod === 'qr'
                  ? 'Generate a Paybill QR code with the ticket amount and account number already filled in.'
                  : 'Get a unique account number, then pay the exact ticket amount using M-PESA Pay Bill.'}{' '}
                Your ticket activates after confirmation.
              </p>
            ) : (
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
            )}
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-3 text-xs font-bold text-white hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {paymentMethod === 'manual'
                ? `Get Paybill details · KES ${event.ticketPriceKes.toLocaleString()}`
                : paymentMethod === 'qr'
                  ? `Generate QR code · KES ${event.ticketPriceKes.toLocaleString()}`
                  : `Pay KES ${event.ticketPriceKes.toLocaleString()} with STK`}
            </button>
          </form>
        </>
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
