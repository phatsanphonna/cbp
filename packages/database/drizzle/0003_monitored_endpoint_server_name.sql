ALTER TABLE "cbp_monitored_endpoints" DROP CONSTRAINT "cbp_monitored_endpoints_endpoint_unique";--> statement-breakpoint
ALTER TABLE "cbp_monitored_endpoints" ADD COLUMN "server_name" text;--> statement-breakpoint
ALTER TABLE "cbp_monitored_endpoints" ADD CONSTRAINT "cbp_monitored_endpoints_endpoint_server_name_unique" UNIQUE NULLS NOT DISTINCT("endpoint","server_name");