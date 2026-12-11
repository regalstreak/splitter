-- When the user last restarted mail-forwarding setup. Forwarded transactions before this no
-- longer count as "forwarding works", so the checklist shows again.
ALTER TABLE users ADD COLUMN forwarding_reset_at INTEGER;
