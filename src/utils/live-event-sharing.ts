import type { LiveEventSummary } from '@/components/live/LiveEventsScreen';

export type LiveEventShareResult = 'shared' | 'copied' | 'cancelled';

export async function shareLiveEvent(event: LiveEventSummary): Promise<LiveEventShareResult> {
  const url = new URL(window.location.href);
  url.searchParams.set('liveEventId', event.id);
  const shareData = {
    title: event.title || `${event.host.displayName} is live`,
    text: `Watch ${event.host.displayName} live on SociLaLink`,
    url: url.toString(),
  };

  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      throw error;
    }
  }

  if (!navigator.clipboard?.writeText) {
    throw new Error('Sharing is unavailable in this browser');
  }
  await navigator.clipboard.writeText(shareData.url);
  return 'copied';
}
