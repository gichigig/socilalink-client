# socila-link

SociLaLink Web Application Frontend — Next.js 16, React 19, Tailwind CSS, LiveKit WebRTC, and OpenStreetMap.

## Overview
SociLaLink is a premier dating, companion meetup, and creator discovery platform featuring:
- **Encrypted 1-on-1 Calling**: Bespoke video & voice calls powered by LiveKit WebRTC.
- **Public Live Events**: Start live video events immediately with viewer chat and optional paid request priorities. Live streams are not recorded or replayed.
- **Companion Dates & Escrow**: M-PESA Daraja STK Push, 6-digit mutual meeting verification, and automated dispute resolution.
- **Live Location & Directions**: Real-time GPS moving tracking with OpenStreetMap and directional navigation.
- **Privacy First**: Phone numbers and private details unlocked only on mutually confirmed dates.

## Getting Started

1. **Install Dependencies**:
```bash
npm install
```

2. **Configure Environment**:
Copy `.env.example` to `.env.local` and configure your API URL:
```bash
cp .env.example .env.local
```

3. **Run Development Server**:
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser.

Live events require the backend API, a PostgreSQL database, and LiveKit credentials (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`) configured on the backend. Free events have no preview limit; ticketed events include a free preview. Anyone with event access can read live comments without an account; signing in is required to post comments or purchase a ticket. Hosts can adjust voice clarity from the live controls and open **Settings** for local background music and camera backgrounds (green screen or an uploaded image). The selected files stay on the host's device; music is streamed live to viewers, and background processing runs in the browser.

Hosts can leave the event caption blank and can edit the caption, ticket price, and up to three paid-request priorities from an overlay while the stream continues. Viewers can pay from their wallet or through M-PESA STK; completed payments appear in the Requests queue for the host to complete or decline. When priorities are configured, a paid-request prompt appears in chat at a randomized interval of 5-20 new comments.

## Build for Production

```bash
npm run build
npm run start
```
