CREATE TABLE "admin_presence" (
	"admin_id" uuid NOT NULL,
	"tab_id" text NOT NULL,
	"path" text NOT NULL,
	"editing" boolean DEFAULT false NOT NULL,
	"away" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_presence_admin_id_tab_id_pk" PRIMARY KEY("admin_id","tab_id")
);
--> statement-breakpoint
ALTER TABLE "admin_presence" ADD CONSTRAINT "admin_presence_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_presence_updated_idx" ON "admin_presence" USING btree ("updated_at");