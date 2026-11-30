CREATE TABLE "cbp_monitored_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"endpoint" text NOT NULL,
	"subject" text,
	"issuer" text,
	"valid_until" timestamp with time zone,
	"error" text,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cbp_monitored_endpoints_endpoint_unique" UNIQUE("endpoint")
);
