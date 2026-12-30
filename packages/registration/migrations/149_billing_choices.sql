ALTER TABLE billing_venues ADD COLUMN plan_chosen boolean NOT NULL DEFAULT false;
ALTER TABLE billing_payment_methods ADD COLUMN last_four text CHECK (last_four ~ '^[0-9]{4}$');
