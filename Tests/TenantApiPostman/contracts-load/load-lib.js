// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
// Shared by the seed and the runner of the load suite: the database of the suite, its fixture and the GraphQL calls.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const lib = require('../ws/ws-lib');

function arg(name, fallback) {
	const index = process.argv.indexOf('--' + name);
	return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : (process.env['LOAD_' + name.toUpperCase().replace(/-/g, '_')] || fallback);
}

function findPsql() {
	const explicit = arg('psql', '');
	if (explicit) {
		return explicit;
	}

	const root = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL');
	const versions = fs.existsSync(root) ? fs.readdirSync(root).filter(v => /^\d+$/.test(v)).sort((a, b) => b - a) : [];
	for (const version of versions) {
		const candidate = path.join(root, version, 'bin', 'psql.exe');
		if (fs.existsSync(candidate)) {
			return candidate;
		}
	}

	return 'psql';
}

const db = {
	host: arg('db-host', 'localhost'),
	port: arg('db-port', '5432'),
	user: arg('db-user', 'postgres'),
	password: arg('db-password', 'root'),
	name: arg('db-name', 'puma_load'),
	psql: findPsql(),
};

// Runs SQL in the database of the suite; a script goes through a file, the result comes as rows of fields
function sql(statement, database = db.name) {
	const file = path.join(os.tmpdir(), 'contracts-load-' + process.pid + '.sql');
	fs.writeFileSync(file, statement);
	try {
		const output = execFileSync(db.psql, ['-h', db.host, '-p', db.port, '-U', db.user, '-d', database, '-v', 'ON_ERROR_STOP=1', '-q', '-At', '-F', '\t', '-f', file],
			{ env: { ...process.env, PGPASSWORD: db.password }, maxBuffer: 256 * 1024 * 1024 }).toString();
		return output.split(/\r?\n/).filter(line => line.length).map(line => line.split('\t'));
	}
	finally {
		fs.rmSync(file, { force: true });
	}
}

const sqlText = value => "'" + String(value).replace(/'/g, "''") + "'";

// The fixture lives in the database it describes: a seeded database is measured again without seeding
function readFixture() {
	const rows = sql(`SELECT "Value" FROM "LoadFixture" WHERE "Key" = 'fixture'`);
	assert.equal(rows.length, 1, 'The database is not seeded: run seed.js first');
	return JSON.parse(rows[0][0]);
}

function writeFixture(fixture) {
	sql(`CREATE TABLE IF NOT EXISTS "LoadFixture" ("Key" text PRIMARY KEY, "Value" text NOT NULL);
		INSERT INTO "LoadFixture" VALUES ('fixture', ${sqlText(JSON.stringify(fixture))}) ON CONFLICT ("Key") DO UPDATE SET "Value" = excluded."Value";`);
}

// Copies rows with new IDs (LATERAL: "(f(row)).*" would call f once for each column): every key in a row (and its own "Id", "AllocationId" and "RecordId") becomes the key of copy i.
// A UUID becomes another UUID, a contract number continues the numbers, any other text gets the suffix _i.
const cloneFunctions = `
CREATE OR REPLACE FUNCTION load_new(k text, i int) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
	SELECT CASE
		WHEN k ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN md5(k || ':' || i)::uuid::text
		WHEN k ~ '^[A-Z]+-[0-9]{4}-[0-9]+$' THEN regexp_replace(k, '[0-9]+$', (100000 + i)::text)
		ELSE k || '_' || i END
$f$;
CREATE OR REPLACE FUNCTION load_subst(t text, keys text[], i int) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE k text;
BEGIN
	FOREACH k IN ARRAY keys LOOP
		t := replace(t, k, load_new(k, i));
	END LOOP;
	RETURN t;
END
$f$;
CREATE OR REPLACE FUNCTION load_clone(tbl text, cond text, keys text[], i_from int, i_to int) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE n bigint;
BEGIN
	EXECUTE format(
		'INSERT INTO %1$I SELECT copy.* FROM (SELECT * FROM %1$I WHERE %2$s) r, generate_series($2, $3) i, '
		|| 'LATERAL jsonb_populate_record(NULL::%1$I, load_subst(to_jsonb(r)::text, '
		|| '$1 || array_remove(ARRAY[to_jsonb(r)->>''Id'', to_jsonb(r)->>''AllocationId'', to_jsonb(r)->>''RecordId''], NULL), i)::jsonb) copy', tbl, cond)
		USING keys, i_from, i_to;
	GET DIAGNOSTICS n = ROW_COUNT;
	RETURN n;
END
$f$;`;

function clone(table, condition, keys, from, to) {
	const started = Date.now();
	const rows = sql(`SELECT load_clone(${sqlText(table)}, ${sqlText(condition)}, ARRAY[${keys.map(sqlText).join(', ')}]::text[], ${from}, ${to});`);
	console.log(`  ${table}: ${rows[0][0]} rows in ${((Date.now() - started) / 1000).toFixed(1)} s`);
	return Number(rows[0][0]);
}

async function act(command, query, actor) {
	const response = await lib.gql(query, actor && actor.token, actor ? actor.product : 'Puma',
		actor && actor.server ? { 'x-server-token': actor.server } : {});
	assert.equal(response.errors, undefined, `${command}: ${JSON.stringify(response.errors)}`);
	const result = response.data && response.data[command];
	assert.ok(result, command + ' returned no payload');
	return result;
}

async function signIn(product, login, password, tenantId) {
	const actor = { product: product.product, server: product.server };
	const auth = await act('Authorization', `query { Authorization(input: { login: ${lib.gqlString(login)}, password: ${lib.gqlString(password)}, productId: ${lib.gqlString(product.product)} }) { token userId } }`, actor);
	assert.ok(auth.token, 'The user ' + login + ' must sign in');
	actor.token = auth.token;
	actor.userId = auth.userId;
	if (tenantId) {
		const selected = await act('SelectTenant', `mutation { SelectTenant(input: { tenantId: ${lib.gqlString(tenantId)} }) { ok errorMessage userSession { accessToken } } }`, actor);
		assert.ok(selected.ok, selected.errorMessage);
		actor.token = selected.userSession.accessToken;
	}
	return actor;
}

module.exports = { lib, db, sql, sqlText, readFixture, writeFixture, act, signIn, arg, cloneFunctions, clone };
