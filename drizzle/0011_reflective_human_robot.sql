ALTER TABLE "products" ADD COLUMN "item_name" text;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_item_name_unique" UNIQUE("item_name");