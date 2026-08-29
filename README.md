# Rental Availability Registry — MVP

A web app that takes a list of properties, checks rental listing sources,
and marks each one Available / Not Available with the evidence behind the
call. Built with Next.js, Supabase, and a pluggable source-connector layer
(Apify for scraping, OpenAI for ambiguous address matches).

This README walks you from a fresh clone to a running app on your machine,
including full Supabase setup from scratch.

---

## What you'll have when you're done

- The app running locally at `http://localhost:3000`
- A working upload → search → dashboard flow
- Results persisted to a real Supabase database (once you complete Step 3)
- The option to run entirely on mock data with **zero external accounts**,
  so you can see the app working before setting anything up

---

## Prerequisites

- **Node.js 18.18 or newer** — check with `node -v`. If you don't have it,
  install from [nodejs.org](https://nodejs.org) or via `nvm`.
- **VS Code** (or any editor)
- **npm** (comes with Node)
- A free **Supabase** account — [supabase.com](https://supabase.com)
- Optional for real scraping: an **Apify** account — [apify.com](https://apify.com)
- Optional for AI-assisted matching: an **OpenAI** API key — [platform.openai.com](https://platform.openai.com)

---

## Step 1 — Open the project and install dependencies

1. Unzip the project folder and open it in VS Code:
   ```bash
   cd rental-availability-mvp
   code .
   ```
2. Open a terminal in VS Code (`` Ctrl+` `` / `` Cmd+` ``) and install dependencies:
   ```bash
   npm install
   ```

---

## Step 2 — Run it immediately on mock data (no accounts needed)

Before setting up any external services, confirm the app runs:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). You should see the
upload screen. Upload any file (the MVP uses a sample dataset under the
hood regardless of file content at this stage) and click **Start Search** —
you'll see the live processing feed, then the full dashboard with map/list
views and the evidence panel.

This works with no `.env.local` file at all. Once you're ready for real
data, continue to Step 3.

---

## Step 3 — Supabase setup (database + storage)

Supabase is where run history, property results, and evidence get stored.

### 3.1 Create a project

1. Go to [supabase.com](https://supabase.com) and sign in (or create a free account).
2. Click **New Project**.
3. Choose an organization, give the project a name (e.g. `rental-availability`),
   set a database password (save it somewhere — you likely won't need it
   directly, but keep it), and pick a region close to you.
4. Click **Create new project** and wait ~2 minutes for provisioning.

### 3.2 Run the database schema

1. In your new project, go to the **SQL Editor** (left sidebar).
2. Click **New query**.
3. Open `supabase/schema.sql` from this project in VS Code, copy its entire
   contents, and paste it into the Supabase SQL editor.
4. Click **Run**. You should see "Success. No rows returned."
5. Confirm it worked: go to **Table Editor** (left sidebar) — you should see
   three new tables: `runs`, `properties`, `evidence`.

### 3.3 Get your API keys

1. Go to **Project Settings** (gear icon) > **API**.
2. You'll need two values:
   - **Project URL** — looks like `https://xxxxxxxxxxxx.supabase.co`
   - **`service_role` secret key** — under "Project API keys". Click reveal
     to copy it. **This key bypasses Row Level Security — never expose it
     in client-side code or commit it to git.** The project is already
     structured so it's only used in `lib/supabase.ts`, which is server-only.

### 3.4 Set up storage (for later — exports and uploaded workbooks)

The MVP doesn't require this to run, but the full app will store uploaded
files and generated exports here:

1. Go to **Storage** (left sidebar).
2. Click **New bucket**, name it `rental-uploads`, and leave it **private**
   (not public) — files should only be accessible via signed URLs or your
   server, not directly.
3. Create a second bucket named `rental-exports` for generated CSV/XLSX
   downloads, also private.

### 3.5 Add your keys to the project

1. In the project root, copy the example env file:
   ```bash
   cp .env.example .env.local
   ```
2. Open `.env.local` in VS Code and fill in:
   ```
   SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here
   ```
3. Restart your dev server (`Ctrl+C` then `npm run dev`) so the new env
   vars are picked up.

Once this is set, results from the app's API route will actually be written
to your `runs`, `properties`, and `evidence` tables — check the Supabase
**Table Editor** after a run to confirm.

---

## Step 4 — Apify setup (real listing source scraping) — optional

Without this, the app runs on a mock connector that simulates search
results, which is fine for demoing the UI and testing the matching logic.
To check real listings:

1. Create a free account at [apify.com](https://apify.com).
2. Go to **Settings > Integrations** and copy your **API token**.
3. Go to the [Apify Store](https://apify.com/store) and search for an
   existing Actor for your first source (start with just one — see the
   "MVP scope" note below). For example, search "StreetEasy" or "Zillow
   scraper."
4. Open the Actor you want to use, click it, and copy its **Actor ID**
   (shown in the URL or on the Actor's page, format like `username/actor-name`).
5. Add to `.env.local`:
   ```
   APIFY_TOKEN=your-apify-token-here
   APIFY_ACTOR_ID_STREETEASY=username/actor-name
   ```
6. Restart the dev server. `lib/sources.config.ts` automatically switches
   from mock connectors to the real Apify connector once `APIFY_TOKEN` is set.

### 4.1 Building the 5 Zillow borough search URLs

The application now uses Zillow as a **bulk borough/search source**. The five
URLs are stored in `lib/source-connector.ts` as `ZILLOW_BOROUGH_URLS` and are
actually submitted to the configured Zillow Apify Actor. The checked-in values
are the five URLs collected for Bronx, Brooklyn, Manhattan, Queens and Staten
Island.

If Zillow changes the map bounds or search state, replace the corresponding
value with a fresh URL copied from Zillow after selecting **For Rent**,
covering the whole borough, and sorting by **Newest**. Do not hand-edit the
encoded `searchQueryState`.

### 4.2 Zillow output handling

The Zillow connector accepts the real fields observed from the Actor output,
including `zpid`, `propertyUrl`, `listingAddress`, `address`, `listingStatus`,
`listingPrice`, `bedrooms`, `bathrooms`, `datePosted`, `onMarketDate`, and
`listingPriceHistory`. It does **not** use `rentZestimate` as proof of a live
rental.

A Zillow result returned from one of the configured **For Rent** search URLs
is treated as a rental-search candidate unless its item-level data explicitly
says it is sold, for sale, off market, removed, pending, or coming soon. This
is necessary because Zillow can return `listingStatus: "other"` and an object
for `listingType` even for rows obtained from a rental search. Historical
rental events are not required to prove a row is active when the row itself
came from the current rental search; explicit non-rental states are still
rejected.

### 4.3 Independent StreetEasy fallback

Zillow and StreetEasy are fetched independently. A Zillow outage, empty result,
or parser problem does not stop the StreetEasy source. StreetEasy runs as the
second source and is matched against every input property locally. Full
coverage is enabled by default; Manhattan and Brooklyn use borough-wide URLs
plus neighborhood URLs to reduce the impact of StreetEasy's per-URL result cap.

The UI reports source failures instead of silently converting them into
`0 available`. Real credentials are required for real-source testing; mock
data is only enabled explicitly with `MOCK_SOURCES=true`.

---

## Step 5 — OpenAI setup (ambiguous address matching) — optional

Only needed once you're seeing enough ambiguous matches (partial address
overlaps that deterministic scoring can't confidently resolve) to justify
it. Without it, ambiguous cases fail closed to "not available" — the safe
default.

1. Get an API key from [platform.openai.com/api-keys](https://platform.openai.com/api-keys).
2. Add to `.env.local`:
   ```
   OPENAI_API_KEY=sk-...
   ```
3. Restart the dev server.

---

## Step 6 — Testing and coverage

The default production-oriented test settings are:

```
ZILLOW_RESULTS_LIMIT=1000
STREETEASY_MAX_RESULTS=500
STREETEASY_FULL_COVERAGE=true
```

For a cheap smoke test, temporarily lower Zillow to 100-300 and StreetEasy to
25-100. For a serious 2,000-5,000 row test, use the production-oriented
values above and run locally with `npm run dev`.

The number of input rows does not create one network request per property. Both
listing sources are fetched in bulk, then the application performs local address
matching across the uploaded list.

There is no legitimate way to guarantee that 60% of every arbitrary building
list is currently available for rent: availability depends on the live market.
The implementation therefore targets **source coverage**, not fabricated
availability. If Zillow fails, StreetEasy still runs; if a source returns no
match, the property remains unavailable rather than being guessed as available.

## Step 7 — Running a real test (recommended order)

1. **Run locally first, not on Vercel.** `npm run dev` has no serverless
   timeout, so a run that takes a couple of minutes on a few hundred
   properties won't get cut off mid-way the way it might on a default
   Vercel deployment.
2. Upload a 100-300 row test file (see Step 6) through the actual UI —
   the upload screen now parses real `.xlsx`/`.csv` files, so whatever you
   upload is what gets tested, not bundled sample data.
3. Watch the processing screen — it now shows real status messages
   ("Zillow: pulled 87 active listings", live per-property results
   streaming in) instead of a fake timer.
4. Once on the dashboard, check the evidence panel on a few `AVAILABLE`
   results — click through to the actual listing URL and confirm it's a
   real, current listing at that address.
5. If Supabase is configured, results are written to your `properties` and
   `evidence` tables **in chunks as the run progresses**, not all at the
   end — check the Table Editor mid-run to confirm this is actually
   happening.
6. Only after you've validated accuracy locally, consider deploying to
   Vercel for the client to test on their phone (see "Mobile & deployment"
   below) — and re-check Vercel's function duration limits against how
   long your real runs take before relying on it for anything beyond a demo.

---

## Mobile responsiveness

The dashboard is now responsive down to small phone screens:

- Filters move from a sidebar (desktop) into a bottom sheet triggered by a
  **Filter** button (mobile/tablet).
- Header buttons collapse to icon-only below the `sm` breakpoint.
- The evidence and run-history panels are full-width slide-overs on mobile,
  a fixed-width panel on larger screens.
- Stat cards, map, and list views all reflow at narrower widths.

If you deploy to Vercel for a client to test on their phone: test the
actual deployed URL on a real phone before the demo, not just your
browser's device-emulation mode — real touch targets and viewport quirks
sometimes differ from what emulation shows.

---

## Project structure

```
rental-availability-mvp/
├── app/
│   ├── page.tsx              # Main UI — upload, processing, dashboard (mobile-responsive)
│   ├── layout.tsx            # Root layout
│   ├── globals.css           # Fonts, Tailwind, design tokens
│   └── api/runs/route.ts     # Streaming API route: bulk fetch, matching, chunked Supabase writes
├── lib/
│   ├── matching-engine.ts    # Address normalization + stop-on-first-match logic
│   ├── source-connector.ts   # Pluggable source interface (mock + Apify + OpenAI), budget-capped
│   ├── sources.config.ts     # Source priority order — edit this to add/remove sources
│   └── supabase.ts           # Server-side Supabase client
├── supabase/
│   └── schema.sql            # Run this in the Supabase SQL Editor once
├── .env.example               # Copy to .env.local and fill in
└── package.json
```

---

## How the matching logic works

See `lib/matching-engine.ts` for the full implementation. Summary:

1. Sources are checked **in the priority order set in `sources.config.ts`**.
2. The moment a source returns a listing that's a confident deterministic
   address match, the engine **stops checking remaining sources** and marks
   the property `AVAILABLE`.
3. Only genuinely ambiguous matches (partial address overlap) go to OpenAI
   for a second opinion — most cases never touch the AI at all.
4. If every configured source is checked with no confident match, the
   property is marked `NOT AVAILABLE / NO VERIFIED LISTING FOUND`.

To change source order or add a new source, edit `lib/sources.config.ts`
only — the matching engine and API route don't need to change.

---

## MVP scope — what's deliberately left out for now

- **No auth.** Per your direction — every run is currently visible to
  anyone hitting the API. Fine for local development and controlled demos,
  not for a public shared deployment.
- **No background job queue for very large runs.** The API route streams
  results as it computes them and writes to Supabase in chunks, which
  covers sample-size and mid-size runs well (validated locally at 5
  properties across all 5 boroughs — see Step 7). For the full production
  file (thousands of rows) on a hosted server with a request timeout
  (e.g. Vercel), a proper background queue (Supabase Edge Function,
  Inngest, Trigger.dev) is still the right next step — streaming reduces
  but doesn't eliminate the timeout risk on very large runs.
- **Run history is session-only.** The history panel currently only shows
  the current run. Once you're relying on Supabase persistence day to day,
  wire the panel to query the `runs` table instead.
- **Map positions are approximate, not real geocoding.** Properties are
  placed within a stylized region per borough (deterministically, so the
  same address always lands in the same spot), not on a real street-level
  map. Good enough for demo purposes; real lat/long would need a geocoding
  step (e.g. NYC Geoclient API) if precise mapping matters later.

✅ **Already done, previously listed here as future work:** real
`.xlsx`/`.csv` file parsing (flexible column detection, handles both the
NYC Class B MDL format and simpler Address/Borough sheets), and
incremental Supabase persistence (writes in chunks of 25 as results
compute, not all at the end).

---

## Troubleshooting

- **"Supabase is not configured" error in the terminal** — you haven't set
  `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, or didn't
  restart the dev server after adding them. The app still works without
  Supabase (results just aren't persisted) — this message is informational,
  not a hard failure, unless you're specifically testing persistence.
- **Fonts don't look right / fall back to system font** — the Google Fonts
  `@import` in `app/globals.css` requires an internet connection on first
  load. If you're on a fully offline network, swap in local fonts.
- **`npm install` fails on Node version** — check `node -v`; this project
  needs Node 18.18+. Use `nvm install 18 && nvm use 18` if needed.

## Source filtering fix (2026-08-29)

The Zillow connector treats each submitted URL as an explicit **For Rent**
search context. Zillow property rows with `listingStatus: "other"` are no
longer discarded merely because they do not contain the word "rent".

A Zillow row is rejected only when its item-level data explicitly indicates a
non-rental state such as sold, for sale, off market, removed, pending, or
coming soon. Zillow `listingType` is handled whether the actor returns it as a
string or as an object of boolean flags.

StreetEasy filtering follows the same principle: the connector trusts the
`/for-rent/<area>` search context when listing-type fields are absent, while
rejecting explicit sale/off-market records. It also accepts `url` or
`propertyUrl`, string or numeric prices, and common address object shapes.

The server now emits additional diagnostics:

```text
[Zillow] Actor returned N rows; M rental-search candidates survived filtering
[Zillow] Candidates indexed for matching: M
[StreetEasy] Actor returned N rows; M rental candidates survived filtering; X explicit non-rental rows rejected
[StreetEasy] Candidates indexed for matching: M
[Matcher] Completed N properties; A available; Zillow matches=Z; StreetEasy matches=S; unmatched=U
```

The UI also reports returned versus indexed candidates and the final
Zillow/StreetEasy/unmatched breakdown.

## Source connector fix (2026-08-29)

The Zillow and StreetEasy connectors use the current Apify REST input shapes.

- Zillow `maxcopell/zillow-scraper` search runs use `searchUrls` and `resultsLimit`.
- The Apify REST actor path uses `~` between the owner and actor name; environment values such as `maxcopell/zillow-scraper` are converted automatically.
- StreetEasy `crawlerbros/streeteasy-scraper` uses `startUrls`, `maxResults` (up to 500 per search URL), and `detailedMode`.
- Zillow and StreetEasy are fetched independently. A Zillow failure does not stop StreetEasy from running.
- StreetEasy search URLs are generated as valid `/for-rent/<area>` URLs; the previous implementation accidentally prefixed an already-complete URL with `/for-rent/`, producing Apify HTTP 404 errors.
- Zillow search results are filtered to active rental listings and then matched locally against the uploaded building list. Historical sold/removed properties are not treated as current rentals.

For the first live test, use 100-300 rows and inspect the server console for:

```text
[Zillow] Starting actor ...
[Zillow] Actor returned N rows; M active rental candidates survived status filtering
[StreetEasy] Starting actor ...
[StreetEasy] Actor returned N rows; M rental candidates survived filtering
```

Do not enable `MOCK_SOURCES` for a real test.
