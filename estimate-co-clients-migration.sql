-- Multiple clients on one estimate.
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- co_clients holds [{ "name": ..., "email": ... }] for everyone on the estimate besides the
-- main client. Access codes are NOT stored here; each person's code stays in the clients table.
-- Deposit and approval status stay on the single estimates row, so a payment by anyone
-- shows as paid for everyone.

alter table estimates add column if not exists co_clients jsonb default '[]'::jsonb;

-- Lets the client portal quickly find estimates someone was added to
create index if not exists estimates_co_clients_idx on estimates using gin (co_clients);
