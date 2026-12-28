-- The organizations that created the users (ImagingTools/ImtCore#1457). An organization changes and removes only the accounts it
-- created, and that is recorded since 2026-12-17 as a binding 'CreatedUsers': the users created before have none, so their
-- organizations could not manage them any more. The creator is taken over where the data tell it: another user wrote the first
-- revision of the user, and the user became a member of the organization at that moment, as a server adds the users an
-- organization creates since 2026-06-12. Who registered himself, was invited or came with an import stays without a creator:
-- only the user and the system administrator change such an account.
DO $$
BEGIN
	-- The servers make the tables by themselves, so a new database has none of them yet
	IF to_regclass('"Users"') IS NULL OR to_regclass('"TenantMemberships"') IS NULL THEN
		RETURN;
	END IF;

	IF to_regclass('"TenantEntityBindings"') IS NULL THEN
		CREATE TABLE "TenantEntityBindings"
		(
			"Id"              TEXT PRIMARY KEY,
			"TenantId"        TEXT NOT NULL,
			"TenantType"      INTEGER NOT NULL DEFAULT 0,
			"EntityType"      TEXT NOT NULL,
			"EntityId"        TEXT NOT NULL,
			"CreatedAt"       TIMESTAMP WITHOUT TIME ZONE NOT NULL,
			"CreatedByUserId" TEXT,
			CONSTRAINT "UQ_TenantEntityBindings_Tenant_Type_Entity" UNIQUE ("TenantId", "EntityType", "EntityId")
		);

		CREATE INDEX "IX_TenantEntityBindings_TenantId" ON "TenantEntityBindings" ("TenantId");
		CREATE INDEX "IX_TenantEntityBindings_EntityType_EntityId" ON "TenantEntityBindings" ("EntityType", "EntityId");
		CREATE INDEX "IX_TenantEntityBindings_EntityId" ON "TenantEntityBindings" ("EntityId");
	-- The tables made in June 2026 hold the IDs as UUIDs; the server makes the same change to them later
	ELSIF EXISTS (SELECT 1 FROM pg_attribute
		WHERE attrelid = to_regclass('"TenantEntityBindings"') AND attname = 'EntityId' AND atttypid = 'uuid'::regtype) THEN
		ALTER TABLE "TenantEntityBindings"
			DROP CONSTRAINT IF EXISTS "FK_TenantEntityBindings_TenantId",
			ALTER COLUMN "Id" DROP DEFAULT,
			ALTER COLUMN "Id" TYPE TEXT,
			ALTER COLUMN "TenantId" TYPE TEXT,
			ALTER COLUMN "EntityId" TYPE TEXT,
			ALTER COLUMN "CreatedByUserId" TYPE TEXT;
	END IF;

	-- The type of the tenant is left to its default, an organization: an older table gets the column from the server
	INSERT INTO "TenantEntityBindings" ("Id", "TenantId", "EntityType", "EntityId", "CreatedAt", "CreatedByUserId")
	SELECT gen_random_uuid()::text, MIN(membership."TenantId"::text), 'CreatedUsers', firstRevision."DocumentId"::text,
		MIN(firstRevision."TimeStamp"), MIN(firstRevision."RevisionInfo"->>'OwnerId')
	FROM "Users" firstRevision
	-- Both times are UTC; the membership is added after the user was stored, its time has no milliseconds
	JOIN "TenantMemberships" membership ON membership."UserId" = firstRevision."DocumentId"
		AND membership."JoinedAt" >= firstRevision."TimeStamp" - INTERVAL '1 second'
		AND membership."JoinedAt" <= firstRevision."TimeStamp" + INTERVAL '10 seconds'
	WHERE firstRevision."RevisionInfo"->>'RevisionNumber' = '1'
		AND COALESCE(firstRevision."RevisionInfo"->>'OwnerId', '') NOT IN ('', firstRevision."DocumentId"::text)
		-- Not a removed user
		AND EXISTS (SELECT 1 FROM "Users" currentRevision
			WHERE currentRevision."DocumentId" = firstRevision."DocumentId" AND currentRevision."State" = 'Active')
		AND NOT EXISTS (SELECT 1 FROM "TenantEntityBindings" creator
			WHERE creator."EntityType" = 'CreatedUsers' AND creator."EntityId" = firstRevision."DocumentId"::text)
	GROUP BY firstRevision."DocumentId"
	-- Two organizations at the same moment tell nothing
	HAVING COUNT(DISTINCT membership."TenantId") = 1
	ON CONFLICT ("TenantId", "EntityType", "EntityId") DO NOTHING;
END
$$;
