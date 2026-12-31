-- What the attempts of an operation did outside so far, written by the one that holds its claim, for
-- the next one to go on from (ADR 0036, #701). Null for a kind that reports nothing.
ALTER TABLE external_operations ADD COLUMN progress jsonb;
