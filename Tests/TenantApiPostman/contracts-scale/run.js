// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
// The list of the contracts is selected, counted and cut by the server, and the permissions of a user are found by the
// index of the allocations (ImtCore Docs/Organizations/PeopleContractsPlan.ru.md, 7.1-7.3).
'use strict';

const crypto = require('crypto');
const assert = require('node:assert/strict');
const lib = require('../ws/ws-lib');
const { gqlString: str, test } = lib;

const stamp = crypto.randomBytes(5).toString('hex');
const password = 'Contract_Scale_2026!' + stamp;
const right = '/Administration/Users/View';
const contractCount = Number(process.env.CONTRACT_SCALE_COUNT || 45);
const product = { product: 'ContractsScale_' + stamp };
const tenants = [];

async function act(command, query, actor) {
	const response = await lib.gql(query, actor && actor.token, actor ? actor.product : 'Puma',
		actor && actor.server ? { 'x-server-token': actor.server } : {});
	assert.equal(response.errors, undefined, `${command}: ${JSON.stringify(response.errors)}`);
	const result = response.data && response.data[command];
	assert.ok(result, command + ' returned no payload');
	return result;
}

async function signIn(user, tenantId) {
	const actor = { ...product };
	const auth = await act('Authorization', `query { Authorization(input: { login: ${str(user.login)}, password: ${str(password)}, productId: ${str(product.product)} }) { token userId } }`, actor);
	assert.ok(auth.token, 'The fixture user must sign in');
	actor.token = auth.token;
	if (tenantId) {
		const selected = await act('SelectTenant', `mutation { SelectTenant(input: { tenantId: ${str(tenantId)} }) { ok errorMessage userSession { accessToken } } }`, actor);
		assert.ok(selected.ok, selected.errorMessage);
		actor.token = selected.userSession.accessToken;
	}
	return actor;
}

async function enters(user, tenantId) {
	const actor = await signIn(user);
	return (await act('SelectTenant', `mutation { SelectTenant(input: { tenantId: ${str(tenantId)} }) { ok errorMessage } }`, actor)).ok;
}

const listFields = 'contracts { id number name isInternal isMember memberState updatedAt } totalCount errorMessage';

function list(actor, tenantId, extra = '') {
	return act('GetContracts', `query { GetContracts(input: { tenantId: ${str(tenantId)}${extra} }) { ${listFields} } }`, actor);
}

lib.runSuite({ name: 'Contract lists at scale', className: 'ContractsScale', junitFile: 'junit-report-contracts-scale.xml' }, async () => {
	const auth = await lib.login(lib.suLogin, lib.suPassword);
	const su = { product: 'Puma', token: auth.token };
	try {
		product.instance = await lib.enrollServer(product.product, ['/OrganizationManagement/Groups/Edit/Add'], su.token);
		product.server = product.instance.token;
		const published = await act('PublishProductPermissions', `mutation { PublishProductPermissions(input: { productId: ${str(product.product)}, tree: { groups: [{ groupId: "Administration", groupName: "Administration", entries: [{ permissionId: ${str(right)}, displayName: "View users" }] }] } }) { success } }`, { ...product, token: product.server });
		assert.ok(published.success, 'The product tree must be published');

		const users = {};
		for (const name of ['a', 'b', 'member']) {
			const user = { login: 'contract_scale_' + name + '_' + stamp };
			const registered = await act('RegisterUser', `mutation { RegisterUser(input: { userData: { name: "Contract scale ${name}", username: ${str(user.login)}, password: ${str(password)}, email: ${str(user.login + '@contracts.test')} }, productId: "Puma" }) { id } }`, su);
			user.id = registered.id;
			assert.ok(user.id);
			users[name] = user;
		}

		for (const name of ['a', 'b']) {
			const tenant = await act('CreateTenant', `mutation { CreateTenant(input: { name: ${str('ContractScale_' + name + '_' + stamp)}, ownerId: ${str(users[name].id)} }) { tenantId errorMessage } }`, su);
			assert.ok(tenant.tenantId, tenant.errorMessage);
			users[name].tenantId = tenant.tenantId;
			tenants.push(tenant.tenantId);
		}

		const { a, b, member } = users;
		const aActor = await signIn(a, a.tenantId);
		const bActor = await signIn(b, b.tenantId);
		const code = await act('GetConnectionCode', `query { GetConnectionCode(input: { tenantId: ${str(b.tenantId)} }) { connectionCode { connectionCode } errorMessage } }`, bActor);
		const connection = await act('CreateConnectionRequest', `mutation { CreateConnectionRequest(input: { sourceTenantId: ${str(a.tenantId)}, connectionCode: ${str(code.connectionCode.connectionCode)} }) { requestId errorMessage } }`, aActor);
		const approved = await act('ApproveConnectionRequest', `mutation { ApproveConnectionRequest(input: { requestId: ${str(connection.requestId)}, tenantId: ${str(b.tenantId)} }) { connectionId errorMessage } }`, bActor);
		assert.ok(approved.connectionId, approved.errorMessage);

		// The member of A sees no contract of the organization, only those binding its group
		const added = await act('AddMembership', `mutation { AddMembership(input: { userId: ${str(member.id)}, tenantId: ${str(a.tenantId)} }) { membershipId errorMessage } }`, su);
		assert.ok(added.membershipId, added.errorMessage);
		const groupId = crypto.randomUUID();
		const group = await act('GroupAdd', `mutation { GroupAdd(input: { typeId: "Group", productId: ${str(product.product)}, id: ${str(groupId)}, item: { id: ${str(groupId)}, productId: ${str(product.product)}, name: "Scale members ${stamp}", users: [{ id: ${str(member.id)}, direct: true }], roles: [], parentGroups: [] } }) { id } }`, aActor);
		assert.equal(group.id, groupId);

		const partyDraft = name => `name: ${str(name)}, typeId: "Services", parties: [{ tenantId: ${str(a.tenantId)}, roleId: "Customer" }, { tenantId: ${str(b.tenantId)}, roleId: "ServiceProvider" }], links: [{ tenantAId: ${str(a.tenantId)}, tenantBId: ${str(b.tenantId)}, roleAId: "Customer", roleBId: "ServiceProvider" }]`;
		const create = async draft => {
			const created = await act('CreateContract', `mutation { CreateContract(input: { tenantId: ${str(a.tenantId)}, draft: { ${draft} } }) { success contractId revision errorMessage } }`, aActor);
			assert.ok(created.success, created.errorMessage);
			return created;
		};
		const command = (name, tenantId, contractId, extra, actor) => act(name, `mutation { ${name}(input: { tenantId: ${str(tenantId)}, contractId: ${str(contractId)}${extra} }) { success revision errorMessage } }`, actor);

		// Sent contracts: both organizations list them
		const sent = [];
		for (let i = 0; i < contractCount; ++i) {
			const created = await create(partyDraft(`Scale ${stamp} ${i}`));
			const submitted = await command('SubmitContract', a.tenantId, created.contractId, `, revision: ${created.revision}`, aActor);
			assert.ok(submitted.success, submitted.errorMessage);
			sent.push(created.contractId);
		}

		// A draft is the business of its initiator only
		const draft = await create(partyDraft(`Scale ${stamp} draft`));

		// The internal contract binding the group of the member, concluded by A
		const internal = await create(`name: ${str('Scale ' + stamp + ' internal')}, termDays: 365, personalAcceptanceRequired: true, parties: [{ tenantId: ${str(a.tenantId)} }, { tenantId: ${str(groupId)}, kind: Group }]`);
		const internalSent = await command('SubmitContract', a.tenantId, internal.contractId, `, revision: ${internal.revision}`, aActor);
		assert.ok(internalSent.success, internalSent.errorMessage);
		const internalSigned = await command('SignContract', a.tenantId, internal.contractId, `, revision: ${internalSent.revision}`, aActor);
		assert.ok(internalSigned.success, internalSigned.errorMessage);

		const aTotal = contractCount + 2;

		await test('The whole list counts every contract of the organization without a page', async () => {
			const all = await list(aActor, a.tenantId);
			assert.ok(!all.errorMessage, all.errorMessage);
			assert.equal(all.totalCount, aTotal);
			assert.equal(all.contracts.length, aTotal);
			assert.equal(new Set(all.contracts.map(c => c.id)).size, aTotal, 'No contract is listed twice');
			assert.ok(all.contracts.every(c => c.isMember === false), 'The owner is in no group of the contracts');
		});

		await test('Pages are disjoint, ordered by the last change and together give the whole list', async () => {
			const pageSize = 20;
			const ids = [];
			let previous = null;
			for (let offset = 0; offset < aTotal; offset += pageSize) {
				const page = await list(aActor, a.tenantId, `, offset: ${offset}, count: ${pageSize}`);
				assert.equal(page.totalCount, aTotal, 'Every page counts the whole selection');
				assert.equal(page.contracts.length, Math.min(pageSize, aTotal - offset));
				for (const contract of page.contracts) {
					if (previous !== null) {
						assert.ok(String(contract.updatedAt) <= previous, 'The most recently changed come first');
					}
					previous = String(contract.updatedAt);
					ids.push(contract.id);
				}
			}
			assert.equal(new Set(ids).size, aTotal, 'The pages do not overlap');
			for (const id of [...sent, draft.contractId, internal.contractId]) {
				assert.ok(ids.includes(id), 'Every contract is on a page');
			}
		});

		await test('A page after the end is empty and keeps the count', async () => {
			const page = await list(aActor, a.tenantId, `, offset: ${aTotal + 5}, count: 10`);
			assert.equal(page.contracts.length, 0);
			assert.equal(page.totalCount, aTotal);
		});

		await test('The text filter searches the name ignoring the case, on the server', async () => {
			// Names "... 1" and "... 10" to "... 19" when there are that many
			const expected = sent.filter((id, i) => String(i).startsWith('1')).length;
			const upper = await list(aActor, a.tenantId, `, text: ${str('SCALE ' + stamp.toUpperCase() + ' 1')}, count: 5`);
			assert.equal(upper.totalCount, expected);
			assert.equal(upper.contracts.length, Math.min(5, expected));
			const none = await list(aActor, a.tenantId, `, text: ${str('no such contract ' + stamp)}`);
			assert.equal(none.totalCount, 0);
			assert.equal(none.contracts.length, 0);
		});

		await test('Characters of the LIKE pattern are searched as they are', async () => {
			// As wildcards both would match "Scale <stamp> ..."
			const percent = await list(aActor, a.tenantId, `, text: ${str('scale%' + stamp)}`);
			assert.equal(percent.totalCount, 0, 'A percent sign is no wildcard');
			const underscore = await list(aActor, a.tenantId, `, text: ${str('scale_' + stamp)}`);
			assert.equal(underscore.totalCount, 0, 'An underscore is no wildcard');
			const exact = await list(aActor, a.tenantId, `, text: ${str('scale ' + stamp)}`);
			assert.equal(exact.totalCount, aTotal, 'The same text without the special characters finds them all');
		});

		await test('The other party sees the sent contracts and not the draft', async () => {
			const other = await list(bActor, b.tenantId, ', count: 1000');
			assert.equal(other.totalCount, contractCount);
			assert.ok(!other.contracts.some(c => c.id === draft.contractId));
			assert.ok(!other.contracts.some(c => c.id === internal.contractId));
		});

		const memberActor = await signIn(member, a.tenantId);

		await test('A member without the right to view contracts is refused the list of the organization', async () => {
			const refused = await list(memberActor, a.tenantId);
			assert.ok(refused.errorMessage, 'The list of the organization needs Contracts/View');
			assert.ok(!refused.contracts || refused.contracts.length === 0);
		});

		await test('The member lists only the contract binding its group, with its answer', async () => {
			const own = await list(memberActor, a.tenantId, ', myGroupsOnly: true');
			assert.ok(!own.errorMessage, own.errorMessage);
			assert.equal(own.totalCount, 1);
			assert.deepEqual(own.contracts.map(c => c.id), [internal.contractId]);
			assert.equal(own.contracts[0].memberState, 'Pending');
			assert.equal(own.contracts[0].isMember, true, 'The row says it binds a group of the user');
		});

		await test('The owner outside the group has no contracts of its groups', async () => {
			const own = await list(aActor, a.tenantId, ', myGroupsOnly: true');
			assert.equal(own.totalCount, 0);
		});

		await test('The member contracts of the old query stay the same', async () => {
			const old = await act('GetMemberContracts', `query { GetMemberContracts(input: { tenantId: ${str(a.tenantId)} }) { contracts { id isMember } errorMessage } }`, memberActor);
			assert.deepEqual(old.contracts.map(c => c.id), [internal.contractId]);
			assert.equal(old.contracts[0].isMember, true);
		});

		await test('Permissions come from the index of the allocations and go with their withdrawal', async () => {
			const contractId = sent[0];
			const given = await command('GiveContractPermissions', a.tenantId, contractId, `, granteeTenantId: ${str(b.tenantId)}, permissionIds: [${str(right)}]`, aActor);
			assert.ok(given.success, given.errorMessage);
			for (const [actor, tenantId] of [[bActor, b.tenantId], [aActor, a.tenantId]]) {
				const signed = await command('SignContract', tenantId, contractId, ', revision: 1', actor);
				assert.ok(signed.success, signed.errorMessage);
			}
			const read = await act('GetContract', `query { GetContract(input: { tenantId: ${str(a.tenantId)}, contractId: ${str(contractId)} }) { contract { allocations { allocationId } } } }`, aActor);
			const allocationId = read.contract.allocations[0].allocationId;
			assert.equal(await enters(b, a.tenantId), false, 'Nobody receives the permissions before the groups are chosen');
			const bGroupId = crypto.randomUUID();
			const bGroup = await act('GroupAdd', `mutation { GroupAdd(input: { typeId: "Group", productId: ${str(product.product)}, id: ${str(bGroupId)}, item: { id: ${str(bGroupId)}, productId: ${str(product.product)}, name: "Scale delegates ${stamp}", users: [{ id: ${str(b.id)}, direct: true }], roles: [], parentGroups: [] } }) { id } }`, bActor);
			assert.equal(bGroup.id, bGroupId);
			const distributed = await act('SetContractAllocationGroups', `mutation { SetContractAllocationGroups(input: { tenantId: ${str(b.tenantId)}, contractId: ${str(contractId)}, allocationId: ${str(allocationId)}, groupIds: [${str(bGroupId)}] }) { success errorMessage } }`, bActor);
			assert.ok(distributed.success, distributed.errorMessage);
			assert.equal(await enters(b, a.tenantId), true, 'The allocation gives access to the organization');
			const withdrawn = await act('WithdrawContractPermissions', `mutation { WithdrawContractPermissions(input: { tenantId: ${str(a.tenantId)}, contractId: ${str(contractId)}, allocationId: ${str(allocationId)} }) { success errorMessage } }`, aActor);
			assert.ok(withdrawn.success, withdrawn.errorMessage);
			assert.equal(await enters(b, a.tenantId), false, 'The withdrawn allocation gives nothing');
		});
	} finally {
		if (product.instance) {
			await lib.removeServer(product.instance, su.token);
		}
		if (tenants.length) {
			await act('RemoveElements', `mutation { RemoveElements(input: { collectionId: "Tenants", elementIds: ${JSON.stringify(tenants)} }) { success } }`, su);
		}
	}
});
