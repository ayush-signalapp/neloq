-- Add HubSpot last-modified timestamps so local nightly scope checks
-- can evaluate the same default date filters used in HubSpot requests.
alter table public.leads
  add column if not exists last_modified_at timestamptz;
alter table public.deals
  add column if not exists last_modified_at timestamptz;
