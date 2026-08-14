-- Add priority_tags column to leads and deals tables
-- This column stores the top 3 most important semantic tags for UI display
-- The full semantic_tags column is preserved for analytics and filtering

-- Add priority_tags to leads table
ALTER TABLE leads
ADD COLUMN IF NOT EXISTS priority_tags text[] DEFAULT '{}';
-- Add priority_tags to deals table
ALTER TABLE deals
ADD COLUMN IF NOT EXISTS priority_tags text[] DEFAULT '{}';
-- Add comment for documentation
COMMENT ON COLUMN leads.priority_tags IS 'Top 3 most important semantic tags for UI display, based on impact and recency';
COMMENT ON COLUMN deals.priority_tags IS 'Top 3 most important semantic tags for UI display, based on impact and recency';
