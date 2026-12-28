/**
	The test servers of the suites: PumaServerPgTest on PostgreSQL and PumaServerSlTest on SQLite. Both are the TestServer
	of the node test kit of ImtCore (Tests/NodeTestKit), with the session lifetimes of the suite in the settings of the
	server and a check of its log for database errors.
*/

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';


/** The node test kit comes from the ImtCore checkout of IMTCOREDIR, so there is no path to it and no copy of it here. */
if (!process.env.IMTCOREDIR){
	throw new Error('IMTCOREDIR is not set: it names the ImtCore checkout that holds Tests/NodeTestKit');
}

const kitUrl = pathToFileURL(path.join(process.env.IMTCOREDIR, 'Tests', 'NodeTestKit', 'index.mjs')).href;
const { Log, TestServer } = await import(kitUrl);

export { Log };


/** The tables Puma cannot answer without. The server opens its port before the migration that creates them is committed. */
const REQUIRED_TABLES = ['Users', 'Roles', 'UserGroups'];

/**
	The messages of the ImtCore database engine and of the Qt SQL drivers, which are in English on every system. The
	localized messages of PostgreSQL are not listed: its notices, such as "already exists, skipping", are routine.
*/
const DATABASE_ERROR_PATTERN = /sqlError Occured|Database query failed|QPSQL: |Unable to (execute statement|prepare statement|fetch row|create query|bind)/;

const EMPTY_SETTINGS = '<?xml version="1.0" encoding="UTF-8"?>\n'
	+ '<Acf>\n<AcfHeader><VersionInfos><Version Id="0" Number="6435" Description="ACF"/></VersionInfos></AcfHeader>\n'
	+ '<Parameters>\n</Parameters>\n</Acf>\n';


class PumaTestServer extends TestServer
{
	get GraphQlUrl()
	{
		return `${this.HttpUrl}/Puma/graphql`;
	}


	get SettingsPath()
	{
		return path.join(this.settingsFolder, this.suite.server.settings.file);
	}


	/** The settings file as it was before the run. It is empty if there was none. */
	get SettingsBackupPath()
	{
		return `${this.SettingsPath}.before-tests`;
	}


	/**
		A run that was killed leaves its settings and their backup behind. They are restored first, so that the backup
		of this run is again the file of the developer.
	*/
	async Prepare()
	{
		this.settingsFolder = this.ResolveSettingsFolder(this.suite.server);
		this.RestoreSettings();

		await super.Prepare();

		this.WriteSessionLifetimes();
	}


	/**
		Waits for the port, then for the tables and only then sends requests: a request that arrives during the migration
		fails.
	*/
	async WaitForServer()
	{
		const { server } = this.suite;
		const { timeoutSeconds } = server.readiness;
		await this.WaitForProgram({ ...server, readiness: { timeoutSeconds } }, () => this.serverProcess !== null);
		await this.VerifyServerDatabase(this.databaseSettings, timeoutSeconds);

		await super.WaitForServer();
	}


	/** A server that is left running has read its settings already. */
	async Finish()
	{
		await super.Finish();

		this.RestoreSettings();
	}


	async Kill()
	{
		await super.Kill();

		if (this.settingsFolder !== null){
			this.RestoreSettings();
		}
	}


	/** The server reads the lifetimes at its start. The other settings of the file, such as the database, stay as they are. */
	WriteSessionLifetimes()
	{
		const { accessTokenLifetime, sessionLifetime } = this.suite.server.sessions;
		const sessions = '<Parameter Id="Sessions"><Parameters>'
			+ `<Parameter Id="AccessTokenLifetime" Text="${accessTokenLifetime}"/>`
			+ `<Parameter Id="SessionLifetime" Text="${sessionLifetime}"/>`
			+ '</Parameters></Parameter>\n';

		const isExisting = fs.existsSync(this.SettingsPath);
		const settings = isExisting ? fs.readFileSync(this.SettingsPath, 'utf8') : EMPTY_SETTINGS;
		const otherSettings = settings.replace(/<Parameter Id="Sessions">[\s\S]*?<\/Parameters>\s*<\/Parameter>\s*/, '');
		const endIndex = otherSettings.lastIndexOf('</Parameters>');
		if (endIndex < 0){
			throw new Error(`${this.SettingsPath} has no parameters`);
		}

		fs.mkdirSync(path.dirname(this.SettingsPath), { recursive: true });
		fs.writeFileSync(this.SettingsBackupPath, isExisting ? fs.readFileSync(this.SettingsPath) : '');
		fs.writeFileSync(this.SettingsPath, otherSettings.slice(0, endIndex) + sessions + otherSettings.slice(endIndex));
		Log(`Sessions: access token ${accessTokenLifetime} s, session ${sessionLifetime} s`);
	}


	RestoreSettings()
	{
		if (!fs.existsSync(this.SettingsBackupPath)){
			return;
		}

		if (fs.statSync(this.SettingsBackupPath).size > 0){
			fs.copyFileSync(this.SettingsBackupPath, this.SettingsPath);
		}
		else {
			fs.rmSync(this.SettingsPath, { force: true });
		}

		fs.rmSync(this.SettingsBackupPath);
	}


	/**
		Whether the output of the server has no database error. The server can answer every request correctly while it
		loses data behind them, and its log is the only place that shows it. An output without a line of the server fails
		too: a check that finds nothing to read must not pass.
	*/
	CheckLog()
	{
		const lines = TestServer.OUTPUT_FILES
			.flatMap((name) => fs.readFileSync(path.join(this.resultsDir, name), 'utf8').split('\n'))
			.filter((line) => line.trim() !== '' && !line.startsWith('[test-server]'));
		if (lines.length === 0){
			Log('The server wrote no log');

			return false;
		}

		const errors = lines.filter((line) => DATABASE_ERROR_PATTERN.test(line));
		for (const line of errors.slice(0, 20)){
			Log(`Database error: ${line.trim()}`);
		}

		Log(`Database errors in the server log: ${errors.length}`);

		return errors.length === 0;
	}
}


class PostgresTestServer extends PumaTestServer
{
	async CheckServerDatabase(databaseSettings)
	{
		await super.CheckServerDatabase(databaseSettings);

		const client = this.CreateDatabaseClient(databaseSettings.name, databaseSettings);
		await client.connect();
		try {
			const result = await client.query(
				"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)",
				[REQUIRED_TABLES]
			);
			if (result.rows.length !== REQUIRED_TABLES.length){
				throw new Error(`${databaseSettings.name} has no tables ${REQUIRED_TABLES.join(', ')}: the server did not migrate it`);
			}
		}
		finally {
			await client.end();
		}
	}
}


/** The database is a file in the settings folder. It belongs to the run files of the suite, which are removed before the run. */
class SqliteTestServer extends PumaTestServer
{
	ResolveDatabaseSettings(spec, databaseName, settingsFolder)
	{
		const retVal = {
			name: databaseName,
			host: 'SQLite',
			port: path.join(settingsFolder, this.suite.database.file),
			user: 'the user of the run',
		};

		return retVal;
	}


	async DropDatabase()
	{
	}


	async CheckServerDatabase()
	{
		const databasePath = path.join(this.settingsFolder, this.suite.database.file);
		if (!fs.existsSync(databasePath) || fs.statSync(databasePath).size === 0){
			throw new Error(`The server did not create ${databasePath}`);
		}
	}
}


export function CreateTestServer(suite, suiteRoot, options)
{
	const ServerClass = (suite.database.type === 'sqlite') ? SqliteTestServer : PostgresTestServer;

	return new ServerClass(suite, suiteRoot, options);
}
