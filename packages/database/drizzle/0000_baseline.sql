CREATE TABLE "cbp_auth_account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "cbp_auth_session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "cbp_auth_user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"username" text,
	"display_username" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cbp_auth_user_email_unique" UNIQUE("email"),
	CONSTRAINT "cbp_auth_user_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "cbp_auth_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_acme_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"encrypted_key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_acme_challenges" (
	"token" text PRIMARY KEY NOT NULL,
	"key_authorization" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_alert_deliveries" (
	"alert_id" uuid NOT NULL,
	"channel_id" integer NOT NULL,
	"severity" text NOT NULL,
	"attempts" integer NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "cbp_alert_deliveries_pkey" PRIMARY KEY("alert_id","channel_id","severity")
);
--> statement-breakpoint
CREATE TABLE "cbp_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_key" text,
	"target_id" text,
	"severity" text NOT NULL,
	"message" text NOT NULL,
	"target" text NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"cleared_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cbp_asset_access" (
	"asset_kind" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"creator_id" text,
	"everyone" boolean DEFAULT false NOT NULL,
	CONSTRAINT "cbp_asset_access_asset_kind_asset_id_pk" PRIMARY KEY("asset_kind","asset_id")
);
--> statement-breakpoint
CREATE TABLE "cbp_asset_owners" (
	"asset_kind" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"user_id" text,
	"group_id" integer,
	CONSTRAINT "cbp_asset_owners_unique" UNIQUE NULLS NOT DISTINCT("asset_kind","asset_id","user_id","group_id"),
	CONSTRAINT "cbp_asset_owners_one_principal" CHECK (num_nonnulls("cbp_asset_owners"."user_id", "cbp_asset_owners"."group_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "cbp_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" text,
	"actor_name" text,
	"action" text NOT NULL,
	"route" text NOT NULL,
	"target_id" text,
	"status" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_certificate_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"certificate_id" uuid NOT NULL,
	"fullchain" text NOT NULL,
	"renewal_key" text,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain" text NOT NULL,
	"issuer" text NOT NULL,
	"owner" text,
	"group_id" integer,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"serial" text NOT NULL,
	"fingerprint" text,
	"fullchain" text,
	"sans" text[] DEFAULT '{}' NOT NULL,
	"auto_renew" boolean DEFAULT false NOT NULL,
	"auto_deploy" boolean DEFAULT false NOT NULL,
	"renewal_retry_at" timestamp with time zone,
	"renewal_error" text,
	"renewal_key" text,
	CONSTRAINT "cbp_certificates_fingerprint_unique" UNIQUE("fingerprint")
);
--> statement-breakpoint
CREATE TABLE "cbp_notification_channels" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cbp_notification_channels_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"provider" text NOT NULL,
	"destination" text NOT NULL,
	"encrypted_settings" text,
	"certificate_ids" uuid[],
	"severity" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "cbp_notification_channels_provider_destination_unique" UNIQUE("provider","destination")
);
--> statement-breakpoint
CREATE TABLE "cbp_controller_status" (
	"id" integer PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_deployment_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"deployment_id" uuid,
	"host_id" uuid,
	"host_name" text DEFAULT 'Unknown host' NOT NULL,
	"agent_hash" text,
	"method" text DEFAULT 'Agent' NOT NULL,
	"recovery" boolean DEFAULT false NOT NULL,
	"endpoint" text NOT NULL,
	"engine" text NOT NULL,
	"fullchain" text NOT NULL,
	"status" text NOT NULL,
	"detail" text,
	"log" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbp_deployment_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"certificate_id" uuid,
	"certificate_name" text DEFAULT 'Unknown certificate' NOT NULL,
	"certificate_sans" text[] DEFAULT '{}' NOT NULL,
	"certificate_fingerprint" text,
	"submitted_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "cbp_deployment_runs_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "cbp_deployments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"certificate_id" uuid NOT NULL,
	"host_id" uuid,
	"endpoint" text NOT NULL,
	"engine" text,
	"method" text NOT NULL,
	"status" text DEFAULT 'Pending' NOT NULL,
	"listener_status" text,
	"listener_address" text,
	"listener_checked_at" timestamp with time zone,
	"listener_fingerprint" text,
	"served_certificate_expires_at" timestamp with time zone,
	"served_certificate_observed_at" timestamp with time zone,
	"expected_fingerprint" text,
	CONSTRAINT "cbp_deployments_certificate_id_endpoint_unique" UNIQUE("certificate_id","endpoint")
);
--> statement-breakpoint
CREATE TABLE "cbp_host_agents" (
	"host_id" uuid PRIMARY KEY NOT NULL,
	"invite_hash" text,
	"invite_expires_at" timestamp with time zone,
	"token_hash" text
);
--> statement-breakpoint
CREATE TABLE "cbp_hosts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"appliance_type" text,
	"hostname" text,
	"fqdn" text,
	"operating_system" text,
	"architecture" text,
	"https_listeners" text,
	"last_probed_at" timestamp with time zone,
	"last_ping_at" timestamp with time zone,
	"consecutive_ping_failures" integer DEFAULT 0 NOT NULL,
	"last_ping_status" text,
	"last_ping_address" text,
	"allowed_deployment_services" text[],
	"deployment_service_versions" jsonb,
	"agent_managed" boolean DEFAULT false NOT NULL,
	"ansible_managed" boolean DEFAULT false NOT NULL,
	"agent_seen_at" timestamp with time zone,
	"ansible_run_at" timestamp with time zone,
	"ansible_succeeded" boolean,
	CONSTRAINT "cbp_hosts_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "cbp_user_group_members" (
	"group_id" integer NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "cbp_user_group_members_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "cbp_user_group_permissions" (
	"group_id" integer NOT NULL,
	"permission" text NOT NULL,
	CONSTRAINT "cbp_user_group_permissions_group_id_permission_pk" PRIMARY KEY("group_id","permission")
);
--> statement-breakpoint
CREATE TABLE "cbp_user_groups" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cbp_user_groups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	CONSTRAINT "cbp_user_groups_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "cbp_user_permissions" (
	"user_id" text NOT NULL,
	"permission" text NOT NULL,
	CONSTRAINT "cbp_user_permissions_user_id_permission_pk" PRIMARY KEY("user_id","permission")
);
--> statement-breakpoint
ALTER TABLE "cbp_auth_account" ADD CONSTRAINT "cbp_auth_account_user_id_cbp_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."cbp_auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_auth_session" ADD CONSTRAINT "cbp_auth_session_user_id_cbp_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."cbp_auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_alert_deliveries" ADD CONSTRAINT "cbp_alert_deliveries_alert_id_cbp_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."cbp_alerts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_alert_deliveries" ADD CONSTRAINT "cbp_alert_deliveries_channel_id_cbp_notification_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."cbp_notification_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_asset_access" ADD CONSTRAINT "cbp_asset_access_creator_id_cbp_auth_user_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."cbp_auth_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_asset_owners" ADD CONSTRAINT "cbp_asset_owners_user_id_cbp_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."cbp_auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_asset_owners" ADD CONSTRAINT "cbp_asset_owners_group_id_cbp_user_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."cbp_user_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_certificate_versions" ADD CONSTRAINT "cbp_certificate_versions_certificate_id_cbp_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."cbp_certificates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_certificates" ADD CONSTRAINT "cbp_certificates_group_id_cbp_user_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."cbp_user_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_deployment_jobs" ADD CONSTRAINT "cbp_deployment_jobs_run_id_cbp_deployment_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."cbp_deployment_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_deployment_jobs" ADD CONSTRAINT "cbp_deployment_jobs_deployment_id_cbp_deployments_id_fk" FOREIGN KEY ("deployment_id") REFERENCES "public"."cbp_deployments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_deployment_jobs" ADD CONSTRAINT "cbp_deployment_jobs_host_id_cbp_hosts_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."cbp_hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_deployment_runs" ADD CONSTRAINT "cbp_deployment_runs_certificate_id_cbp_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."cbp_certificates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_deployments" ADD CONSTRAINT "cbp_deployments_certificate_id_cbp_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."cbp_certificates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_deployments" ADD CONSTRAINT "cbp_deployments_host_id_cbp_hosts_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."cbp_hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_host_agents" ADD CONSTRAINT "cbp_host_agents_host_id_cbp_hosts_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."cbp_hosts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_user_group_members" ADD CONSTRAINT "cbp_user_group_members_group_id_cbp_user_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."cbp_user_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_user_group_members" ADD CONSTRAINT "cbp_user_group_members_user_id_cbp_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."cbp_auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_user_group_permissions" ADD CONSTRAINT "cbp_user_group_permissions_group_id_cbp_user_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."cbp_user_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cbp_user_permissions" ADD CONSTRAINT "cbp_user_permissions_user_id_cbp_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."cbp_auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cbp_auth_account_user_idx" ON "cbp_auth_account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "cbp_auth_session_user_idx" ON "cbp_auth_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "cbp_auth_verification_identifier_idx" ON "cbp_auth_verification" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "cbp_alerts_open_rule_idx" ON "cbp_alerts" USING btree ("rule_key") WHERE "cbp_alerts"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "cbp_asset_owners_asset_idx" ON "cbp_asset_owners" USING btree ("asset_kind","asset_id");--> statement-breakpoint
CREATE INDEX "cbp_audit_events_occurred_at_idx" ON "cbp_audit_events" USING btree ("occurred_at","id");--> statement-breakpoint
CREATE INDEX "cbp_certificate_versions_certificate_idx" ON "cbp_certificate_versions" USING btree ("certificate_id","replaced_at");--> statement-breakpoint
CREATE INDEX "cbp_deployment_jobs_run_idx" ON "cbp_deployment_jobs" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "cbp_deployment_jobs_deployment_idx" ON "cbp_deployment_jobs" USING btree ("deployment_id");--> statement-breakpoint
CREATE INDEX "cbp_deployment_jobs_host_idx" ON "cbp_deployment_jobs" USING btree ("host_id");--> statement-breakpoint
CREATE INDEX "cbp_deployment_runs_submitted_idx" ON "cbp_deployment_runs" USING btree ("submitted_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "cbp_user_group_members_user_idx" ON "cbp_user_group_members" USING btree ("user_id");