-- ============================================================================
-- Rental Availability MVP — Supabase schema
--
-- Run this once in the Supabase SQL Editor (Project > SQL Editor > New query)
-- after creating your project. See README.md Step 3 for the full walkthrough.
-- ============================================================================

-- One row per uploaded file / research run.
create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  total_properties integer not null default 0,
  available_count integer not null default 0,
  status text not null default 'processing', -- processing | complete | failed
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- One row per property in the uploaded workbook, tied to a run.
create table if not exists properties (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references runs(id) on delete cascade,
  raw_address text not null,
  borough text,
  zip text,
  bin text,
  available boolean,
  source text,               -- which source produced the winning match, if any
  listing_url text,
  confidence text,           -- exact | high | ambiguous | none
  confidence_score numeric,
  rent numeric,
  unit text,
  beds integer,
  reason text,
  sources_checked text[],    -- ordered list of sources checked before stopping
  last_verified timestamptz,
  created_at timestamptz not null default now()
);

-- Raw evidence per property — supports the audit trail. A property can only
-- ever have one row here in the MVP (the source that produced the match),
-- but the table is shaped to hold multiple if you later corroborate across
-- sources instead of stopping at the first match.
create table if not exists evidence (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references properties(id) on delete cascade,
  source text not null,
  listing_url text,
  listing_address text,
  unit text,
  rent numeric,
  beds integer,
  baths integer,
  status text,               -- active | unknown
  discovered_at timestamptz,
  created_at timestamptz not null default now()
);

-- Indexes for the dashboard's filter/sort queries.
create index if not exists idx_properties_run_id on properties(run_id);
create index if not exists idx_properties_borough on properties(borough);
create index if not exists idx_properties_available on properties(available);
create index if not exists idx_evidence_property_id on evidence(property_id);

-- ----------------------------------------------------------------------------
-- Row Level Security
--
-- The API route uses the SERVICE ROLE key (server-side only, bypasses RLS),
-- so these policies matter only if you later add browser-side reads (e.g.
-- a client-side Supabase call for run history) using the anon key. Enabling
-- RLS now with no public policies means the anon key can't read anything
-- until you explicitly add a policy — the safe default for an MVP with no
-- auth yet.
-- ----------------------------------------------------------------------------
alter table runs enable row level security;
alter table properties enable row level security;
alter table evidence enable row level security;

-- Example policy to uncomment once you add Supabase Auth and want logged-in
-- users to read their own runs:
--
-- create policy "Users can view their own runs"
--   on runs for select
--   using (auth.uid() = user_id);
--
-- (This requires adding a user_id uuid column to runs referencing auth.users.)
