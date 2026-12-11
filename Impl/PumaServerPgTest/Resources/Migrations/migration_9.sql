-- The address and the contacts of an organization (ImtCore: imtauth::ITenantInfo::ContactInfo), edited in the editor of the
-- organization. The organizations make the table when it is missing, with these columns: an existing table gets them here.
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM information_schema.tables
		WHERE table_schema = current_schema()
			AND table_name = 'Tenants'
	) THEN
		ALTER TABLE "Tenants" ADD COLUMN IF NOT EXISTS "Country" TEXT NOT NULL DEFAULT '';
		ALTER TABLE "Tenants" ADD COLUMN IF NOT EXISTS "PostalCode" TEXT NOT NULL DEFAULT '';
		ALTER TABLE "Tenants" ADD COLUMN IF NOT EXISTS "City" TEXT NOT NULL DEFAULT '';
		ALTER TABLE "Tenants" ADD COLUMN IF NOT EXISTS "Street" TEXT NOT NULL DEFAULT '';
		ALTER TABLE "Tenants" ADD COLUMN IF NOT EXISTS "Email" TEXT NOT NULL DEFAULT '';
		ALTER TABLE "Tenants" ADD COLUMN IF NOT EXISTS "Website" TEXT NOT NULL DEFAULT '';
	END IF;
END
$$;
