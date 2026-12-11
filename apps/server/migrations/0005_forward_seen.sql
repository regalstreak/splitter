-- Last time a forwarded email from a bank reached the user's address (OTPs and statements
-- included, not only ones that became transactions). Proves their Gmail filter works.
ALTER TABLE users ADD COLUMN forward_seen_at INTEGER;
