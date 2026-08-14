-- Signup invites: gate new user registration with invite codes
create table public.signup_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  invite_code text not null unique,
  created_by uuid references public.users(id),
  created_at timestamptz default now(),
  expires_at timestamptz default (now() + interval '30 days'),
  used_at timestamptz,
  used_by uuid references auth.users(id)
);
-- Fast lookup for validation (unused invites by code + email)
create index idx_signup_invites_code_email
  on signup_invites (invite_code, lower(email))
  where used_at is null;
-- Access requests: public lead capture form
create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  current_crm text,
  open_to_call boolean default false,
  status text default 'pending',
  created_at timestamptz default now()
);
