-- Team member seat: a new value on the user_role enum.
-- Own file because a new enum value can't be used in the transaction that
-- adds it; 20261208100100_team_access.sql uses it. Idempotent.
alter type public.user_role add value if not exists 'team';
