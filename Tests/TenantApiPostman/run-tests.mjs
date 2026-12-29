#!/usr/bin/env node
/**
	Runs a suite of the Puma API tests against a freshly started test server: suite.json by default, or the file of --suite.
	The suite file describes the server, its database, its session lifetimes and the steps, see README.md.

	A step is a newman collection or a Node script. The steps run one after another on the same server; the steps of a
	"parallel" group run at the same time. A failed step does not stop the run. The reports and the logs are in the results
	folder. The exit code is 0 when everything passed, 1 when a test failed, 2 when the run itself failed.
*/

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { CreateTestServer, Log } from './testServers.mjs';


const require = createRequire(import.meta.url);
const newman = require('newman');
const { checkNewman } = require('../PumaTestKit/check-newman.cjs');

const SETUP_TOKEN_PATTERN = /^imt_stp_[A-Za-z0-9_-]{32}$/;


/**
	The setup token a server needs to create its superuser (ImtCore Docs/Security/SetupToken.md), from the file
	SETUP_TOKEN_PATH names. The server removes the file once the superuser exists: then, and without the variable, there is
	no token. It is a secret and never printed.
*/
function ReadSetupToken()
{
	const tokenPath = process.env.SETUP_TOKEN_PATH;
	if (!tokenPath || !fs.existsSync(tokenPath)){
		return null;
	}

	const retVal = fs.readFileSync(tokenPath, 'utf8').split('\n')[0].trim();
	if (!SETUP_TOKEN_PATTERN.test(retVal)){
		throw new Error(`${tokenPath} does not hold a setup token`);
	}

	return retVal;
}


async function RunCollection(server, step)
{
	const reportPath = path.join(server.resultsDir, `${step.name}.json`);
	fs.rmSync(reportPath, { force: true });

	const overrides = { base_url: server.GraphQlUrl, ...server.suite.newman.environmentOverrides };
	const envVar = Object.entries(overrides).map(([key, value]) => ({ key, value }));
	const setupToken = ReadSetupToken();
	if (setupToken !== null){
		envVar.push({ key: 'setup_token', value: setupToken });
	}

	const error = await new Promise((resolve) => {
		newman.run({
			collection: path.join(server.suiteRoot, step.collection),
			environment: server.EnvironmentPath,
			envVar,
			folder: step.folder,
			reporters: ['cli', 'junit', 'json'],
			reporter: {
				junit: { export: path.join(server.resultsDir, `${step.name}.junit.xml`) },
				json: { export: reportPath },
			},
		}, resolve);
	});
	if (error){
		Log(`newman failed to run: ${error.message}`);

		return false;
	}

	/** Newman reports success for a request that was skipped or has no assertions, the check does not. */
	try {
		checkNewman(JSON.parse(fs.readFileSync(reportPath, 'utf8')), step.folder);
	}
	catch (checkError) {
		Log(`${step.name}: ${checkError.message}`);

		return false;
	}

	return true;
}


/** A script that loses cases still passes, so the suite names the number of cases a script has at least. */
function CheckTestCount(server, step)
{
	const report = fs.readFileSync(path.join(server.resultsDir, `${step.name}.junit.xml`), 'utf8');
	const count = report.match(/<testcase /g)?.length ?? 0;
	Log(`${step.name}: ${count} tests`);

	return count >= step.minimumTests;
}


/** The output of a step of a parallel group is printed when the step ends, so that the outputs do not mix. */
function RunScript(server, step, isParallel)
{
	const reportPath = path.join(server.resultsDir, `${step.name}.junit.xml`);
	fs.rmSync(reportPath, { force: true });

	const { accessTokenLifetime, sessionLifetime } = server.suite.server.sessions;
	const scriptArguments = [
		path.join(server.suiteRoot, step.script),
		'--http', server.GraphQlUrl,
		'--ws', server.WebSocketUrl,
		'--env', server.EnvironmentPath,
		'--junit', reportPath,
		'--jwt-lifetime', String(accessTokenLifetime),
		'--session-lifetime', String(sessionLifetime),
	];

	return new Promise((resolve) => {
		const output = [];
		const child = spawn(process.execPath, scriptArguments, { stdio: isParallel ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
		child.stdout?.on('data', (data) => output.push(data));
		child.stderr?.on('data', (data) => output.push(data));
		child.once('close', (code) => {
			process.stdout.write(Buffer.concat(output));
			resolve(code === 0 && CheckTestCount(server, step));
		});
	});
}


async function RunStep(server, step, isParallel = false)
{
	Log(`Running ${step.name}`);

	const startTime = Date.now();
	const retVal = await (step.collection ? RunCollection(server, step) : RunScript(server, step, isParallel));
	Log(`${step.name} ${retVal ? 'passed' : 'FAILED'} in ${((Date.now() - startTime) / 1000).toFixed(1)} s`);

	return retVal;
}


/** The names of the steps that failed. */
async function RunSteps(server, selectedNames)
{
	const groups = server.suite.steps.map((entry) => entry.parallel ?? [entry]);
	const names = groups.flat().map((step) => step.name);
	const unknownNames = selectedNames.filter((name) => !names.includes(name));
	if (unknownNames.length > 0){
		throw new Error(`No step ${unknownNames.join(', ')} in the suite; its steps are ${names.join(', ')}`);
	}

	const retVal = [];
	for (const group of groups){
		const steps = group.filter((step) => selectedNames.length === 0 || selectedNames.includes(step.name));
		const results = await Promise.all(steps.map((step) => RunStep(server, step, steps.length > 1)));
		retVal.push(...steps.filter((step, index) => !results[index]).map((step) => step.name));
	}

	return retVal;
}


async function RunSuite(server, selectedNames)
{
	await server.Prepare();

	let failedNames = [];
	try {
		await server.Start();

		failedNames = await RunSteps(server, selectedNames);
	}
	finally {
		await server.Finish();
	}

	if (!server.CheckLog()){
		failedNames.push('server log');
	}

	Log(failedNames.length === 0 ? 'All tests passed' : `Failed: ${failedNames.join(', ')}`);

	return failedNames.length === 0;
}


const { values: options } = parseArgs({
	options: {
		'suite': { type: 'string', default: 'suite.json' },
		'bin': { type: 'string' },
		'step': { type: 'string', multiple: true, default: [] },
		'results': { type: 'string' },
		'keep-server': { type: 'boolean', default: false },
		'help': { type: 'boolean', short: 'h', default: false },
	},
});

if (options.help){
	console.log(`Usage: node run-tests.mjs [options]

  --suite <file>   Suite description in this folder (default: suite.json)
  --bin <path>     Server executable (default: the newest one found under the bin search folders of the suite)
  --step <name>    Run only this step; repeatable
  --results <dir>  Where the reports and the logs go (default: results/<name of the suite>)
  --keep-server    Leave the server and the sims running after the tests, for debugging`);
	process.exit(0);
}

const suiteRoot = path.dirname(fileURLToPath(import.meta.url));
const suite = JSON.parse(fs.readFileSync(path.join(suiteRoot, options.suite), 'utf8'));
const server = CreateTestServer(suite, suiteRoot, {
	bin: options.bin,
	resultsDir: path.resolve(options.results ?? path.join(suiteRoot, 'results', suite.name)),
	keepServer: options['keep-server'],
});

process.once('SIGINT', async () => {
	await server.Kill();
	process.exit(130);
});

try {
	process.exitCode = await RunSuite(server, options.step) ? 0 : 1;
}
catch (error) {
	Log(error.message);
	await server.Kill();
	process.exitCode = 2;
}
