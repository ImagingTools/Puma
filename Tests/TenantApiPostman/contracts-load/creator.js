// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
// The rule of the creator under load (ImtCore Docs/Organizations/PeopleContractsPlan.ru.md, 3.1 and 3.2): organization X
// makes one contract with each of the 50 000 users it created and that are not its members, through the API, without
// a connection code. Users of nobody and users of another organization are refused. On an empty database:
// node creator.js [--http URL] [--db-name puma_creator] [--users 50000] [--api-users 200] [--parallel 8]
'use strict';

const crypto = require('crypto');
const assert = require('node:assert/strict');
const { lib, sql, sqlText, act, signIn, arg, cloneFunctions, clone } = require('./load-lib');
const str = lib.gqlString;

const counts = {
	users: Number(arg('users', 50000)),
	apiUsers: Number(arg('api-users', 200)),
	parallel: Number(arg('parallel', 8)),
};

const stamp = crypto.randomBytes(4).toString('hex');
const password = 'Creator_Load_2026!' + stamp;
// The web client of Puma itself: no server of a product stands between the users and the contracts
const product = { product: 'Puma' };
const report = { counts, steps: {} };

const percentile = (values, p) => {
	if (!values.length) {
		return 0;
	}
	const sorted = values.slice().sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
};

const summary = values => ({ n: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95), max: percentile(values, 1) });

async function timed(fn) {
	const started = Date.now();
	const result = await fn();
	return [result, Date.now() - started];
}

// Runs the jobs with at most `parallel` of them at a time; a failed job is counted, not thrown
async function pool(total, parallel, job) {
	let next = 0;
	const failures = [];
	const worker = async () => {
		while (next < total) {
			const index = next++;
			try {
				await job(index);
			}
			catch (error) {
				failures.push(index + ': ' + error.message);
			}
		}
	};
	await Promise.all(Array.from({ length: parallel }, worker));
	return failures;
}

async function register(su, name) {
	const user = { login: 'creator_' + name + '_' + stamp, name: 'Creator ' + name + ' ' + stamp };
	const registered = await act('RegisterUser', `mutation { RegisterUser(input: { userData: { name: ${str(user.name)}, username: ${str(user.login)}, password: ${str(password)}, email: ${str(user.login + '@load.test')} }, productId: "Puma" }) { id } }`, su);
	user.id = registered.id;
	assert.ok(user.id, 'RegisterUser ' + name);
	return user;
}

// The editor of the users of the organization: a new document, the data without the membership, the save
async function createExternalUser(actor, tenantId, name) {
	const id = crypto.randomUUID();
	const user = { id, login: 'creator_' + name + '_' + stamp, name: 'Creator ' + name + ' ' + stamp };
	const opened = await act('CreateNewDocument', `mutation { CreateNewDocument(input: { collectionId: "Users", typeId: "User", proposedSourceDocumentId: ${str(id)} }) { documentId } }`, actor);
	assert.ok(opened.documentId, 'CreateNewDocument');
	const filled = await act('UpdateUserFromRepresentation', `mutation { UpdateUserFromRepresentation(input: { documentId: ${str(opened.documentId)}, tenantId: ${str(tenantId)}, membership: false, user: { id: ${str(id)}, productId: ${str(product.product)}, name: ${str(user.name)}, username: ${str(user.login)}, password: ${str(password)}, email: ${str(user.login + '@load.test')}, groups: [], roles: [], permissions: [], systemInfos: [] } }) { status message } }`, actor);
	assert.ok(!filled.message || /^ok$/i.test(filled.status || ''), 'UpdateUserFromRepresentation: ' + JSON.stringify(filled));
	const saved = await act('SaveDocument', `mutation { SaveDocument(input: { collectionId: "Users", documentId: ${str(opened.documentId)}, documentName: "" }) { status message } }`, actor);
	assert.ok(!saved.message || /^ok$/i.test(saved.status || ''), 'SaveDocument: ' + JSON.stringify(saved));
	return user;
}

// The rows of a table that may not be made yet: its component makes it at the first use
function countRows(table, condition) {
	const exists = sql(`SELECT to_regclass(${sqlText('"' + table + '"')}) IS NOT NULL`)[0][0] === 't';
	return exists ? Number(sql(`SELECT count(*) FROM "${table}" WHERE ${condition}`)[0][0]) : 0;
}

const COMMAND = '{ success contractId revision errorMessage }';
const CHANGE = '{ success addedCount alreadyCount notFound errorMessage }';

lib.runSuite({ name: 'Contracts with users of the creator', className: 'ContractsCreatorLoad', junitFile: 'junit-report-contracts-creator.xml' }, async () => {
	const fresh = sql(`SELECT to_regclass('"Users"') IS NULL OR NOT EXISTS (SELECT 1 FROM "Users")`);
	assert.equal(fresh[0][0], 't', 'The database must have no users');

	// A server that requires a setup token gets the one of its file (--setup-token-file or SETUP_TOKEN_PATH, see ws-lib.js)
	const setupTokenInput = lib.setupToken ? `, setupToken: ${str(lib.setupToken)}` : '';
	const created = await lib.gql(`mutation { CreateSuperuser(input: { password: ${str(lib.suPassword)}, mail: "su@imagingtools.local", name: "Super User"${setupTokenInput} }) { success message } }`);
	assert.equal(created.errors, undefined, JSON.stringify(created.errors));
	const auth = await lib.login(lib.suLogin, lib.suPassword);
	const su = { product: 'Puma', token: auth.token };

	const state = {};

	await lib.test('X and Y with their owners, and a user of nobody', async () => {
		const owners = { x: await register(su, 'owner_x'), y: await register(su, 'owner_y') };
		state.nobody = await register(su, 'nobody');
		for (const [name, owner] of [['X', owners.x], ['Y', owners.y]]) {
			const tenant = await act('CreateTenant', `mutation { CreateTenant(input: { name: ${str('Creator ' + name + ' ' + stamp)}, ownerId: ${str(owner.id)} }) { tenantId errorMessage } }`, su);
			assert.ok(tenant.tenantId, tenant.errorMessage);
			owner.tenantId = tenant.tenantId;
		}
		state.X = owners.x.tenantId;
		state.Y = owners.y.tenantId;
		state.xActor = await signIn(product, owners.x.login, password, state.X);
		state.yActor = await signIn(product, owners.y.login, password, state.Y);
		state.owners = owners;
	});

	await lib.test(`X creates ${counts.apiUsers} external users through the API, Y one`, async () => {
		const users = new Array(counts.apiUsers);
		const times = [];
		const started = Date.now();
		const failures = await pool(counts.apiUsers, counts.parallel, async index => {
			const [user, ms] = await timed(() => createExternalUser(state.xActor, state.X, 'k' + index));
			users[index] = user;
			times.push(ms);
		});
		assert.deepEqual(failures.slice(0, 5), [], failures.length + ' users failed');
		report.steps.apiUsers = { ...summary(times), seconds: (Date.now() - started) / 1000 };
		console.log('  API users:', JSON.stringify(report.steps.apiUsers));
		// The ID the server gave each user, found by its login; the proposed one is only a wish
		const given = new Map(sql(`SELECT "Name", "DocumentId" FROM "Users" WHERE "State" = 'Active' AND "Name" IN (${users.map(user => sqlText(user.name)).join(', ')})`).map(row => [row[0], row[1]]));
		let proposedKept = 0;
		for (const user of users) {
			const id = given.get(user.name);
			assert.ok(id, 'The user ' + user.login + ' is stored');
			proposedKept += id === user.id ? 1 : 0;
			user.id = id;
		}
		report.steps.apiUsers.proposedIdKept = proposedKept;
		console.log(`  The proposed ID was kept for ${proposedKept} of ${users.length} users`);
		state.users = users;
		state.foreign = await createExternalUser(state.yActor, state.Y, 'w');
		state.foreign.id = sql(`SELECT "DocumentId" FROM "Users" WHERE "State" = 'Active' AND "Name" = ${sqlText(state.foreign.name)}`)[0][0];

		const X = sqlText(state.X);
		const ids = users.map(user => sqlText(user.id)).join(', ');
		const [[bound, members]] = sql(`SELECT
			(SELECT count(*) FROM "TenantEntityBindings" WHERE "TenantId"::text = ${X} AND "EntityType" = 'CreatedUsers' AND "EntityId"::text IN (${ids})),
			(SELECT count(*) FROM "TenantMemberships" WHERE "TenantId"::text = ${X} AND "UserId"::text IN (${ids}))`);
		assert.equal(Number(bound), counts.apiUsers, 'X is the creator of every one of them');
		assert.equal(Number(members), 0, 'None of them is a member of X');
	});

	await lib.test(`The users are copied to ${counts.users} by SQL`, async () => {
		const copies = counts.users - counts.apiUsers;
		if (copies <= 0) {
			return;
		}
		// Each copy is what the API wrote for the template: the user and the binding of its creator, no membership
		const template = state.users[0];
		sql(cloneFunctions);
		sql('ALTER TABLE "Users" DISABLE TRIGGER "Users_IdentifierGuard";');
		try {
			clone('Users', `"DocumentId"::text = ${sqlText(template.id)}`, [template.id, template.login, template.name], 1, copies);
			clone('TenantEntityBindings', `"EntityId"::text = ${sqlText(template.id)} AND "EntityType" = 'CreatedUsers'`, [template.id], 1, copies);
		}
		finally {
			sql('ALTER TABLE "Users" ENABLE TRIGGER "Users_IdentifierGuard";');
		}
		sql('ANALYZE;');
		const [[bound, members]] = sql(`SELECT
			(SELECT count(*) FROM "TenantEntityBindings" WHERE "TenantId"::text = ${sqlText(state.X)} AND "EntityType" = 'CreatedUsers'),
			(SELECT count(*) FROM "TenantMemberships" WHERE "TenantId"::text = ${sqlText(state.X)})`);
		assert.equal(Number(bound), counts.users, 'X created every user');
		console.log(`  X created ${bound} users, has ${members} memberships (its owner)`);
	});

	const createPeopleContract = async (name, acceptance) => {
		const result = await act('CreateContract', `mutation { CreateContract(input: { tenantId: ${str(state.X)}, draft: { name: ${str(name)}, terms: "Creator terms", personalAcceptanceRequired: ${acceptance}, parties: [{ tenantId: "list", kind: Audience }] } }) ${COMMAND} }`, state.xActor);
		assert.ok(result.success, 'CreateContract: ' + result.errorMessage);
		return result;
	};
	const addUser = (contractId, userId) => act('AddContractAudience', `mutation { AddContractAudience(input: { tenantId: ${str(state.X)}, contractId: ${str(contractId)}, userIds: [${str(userId)}] }) ${CHANGE} }`, state.xActor);
	const command = (name, contractId, revision) => act(name, `mutation { ${name}(input: { tenantId: ${str(state.X)}, contractId: ${str(contractId)}, revision: ${revision} }) ${COMMAND} }`, state.xActor);
	const conclude = async contract => {
		const submitted = await command('SubmitContract', contract.contractId, contract.revision);
		assert.ok(submitted.success, 'SubmitContract: ' + submitted.errorMessage);
		const signed = await command('SignContract', contract.contractId, submitted.revision);
		assert.ok(signed.success, 'SignContract: ' + signed.errorMessage);
		return signed;
	};

	// A connection kept alive through the long SQL copy is closed by the server by now: one request takes it
	try {
		await lib.gql('query { __typename }');
	}
	catch (error) {
		console.log('  A kept connection was closed: ' + error.message);
	}

	await lib.test('The rule of the creator: its user yes, a user of nobody and a user of Y no', async () => {
		const own = await createPeopleContract('Creator own ' + stamp, true);
		const added = await addUser(own.contractId, state.users[0].id);
		assert.ok(added.success, JSON.stringify(added));
		assert.equal(added.addedCount, 1, 'X adds the user it created: ' + JSON.stringify(added));
		const signed = await conclude(own);
		state.ownContract = { contractId: own.contractId, revision: signed.revision };

		const other = await createPeopleContract('Creator refused ' + stamp, true);
		for (const [label, user] of [['a user of nobody', state.nobody], ['a user Y created', state.foreign]]) {
			const refused = await addUser(other.contractId, user.id);
			assert.equal(refused.addedCount || 0, 0, `X does not add ${label}: ${JSON.stringify(refused)}`);
		}
		const audience = sql(`SELECT count(*) FROM "ContractAudience" WHERE "ContractId" = ${sqlText(other.contractId)}`);
		assert.equal(Number(audience[0][0]), 0, 'The refused users are not in the list');

		// No connection, no request, no code: the binding of the creator is the whole way
		const X = sqlText(state.X);
		const found = [countRows('UserTenantConnections', `"TenantId" = ${X}`), countRows('UserTenantConnectionRequests', `"TenantId" = ${X}`), countRows('TenantConnectionRequests', 'TRUE')];
		assert.deepEqual(found, [0, 0, 0], 'No connection and no code');
	});

	await lib.test('The created user sees its contract and accepts it, not being a member', async () => {
		const user = state.users[0];
		const actor = await signIn(product, user.login, password);
		const mine = await act('GetMyContracts', `query { GetMyContracts(input: { count: 20 }) { contracts { id state isInAudience isAnswerAsked memberState revision } totalCount unansweredCount errorMessage } }`, actor);
		const row = (mine.contracts || []).find(contract => contract.id === state.ownContract.contractId);
		assert.ok(row, 'The contract is in the list of its user: ' + JSON.stringify(mine));
		assert.equal(row.isInAudience, true);
		assert.equal(row.isAnswerAsked, true, 'The contract asks its users to answer');
		assert.equal(mine.unansweredCount, 1, 'The user is asked to answer');
		const answered = await act('AnswerMyContract', `mutation { AnswerMyContract(input: { contractId: ${str(row.id)}, revision: ${row.revision}, isAccepted: true }) ${COMMAND} }`, actor);
		assert.ok(answered.success, 'AnswerMyContract: ' + answered.errorMessage);
		const after = await act('GetMyContracts', `query { GetMyContracts(input: { count: 20 }) { contracts { id memberState } unansweredCount errorMessage } }`, actor);
		assert.equal(after.unansweredCount, 0, 'Nothing left to answer');
		const members = sql(`SELECT count(*) FROM "TenantMemberships" WHERE "TenantId"::text = ${sqlText(state.X)} AND "UserId"::text = ${sqlText(user.id)}`);
		assert.equal(Number(members[0][0]), 0, 'The answer does not make the user a member');
	});

	await lib.test(`X makes a contract with each of its ${counts.users} users through the API`, async () => {
		const userIds = sql(`SELECT "EntityId" FROM "TenantEntityBindings" WHERE "TenantId"::text = ${sqlText(state.X)} AND "EntityType" = 'CreatedUsers' AND "EntityId"::text <> ${sqlText(state.users[0].id)} ORDER BY "EntityId"`).map(row => row[0]);
		const times = { create: [], add: [], submit: [], sign: [], probe: [] };
		const started = Date.now();
		let done = 0;
		let running = true;

		// The list of X stays quick while the contracts are made
		const probe = (async () => {
			while (running) {
				await lib.delay(5000);
				const [, ms] = await timed(() => act('GetContracts', `query { GetContracts(input: { tenantId: ${str(state.X)}, offset: 0, count: 25 }) { totalCount } }`, state.xActor));
				times.probe.push(ms);
				console.log(`  ${done} contracts in ${((Date.now() - started) / 1000).toFixed(0)} s, list ${ms} ms`);
			}
		})();

		const failures = await pool(userIds.length, counts.parallel, async index => {
			const [contract, createMs] = await timed(() => createPeopleContract(`Creator ${index} ${stamp}`, false));
			times.create.push(createMs);
			const [added, addMs] = await timed(() => addUser(contract.contractId, userIds[index]));
			times.add.push(addMs);
			assert.equal(added.addedCount, 1, 'AddContractAudience: ' + JSON.stringify(added));
			const [submitted, submitMs] = await timed(() => command('SubmitContract', contract.contractId, contract.revision));
			times.submit.push(submitMs);
			assert.ok(submitted.success, 'SubmitContract: ' + submitted.errorMessage);
			const [signed, signMs] = await timed(() => command('SignContract', contract.contractId, submitted.revision));
			times.sign.push(signMs);
			assert.ok(signed.success, 'SignContract: ' + signed.errorMessage);
			done++;
		});
		running = false;
		await probe;

		const seconds = (Date.now() - started) / 1000;
		report.steps.contracts = { done, failed: failures.length, seconds, perSecond: done / seconds,
			create: summary(times.create), add: summary(times.add), submit: summary(times.submit), sign: summary(times.sign), listProbe: summary(times.probe) };
		console.log('  Contracts:', JSON.stringify(report.steps.contracts));
		assert.deepEqual(failures.slice(0, 5), [], failures.length + ' contracts failed');

		const X = sqlText(state.X);
		const [[contracts, active, audience, members]] = sql(`SELECT
			(SELECT count(*) FROM "TenantContracts" WHERE "InitiatorTenantId" = ${X}),
			(SELECT count(*) FROM "TenantContracts" WHERE "InitiatorTenantId" = ${X} AND "State" = (SELECT "State" FROM "TenantContracts" WHERE "Id" = ${sqlText(state.ownContract.contractId)})),
			(SELECT count(DISTINCT a."UserId") FROM "ContractAudience" a JOIN "TenantContracts" c ON c."Id" = a."ContractId" WHERE c."InitiatorTenantId" = ${X} AND a."RemovedAt" IS NULL),
			(SELECT count(*) FROM "TenantMemberships" m WHERE m."TenantId"::text = ${X} AND EXISTS (SELECT 1 FROM "TenantEntityBindings" b WHERE b."EntityId" = m."UserId"::text AND b."TenantId" = ${X} AND b."EntityType" = 'CreatedUsers'))`);
		const connections = countRows('UserTenantConnections', `"TenantId" = ${X}`);
		console.log(`  X: ${contracts} contracts, ${active} concluded, ${audience} users in lists, ${members} memberships, ${connections} connections`);
		assert.equal(Number(audience), counts.users, 'Every user X created is in a contract');
		assert.equal(Number(active), counts.users, 'Every contract with a user is concluded, as the first one');
		assert.equal(Number(members), 0, 'No user became a member');
		report.steps.database = { contracts: Number(contracts), active: Number(active), audience: Number(audience), members: Number(members), connections: Number(connections) };
	});

	await lib.test('The lists on 50 000 contracts', async () => {
		const measure = async (name, fn) => {
			const times = [];
			for (let i = 0; i < 5; i++) {
				times.push((await timed(fn))[1]);
			}
			report.steps[name] = summary(times);
			console.log(`  ${name}: ${JSON.stringify(report.steps[name])}`);
		};
		await measure('contractsFirstPage', () => act('GetContracts', `query { GetContracts(input: { tenantId: ${str(state.X)}, offset: 0, count: 25 }) { totalCount } }`, state.xActor));
		await measure('contractsSearch', () => act('GetContracts', `query { GetContracts(input: { tenantId: ${str(state.X)}, offset: 0, count: 25, text: "Creator 4999" }) { totalCount } }`, state.xActor));
		await measure('audienceCandidates', () => act('GetContractAudienceCandidates', `query { GetContractAudienceCandidates(input: { tenantId: ${str(state.X)}, contractId: ${str(state.ownContract.contractId)}, offset: 0, count: 25 }) { totalCount errorMessage } }`, state.xActor));
		// A user of the bulk: a copy if there are copies, else one made through the API
		const bulkLogin = counts.users > counts.apiUsers ? state.users[0].login + '_1' : state.users[1].login;
		const bulkActor = await signIn(product, bulkLogin, password);
		await measure('myContractsOfABulkUser', async () => {
			const mine = await act('GetMyContracts', `query { GetMyContracts(input: { count: 20 }) { contracts { isAnswerAsked memberState } totalCount unansweredCount errorMessage } }`, bulkActor);
			assert.equal(mine.totalCount, 1, 'A user of the bulk has its one contract: ' + JSON.stringify(mine));
			// The bulk contracts ask no answer: the row says so as the count does
			assert.equal(mine.unansweredCount, 0, 'Nothing to answer: ' + JSON.stringify(mine));
			assert.equal(mine.contracts[0].isAnswerAsked, false, 'The row asks no answer: ' + JSON.stringify(mine));
		});
	});

	require('fs').writeFileSync(require('path').join(__dirname, '..', 'contracts-creator-report.json'), JSON.stringify(report, null, 2));
});
