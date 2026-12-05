-- Rotation chains must not block retention cleanup. Deleting an old token that
-- has a child (the token it rotated into) should null the child's back-reference
-- rather than fail the FK.
ALTER TABLE refresh_tokens
  DROP CONSTRAINT IF EXISTS refresh_tokens_rotated_from_fkey;
ALTER TABLE refresh_tokens
  ADD CONSTRAINT refresh_tokens_rotated_from_fkey
  FOREIGN KEY (rotated_from) REFERENCES refresh_tokens(id) ON DELETE SET NULL;
