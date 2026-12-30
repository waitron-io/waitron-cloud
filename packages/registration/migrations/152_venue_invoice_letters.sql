-- What a venue's invoice numbers start with, and the tax ID the venue sent with it.
-- Empty letters mean none; null means Cloud does not know.
ALTER TABLE venues ADD COLUMN invoice_letters text CHECK (invoice_letters ~ '^[A-Z0-9]{0,6}$'),
  ADD COLUMN invoice_letters_tax_number text;
