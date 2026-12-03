-- Document shares under contracts (ImagingTools/ImtCore#1224), as ProLife migration 28. ImtCore filters the document
-- collections by the shares of a contract: a share is unique by document, target organization and contract, and the target
-- organization decides who of it sees a received document:
-- 0 - only the members distributing the received documents, 1 - every member, 2 - the members of the target groups,
-- 3 - as the target organization decided for the contract.
-- The document collections make the table when it is missing, before or after this migration: both ways end in this table.
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.tables
		WHERE table_schema = current_schema()
			AND table_name = 'DocumentShares'
	) THEN
		CREATE TABLE "DocumentShares"
		(
			"Id"               TEXT PRIMARY KEY,
			"CollectionId"     TEXT NOT NULL,
			"EntityId"         TEXT NOT NULL,
			"EntityName"       TEXT,
			"OwnerTenantId"    TEXT NOT NULL,
			"OwnerTenantName"  TEXT,
			"TargetTenantId"   TEXT NOT NULL,
			"TargetTenantName" TEXT,
			"TargetGroupIds"   TEXT NOT NULL DEFAULT '',
			"DistributionMode" INTEGER NOT NULL DEFAULT 1,
			"ContractId"       TEXT,
			"AccessLevel"      INTEGER NOT NULL,
			"Status"           INTEGER NOT NULL,
			"ValidUntil"       TIMESTAMP WITHOUT TIME ZONE,
			"Message"          TEXT,
			"CreatedByUserId"  TEXT,
			"CreatedAt"        TIMESTAMP WITHOUT TIME ZONE NOT NULL,
			"UpdatedAt"        TIMESTAMP WITHOUT TIME ZONE
		);
	END IF;

	ALTER TABLE "DocumentShares" ADD COLUMN IF NOT EXISTS "ContractId" TEXT;

	-- The shares made before the distribution: the target groups were the only restriction
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_schema = current_schema()
			AND table_name = 'DocumentShares'
			AND column_name = 'DistributionMode'
	) THEN
		ALTER TABLE "DocumentShares" ADD COLUMN "DistributionMode" INTEGER NOT NULL DEFAULT 1;
		UPDATE "DocumentShares" SET "DistributionMode" = 2 WHERE "TargetGroupIds" <> '';
	END IF;

	ALTER TABLE "DocumentShares" DROP CONSTRAINT IF EXISTS "UQ_DocumentShares_Entity_Target";
	CREATE UNIQUE INDEX IF NOT EXISTS "UX_DocumentShares_Entity_Target_Contract" ON "DocumentShares" ("EntityId", "TargetTenantId", COALESCE("ContractId", ''));
	CREATE INDEX IF NOT EXISTS "IX_DocumentShares_TargetTenantId_Status" ON "DocumentShares" ("TargetTenantId", "Status");
	CREATE INDEX IF NOT EXISTS "IX_DocumentShares_OwnerTenantId" ON "DocumentShares" ("OwnerTenantId");
	CREATE INDEX IF NOT EXISTS "IX_DocumentShares_ContractId_EntityId" ON "DocumentShares" ("ContractId", "EntityId");
END
$$;
