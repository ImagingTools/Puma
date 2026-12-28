/**
	The test servers of the suites: PumaServerPgTest on PostgreSQL and PumaServerSlTest on SQLite. Both are the TestServer
	of the node test kit of ImtCore (Tests/NodeTestKit), with the session lifetimes and the database of the suite in the
	settings of the server and a check of its log for database errors.
*/

import { spawn } from 'node:child_process';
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


function EscapeXml(text)
{
	return String(text)
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}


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

		this.WriteSettings();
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


	/**
		The groups of parameters the run needs in the settings file: their ids and their contents. The other settings of the
		file stay as they are.
	*/
	GetSettingsGroups()
	{
		const { accessTokenLifetime, sessionLifetime } = this.suite.server.sessions;
		Log(`Sessions: access token ${accessTokenLifetime} s, session ${sessionLifetime} s`);

		const retVal = {
			Sessions: `<Parameter Id="AccessTokenLifetime" Text="${accessTokenLifetime}"/>`
				+ `<Parameter Id="SessionLifetime" Text="${sessionLifetime}"/>`,
		};

		return retVal;
	}


	/** The server reads its settings at its start. */
	WriteSettings()
	{
		const isExisting = fs.existsSync(this.SettingsPath);
		let settings = isExisting ? fs.readFileSync(this.SettingsPath, 'utf8') : EMPTY_SETTINGS;
		for (const [id, parameters] of Object.entries(this.GetSettingsGroups())){
			settings = settings.replace(new RegExp(`<Parameter Id="${id}">[\\s\\S]*?</Parameters>\\s*</Parameter>\\s*`), '');

			const endIndex = settings.lastIndexOf('</Parameters>');
			if (endIndex < 0){
				throw new Error(`${this.SettingsPath} has no parameters`);
			}

			const group = `<Parameter Id="${id}"><Parameters>${parameters}</Parameters></Parameter>\n`;
			settings = settings.slice(0, endIndex) + group + settings.slice(endIndex);
		}

		fs.mkdirSync(path.dirname(this.SettingsPath), { recursive: true });
		fs.writeFileSync(this.SettingsBackupPath, isExisting ? fs.readFileSync(this.SettingsPath) : '');
		fs.writeFileSync(this.SettingsPath, settings);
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


/**
	The lock of the API tests of Puma and ProLife on one Windows machine: both use the same PumaServerPgTest, its settings
	and its database, so only one run may have them. The lock is the one of Enter-TestServerLock (PumaTestKit/TestStages.ps1),
	held by a PowerShell process until its input ends. The end of this process ends the input too, so a killed run leaves no
	lock.
*/
class TestServerLock
{
	constructor(suiteRoot)
	{
		this.scriptPath = path.resolve(suiteRoot, '..', 'PumaTestKit', 'TestStages.ps1');
		this.holderProcess = null;
	}


	async Enter()
	{
		const script = `$ErrorActionPreference = 'Stop'; . '${this.scriptPath.replaceAll("'", "''")}'; `
			+ "try { $lock = Enter-TestServerLock } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }; "
			+ "'entered'; [void][Console]::In.ReadLine(); $lock.ReleaseMutex()";
		const holderProcess = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { stdio: 'pipe' });

		const errors = [];
		holderProcess.stderr.on('data', (data) => errors.push(data));
		const isEntered = await new Promise((resolve, reject) => {
			holderProcess.stdout.once('data', () => resolve(true));
			holderProcess.once('close', () => resolve(false));
			holderProcess.once('error', reject);
		});
		if (!isEntered){
			throw new Error(Buffer.concat(errors).toString().trim() || 'The lock of the test server could not be taken');
		}

		this.holderProcess = holderProcess;
	}


	async Leave()
	{
		if (this.holderProcess === null){
			return;
		}

		const closed = new Promise((resolve) => this.holderProcess.once('close', resolve));
		this.holderProcess.stdin.end();
		await closed;

		this.holderProcess = null;
	}
}


class PostgresTestServer extends PumaTestServer
{
	constructor(suite, suiteRoot, options)
	{
		super(suite, suiteRoot, options);

		this.lock = new TestServerLock(suiteRoot);
	}


	/** The lock is taken before anything else: the settings and the database may belong to another run until then. */
	async Prepare()
	{
		if (process.platform === 'win32'){
			await this.lock.Enter();
		}

		await super.Prepare();
	}


	async Finish()
	{
		await super.Finish();
		await this.lock.Leave();
	}


	async Kill()
	{
		await super.Kill();
		await this.lock.Leave();
	}


	/**
		The name of the database in the settings file does not matter: the server gets the one of the suite for the run, so
		a developer or an agent may use the test server on another database.
	*/
	ReadPersistedDatabaseSettings(spec, settingsFolder)
	{
		const { DatabaseName, ...retVal } = super.ReadPersistedDatabaseSettings(spec, settingsFolder);

		return retVal;
	}


	/** The server connects to the database the runner has dropped, with the same credentials. */
	GetSettingsGroups()
	{
		const { host, port, user, password, name } = this.databaseSettings;
		const attributes = {
			DatabasePath: '',
			DatabaseConnectionFlags: 'noSecurity',
			...this.ReadPersistedDatabaseSettings(this.suite.server, this.settingsFolder),
			Id: this.suite.server.settings.persistedDatabase.parameterId,
			Host: host,
			Port: port,
			DatabaseName: name,
			UserName: user,
			Password: password ?? '',
		};
		const attributesText = Object.entries(attributes).map(([attribute, value]) => `${attribute}="${EscapeXml(value)}"`).join(' ');

		return { ...super.GetSettingsGroups(), Database: `<Parameter ${attributesText}/>` };
	}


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
