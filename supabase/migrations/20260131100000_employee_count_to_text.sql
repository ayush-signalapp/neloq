-- Migration: Change employee_count from integer to text
-- Reason: HubSpot's numemployees field returns range values like "51-200", "1-10", etc.
-- which cannot be stored in an integer column

ALTER TABLE leads
ALTER COLUMN employee_count TYPE text
USING employee_count::text;
-- Add a comment explaining the field
COMMENT ON COLUMN leads.employee_count IS 'Number of employees - stored as text to preserve HubSpot range values like "51-200"';
