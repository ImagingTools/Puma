// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
'use strict';

const crypto = require('node:crypto');

function createGroupFixture({ gql, gqlString, productId, login, assert }) {
	const label = 'gcws_' + Date.now().toString(36) + '_' + crypto.randomBytes(2).toString('hex');
	const password = 'GroupWs!' + crypto.randomBytes(10).toString('hex');
	const tenants = [];
	const users = [];

	async function act(command, query, token){
		const result = await gql(query, token);
		const data = result && result.data && result.data[command];
		assert(data && !data.errorMessage && data.success !== false && !result.errors,
			command + ' did not succeed: ' + JSON.stringify(result && (result.errors || data)).slice(0, 380));
		return data;
	}

	async function person(role, adminToken){
		const username = label + '_' + role;
		const id = crypto.randomUUID();
		const data = await act('UserAdd', 'mutation UserAdd { UserAdd(input: { id: ' + gqlString(id)
			+ ', typeId: "User", productId: ' + gqlString(productId) + ', item: { id: ' + gqlString(id)
			+ ', productId: ' + gqlString(productId) + ', name: ' + gqlString(username) + ', username: ' + gqlString(username)
			+ ', password: ' + gqlString(password) + ', email: ' + gqlString(username + '@example.test')
			+ ', groups: [], roles: [], permissions: [], systemInfos: [] } }) { id } }', adminToken);
		assert(data.id === id, 'Fixture user was not created');
		users.push(id);
		return { username, id };
	}

	async function tenant(name, owner, token){
		const data = await act('CreateTenant', 'mutation CreateTenant { CreateTenant(input: { name: ' + gqlString(label + ' ' + name)
			+ ', ownerId: ' + gqlString(owner.id) + ' }) { tenantId errorMessage } }', token);
		assert(data.tenantId, 'Fixture tenant was not created');
		tenants.push(data.tenantId);
		return data.tenantId;
	}

	async function select(who, tenantId){
		// Each socket has its own actual session, including when the same user works in a second tenant.
		const auth = await login(who.username, password);
		if (!tenantId)
			return auth.token;
		const select = await act('SelectTenant', 'mutation SelectTenant { SelectTenant(input: { tenantId: ' + gqlString(tenantId)
			+ ' }) { ok userSession { tenantId accessToken } errorMessage } }', auth.token);
		assert(select.ok && select.userSession.tenantId === tenantId && select.userSession.accessToken, 'Fixture session did not enter its tenant');
		return select.userSession.accessToken;
	}

	async function group(name, members, token){
		const id = crypto.randomUUID();
		const fields = 'id: ' + gqlString(id) + ', productId: ' + gqlString(productId);
		const data = await act('GroupAdd', 'mutation GroupAdd { GroupAdd(input: { ' + fields + ', typeId: "Group", item: { '
			+ fields + ', name: ' + gqlString(label + ' ' + name) + ', roles: [], users: [], parentGroups: [] } }) { id } }', token);
		assert(data.id === id, 'Fixture group was not created');
		await setGroupMembers(id, name, members, token);
		return id;
	}

	async function setGroupMembers(id, name, members, token, parents = []){
		const fields = 'id: ' + gqlString(id) + ', productId: ' + gqlString(productId);
		const assignments = members.map(member => '{ id: ' + gqlString(member.id) + ', direct: true }').join(', ');
		const updated = await act('GroupUpdate', 'mutation GroupUpdate { GroupUpdate(input: { ' + fields + ', typeId: "Group", item: { '
			+ fields + ', name: ' + gqlString(label + ' ' + name) + ', roles: [], users: [' + assignments + '], parentGroups: [' + parents.map(id => '{ id: ' + gqlString(id) + ', direct: true }').join(', ') + '] } }) { id } }', token);
		assert(updated.id === id, 'Fixture group users were not assigned');
	}

	async function createContract(x, groupIds, name, required, ownerToken){
		const parties = [{ tenantId: x }, ...groupIds.map(id => ({ tenantId: id, kind: 'Group' }))];
		const gqlParties = parties.map(p => '{ tenantId: ' + gqlString(p.tenantId) + (p.kind ? ', kind: Group' : '') + ' }').join(', ');
		const data = await act('CreateContract', 'mutation CreateContract { CreateContract(input: { tenantId: ' + gqlString(x)
			+ ', draft: { name: ' + gqlString(label + name) + ', termDays: 365, personalAcceptanceRequired: '
			+ required + ', parties: [' + gqlParties + '] } }) { success contractId revision errorMessage } }', ownerToken);
		assert(data.contractId && data.revision != null, 'Fixture contract is missing its id or revision');
		return { id: data.contractId, revision: data.revision };
	}

	return { label, users, tenants, act, person, tenant, select, group, setGroupMembers, createContract };
}

module.exports = { createGroupFixture };
