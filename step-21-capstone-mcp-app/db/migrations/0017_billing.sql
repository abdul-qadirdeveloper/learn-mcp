-- 0017: plans and Stripe billing (step 20, BILLING.md).
--
-- ADDITIVE ONLY: steps 04 to 19 run on the same Production branch, so this
-- migration adds three tables and one function, and changes nothing they use.
-- A company with no company_plans row is on the Free plan.
--
-- Who may change a plan: only Stripe's signed webhook (src/billing/webhook.ts).
-- No tool writes company_plans; a tool can only start a Checkout session.

-- The company's plan: the source of truth for what it has paid for.
create table company_plans (
  org_id                 text        primary key check (org_id <> ''),
  plan                   text        not null check (plan in ('free', 'pro', 'team')),
  status                 text        not null check (status in ('active', 'past_due', 'canceled')),
  stripe_customer_id     text        check (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  -- One Stripe subscription pays for one company, never two.
  stripe_subscription_id text        unique check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]+$'),
  current_period_end     timestamptz,
  -- When Stripe created the event behind the change applied last. An event
  -- created before this is out of date (Stripe doesn't promise order), so it
  -- is recorded but not applied.
  last_event_at          timestamptz not null,
  updated_at             timestamptz not null default now()
);

-- Every Checkout session the server created, and for which company. The
-- webhook finds the company HERE, by the session id Stripe signed, never from
-- the session's metadata or anything a client sent.
create table billing_checkout_sessions (
  org_id          text        not null check (org_id <> ''),
  session_id      text        not null unique check (session_id ~ '^cs_(test|live)_[A-Za-z0-9]+$'),
  plan            text        not null check (plan in ('pro', 'team')),
  -- The admin who started it (from the verified token), for the audit trail.
  created_by      text        not null check (created_by <> ''),
  created_at      timestamptz not null default now(),
  -- Filled in by checkout.session.completed, so later subscription events
  -- (which carry no session id) find the company through the same record.
  subscription_id text        unique check (subscription_id ~ '^sub_[A-Za-z0-9]+$'),
  completed_at    timestamptz,
  primary key (org_id, session_id)
);

-- Stripe events already handled. Stripe delivers at least once, so the same
-- event can arrive twice; the insert into this table (event_id is unique
-- across all companies) and the plan change are ONE transaction, so a repeat
-- finds its row and changes nothing.
create table billing_events (
  org_id            text        not null check (org_id <> ''),
  event_id          text        not null unique check (event_id ~ '^evt_[A-Za-z0-9]+$'),
  type              text        not null,
  stripe_created_at timestamptz not null,
  -- false when the event was older than the change already applied.
  applied           boolean     not null,
  received_at       timestamptz not null default now(),
  primary key (org_id, event_id)
);

-- The same forced row-level security as every business table (0006).
alter table company_plans enable row level security;
alter table company_plans force  row level security;
create policy tenant_isolation on company_plans for all to stockroom_app
  using      (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table billing_checkout_sessions enable row level security;
alter table billing_checkout_sessions force  row level security;
create policy tenant_isolation on billing_checkout_sessions for all to stockroom_app
  using      (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table billing_events enable row level security;
alter table billing_events force  row level security;
create policy tenant_isolation on billing_events for all to stockroom_app
  using      (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

grant select, insert, update on company_plans to stockroom_app;
grant select, insert on billing_checkout_sessions to stockroom_app;
grant update (subscription_id, completed_at) on billing_checkout_sessions to stockroom_app;
grant select, insert on billing_events to stockroom_app;
revoke truncate on company_plans, billing_checkout_sessions, billing_events from current_user;

-- The ONE narrow lookup for the webhook. Stripe's request comes with no
-- signed-in user, so no company is set and forced row-level security shows
-- the webhook nothing. This function runs as its owner (SECURITY DEFINER) and
-- returns exactly one thing: the company a Checkout session we created (or
-- the subscription it started) belongs to. No other column, no list, nothing
-- for an id we never recorded. The webhook then sets that company with
-- forTenant and does everything else under row-level security.
--
-- It takes ids only from an event whose signature was already verified, and
-- the tenant matrix test allows this function and no other SECURITY DEFINER one.
create function billing_company_for(p_session_id text, p_subscription_id text)
  returns text
  language sql
  stable
  security definer
  -- A fixed search_path, so nobody can slip in their own billing_checkout_sessions.
  set search_path = public, pg_temp
as $$
  select org_id from public.billing_checkout_sessions
   where (p_session_id is not null and session_id = p_session_id)
      or (p_subscription_id is not null and subscription_id = p_subscription_id)
   limit 1
$$;
revoke all on function billing_company_for(text, text) from public;
grant execute on function billing_company_for(text, text) to stockroom_app;
