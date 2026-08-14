-- Add usage limit columns to signup_invites table
-- These limits are set by the admin when creating an invite,
-- and applied to the workspace when the user signs up.
-- Defaults match the workspaces table defaults (5000 / 2000).

ALTER TABLE public.signup_invites
  ADD COLUMN active_agent_limit INTEGER DEFAULT 5000,
  ADD COLUMN resurrection_limit INTEGER DEFAULT 2000;
