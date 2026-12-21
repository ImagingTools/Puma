// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { createGroupFixture } = require('./group-fixture');
const { gqlString, postGraphQl, postLocal, request, mutate } = require('./graphql');
const { createSessionClient } = require('./session-client');
const { createSuite } = require('./suite');

test('HTTP status, routing, invalid JSON and timeouts are distinguishable', async t => {
	let received;
	const server = http.createServer((req, res) => {
		if (req.url === '/wait') { return; }
		if (req.url === '/error') { return res.writeHead(500).end('{}'); }
		if (req.url === '/deny') { return res.writeHead(401).end('denied'); }
		received = { url: req.url, product: req.headers.productid, extra: req.headers.extra };
		res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"data":{"ok":true}}');
	});
	server.listen(0, 'localhost');
	t.after(() => { server.close(); server.closeAllConnections(); });
	await once(server, 'listening');
	const url = 'http://localhost:' + server.address().port;
	assert.deepEqual(await request(url + '/graphql?lang=en', 'query', null, 'A', { extra: 'B' }), { data: { ok: true } });
	assert.deepEqual(received,
		{ url: '/graphql?lang=en', product: 'A', extra: 'B' });
	assert.equal((await postGraphQl(url + '/deny', 'query')).status, 401);
	const target = { name: 'local', port: server.address().port, path: '/error' };
	await assert.rejects(postLocal(target, 'query'), /HTTP 500/);
	assert.equal((await postLocal({ ...target, path: '/deny' }, 'query')).status, 401);
	await assert.rejects(request(url + '/deny', 'query'), /Non-JSON/);
	await assert.rejects(postGraphQl(url + '/wait', 'query', null, 'A', {}, 50), /timed out/);
});

test('mutations reject partial data with errors and missing payloads', async () => {
	const data = { Save: { success: true } };
	assert.deepEqual(await mutate(async () => ({ data }), 'Save'), data.Save);
	await assert.rejects(mutate(async () => ({ data, errors: [{}] }), 'Save'), /GraphQL errors/);
	await assert.rejects(mutate(async () => ({}), 'Save'), /no data/);
});

test('a failed refresh requires an explicit refusal without credentials', async () => {
	let response;
	const client = createSessionClient({ assert, gqlString, postGraphQl: async () => response });
	const data = { RefreshToken: { ok: false } };
	response = { status: 200, json: { data } };
	assert.equal((await client.refresh()).rejected, true);
	for (response of [
		{ status: 500, json: { data } },
		{ status: 200, json: { data, errors: [{}] } },
		{ status: 200, json: { data: { RefreshToken: { ok: false, userSession: {} } } } },
		{ status: 200, json: { data: { RefreshToken: { ok: true } } } },
		{ status: 200 }
	]) {
		await assert.rejects(client.refresh(), /Invalid RefreshToken/);
	}
	assert.notEqual(await client.requestStatus(), 200);
	await assert.rejects(client.waitUntil(NaN), /invalid expiry/);
});

test('group fixtures preserve parent links, consent mode and cleanup ids per scenario', async () => {
	const queries = [];
	const gql = async query => {
		queries.push(query);
		const name = query.split(' ')[1];
		const id = query.match(/id: "([^"]+)"/)?.[1];
		return { data: { [name]: { id, tenantId: 'org', contractId: 'c', revision: 1 } } };
	};
	const options = { assert, gql, gqlString, productId: 'A' };
	const f = createGroupFixture(options);
	const owner = await f.person('owner');
	const tenant = await f.tenant('X', owner);
	const group = await f.group('child', [owner]);
	await f.setGroupMembers(group, 'child', [owner], undefined, ['parent']);
	assert.match(queries.at(-1), /parentGroups: .*"parent", direct: true/);
	for (const consent of [true, false]) {
		const contract = await f.createContract(tenant, [group], 'example', consent);
		assert.deepEqual(contract, { id: 'c', revision: 1 });
		assert(queries.at(-1).includes('personalAcceptanceRequired: ' + consent));
		assert(queries.at(-1).includes(gqlString(group) + ', kind: Group'));
	}
	assert.deepEqual(f.users, [owner.id]);
	assert.deepEqual(f.tenants, [tenant]);
	assert.deepEqual(createGroupFixture(options).users, []);
});

test('JUnit preserves failures, skips, bootstrap exceptions and empty runs', async t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puma-junit-'));
	const report = path.join(dir, 'report.xml');
	t.after(() => { fs.unlinkSync(report); fs.rmdirSync(dir); });
	const options = { name: 'Example', className: 'Test', report };
	const suite = createSuite();
	const code = await suite.runSuite(options, async () => {
		await suite.test('first', () => {});
		await suite.test('second', () => { throw new Error('expected <failure>'); });
		await suite.muted('third', 'known', () => {});
		throw new Error('example bootstrap error');
	});
	assert.equal(code, 1);
	const xml = fs.readFileSync(report, 'utf8');
	assert.match(xml, /tests="4" failures="2" skipped="1"/);
	assert.match(xml, /expected &lt;failure&gt;/);
	assert.match(xml, /suite bootstrap/);
	assert.equal(await createSuite().runSuite(options, async () => {}), 1);
	const good = createSuite();
	assert.equal(await good.runSuite(options, () => good.test('only', () => {})), 0);
});

test('a muted case cannot make the suite green', async t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puma-muted-'));
	const report = path.join(dir, 'report.xml');
	t.after(() => { fs.unlinkSync(report); fs.rmdirSync(dir); });
	const suite = createSuite();
	assert.equal(await suite.runSuite({ name: 'Muted', className: 'Test', report }, async () => {
		await suite.muted('disabled', 'known', () => {});
	}), 1);
});

test('Newman requires every selected request and rejects skipped checks', () => {
	const { checkNewman } = require('./check-newman.cjs');
	const request = { id: 'one', name: 'one' };
	const second = { id: 'one', name: 'two' };
	const collection = { item: [{ name: 'bootstrap', item: [request] }, second] };
	const execution = { cursor: { ref: 'a' }, item: request, response: {}, assertions: [{}] };
	const run = { executions: [execution], failures: [], stats: { items: { total: 1 }, assertions: { total: 1, failed: 0, pending: 0 } } };
	checkNewman({ collection, run }, 'bootstrap');
	assert.throws(() => checkNewman({ collection, run }, 'unknown'));
	assert.throws(() => checkNewman({ collection, run }));
	run.executions.push(execution);
	checkNewman({ collection, run }, 'bootstrap');
	run.stats.items.total++;
	run.stats.assertions.total++;
	assert.throws(() => checkNewman({ collection, run }));
	run.executions[1] = { ...execution, cursor: { ref: 'b' }, item: second };
	checkNewman({ collection, run });
	execution.assertions[0].skipped = true;
	assert.throws(() => checkNewman({ collection, run }));
});
