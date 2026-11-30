import { openDatabase } from '../src/index.js';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/bun-sql/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { fileURLToPath } from 'node:url';
import { upgradeLegacySchema } from './legacy-upgrade.js';

const webPassword = Bun.env.CBP_DATABASE_WEB_PASSWORD;
if (webPassword !== undefined && !/^[A-Za-z0-9_-]{32,128}$/.test(webPassword)) {
  throw new Error('CBP_DATABASE_WEB_PASSWORD must be 32 to 128 URL-safe characters');
}

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

const db = openDatabase();
try {
  const [schema] = await db.$client`
    select
      to_regclass('drizzle.__drizzle_migrations') is not null as tracked,
      (select count(*)::int
        from unnest(array[
          'cbp_auth_user', 'cbp_auth_session', 'cbp_auth_account', 'cbp_auth_verification',
          'cbp_hosts', 'cbp_certificates', 'cbp_deployments'
        ]) as core(name)
        where to_regclass('public.' || name) is not null) as present
  `;
  if (!schema.tracked && schema.present === 7) {
    // A database created before migrations: catch it up, then record the baseline as applied.
    await upgradeLegacySchema(db);
    const [baseline] = readMigrationFiles({ migrationsFolder });
    await db.transaction(async (tx) => {
      await tx.execute(sql`create schema if not exists drizzle`);
      await tx.execute(sql`create table if not exists drizzle.__drizzle_migrations (
        id serial primary key, hash text not null, created_at bigint
      )`);
      await tx.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at)
        values (${baseline.hash}, ${baseline.folderMillis})`);
    });
  } else if (!schema.tracked && schema.present !== 0) {
    throw new Error(
      'The CBP database has an incomplete base schema. Restore a complete database before upgrading.',
    );
  }
  await migrate(db, { migrationsFolder });

  if (webPassword) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('cbp.web_password', ${webPassword}, true)`);
      await tx.execute(sql`do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'cbp_web') then
          create role cbp_web;
        end if;
        execute format('alter role cbp_web login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls password %L',
          current_setting('cbp.web_password'));
      end $$`);
      await tx.execute(sql`grant usage on schema public to cbp_web`);
      await tx.execute(sql`grant select, insert, update, delete on
        public.cbp_auth_user, public.cbp_auth_session, public.cbp_auth_account, public.cbp_auth_verification,
        public.cbp_hosts, public.cbp_host_agents, public.cbp_certificates, public.cbp_certificate_versions, public.cbp_deployments,
        public.cbp_user_groups, public.cbp_user_group_members, public.cbp_user_group_permissions,
        public.cbp_user_permissions, public.cbp_asset_owners, public.cbp_asset_access
        to cbp_web`);
      await tx.execute(
        sql`grant usage, select on sequence public.cbp_user_groups_id_seq to cbp_web`,
      );
      await tx.execute(sql`grant select, insert on public.cbp_acme_accounts to cbp_web`);
      await tx.execute(sql`grant select, insert, delete on public.cbp_acme_challenges to cbp_web`);
      await tx.execute(sql`grant select, insert, update on public.cbp_controller_status,
        public.cbp_deployment_jobs, public.cbp_notification_channels to cbp_web`);
      await tx.execute(
        sql`grant delete on public.cbp_deployment_jobs, public.cbp_deployment_runs to cbp_web`,
      );
      await tx.execute(
        sql`grant select, insert on public.cbp_deployment_runs, public.cbp_audit_events to cbp_web`,
      );
      await tx.execute(sql`grant select, insert, update on public.cbp_alerts to cbp_web`);
      await tx.execute(sql`grant select, insert, update on public.cbp_alert_deliveries to cbp_web`);
      await tx.execute(sql`grant delete on public.cbp_notification_channels to cbp_web`);
      await tx.execute(
        sql`grant select, insert, update, delete on public.cbp_monitored_endpoints to cbp_web`,
      );
    });
  }
} finally {
  await db.$client.close();
}
