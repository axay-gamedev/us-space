# us-space

A small, mobile-first shared space for two people: a relationship log, notes, voice memos, calendar, memories and letters.

## Run locally

```bash
npm install
npm run dev
```

Then open the local Vite URL shown in the terminal.

## Current prototype

- Responsive dark interface with desktop sidebar and iPhone-style bottom navigation.
- Today feed with text notes and reactions.
- Browser microphone recording using `MediaRecorder` and playback for newly recorded clips.
- Calendar with previous/next month navigation and editable event titles.
- Memories and letters sections.
- Text notes, calendar events and letters are saved in this browser's `localStorage`.

## Important: what is not connected yet

This is the first front-end prototype, not yet a secure shared relationship app. The room/invite panel is a visual preview only. There is no account authentication, verified invite flow, two-member enforcement, cross-device sync, shared media storage, or remote voice-note upload yet. Recorded audio exists only in the current browser session and is not persisted after refresh.

Before using it for private messages, connect a backend such as Supabase and add server-enforced room membership (maximum two members), Row Level Security policies, private object storage, and authenticated invite codes. Do not treat the demo room code as a secret or share real private information in this prototype.

## Tech

- React 19
- Vite
- Plain CSS
- Browser MediaRecorder API
- localStorage for prototype-only persistence
