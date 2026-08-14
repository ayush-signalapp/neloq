ALTER TABLE leads ADD COLUMN IF NOT EXISTS crm_record_url TEXT;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS crm_record_url TEXT;

COMMENT ON COLUMN leads.crm_record_url IS 'Direct URL to the lead/contact record in the source CRM';
COMMENT ON COLUMN deals.crm_record_url IS 'Direct URL to the deal record in the source CRM';;
