// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR LicenseRef-ImtCore-Commercial
// Live inbox and contract-change routing of internal group contracts.
'use strict';

const crypto = require('crypto');
const {
	wsUrl, suLogin, suPassword, productId, gqlString, gql, login, delay,
	SubscriptionSession, notificationOf, assert, test, runSuite
} = require('./ws-lib');

const CHANGE = 'OnContractNotification';
const INBOX = 'OnNotificationEvent';
const OFFER = 'imtauth.ContractTermsOffered';
const queries = {
	[CHANGE]: 'subscription OnContractNotification { OnContractNotification(input: {}) { notificationType contractId tenantId } }',
	[INBOX]: 'subscription OnNotificationEvent { OnNotificationEvent { kind items { id typeId subject { id } arguments { id objectId } } ids } }'
};
const label = 'gcws_' + Date.now().toString(36) + '_' + crypto.randomBytes(2).toString('hex');
const password = 'GroupWs!' + crypto.randomBytes(10).toString('hex');
const sessions = [];
const tenants = [];
const users = [];
const offers = new Map();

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

async function setGroupMembers(id, name, members, token){
	const fields = 'id: ' + gqlString(id) + ', productId: ' + gqlString(productId);
	const assignments = members.map(member => '{ id: ' + gqlString(member.id) + ', direct: true }').join(', ');
	const updated = await act('GroupUpdate', 'mutation GroupUpdate { GroupUpdate(input: { ' + fields + ', typeId: "Group", item: { '
		+ fields + ', name: ' + gqlString(label + ' ' + name) + ', roles: [], users: [' + assignments + '], parentGroups: [] } }) { id } }', token);
	assert(updated.id === id, 'Fixture group users were not assigned');
}

async function open(role, token, previous){
	const socket = new SubscriptionSession(role, wsUrl, token, { productId });
	const client = previous || { role, token };
	client.socket = socket;
	client.channels = {};
	if (!previous)
		sessions.push(client);
	await socket.connect();
	await socket.init();
	for (const name of [CHANGE, INBOX])
		client.channels[name] = socket.beginSubscribe(name, queries[name]);
	for (const id of Object.values(client.channels)){
		await socket.settle(id);
		socket.confirmAccepted(id);
	}
	return client;
}

function payloads(client, channel, start){
	return client.socket.frames.slice(start).filter(f => f.type === 'data' && f.id === client.channels[channel])
		.map(f => notificationOf(f, channel));
}

function markExpectingRenewal(renewing){
	const marks = new Map(sessions.map(client => [client, client.socket.mark()]));
	for (const client of renewing){
		for (const id of Object.values(client.channels))
			client.socket.expectError(id);
	}
	return marks;
}

function verifyRenewalErrors(client, since, renewing){
	for (const frame of client.socket.frames.slice(since).filter(frame => frame.type === 'error')){
		assert(renewing.has(client) && Object.values(client.channels).includes(frame.id)
			&& frame.payload.every(error => error.extensions?.code === 'PermissionsChanged'),
			client.role + ': unexpected subscription error');
	}
}

async function expectRouting(contract, tenantId, changed, inbox, action, canReceiveChange = client => client.inGroup, renewing = new Set()){
	const marks = markExpectingRenewal(renewing);
	await action();
	const contractId = contract.id;
	// Require positively acknowledged streams and wait for real deliveries before starting the negative observation period.
	for (const client of sessions){
		const since = marks.get(client);
		if (changed && canReceiveChange(client))
			await client.socket.waitForData(client.channels[CHANGE], f => notificationOf(f, CHANGE)?.contractId === contractId, since);
		const expected = inbox.get(client) || [];
		if (expected.includes('Created'))
			await client.socket.waitForData(client.channels[INBOX], f => notificationOf(f, INBOX)?.items?.some(item => item.subject?.id === contractId), since);
		if (expected.includes('Removed')){
			const previousId = offers.get(client);
			assert(previousId, 'No recorded offer to remove for ' + client.role);
			await client.socket.waitForData(client.channels[INBOX], f => notificationOf(f, INBOX)?.ids?.includes(previousId), since);
		}
	}
	await delay(1000);
	for (const client of sessions){
		const since = marks.get(client);
		verifyRenewalErrors(client, since, renewing);
		// A membership update also refreshes contract data; the inbox has separate routing.
		const changes = payloads(client, CHANGE, since);
		if (changed !== null){
			const count = changed && canReceiveChange(client) ? 1 : 0;
			assert(changes.length === count && changes.every(event => event.contractId === contractId && event.tenantId === tenantId
				&& event.notificationType === 'ContractChanged'), client.role + ': unexpected contract-change routing: ' + JSON.stringify(changes));
		}
		else {
			// Group edits may refresh the card; it must still reach only eligible sessions of this tenant.
			assert(changes.filter(event => event.contractId === contractId)
				.every(event => canReceiveChange(client) && event.tenantId === tenantId && event.notificationType === 'ContractChanged'),
				client.role + ': unexpected membership-change routing');
		}
		const events = payloads(client, INBOX, since);
		const expected = inbox.get(client) || [];
		assert(events.length === expected.length && expected.every(kind => events.some(event => event.kind === kind)),
			client.role + ': unexpected inbox events: ' + JSON.stringify(events));
		for (const event of events){
			if (event.kind === 'Removed'){
				assert(event.ids?.length === 1 && event.ids[0] === offers.get(client), client.role + ': wrong offer removed');
				offers.delete(client);
			}
			else if (event.kind === 'Created'){
				const item = event.items?.[0];
				assert(event.items?.length === 1 && item.typeId === OFFER && item.subject?.id === contractId
					&& item.arguments?.some(arg => arg.id === 'organization' && arg.objectId === tenantId),
					client.role + ': offer for wrong contract or organization: ' + JSON.stringify(item));
				offers.set(client, item.id);
			}
		}
	}
}

async function readPersistedOffers(client, contract){
	const list = await act('NotificationsList',
		'query NotificationsList { NotificationsList(input: { pageSize: 25 }) { items { id typeId subject { id } } } }', client.token);
	return (list.items || []).filter(item => item.typeId === OFFER && item.subject?.id === contract.id);
}

async function assertPersistedOffers(contract, recipients){
	for (const client of sessions){
		const matches = await readPersistedOffers(client, contract);
		assert(matches.length === (recipients.has(client) ? 1 : 0), client.role + ': unexpected persisted offer visibility');
		if (recipients.has(client))
			assert(matches[0].id === offers.get(client), client.role + ': inbox record differs from the WebSocket delivery');
	}
}

// Authorization renewal may retire the old stream before the inbox change is broadcast.
// Verify what an active stream may receive and what the fresh inbox shows after reconnecting.
async function expectMembershipOfferChange(contract, tenantId, target, receivesOffer, activeMembers, renewing, action){
	const marks = markExpectingRenewal(renewing);
	const priorId = offers.get(target);
	await action();

	const deadline = Date.now() + 10000;
	let matches = await readPersistedOffers(target, contract);
	while (matches.length !== (receivesOffer ? 1 : 0) && Date.now() < deadline){
		await delay(250);
		matches = await readPersistedOffers(target, contract);
	}
	assert(matches.length === (receivesOffer ? 1 : 0), target.role + ': offer did not reach its expected persisted state');

	await delay(1000);
	for (const client of sessions){
		const since = marks.get(client);
		verifyRenewalErrors(client, since, renewing);
		const changes = payloads(client, CHANGE, since).filter(event => event.contractId === contract.id);
		assert(changes.every(event => activeMembers.has(client) && event.tenantId === tenantId
			&& event.notificationType === 'ContractChanged'), client.role + ': unexpected membership-change routing');

		const events = payloads(client, INBOX, since);
		assert(events.length <= (client === target ? 1 : 0), client.role + ': unexpected inbox events: ' + JSON.stringify(events));
		for (const event of events){
			if (receivesOffer){
				const item = event.items?.[0];
				assert(event.kind === 'Created' && event.items?.length === 1 && item.id === matches[0].id
					&& item.typeId === OFFER && item.subject?.id === contract.id
					&& item.arguments?.some(arg => arg.id === 'organization' && arg.objectId === tenantId),
					client.role + ': offer for wrong contract or organization');
			}
			else {
				assert(event.kind === 'Removed' && event.ids?.length === 1 && event.ids[0] === priorId,
					client.role + ': wrong offer removed');
			}
		}
	}
	if (receivesOffer)
		offers.set(target, matches[0].id);
	else
		offers.delete(target);

	await reconnectMonitors();
	await assertPersistedOffers(contract, activeMembers);
}

async function reconnectMonitors(){
	await Promise.all(sessions.map(client => {
		assert(client.socket.violations.length === 0, client.role + ': ' + client.socket.violations.join('; '));
		client.socket.close();
		return open(client.role, client.token, client);
	}));
}

async function main(){
	const su = await login(suLogin, suPassword);
	let ownerX, ownerY, first, second, nonMember, x, y, ownerToken, groupIds;
	const draft = {};
	const automatic = {};
	const pendingMembership = {};
	const input = (contract, extra = '') => '{ tenantId: ' + gqlString(x) + ', contractId: ' + gqlString(contract.id) + extra + ' }';
	const command = (name, contract, token, extra = '') => act(name,
		'mutation ' + name + ' { ' + name + '(input: ' + input(contract, extra) + ') { success contractId revision errorMessage } }', token);
	async function create(contract, required){
		const parties = [{ tenantId: x }, ...groupIds.map(id => ({ tenantId: id, kind: 'Group' }))];
		const gqlParties = parties.map(p => '{ tenantId: ' + gqlString(p.tenantId) + (p.kind ? ', kind: Group' : '') + ' }').join(', ');
		const data = await act('CreateContract', 'mutation CreateContract { CreateContract(input: { tenantId: ' + gqlString(x)
			+ ', draft: { name: ' + gqlString(label + (required ? ' consent' : ' automatic')) + ', termDays: 365, personalAcceptanceRequired: '
			+ required + ', parties: [' + gqlParties + '] } }) { success contractId revision errorMessage } }', ownerToken);
		contract.id = data.contractId;
		contract.revision = data.revision;
	}
	const rev = contract => ', revision: ' + contract.revision;
	async function submit(contract){
		contract.revision = (await command('SubmitContract', contract, ownerToken, rev(contract))).revision;
	}

	try {
		await act('EnsureSystemTenant', 'mutation EnsureSystemTenant { EnsureSystemTenant { success errorMessage } }', su.token);
		ownerX = await person('owner_x', su.token);
		ownerY = await person('owner_y', su.token);
		x = await tenant('X', ownerX, su.token);
		y = await tenant('Y', ownerY, su.token);
		ownerToken = await select(ownerX, x);
		const otherOwnerToken = await select(ownerY, y);
		first = await person('first', ownerToken);
		second = await person('second', ownerToken);
		nonMember = await person('other_group', ownerToken);
		await act('AddMembership', 'mutation AddMembership { AddMembership(input: { userId: ' + gqlString(first.id)
			+ ', tenantId: ' + gqlString(y) + ' }) { membershipId errorMessage } }', otherOwnerToken);
		groupIds = [await group('bound1', [first, second], ownerToken), await group('bound2', [first], ownerToken)];
		await group('unbound', [nonMember], ownerToken);
		const m1 = await open('bound member in X (in both groups)', await select(first, x));
		const m2 = await open('second bound member in X', await select(second, x));
		m1.inGroup = m2.inGroup = true;
		const memberInY = await open('same user as first member but in Y', await select(first, y));
		const memberPersonal = await open('same user as first member but in personal space', await select(first));
		const renewing = new Set([m1, memberInY, memberPersonal]);
		const outsiderInX = await open('member of unrelated group in X', await select(nonMember, x));
		const ownerSessionX = await open('owner of X outside the groups', ownerToken);
		await open('owner of Y', otherOwnerToken);
		const none = new Map();
		const each = events => new Map([[m1, events], [m2, events]]);
		const only = (client, events) => new Map([[client, events]]);

		await test('The draft and its submission do not notify the groups', async () => {
			await expectRouting(draft, x, false, none, () => create(draft, true));
			await expectRouting(draft, x, false, none, () => submit(draft));
		});
		await test('Signing sends one offer and one change only to group members in the tenant', async () => {
			await expectRouting(draft, x, true, each(['Created']), async () => {
				draft.revision = (await command('SignContract', draft, ownerToken, rev(draft))).revision;
			});
		});
		await test('The saved offer is visible only in the two intended tenant inboxes', async () => {
			await assertPersistedOffers(draft, new Set([m1, m2]));
		});
		await test('A reminder replaces the offer only in each eligible tenant inbox', async () => {
			await expectRouting(draft, x, true, each(['Removed', 'Created']), () => command('RemindContractMembers', draft, ownerToken));
		});
		await test('Accepting removes only the responding member’s tenant offer', async () => {
			await expectRouting(draft, x, true, only(m1, ['Removed']), () => command('AnswerContract', draft, m1.token, rev(draft) + ', isAccepted: true'));
		});
		await test('After one acceptance only the pending member receives a reminder', async () => {
			await expectRouting(draft, x, true, only(m2, ['Removed', 'Created']), () => command('RemindContractMembers', draft, ownerToken));
		});
		await test('Declining removes only the responding member’s tenant offer', async () => {
			await expectRouting(draft, x, true, only(m2, ['Removed']), () => command('AnswerContract', draft, m2.token,
				rev(draft) + ', isAccepted: false, comment: "Fixture decline"'));
		});
		await test('No offers are sent when all members already answered', async () => {
			await expectRouting(draft, x, true, none, () => command('RemindContractMembers', draft, ownerToken));
		});
		await test('No-consent contracts send an in-tenant group change but no invitation to accept', async () => {
			await create(automatic, false);
			await submit(automatic);
			await expectRouting(automatic, x, true, none, () => command('SignContract', automatic, ownerToken, rev(automatic)));
		});
		await test('Leaving one of two bound groups preserves the existing tenant offer', async () => {
			await create(pendingMembership, true);
			await submit(pendingMembership);
			await expectRouting(pendingMembership, x, true, each(['Created']),
				() => command('SignContract', pendingMembership, ownerToken, rev(pendingMembership)));
			await expectRouting(pendingMembership, x, null, none,
				() => setGroupMembers(groupIds[0], 'bound1', [second], ownerToken), undefined, renewing);
			await assertPersistedOffers(pendingMembership, new Set([m1, m2]));
			await reconnectMonitors();
		});
		await test('Leaving the last bound group removes only the former member’s tenant offer', async () => {
			await expectMembershipOfferChange(pendingMembership, x, m1, false, new Set([m2]), renewing,
				() => setGroupMembers(groupIds[1], 'bound2', [], ownerToken));
			m1.inGroup = false;
		});
		await test('Rejoining restores exactly one tenant offer only to the returning member', async () => {
			await expectMembershipOfferChange(pendingMembership, x, m1, true, new Set([m1, m2]), renewing,
				() => setGroupMembers(groupIds[0], 'bound1', [first, second], ownerToken));
			m1.inGroup = true;
			await expectRouting(pendingMembership, x, null, none,
				() => setGroupMembers(groupIds[1], 'bound2', [first], ownerToken), undefined, renewing);
			await assertPersistedOffers(pendingMembership, new Set([m1, m2]));
			await reconnectMonitors();
		});
		await test('Ending a contract removes its pending offers only from the group tenant inboxes', async () => {
			await expectRouting(pendingMembership, x, true, each(['Removed']),
				() => command('GiveContractNotice', pendingMembership, ownerToken, ', reason: "Fixture end", isImmediate: true'));
		});
		await test('An external draft still notifies the tenant when added and removed', async () => {
			const external = {};
			const tenantSessions = new Set([m1, m2, outsiderInX, ownerSessionX]);
			const canReceive = client => tenantSessions.has(client);
			await expectRouting(external, x, true, none, async () => {
				const data = await act('CreateContract', 'mutation CreateContract { CreateContract(input: { tenantId: ' + gqlString(x)
					+ ', draft: { name: ' + gqlString(label + ' external draft') + ', termDays: 365, parties: [{ tenantId: '
					+ gqlString(x) + ' }] } }) { success contractId revision errorMessage } }', ownerToken);
				external.id = data.contractId;
				external.revision = data.revision;
			}, canReceive);
			await expectRouting(external, x, true, none, () => command('RemoveContract', external, ownerToken, rev(external)), canReceive);
		});
		await test('All subscriptions stayed connected and reported no protocol violations', async () => {
			for (const client of sessions){
				assert(client.socket.socket?.readyState === 1, client.role + ': socket was closed');
				assert(client.socket.violations.length === 0, client.role + ': ' + client.socket.violations.join('; '));
			}
		});
	}
	finally {
		for (const client of sessions) client.socket.close();
		await test('Remove only the dedicated tenant and user fixtures', async () => {
			for (const [kind, ids] of [['Tenants', tenants], ['Users', users]]){
				if (ids.length){
					await act('RemoveElements', 'mutation RemoveElements { RemoveElements(input: { collectionId: ' + gqlString(kind)
						+ ', elementIds: [' + ids.map(gqlString).join(', ') + '] }) { success } }', su.token);
				}
			}
		});
	}
}

runSuite({ name: 'Group contract WebSocket isolation', className: 'TenantApi.WebSocket.GroupContracts', junitFile: 'junit-report-ws-group-contracts.xml' }, main);
