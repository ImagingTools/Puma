-- The messages and the order requests between the organizations are removed (ImagingTools/ImtCore#1419).
-- Their tables were made at the first access of a server, so a database may have both, one or none of them.
DROP TABLE IF EXISTS "ContractOrderRequests";
DROP TABLE IF EXISTS "ContractMessages";

-- The type of their notifications is not declared any more: the notification center would show its raw ID.
-- The table of the notifications is made by the notification center, before or after this migration.
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM information_schema.tables
		WHERE table_schema = current_schema()
			AND table_name = 'UserNotifications'
	) THEN
		DELETE FROM "UserNotifications" WHERE "TypeId" = 'imtauth.CrossTenantMessageReceived';
	END IF;
END
$$;
