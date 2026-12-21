// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
// Measures the target times of ImtCore Docs/Organizations/PeopleContractsPlan.ru.md, 7.5 on the database seed.js made:
// a page of a list <= 200 ms, a permission check <= 20 ms, a card <= 300 ms (the median of warm requests), 50 000 users
// added to a contract <= 30 s while the other requests are still answered. With --explain it reads every query once
// and finds in the log of PostgreSQL (auto_explain, see Run-LoadTests.ps1) the plans that scan a big table.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('node:assert/strict');
const { lib, sql, sqlText, readFixture, act, signIn, arg } = require('./load-lib');
const str = lib.gqlString;

const isExplain = process.argv.includes('--explain');
const samples = isExplain ? 1 : Number(arg('samples', 15));
const warmups = isExplain ? 0 : 2;
const reportPath = arg('report', path.join(__dirname, '..', isExplain ? 'contracts-load-explain.json' : 'contracts-load-report.json'));
// --only <text>: the measurements whose names contain it (case ignored), e.g. while one of them is being fixed
const only = arg('only', '').toLowerCase();
const isSelected = name => !only || name.toLowerCase().includes(only);
const report = { mode: isExplain ? 'explain' : 'measure', startedAt: new Date().toISOString(), measurements: [], operations: [], plans: [] };

// The ID seed.js gave to copy i of a row
const copyId = (id, i) => {
	const hex = crypto.createHash('md5').update(id + ':' + i).digest('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

async function timed(fn) {
	const started = process.hrtime.bigint();
	const result = await fn();
	return { ms: Number(process.hrtime.bigint() - started) / 1e6, result };
}

// The median of warm requests against the target; the size of the answer must not grow with the list
async function measure(name, targetMs, fn, maxBytes = 0) {
	if (!isSelected(name)) {
		return;
	}
	await lib.test(name, async () => {
		for (let i = 0; i < warmups; ++i) {
			await fn();
		}
		const times = [];
		let bytes = 0;
		for (let i = 0; i < samples; ++i) {
			const { ms, result } = await timed(fn);
			times.push(ms);
			bytes = Buffer.byteLength(JSON.stringify(result));
		}
		times.sort((a, b) => a - b);
		const row = { name, targetMs, medianMs: +percentile(times, 0.5).toFixed(1), p95Ms: +percentile(times, 0.95).toFixed(1), maxMs: +times[times.length - 1].toFixed(1), bytes };
		report.measurements.push(row);
		console.log(`  ${row.medianMs} ms median, ${row.p95Ms} ms p95, ${bytes} bytes (target ${targetMs} ms)`);
		if (!isExplain) {
			assert.ok(row.medianMs <= targetMs, `${name}: the median ${row.medianMs} ms is above ${targetMs} ms`);
			if (maxBytes) {
				assert.ok(bytes <= maxBytes, `${name}: ${bytes} bytes, a page must stay under ${maxBytes}`);
			}
		}
	});
}

// A long operation with requests of another user running beside it: both are reported
async function operation(name, targetMs, fn, probe, probeTargetMs) {
	let result;
	if (!isSelected(name)) {
		return result;
	}
	await lib.test(name, async () => {
		const latencies = [];
		let isDone = false;
		const started = process.hrtime.bigint();
		const running = fn().finally(() => { isDone = true; });
		const probing = (async () => {
			while (!isDone) {
				const { ms } = await timed(probe);
				latencies.push(ms);
				await lib.delay(100);
			}
		})();
		result = await running;
		const ms = Number(process.hrtime.bigint() - started) / 1e6;
		await probing;
		latencies.sort((a, b) => a - b);
		const row = { name, targetMs, ms: Math.round(ms), probes: latencies.length,
			probeMedianMs: latencies.length ? +percentile(latencies, 0.5).toFixed(1) : null,
			probeMaxMs: latencies.length ? +latencies[latencies.length - 1].toFixed(1) : null, probeTargetMs };
		report.operations.push(row);
		console.log(`  ${row.ms} ms (target ${targetMs}); ${row.probes} requests beside it: median ${row.probeMedianMs} ms, max ${row.probeMaxMs} ms`);
		if (!isExplain) {
			assert.ok(ms <= targetMs, `${name}: ${Math.round(ms)} ms, above ${targetMs} ms`);
			assert.ok(row.probeMaxMs === null || row.probeMaxMs <= probeTargetMs, `${name}: a request beside it waited ${row.probeMaxMs} ms`);
		}
	});
	return result;
}

function checked(payload, what) {
	assert.ok(!payload.errorMessage, what + ': ' + payload.errorMessage);
	return payload;
}

// --- The plans PostgreSQL logged (auto_explain, JSON format) since the given offset of its log

function logFile() {
	const directory = arg('pg-log-dir', '');
	if (!directory || !fs.existsSync(directory)) {
		return null;
	}
	const files = fs.readdirSync(directory).filter(f => f.endsWith('.log')).map(f => path.join(directory, f));
	files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
	return files[0] || null;
}

function readPlans(file, offset) {
	const text = fs.readFileSync(file).subarray(offset).toString('utf8');
	const plans = [];
	for (const entry of text.split(/\r?\n(?=\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/)) {
		const match = /duration: ([\d.]+) ms\s+plan:\r?\n([\s\S]*)$/.exec(entry);
		if (!match) {
			continue;
		}
		try {
			plans.push({ ms: Number(match[1]), plan: JSON.parse(match[2].split(/\r?\n/).map(line => line.replace(/^\t/, '')).join('\n')) });
		}
		catch (error) {
			// A plan cut by the rotation of the log is no plan
		}
	}
	return plans;
}

function scans(node, out = []) {
	if (node['Node Type'] === 'Seq Scan') {
		out.push({ table: node['Relation Name'], rows: node['Plan Rows'] });
	}
	for (const child of node.Plans || []) {
		scans(child, out);
	}
	return out;
}

const normalize = query => query.replace(/'(?:[^']|'')*'/g, '?').replace(/\b\d+\b/g, '?').replace(/\s+/g, ' ').trim();

function analyzePlans(file, offset, bigTables) {
	const statements = new Map();
	for (const { ms, plan } of readPlans(file, offset)) {
		const query = normalize(plan['Query Text'] || '');
		const entry = statements.get(query) || { query, count: 0, maxMs: 0, totalMs: 0, seqScans: new Set() };
		entry.count += 1;
		entry.maxMs = Math.max(entry.maxMs, ms);
		entry.totalMs += ms;
		for (const scan of scans(plan.Plan || {})) {
			if (bigTables.has(scan.table)) {
				entry.seqScans.add(scan.table);
			}
		}
		statements.set(query, entry);
	}
	return [...statements.values()].map(e => ({ ...e, seqScans: [...e.seqScans], totalMs: +e.totalMs.toFixed(1), maxMs: +e.maxMs.toFixed(1) }));
}

lib.runSuite({ name: 'Contract load', className: isExplain ? 'ContractsLoadExplain' : 'ContractsLoad', junitFile: isExplain ? 'junit-report-contracts-load-explain.xml' : 'junit-report-contracts-load.xml' }, async () => {
	let log = null;
	let logOffset = 0;
	let bigTables = new Set();
	try {
		const fx = readFixture();
		const { X, B, users, contracts, stamp, password } = fx;
		const product = fx.product;
		bigTables = new Set(sql(`SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND reltuples > 10000`).map(r => r[0]));
		log = isExplain ? logFile() : null;
		logOffset = log ? fs.statSync(log).size : 0;
		if (isExplain) {
			assert.ok(log, 'The log of PostgreSQL is needed: --pg-log-dir');
		}

		const xActor = await signIn(product, users.x.login, password, X);
		const bActor = await signIn(product, users.b.login, password, B);
		const groupedActor = await signIn(product, users.grouped.login, password, X);
		const memberLogin = i => `${users.member.login}_${i}`;
		const listFields = 'contracts { id number name state isMember memberState updatedAt } totalCount errorMessage';
		const list = (actor, tenantId, extra) => act('GetContracts', `query { GetContracts(input: { tenantId: ${str(tenantId)}${extra} }) { ${listFields} } }`, actor);
		const total = Number(sql(`SELECT count(*) FROM "TenantContracts" WHERE "InitiatorTenantId" = ${sqlText(X)}`)[0][0]);
		console.log(`X: ${total} contracts; big tables: ${[...bigTables].join(', ')}`);

		// --- Lists, a page at a time
		await measure('X: the first page of its contracts', 200, async () => {
			const page = checked(await list(xActor, X, ', offset: 0, count: 50'), 'GetContracts');
			assert.equal(page.contracts.length, 50);
			assert.ok(page.totalCount >= total - 1, 'The count is of the whole list: ' + page.totalCount);
			return page;
		}, 100000);
		await measure('X: a page in the middle of its contracts', 200, async () => checked(await list(xActor, X, `, offset: ${Math.floor(total / 2)}, count: 50`), 'GetContracts'), 100000);
		const copy = Math.floor(fx.counts.signed / 2);
		await measure('X: a contract found by a part of its name', 200, async () => {
			const page = checked(await list(xActor, X, `, text: ${str(`signed ${stamp}_${copy}`)}, count: 50`), 'GetContracts');
			assert.ok(page.contracts.some(c => c.id === copyId(contracts.signed, copy)), 'The copy is found by its name');
			return page;
		}, 100000);
		await measure('X: only the sent contracts', 200, async () => checked(await list(xActor, X, ', sentOnly: true, count: 50'), 'GetContracts'), 100000);
		await measure('B: the first page of its contracts', 200, async () => checked(await list(bActor, B, ', count: 50'), 'GetContracts'), 100000);
		await measure('A member of X: the contracts of its groups', 200, async () => {
			const page = checked(await list(groupedActor, X, ', myGroupsOnly: true, count: 50'), 'GetContracts');
			assert.deepEqual(page.contracts.map(c => c.id), [contracts.internal]);
			return page;
		});
		await measure('X: its counterparties', 200, async () => checked(await act('GetCounterparties', `query { GetCounterparties(input: { tenantId: ${str(X)}, count: 20 }) { counterparties { id name activeContractCount } totalCount errorMessage } }`, xActor), 'GetCounterparties'));
		await measure('X: the candidates for a party, searched', 200, async () => checked(await act('GetContractPartyCandidates', `query { GetContractPartyCandidates(input: { tenantId: ${str(X)}, text: "Load", count: 20 }) { candidates { tenantId tenantName } totalCount errorMessage } }`, xActor), 'GetContractPartyCandidates'));
		await measure('X: the first page of its members', 200, async () => {
			const page = checked(await act('GetOrganizationMembers', `query { GetOrganizationMembers(input: { tenantId: ${str(X)}, offset: 0, count: 50 }) { rows { kind userId userName } totalCount errorMessage } }`, xActor), 'GetOrganizationMembers');
			assert.equal(page.rows.length, 50);
			return page;
		}, 100000);
		const someMember = Math.ceil(fx.counts.members * 0.43);
		await measure('X: a member found by a part of the name', 200, async () => {
			const page = checked(await act('GetOrganizationMembers', `query { GetOrganizationMembers(input: { tenantId: ${str(X)}, text: ${str(`${stamp}_${someMember}`)}, count: 50 }) { rows { kind userId userName } totalCount errorMessage } }`, xActor), 'GetOrganizationMembers');
			assert.ok(page.rows.some(r => r.userId === copyId(users.member.id, someMember)), 'The copy is found by its name');
			return page;
		}, 100000);
		await measure('X: the first page of the users connected to it', 200, async () => checked(await act('GetUserConnections', `query { GetUserConnections(input: { tenantId: ${str(X)}, offset: 0, count: 50 }) { connections { userId userName } totalCount errorMessage } }`, xActor), 'GetUserConnections'), 100000);

		// --- Cards
		await measure('X: the card of the contract in force', 300, async () => checked(await act('GetContract', `query { GetContract(input: { tenantId: ${str(X)}, contractId: ${str(contracts.signed)} }) { contract { id state revision allocations { allocationId } } errorMessage } }`, xActor), 'GetContract'));
		await measure('X: the card of a copied contract', 300, async () => {
			const card = checked(await act('GetContract', `query { GetContract(input: { tenantId: ${str(X)}, contractId: ${str(copyId(contracts.signed, copy))} }) { contract { id name state } errorMessage } }`, xActor), 'GetContract');
			assert.equal(card.contract.state, 'Active', 'The copy is a contract in force');
			return card;
		});
		await measure('X: the journal of a contract', 300, async () => checked(await act('GetContractEvents', `query { GetContractEvents(input: { tenantId: ${str(X)}, contractId: ${str(contracts.signed)} }) { events { id eventType } errorMessage } }`, xActor), 'GetContractEvents'));

		// --- Permissions of a user, by its organizations and groups
		const bInX = await signIn(product, users.b.login, password, X);
		const bSignedIn = await signIn(product, users.b.login, password);
		const permissions = actor => act('GetPermissions', `query { GetPermissions(input: { accessToken: ${str(actor.token)} }) { permissions } }`, actor);
		await measure('B in X: the permissions the contracts give', 20, async () => {
			const result = await permissions(bInX);
			assert.ok(result.permissions.includes(fx.right), 'The contracts give B the right in X: ' + JSON.stringify(result.permissions));
			return result;
		});
		await measure('A member of X: its permissions', 20, async () => permissions(groupedActor));
		// Each entry is a new session of X: its token enters X again
		let bSession = bSignedIn;
		await measure('B enters X by the contracts', 300, async () => {
			const selected = await act('SelectTenant', `mutation { SelectTenant(input: { tenantId: ${str(X)} }) { ok errorMessage userSession { accessToken } } }`, bSession);
			assert.ok(selected.ok, 'B enters X: ' + selected.errorMessage);
			bSession = { ...bSession, token: selected.userSession.accessToken };
			return selected;
		});

		// --- A contract with 50 000 users
		const command = (name, contractId, extra) => act(name, `mutation { ${name}(input: { tenantId: ${str(X)}, contractId: ${str(contractId)}${extra} }) { success revision errorMessage } }`, xActor);
		const createAudienceContract = async name => {
			const created = await act('CreateContract', `mutation { CreateContract(input: { tenantId: ${str(X)}, draft: { name: ${str(name)}, terms: "Load terms", personalAcceptanceRequired: true, parties: [{ tenantId: "list", kind: Audience }] } }) { success contractId revision errorMessage } }`, xActor);
			assert.ok(created.success, created.errorMessage);
			return created;
		};
		const probe = async () => checked(await list(bActor, B, ', count: 50'), 'GetContracts beside');

		const people = await createAudienceContract('Load people ' + stamp + (isExplain ? ' explain' : ''));
		const added = await operation(`X adds every user it created (${fx.counts.createdMembers}) to a contract`, 30000, async () => {
			const change = await act('AddContractAudience', `mutation { AddContractAudience(input: { tenantId: ${str(X)}, contractId: ${str(people.contractId)}, allCreatedUsers: true }) { success addedCount alreadyCount errorMessage } }`, xActor);
			assert.ok(change.success, change.errorMessage);
			return change;
		}, probe, 1000);
		if (added) {
			console.log(`  added ${added.addedCount}`);
		}

		const audience = extra => act('GetContractAudience', `query { GetContractAudience(input: { tenantId: ${str(X)}, contractId: ${str(people.contractId)}${extra} }) { users { userId userName state } totalCount audienceCount acceptedCount declinedCount errorMessage } }`, xActor);
		await measure('X: the first page of the users of the contract', 200, async () => {
			const page = checked(await audience(', offset: 0, count: 50'), 'GetContractAudience');
			// The copies and the user they were copied from
			assert.equal(page.audienceCount, fx.counts.createdMembers + 1, 'Every user X created is listed');
			return page;
		}, 100000);
		await measure('X: a user of the contract found by a part of the name', 200, async () => checked(await audience(`, text: ${str(`${stamp}_${Math.ceil(fx.counts.createdMembers * 0.77)}`)}, count: 50`), 'GetContractAudience'), 100000);
		await measure('X: the users of the contract who did not answer', 200, async () => checked(await audience(', state: Pending, count: 50'), 'GetContractAudience'), 100000);
		await measure('X: the candidates for the users of the contract', 200, async () => checked(await act('GetContractAudienceCandidates', `query { GetContractAudienceCandidates(input: { tenantId: ${str(X)}, contractId: ${str(people.contractId)}, text: ${str(stamp)}, count: 20 }) { candidates { userId userName isMember } totalCount errorMessage } }`, xActor), 'GetContractAudienceCandidates'), 100000);
		await measure('X: the card of the contract with its users', 300, async () => checked(await act('GetContract', `query { GetContract(input: { tenantId: ${str(X)}, contractId: ${str(people.contractId)} }) { contract { id state revision } errorMessage } }`, xActor), 'GetContract'));

		if (!isExplain) {
			// Sent and signed: every user gets the terms to accept
			const submitted = await operation('X sends the contract with its users', 30000, async () => {
				const result = await command('SubmitContract', people.contractId, `, revision: ${people.revision}`);
				assert.ok(result.success, result.errorMessage);
				return result;
			}, probe, 1000);
			await operation('X signs the contract: its users are offered the terms', 30000, async () => {
				const result = await command('SignContract', people.contractId, `, revision: ${submitted ? submitted.revision : people.revision + 1}`);
				assert.ok(result.success, result.errorMessage);
				return result;
			}, probe, 1000);

			const listed = await signIn(product, memberLogin(10), password);
			const mine = () => act('GetMyContracts', `query { GetMyContracts(input: { count: 50 }) { contracts { id memberState revision } totalCount unansweredCount errorMessage } }`, listed);
			await measure('A user of the contract: its contracts', 200, async () => {
				const page = checked(await mine(), 'GetMyContracts');
				assert.ok(page.contracts.some(c => c.id === people.contractId), 'The contract is among the contracts of its user');
				return page;
			});

			await lib.test('Users of the list accept at once, each answer is counted', async () => {
				const times = [];
				for (let i = 11; i <= 20; ++i) {
					const actor = await signIn(product, memberLogin(i), password);
					const own = checked(await act('GetMyContract', `query { GetMyContract(input: { contractId: ${str(people.contractId)} }) { myContract { revision memberState } errorMessage } }`, actor), 'GetMyContract');
					const { ms, result } = await timed(() => act('AnswerMyContract', `mutation { AnswerMyContract(input: { contractId: ${str(people.contractId)}, revision: ${own.myContract.revision}, isAccepted: true }) { success errorMessage } }`, actor));
					assert.ok(result.success, result.errorMessage);
					times.push(ms);
				}
				times.sort((a, b) => a - b);
				report.measurements.push({ name: 'A user of the contract accepts it', targetMs: 300, medianMs: +percentile(times, 0.5).toFixed(1), p95Ms: +percentile(times, 0.95).toFixed(1), maxMs: +times[times.length - 1].toFixed(1) });
				const counts = checked(await audience(', count: 1'), 'GetContractAudience');
				assert.equal(counts.acceptedCount, 10, 'Ten accepted');
				assert.ok(percentile(times, 0.5) <= 300, 'An answer takes ' + percentile(times, 0.5).toFixed(1) + ' ms');
			});

			await lib.test('A user removed from the list loses the contract at its next request', async () => {
				const removed = await act('RemoveContractAudience', `mutation { RemoveContractAudience(input: { tenantId: ${str(X)}, contractId: ${str(people.contractId)}, userIds: [${str(copyId(users.member.id, 10))}] }) { success removedCount errorMessage } }`, xActor);
				assert.ok(removed.success, removed.errorMessage);
				assert.equal(removed.removedCount, 1);
				const page = checked(await mine(), 'GetMyContracts');
				assert.ok(!page.contracts.some(c => c.id === people.contractId), 'The removed user no longer has the contract');
			});

			// The same users by their logins, as a pasted list
			const imported = await createAudienceContract('Load import ' + stamp);
			const text = Array.from({ length: fx.counts.createdMembers }, (_, i) => memberLogin(i + 1)).join('\n');
			await operation(`X imports ${fx.counts.createdMembers} users by their logins`, 30000, async () => {
				const change = await act('ImportContractAudience', `mutation { ImportContractAudience(input: { tenantId: ${str(X)}, contractId: ${str(imported.contractId)}, text: ${str(text)} }) { success addedCount notFound errorMessage } }`, xActor);
				assert.ok(change.success, change.errorMessage);
				assert.equal(change.addedCount, fx.counts.createdMembers, 'Every login is found: ' + JSON.stringify((change.notFound || []).slice(0, 5)));
				return change;
			}, probe, 1000);

			// A contract sent by X is numbered after the numbers of all its contracts
			await operation('X sends a new contract among its 50 000', 300, async () => {
				const created = await act('CreateContract', `mutation { CreateContract(input: { tenantId: ${str(X)}, draft: { name: ${str('Load numbered ' + stamp)}, typeId: "Services", parties: [{ tenantId: ${str(X)}, roleId: "Customer" }, { tenantId: ${str(B)}, roleId: "ServiceProvider" }], links: [{ tenantAId: ${str(X)}, tenantBId: ${str(B)}, roleAId: "Customer", roleBId: "ServiceProvider" }] } }) { success contractId revision errorMessage } }`, xActor);
				assert.ok(created.success, created.errorMessage);
				const sent = await command('SubmitContract', created.contractId, `, revision: ${created.revision}`);
				assert.ok(sent.success, sent.errorMessage);
				return sent;
			}, probe, 1000);
		}
	}
	finally {
		if (isExplain && log) {
			await lib.test('No new query scans a big table', async () => {
				await lib.delay(2000);
				report.plans = analyzePlans(log, logOffset, bigTables).sort((a, b) => b.totalMs - a.totalMs);
				const scanning = report.plans.filter(p => p.seqScans.length);
				console.log(`  ${report.plans.length} statements, ${scanning.length} scan a big table`);
				for (const p of scanning) {
					console.log(`  SEQ ${p.seqScans.join(', ')} x${p.count}, max ${p.maxMs} ms: ${p.query.slice(0, 400)}`);
				}
				for (const p of report.plans.slice(0, 12)) {
					console.log(`  SLOW ${p.totalMs} ms in ${p.count}: ${p.query.slice(0, 300)}`);
				}
				assert.equal(scanning.length, 0, 'Statements scan big tables: ' + scanning.map(p => p.seqScans.join('+')).join('; '));
			});
		}

		fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
		console.log('Report: ' + reportPath);
	}
});
