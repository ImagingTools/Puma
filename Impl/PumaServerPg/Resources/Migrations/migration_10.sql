-- The lists of the users the contracts with people address (ImagingTools/ImtCore#1417): a removed draft left its list, and the
-- permissions of the users of such a list were not read completely, as its contract could not be read. The lists whose
-- contract is gone are removed. The servers make the tables by themselves, so a new database has none of them yet.
DO $$
BEGIN
	IF to_regclass('"TenantContracts"') IS NULL THEN
		RETURN;
	END IF;

	IF to_regclass('"ContractAudience"') IS NOT NULL THEN
		DELETE FROM "ContractAudience" WHERE NOT EXISTS (SELECT 1 FROM "TenantContracts" WHERE "TenantContracts"."Id" = "ContractAudience"."ContractId");
	END IF;

	IF to_regclass('"ContractAudienceRevisions"') IS NOT NULL THEN
		DELETE FROM "ContractAudienceRevisions" WHERE NOT EXISTS (SELECT 1 FROM "TenantContracts" WHERE "TenantContracts"."Id" = "ContractAudienceRevisions"."ContractId");
	END IF;
END
$$;
