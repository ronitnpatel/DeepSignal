alter table market_snapshots add column payload jsonb;
create index research_reports_generated_at on research_reports(generated_at desc);