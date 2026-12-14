'use client';

import React, { FormEvent, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import type { LiveEventSummary } from './LiveEventsScreen';

interface LiveEventSettingsDialogProps {
  event: LiveEventSummary;
  onClose: () => void;
  onSaved: (event: LiveEventSummary) => void;
}

export function LiveEventSettingsDialog({ event, onClose, onSaved }: LiveEventSettingsDialogProps) {
  const [title, setTitle] = useState(event.title);
  const [ticketPriceKes, setTicketPriceKes] = useState(String(event.ticketPriceKes));
  const [freePreviewMinutes, setFreePreviewMinutes] = useState(String(event.freePreviewMinutes || 5));
  const [requestTiers, setRequestTiers] = useState<Array<{ id?: string; label: string; priceKes: string }>>(
    (event.requestTiers ?? []).map((tier) => ({
      id: tier.id,
      label: tier.label,
      priceKes: String(tier.priceKes),
    }))
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveSettings = async (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (requestTiers.some((tier) => !tier.label.trim() || !tier.priceKes)) {
      setError('Complete or remove each paid request priority.');
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`/api/v1/live-events/${event.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          title: title.trim(),
          ticketPriceKes: ticketPriceKes === '' ? 0 : Number(ticketPriceKes),
          freePreviewMinutes: Number(ticketPriceKes) > 0 ? Number(freePreviewMinutes) : 0,
          requestTiers: requestTiers.map((tier) => ({
            ...(tier.id ? { id: tier.id } : {}),
            label: tier.label.trim(),
            priceKes: Number(tier.priceKes),
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Could not update live event');
      }

      onSaved(result.data.event);
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not update live event');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="live-event-settings-title"
        onSubmit={(formEvent) => void saveSettings(formEvent)}
        className="max-h-[92dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-3xl border border-white/10 bg-[#10141f] p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 id="live-event-settings-title" className="text-lg font-bold text-white">Live event settings</h3>
            <p className="mt-1 text-xs text-slate-400">Changes apply without ending your live stream.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close settings" className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-slate-300">Caption (optional)</span>
          <input
            maxLength={100}
            value={title}
            onChange={(inputEvent) => setTitle(inputEvent.target.value)}
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-rose-400/60"
            placeholder="Add a caption"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-slate-300">Ticket price (KES)</span>
          <input
            type="number"
            min={0}
            max={150000}
            step={1}
            value={ticketPriceKes}
            onChange={(inputEvent) => setTicketPriceKes(inputEvent.target.value)}
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-rose-400/60"
            placeholder="0 for a free event"
          />
          <span className="block text-[10px] text-slate-500">The new price applies to viewers who join after you save.</span>
        </label>

        {Number(ticketPriceKes) > 0 && (
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-300">Free preview (minutes)</span>
            <input
              required
              type="number"
              min={1}
              max={60}
              step={1}
              value={freePreviewMinutes}
              onChange={(inputEvent) => setFreePreviewMinutes(inputEvent.target.value)}
              className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-white outline-none focus:border-rose-400/60"
            />
          </label>
        )}

        <section className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h4 className="text-xs font-semibold text-slate-200">Paid request priorities</h4>
              <p className="mt-1 text-[10px] leading-relaxed text-slate-500">Up to three prices. Existing priorities with requests cannot be removed.</p>
            </div>
            {requestTiers.length < 3 && (
              <button
                type="button"
                onClick={() => setRequestTiers((current) => [...current, { label: '', priceKes: '' }])}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[10px] font-semibold text-slate-300 hover:bg-white/[0.06]"
              >
                <Plus className="h-3 w-3" />
                Add tier
              </button>
            )}
          </div>
          {requestTiers.map((tier, index) => (
            <div key={tier.id ?? `new-${index}`} className="flex items-center gap-2">
              <input
                aria-label={`Priority ${index + 1} name`}
                required
                maxLength={24}
                value={tier.label}
                onChange={(inputEvent) => setRequestTiers((current) => current.map((item, itemIndex) =>
                  itemIndex === index ? { ...item, label: inputEvent.target.value } : item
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
                onChange={(inputEvent) => setRequestTiers((current) => current.map((item, itemIndex) =>
                  itemIndex === index ? { ...item, priceKes: inputEvent.target.value } : item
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

        {error && <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}

        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-white/10 px-4 py-3 text-xs font-semibold text-slate-300 hover:bg-white/[0.06]">
            Cancel
          </button>
          <button type="submit" disabled={isSaving} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-3 text-xs font-bold text-white hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-60">
            {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save while live
          </button>
        </div>
      </form>
    </div>
  );
}
