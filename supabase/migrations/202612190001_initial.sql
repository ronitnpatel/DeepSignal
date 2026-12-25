create table markets (
  id bigint generated always as identity primary key,
  provider text not null,
  provider_market_id text not null,
  question text not null,
  description text,
  category text,
  closes_at timestamptz,
  unique (provider, provider_market_id)
);
create table market_outcomes (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets(id),
  label text not null,
  resolved_value numeric,
  resolved_at timestamptz,
  unique (market_id, label)
);
create table market_snapshots (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets(id),
  observed_at timestamptz not null,
  provider text not null,
  probability double precision check (probability between 0 and 1),
  volume_24h numeric,
  liquidity numeric,
  status text not null,
  unique (market_id, observed_at)
);
create index market_snapshots_market_time on market_snapshots(market_id, observed_at desc);
create table market_activity (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets(id),
  observed_at timestamptz not null,
  activity_type text not null,
  data jsonb not null
);
create index market_activity_market_time on market_activity(market_id, observed_at desc);
create table anomaly_events (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets(id),
  detected_at timestamptz not null,
  score double precision,
  components jsonb not null
);
create index anomaly_events_market_time on anomaly_events(market_id, detected_at desc);
create table research_reports (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets(id),
  generated_at timestamptz not null,
  model text not null,
  information_cutoff timestamptz not null,
  report jsonb not null,
  check (information_cutoff <= generated_at)
);
create index research_reports_market_time on research_reports(market_id, generated_at desc);
create table agent_executions (
  id bigint generated always as identity primary key,
  report_id bigint references research_reports(id),
  stage text not null,
  status text not null,
  started_at timestamptz not null,
  duration_ms integer,
  output jsonb
);
create table forecasts (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets(id),
  report_id bigint references research_reports(id),
  predicted_at timestamptz not null,
  information_cutoff timestamptz not null,
  market_probability double precision not null check (market_probability between 0 and 1),
  ai_probability double precision check (ai_probability between 0 and 1),
  confidence text,
  model text,
  resolved_at timestamptz,
  outcome integer check (outcome in (0,1)),
  evaluation_status text not null default 'pending',
  check (information_cutoff <= predicted_at)
);
create index forecasts_market_time on forecasts(market_id, predicted_at desc);
create table evaluation_results (
  id bigint generated always as identity primary key,
  forecast_id bigint not null references forecasts(id),
  evaluated_at timestamptz not null,
  brier_score double precision,
  log_loss double precision
);
