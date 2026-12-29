/*
# Remember senders we turned away

The alert-email receiver only accepts mail from allowed senders. Until now a rejected email vanished, so you couldn't see
which address a news site's alerts actually come from. Rejected mail is now logged (sender and subject only, never the
body) as status 'ignored', at most once per sender per day, so the Sources screen can offer a one-click "Allow".
*/
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.bid_inbox'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE bid_inbox DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE bid_inbox ADD CONSTRAINT bid_inbox_status_check CHECK (status IN ('queued', 'processed', 'skipped', 'error', 'ignored'));
CREATE INDEX IF NOT EXISTS bid_inbox_sender_idx ON bid_inbox (sender, received_at);
