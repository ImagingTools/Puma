// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
// Seeds the database of the load suite (ImtCore Docs/Organizations/PeopleContractsPlan.ru.md, 7.5): organization X with
// 100 000 members, half of them created by X, 50 000 contracts of X with organization B, 10 000 users connected to X.
// One user, one connection and one contract of each kind are made through the API; the rest are their rows copied by
// SQL with new IDs, so every copy is what the server itself writes. The contract with 50 000 users is made by run.js,
// as its measurement. Run on an empty database: node seed.js [--http URL] [--db-name puma_load] [--users 100000] ...
'use strict';

const crypto = require('crypto');
const assert = require('node:assert/strict');
const { lib, sql, sqlText, writeFixture, act, signIn, arg, cloneFunctions, clone } = require('./load-lib');
const str = lib.gqlString;

const counts = {
	members: Number(arg('users', 100000)),
	createdMembers: Number(arg('created-users', 50000)),
	connections: Number(arg('connections', 10000)),
	signed: Number(arg('signed', 25000)),
	sent: Number(arg('sent', 15000)),
	drafts: Number(arg('drafts', 10000)),
};

const stamp = crypto.randomBytes(4).toString('hex');
const password = 'Contract_Load_2026!' + stamp;
const right = '/Administration/Users/View';
const product = { product: 'ContractsLoad_' + stamp };

const contractTables = ['TenantContractParties', 'TenantContractAllocations', 'TenantContractEvents', 'TenantContractPartyRecords', 'TenantContractReceivedGroups', 'ContractMemberAcceptances'];

// A contract and every row of its tables: the number and the name continue, its own IDs become new ones
function cloneContract(contractId, from, to) {
	const [number, name] = sql(`SELECT coalesce("Number", ''), coalesce("Name", '') FROM "TenantContracts" WHERE "Id" = ${sqlText(contractId)}`)[0];
	const keys = [contractId].concat(number ? [number] : [], name ? [name] : []);
	clone('TenantContracts', `"Id" = ${sqlText(contractId)}`, keys, from, to);
	for (const table of contractTables) {
		clone(table, `"ContractId" = ${sqlText(contractId)}`, keys, from, to);
	}
}

async function register(su, name) {
	const user = { login: 'load_' + name + '_' + stamp, name: 'Load ' + name + ' ' + stamp };
	const registered = await act('RegisterUser', `mutation { RegisterUser(input: { userData: { name: ${str(user.name)}, username: ${str(user.login)}, password: ${str(password)}, email: ${str(user.login + '@load.test')} }, productId: "Puma" }) { id } }`, su);
	user.id = registered.id;
	assert.ok(user.id, 'RegisterUser ' + name);
	return user;
}

lib.runSuite({ name: 'Contract load seed', className: 'ContractsLoadSeed', junitFile: 'junit-report-contracts-load-seed.xml' }, async () => {
	const existing = sql(`SELECT to_regclass('"LoadFixture"') IS NOT NULL`);
	assert.equal(existing[0][0], 'f', 'The database is seeded already: measure it with run.js or drop it');

	// A server that requires a setup token gets the one of its file (--setup-token-file or SETUP_TOKEN_PATH, see ws-lib.js)
	const setupTokenInput = lib.setupToken ? `, setupToken: ${str(lib.setupToken)}` : '';
	const created = await lib.gql(`mutation { CreateSuperuser(input: { password: ${str(lib.suPassword)}, mail: "su@imagingtools.local", name: "Super User"${setupTokenInput} }) { success message } }`);
	assert.equal(created.errors, undefined, JSON.stringify(created.errors));
	const auth = await lib.login(lib.suLogin, lib.suPassword);
	const su = { product: 'Puma', token: auth.token };

	await lib.test('The fixture is made through the API', async () => {
		product.instance = await lib.enrollServer(product.product, ['/OrganizationManagement/Groups/Edit/Add'], su.token);
		product.server = product.instance.token;
		const published = await act('PublishProductPermissions', `mutation { PublishProductPermissions(input: { productId: ${str(product.product)}, tree: { groups: [{ groupId: "Administration", groupName: "Administration", entries: [{ permissionId: ${str(right)}, displayName: "View users" }] }] } }) { success } }`, { ...product, token: product.server });
		assert.ok(published.success, 'The product tree must be published');

		const users = {};
		for (const name of ['x', 'b', 'member', 'connected', 'grouped']) {
			users[name] = await register(su, name);
		}

		for (const [name, owner] of [['X', users.x], ['B', users.b]]) {
			const tenant = await act('CreateTenant', `mutation { CreateTenant(input: { name: ${str('Load ' + name + ' ' + stamp)}, ownerId: ${str(owner.id)} }) { tenantId errorMessage } }`, su);
			assert.ok(tenant.tenantId, tenant.errorMessage);
			owner.tenantId = tenant.tenantId;
		}

		const X = users.x.tenantId;
		const B = users.b.tenantId;
		const xActor = await signIn(product, users.x.login, password, X);
		const bActor = await signIn(product, users.b.login, password, B);
		const code = await act('GetConnectionCode', `query { GetConnectionCode(input: { tenantId: ${str(B)} }) { connectionCode { connectionCode } errorMessage } }`, bActor);
		const request = await act('CreateConnectionRequest', `mutation { CreateConnectionRequest(input: { sourceTenantId: ${str(X)}, connectionCode: ${str(code.connectionCode.connectionCode)} }) { requestId errorMessage } }`, xActor);
		const approved = await act('ApproveConnectionRequest', `mutation { ApproveConnectionRequest(input: { requestId: ${str(request.requestId)}, tenantId: ${str(B)} }) { connectionId errorMessage } }`, bActor);
		assert.ok(approved.connectionId, approved.errorMessage);

		// The members of X: the template is a member created by X, as the editor of the users of X makes them
		for (const name of ['member', 'grouped']) {
			const added = await act('AddMembership', `mutation { AddMembership(input: { userId: ${str(users[name].id)}, tenantId: ${str(X)} }) { membershipId errorMessage } }`, su);
			assert.ok(added.membershipId, added.errorMessage);
		}
		sql(`INSERT INTO "TenantEntityBindings" ("Id", "TenantId", "EntityType", "EntityId", "CreatedAt", "CreatedByUserId", "TenantType")
			SELECT ${sqlText(crypto.randomUUID())}, ${sqlText(X)}, 'CreatedUsers', ${sqlText(users.member.id)}, now(), ${sqlText(users.x.id)}, 0
			WHERE NOT EXISTS (SELECT 1 FROM "TenantEntityBindings" WHERE "TenantId" = ${sqlText(X)} AND "EntityType" = 'CreatedUsers' AND "EntityId" = ${sqlText(users.member.id)});`);
		sql(`INSERT INTO "UserTenantConnections" ("TenantId", "UserId", "Channel", "ConnectedAt", "ConnectedByUserId")
			VALUES (${sqlText(X)}, ${sqlText(users.connected.id)}, 1, now(), ${sqlText(users.connected.id)});`);

		// The internal contract binding a group of X, for the permissions and the list of a member
		const groupId = crypto.randomUUID();
		const group = await act('GroupAdd', `mutation { GroupAdd(input: { typeId: "Group", productId: ${str(product.product)}, id: ${str(groupId)}, item: { id: ${str(groupId)}, productId: ${str(product.product)}, name: "Load group ${stamp}", users: [{ id: ${str(users.grouped.id)}, direct: true }], roles: [], parentGroups: [] } }) { id } }`, xActor);
		assert.equal(group.id, groupId);

		const command = (name, tenantId, contractId, extra, actor) => act(name, `mutation { ${name}(input: { tenantId: ${str(tenantId)}, contractId: ${str(contractId)}${extra} }) { success revision errorMessage } }`, actor);
		const create = async (name, parties) => {
			const result = await act('CreateContract', `mutation { CreateContract(input: { tenantId: ${str(X)}, draft: { name: ${str(name)}, terms: "Load terms", ${parties} } }) { success contractId revision errorMessage } }`, xActor);
			assert.ok(result.success, result.errorMessage);
			return result;
		};
		const twoSided = `typeId: "Services", parties: [{ tenantId: ${str(X)}, roleId: "Customer" }, { tenantId: ${str(B)}, roleId: "ServiceProvider" }], links: [{ tenantAId: ${str(X)}, tenantBId: ${str(B)}, roleAId: "Customer", roleBId: "ServiceProvider" }]`;

		const internal = await create('Load internal ' + stamp, `termDays: 365, personalAcceptanceRequired: true, parties: [{ tenantId: ${str(X)} }, { tenantId: ${str(groupId)}, kind: Group }]`);
		let step = await command('SubmitContract', X, internal.contractId, `, revision: ${internal.revision}`, xActor);
		step = await command('SignContract', X, internal.contractId, `, revision: ${step.revision}`, xActor);
		assert.ok(step.success, step.errorMessage);

		// Signed by both, with the permissions of X given to B and distributed by B to its group
		const signed = await create('Load signed ' + stamp, twoSided);
		const given = await command('GiveContractPermissions', X, signed.contractId, `, granteeTenantId: ${str(B)}, permissionIds: [${str(right)}]`, xActor);
		assert.ok(given.success, given.errorMessage);
		let revision = given.revision;
		const submitted = await command('SubmitContract', X, signed.contractId, `, revision: ${revision}`, xActor);
		revision = submitted.revision;
		for (const [actor, tenantId] of [[bActor, B], [xActor, X]]) {
			const result = await command('SignContract', tenantId, signed.contractId, `, revision: ${revision}`, actor);
			assert.ok(result.success, result.errorMessage);
			revision = result.revision;
		}
		const read = await act('GetContract', `query { GetContract(input: { tenantId: ${str(X)}, contractId: ${str(signed.contractId)} }) { contract { state allocations { allocationId } } } }`, xActor);
		assert.equal(read.contract.state, 'Active', 'The template is in force');
		const bGroupId = crypto.randomUUID();
		await act('GroupAdd', `mutation { GroupAdd(input: { typeId: "Group", productId: ${str(product.product)}, id: ${str(bGroupId)}, item: { id: ${str(bGroupId)}, productId: ${str(product.product)}, name: "Load delegates ${stamp}", users: [{ id: ${str(users.b.id)}, direct: true }], roles: [], parentGroups: [] } }) { id } }`, bActor);
		const distributed = await act('SetContractAllocationGroups', `mutation { SetContractAllocationGroups(input: { tenantId: ${str(B)}, contractId: ${str(signed.contractId)}, allocationId: ${str(read.contract.allocations[0].allocationId)}, groupIds: [${str(bGroupId)}] }) { success errorMessage } }`, bActor);
		assert.ok(distributed.success, distributed.errorMessage);

		const sent = await create('Load sent ' + stamp, twoSided);
		const sentStep = await command('SubmitContract', X, sent.contractId, `, revision: ${sent.revision}`, xActor);
		assert.ok(sentStep.success, sentStep.errorMessage);
		const draft = await create('Load draft ' + stamp, twoSided);

		const fixture = { stamp, password, right, product: { product: product.product, server: product.server, instanceId: product.instance.id },
			users, X, B, groupId, bGroupId, contracts: { internal: internal.contractId, signed: signed.contractId, sent: sent.contractId, draft: draft.contractId }, counts };
		writeFixture(fixture);
		Object.assign(product, { fixture });
	});

	await lib.test('The rows are copied by SQL', async () => {
		const { fixture } = product;
		assert.ok(fixture, 'The fixture is made');
		const { users, X, contracts } = fixture;
		sql(cloneFunctions);

		// The guard of the logins locks one row for each new user: 100 000 updates of it in one statement take hours.
		// The logins of the copies are unique by their suffix; the guard is back before anything else writes.
		sql('ALTER TABLE "Users" DISABLE TRIGGER "Users_IdentifierGuard";');
		const member = users.member;
		const userKeys = user => [user.id, user.login, user.name];
		console.log(`Members of X: ${counts.members}, created by X: ${counts.createdMembers}`);
		clone('Users', `"DocumentId"::text = ${sqlText(member.id)}`, userKeys(member), 1, counts.members);
		clone('TenantMemberships', `"UserId"::text = ${sqlText(member.id)}`, [member.id], 1, counts.members);
		clone('TenantEntityBindings', `"EntityId"::text = ${sqlText(member.id)} AND "EntityType" = 'CreatedUsers'`, [member.id], 1, counts.createdMembers);
		clone('TenantEntityBindings', `"EntityId"::text = ${sqlText(member.id)} AND "EntityType" <> 'CreatedUsers'`, [member.id], 1, counts.members);

		const connected = users.connected;
		console.log(`Users connected to X: ${counts.connections}`);
		clone('Users', `"DocumentId"::text = ${sqlText(connected.id)}`, userKeys(connected), 1, counts.connections);
		clone('UserTenantConnections', `"UserId" = ${sqlText(connected.id)}`, [connected.id], 1, counts.connections);
		sql('ALTER TABLE "Users" ENABLE TRIGGER "Users_IdentifierGuard";');

		// The numbers of the copies do not meet: each kind takes its own range
		console.log(`Contracts of X with B: ${counts.signed} signed, ${counts.sent} sent, ${counts.drafts} drafts`);
		cloneContract(contracts.signed, 1, counts.signed);
		cloneContract(contracts.sent, counts.signed + 1, counts.signed + counts.sent);
		cloneContract(contracts.draft, counts.signed + counts.sent + 1, counts.signed + counts.sent + counts.drafts);

		// The copies were changed over a year: the list is ordered by the last change
		sql(`UPDATE "TenantContracts" SET "UpdatedAt" = "UpdatedAt" - (abs(hashtext("Id")) % 525600) * interval '1 minute'
			WHERE "InitiatorTenantId" = ${sqlText(X)} AND "Id" NOT IN (${Object.values(contracts).map(sqlText).join(', ')});
			ANALYZE;`);

		const total = sql(`SELECT count(*) FROM "TenantContracts" WHERE "InitiatorTenantId" = ${sqlText(X)}`)[0][0];
		assert.ok(Number(total) >= counts.signed + counts.sent + counts.drafts, 'Every copy of a contract is there: ' + total);
		const memberships = sql(`SELECT count(*) FROM "TenantMemberships" WHERE "TenantId"::text = ${sqlText(X)}`)[0][0];
		assert.ok(Number(memberships) >= counts.members, 'Every copy of a member is there: ' + memberships);
		console.log(`X has ${total} contracts and ${memberships} members`);
	});
});
