# us-space

A private, mobile-first shared space for exactly two people: a relationship log, realtime chat, voice notes, calendar, memories, and letters.

## Stack

- React 19 + Vite
- Supabase Auth (email + password)
- Supabase Postgres with Row Level Security
- Supabase Realtime (messages, events, journal, memories, room membership, presence)
- Supabase private Storage bucket for photos and voice notes

## Run locally

1. Install Node.js 20.19+ or 22.12+.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env.local` and fill in your Supabase URL and publishable/anon key.
4. Start Vite:
   ```bash
   npm run dev
   ```

## Create and configure Supabase

1. Create a project at [supabase.com](https://supabase.com/dashboard).
2. In **Project Settings → API**, copy the Project URL and the publishable key (or legacy anon key) into `.env.local`:
   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
   ```
3. Install the Supabase CLI (one option):
   ```bash
   npm install --save-dev supabase
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push --dry-run --remote
   npx supabase db push --remote
   ```
   The migration in `supabase/migrations` creates the schema, one-use invites, private media bucket, Realtime publication membership, and Row Level Security policies.
4. In **Authentication → URL Configuration**, set your local Site URL to `http://localhost:5173`. Add your deployed domain to the Redirect URLs too.
5. In **Authentication → Providers → Email**, keep Email enabled. For a real launch, leave email confirmation enabled and configure SMTP so confirmation messages are delivered reliably.

If you already use the Supabase CLI globally, the local `npm install --save-dev supabase` step is optional.

## Deploy to Vercel

Import the GitHub repository into Vercel, then add these Environment Variables in the Vercel project settings:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY` (or `VITE_SUPABASE_ANON_KEY` for the legacy fallback)

Redeploy after adding them. Add your Vercel production domain (and any preview domain you use) to Supabase Auth's Redirect URLs.

## Features implemented

- Email/password sign-up, sign-in, and sign-out.
- One private room per account; a Postgres trigger and unique index enforce at most two members per room.
- Invite codes are hashed in the database, expire after seven days, and are single-use.
- Room membership, message, journal, letter, calendar, reaction, memory, and media access are protected by RLS.
- Realtime text chat, voice notes, reactions, online presence, journal notes, calendar events, memories, and letters.
- Voice notes and photos upload to a **private** Storage bucket and are read with expiring signed URLs.
- Letters can be scheduled. The recipient cannot query a letter until its unlock time; the app refreshes the list periodically while the room is open.
- Calendar events can be added and removed by their creator.
- Memories can be uploaded and removed by their creator.
- Responsive dark interface and an installable web-app manifest.

## Security notes

- Never put a Supabase **service_role** key in a Vite environment variable. Only the publishable/anon key belongs in the browser.
- The publishable/anon key is not a secret. Database and Storage RLS are the access boundary.
- The invite code is shown once to the room creator. Treat it like a password; it can be redeemed once and expires after seven days.
- Room data is private to authenticated room members. The membership RPCs and database trigger prevent a third member from joining.
- This app does not implement end-to-end encryption. Supabase and the project owner operate the backend; do not describe messages as E2E encrypted.
- Backups, account recovery, abuse reporting, and production SMTP are operational tasks to configure before public launch.

## Development

```bash
npm run dev
npm run build
npm run lint
npm run preview
```

## Migration troubleshooting

If Supabase reports `ERROR: must be owner of table messages` at `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY`, pull the latest `main` branch and rerun the migration. Supabase already enables RLS on its managed `realtime.messages` table; migrations should create policies there, not alter the table itself.
