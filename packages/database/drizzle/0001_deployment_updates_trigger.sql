-- Wakes the web app's live deployment view (LISTEN cbp_deployment_updates).
create or replace function cbp_notify_deployment_update() returns trigger language plpgsql as $$
  begin
    perform pg_notify('cbp_deployment_updates', '');
    return null;
  end;
$$;
--> statement-breakpoint
create or replace trigger cbp_deployment_updates
  after insert or update of status, detail, log or delete on cbp_deployment_jobs
  for each row execute function cbp_notify_deployment_update();
