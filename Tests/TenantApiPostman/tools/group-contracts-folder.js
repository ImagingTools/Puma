// Builds the folder "35 Group contracts": run "node tools/group-contracts-folder.js" after editing it.
// An organization alone signs its group contract. When personal acceptance is required, a group member gets
// the granted permissions only after accepting the terms. Without that requirement, all bound members get them.
// A replacement requiring personal acceptance gives no permissions until the user accepts it.
// Permissions to a group need Contracts/Give and the right to change the groups; the answers are seen with
// Contracts/View and Groups/View. The groups of another organization are no parties.
const fs = require('fs');
const path = require('path');

const collectionPath = path.join(__dirname, '..', 'Tenant_System_Full.postman_collection.json');
const FOLDER = '35 Group contracts';

const SESSIONS = {
	A: '{{gcAToken}}',
	B: '{{gcBToken}}',
	M1: '{{gcM1Token}}',
	M2: '{{gcM2Token}}',
	N: '{{gcNToken}}',
	W: '{{gcWToken}}'
};

const OWN_PERMISSIONS = ['Contracts/View', 'Contracts/Edit', 'Contracts/Approve', 'Contracts/Sign', 'Contracts/Give', 'Contracts/Distribute', 'Groups/View', 'Groups/Edit/Change']
	.map((p) => '"/OrganizationManagement/' + p + '"');
const FIRST = '/Administration/Users/View';
const SECOND = '/Administration/Groups/View';
const THIRD = '/Administration/Roles/View';

const js = (value) => JSON.stringify(value);
const COMMAND_FIELDS = '{ success contractId revision errorMessage }';
const MEMBER_FIELDS = '{ totalCount memberCount acceptedCount members { userId userName groupIds groupNames state answeredAt comment } errorMessage }';
const LIST_FIELDS = '{ contracts { id isInternal isReadOnly memberState state } errorMessage }';

function item(name, query, options){
	const headers = [];
	if (options.auth){
		headers.push({ key: 'x-authentication-token', value: options.auth });
	}

	const event = [];
	if (options.pre){
		event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: options.pre } });
	}
	event.push({ listen: 'test', script: { type: 'text/javascript', exec: options.test } });

	return {
		name: 'GC ' + name,
		event,
		request: {
			method: 'POST',
			header: headers,
			body: { mode: 'graphql', graphql: { query, variables: '' } },
			url: { raw: '{{base_url}}', host: ['{{base_url}}'] }
		},
		response: []
	};
}

// The payload of the command, answered without a GraphQL error; "keep" stores fields of it
function accepted(command, checks, keep){
	return [
		'const json = pm.response.json();',
		`const payload = json.data ? json.data.${command} : null;`,
		`pm.test(${js(command + ' answered')}, function () { pm.expect(json.errors, JSON.stringify(json.errors)).to.eql(undefined); pm.expect(payload, JSON.stringify(json)).to.be.an('object'); });`,
		...Object.keys(keep || {}).map((key) => `if (payload) { pm.environment.set(${js(key)}, ${keep[key]}); }`),
		...(checks || [])
	];
}

const succeeded = (what) => `pm.test(${js(what)}, function () { pm.expect(payload.success, JSON.stringify(payload)).to.eql(true); });`;

// A command refused for the reason given
function refused(name, token, query, command, reason){
	return item(name, query, {
		auth: token,
		test: accepted(command, [`pm.test('refused: ' + ${js(String(reason))}, function () { pm.expect(payload.success, JSON.stringify(payload)).to.not.eql(true); pm.expect(payload.errorMessage).to.match(${reason}); });`])
	});
}

// A query refused for the reason given
function queryRefused(name, token, query, command, reason){
	return item(name, query, {
		auth: token,
		test: accepted(command, [`pm.test('refused: ' + ${js(String(reason))}, function () { pm.expect(payload.errorMessage, JSON.stringify(payload)).to.match(${reason}); });`])
	});
}

// ---------------------------------------------------------------- the world

function signIn(name, loginVar, passwordVar, tokenVar){
	return item(name, `query Authorization { Authorization(input: { login: "{{${loginVar}}}", password: "{{${passwordVar}}}", productId: "{{product_id}}" }) { userId token } }`, {
		test: accepted('Authorization', ["pm.test('signed in', function () { pm.expect(payload.token).to.be.a('string').and.not.empty; });"], { [tokenVar]: 'payload.token' })
	});
}

function select(name, tokenVar, tenantVar){
	return item(name, `mutation SelectTenant { SelectTenant(input: { tenantId: "{{${tenantVar}}}" }) { ok userSession { tenantId accessToken } errorMessage } }`, {
		auth: '{{' + tokenVar + '}}',
		test: accepted('SelectTenant', [`pm.test('works in the organization', function () { pm.expect(payload.ok, JSON.stringify(payload)).to.eql(true); });`],
			{ [tokenVar]: 'payload.userSession ? payload.userSession.accessToken : ""' })
	});
}

function createTenant(letter, ownerVar){
	return item(`SU creates ${letter}`, `mutation CreateTenant { CreateTenant(input: { name: "{{gc${letter}Name}}", description: "Group contracts", ownerId: "{{${ownerVar}}}" }) { tenantId errorMessage } }`, {
		auth: '{{gcSuToken}}',
		test: accepted('CreateTenant', [`pm.test('created', function () { pm.expect(payload.tenantId, JSON.stringify(payload)).to.be.a('string').and.not.empty; });`], { ['gc' + letter + 'Id']: 'payload.tenantId' })
	});
}

// A group of the organization of the session
function createGroup(name, token, idVar, title){
	return item(name, `mutation GroupAdd { GroupAdd(input: { id: "{{${idVar}}}", typeId: "Group", productId: "{{product_id}}", item: { id: "{{${idVar}}}", productId: "{{product_id}}", name: "${title} {{gcRun}}", description: "Group contracts", roles: [], users: [], parentGroups: [] } }) { id } }`, {
		auth: token,
		pre: [`pm.environment.set(${js(idVar)}, pm.variables.replaceIn('{{$guid}}'));`],
		test: accepted('GroupAdd', [`pm.test('created', function () { pm.expect(payload.id, JSON.stringify(payload)).to.eql(pm.environment.get(${js(idVar)})); });`])
	});
}

// A user of X; it signs in and works in X.
function createMember(letter, title){
	return [
		item(`X creates its user ${letter}`, `mutation UserAdd { UserAdd(input: { id: "{{gc${letter}User}}", typeId: "User", productId: "{{product_id}}", item: { id: "{{gc${letter}User}}", productId: "{{product_id}}", name: "${title}", username: "{{gc${letter}Login}}", password: "{{gcPassword}}", email: "{{gc${letter}Login}}@gc.test", groups: [], roles: [], permissions: [], systemInfos: [] } }) { id } }`, {
			auth: SESSIONS.A,
			pre: [
				`pm.environment.set(${js('gc' + letter + 'User')}, pm.variables.replaceIn('{{$guid}}'));`,
				`pm.environment.set(${js('gc' + letter + 'Login')}, 'gc' + ${js(letter.toLowerCase())} + pm.environment.get('gcRun'));`
			],
			test: accepted('UserAdd', [`pm.test('created', function () { pm.expect(payload.id, JSON.stringify(payload)).to.eql(pm.environment.get(${js('gc' + letter + 'User')})); });`])
		}),
		signIn(`Sign in ${letter}`, `gc${letter}Login`, 'gcPassword', `gc${letter}Token`),
		select(`${letter} works in X`, `gc${letter}Token`, 'gcXId')
	];
}

function assignGroupMembers(groupVar, title, memberVars){
	const users = memberVars.map((v) => `{id: "{{${v}}}", direct: true}`).join(', ');
	return item(`X assigns users to ${title}`, `mutation GroupUpdate { GroupUpdate(input: { id: "{{${groupVar}}}", typeId: "Group", productId: "{{product_id}}", item: { id: "{{${groupVar}}}", productId: "{{product_id}}", name: "${title} {{gcRun}}", description: "Group contracts", roles: [], users: [${users}], parentGroups: [] } }) { id } }`, {
		auth: SESSIONS.A,
		test: accepted('GroupUpdate', [`pm.test('updated', function () { pm.expect(payload.id, JSON.stringify(payload)).to.eql(pm.environment.get(${js(groupVar)})); });`])
	});
}

// The permissions of the organization: the scope its contracts give in
function scope(name, permissions){
	const list = permissions.map((p) => `"${p}"`).join(', ');
	return item(name, `mutation UpdateTenant { UpdateTenant(input: { tenantId: "{{gcXId}}", name: "{{gcXName}}", tenantPermissions: [${OWN_PERMISSIONS.join(', ')}, ${list}] }) { success errorMessage } }`, {
		auth: '{{gcSuToken}}',
		test: accepted('UpdateTenant', [succeeded('the scope is set')])
	});
}

// ---------------------------------------------------------------- contracts

// An internal contract of X with its groups; "supersedes" names the contract it replaces
function createInternal(c, groupVars, extra, supersedes){
	const groups = groupVars.map((v) => `{ tenantId: "{{${v}}}", kind: Group }`).join(', ');
	const references = supersedes ? `, references: [{ contractId: "{{gc${supersedes}Id}}", referenceType: Supersedes }]` : '';
	const draft = `{ name: "{{gc${c}Name}}", termDays: 365${extra || ''}, parties: [{ tenantId: "{{gcXId}}" }, ${groups}]${references} }`;
	return item(`X creates the internal contract ${c}`, `mutation CreateContract { CreateContract(input: { tenantId: "{{gcXId}}", draft: ${draft} }) ${COMMAND_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('CreateContract', [succeeded('created')], { ['gc' + c + 'Id']: 'payload.contractId', ['gc' + c + 'Rev']: 'payload.revision' })
	});
}

function command(name, token, mutation, c){
	return item(name, `mutation ${mutation} { ${mutation}(input: { tenantId: "{{gcXId}}", contractId: "{{gc${c}Id}}", revision: {{gc${c}Rev}} }) ${COMMAND_FIELDS} }`, {
		auth: token,
		test: accepted(mutation, [succeeded('done')],
			{ ['gc' + c + 'Rev']: 'payload.revision !== undefined && payload.revision !== null ? payload.revision : pm.environment.get(' + js('gc' + c + 'Rev') + ')' })
	});
}

function give(c, permissions){
	const list = permissions.map((p) => `"${p}"`).join(', ');
	return `mutation GiveContractPermissions { GiveContractPermissions(input: { tenantId: "{{gcXId}}", contractId: "{{gc${c}Id}}", granteeTenantId: "{{gcG1Id}}", permissionIds: [${list}] }) ${COMMAND_FIELDS} }`;
}

function answer(c, isAccepted, comment){
	const text = comment === undefined ? '' : `, comment: ${js(comment)}`;
	return `mutation AnswerContract { AnswerContract(input: { tenantId: "{{gcXId}}", contractId: "{{gc${c}Id}}", revision: {{gc${c}Rev}}, isAccepted: ${isAccepted}${text} }) ${COMMAND_FIELDS} }`;
}

// The internal contracts that bind the groups of the user, with its answers
function memberContracts(name, token, checks){
	return item(name, `query GetMemberContracts { GetMemberContracts(input: { tenantId: "{{gcXId}}" }) ${LIST_FIELDS} }`, {
		auth: token,
		test: accepted('GetMemberContracts', [
			"pm.test('no error', function () { pm.expect(payload.errorMessage || '', JSON.stringify(payload)).to.eql(''); });",
			"const listed = function (c) { return (payload.contracts || []).filter(function (i) { return i.id === pm.environment.get('gc' + c + 'Id'); })[0]; };",
			...checks
		])
	});
}

const stateOf = (c, state) => `pm.test(${js(c + ' is ' + state + ' for the user')}, function () { const i = listed(${js(c)}); pm.expect(i, JSON.stringify(payload)).to.be.an('object'); pm.expect(i.memberState).to.eql(${js(state)}); pm.expect(i.isInternal).to.eql(true); pm.expect(i.isReadOnly).to.eql(true); });`;
const notListed = (c) => `pm.test(${js(c + ' is not listed')}, function () { pm.expect(listed(${js(c)}), JSON.stringify(payload)).to.eql(undefined); });`;

// Positive end-to-end use of a granted permission, not just its appearance in the access snapshot.
function mayReadMember(name, token, granted = true){
	// Unlike UserItem in tenant scope, this command checks /Administration/Users/View.
	const checks = granted
		? accepted('GetUserObjectId', ["pm.test('can look up another member', function () { pm.expect(payload && payload.objectId).to.eql(pm.environment.get('gcWUser')); });"])
		: ["pm.test('cannot look up another member without the right', function () { const result = pm.response.json(); pm.expect(result.data && result.data.GetUserObjectId).to.not.be.ok; pm.expect((result.errors || []).map(function (e) { return e.message; }).join('; ')).to.match(/No permission to view other users/); });"];
	const request = item(name, 'query GetUserObjectId { GetUserObjectId(input: { login: "{{gcWLogin}}" }) { objectId } }', {
		auth: token,
		test: checks
	});
	request.request.header.push({ key: 'productid', value: '{{product_id}}' });
	return request;
}

// What the session of the user may do in X now
function permissionsOf(name, token, present, absent){
	return item(name, `query GetPermissions { GetPermissions(input: { accessToken: "${token}" }) { permissions } }`, {
		auth: token,
		test: accepted('GetPermissions', [
			"const held = payload.permissions || [];",
			...present.map((p) => `pm.test(${js('holds ' + p)}, function () { pm.expect(held, JSON.stringify(held)).to.include(${js(p)}); });`),
			...absent.map((p) => `pm.test(${js('lacks ' + p)}, function () { pm.expect(held, JSON.stringify(held)).to.not.include(${js(p)}); });`)
		])
	});
}

/** Exact set within the three permissions used by this fixture; unrelated base permissions stay untouched. */
function permissionSet(name, token, expected){
	return item(name, `query GetPermissions { GetPermissions(input: { accessToken: "${token}" }) { permissions } }`, {
		auth: token,
		test: accepted('GetPermissions', [
			`pm.test('exact contract permissions, without duplicates', function () { const tracked = ${js([FIRST, SECOND, THIRD])}; const held = (payload.permissions || []).filter(function (p) { return tracked.includes(p); }).sort(); pm.expect(held).to.eql(${js(expected.slice().sort())}); });`
		])
	});
}

function grant(name, c, permissions){
	return item(name, give(c, permissions), {
		auth: SESSIONS.A,
		test: accepted('GiveContractPermissions', [succeeded('given')], { ['gc' + c + 'Rev']: 'payload.revision' })
	});
}

function endNow(c){
	return item('X ends ' + c + ' immediately', `mutation GiveContractNotice { GiveContractNotice(input: { tenantId: "{{gcXId}}", contractId: "{{gc${c}Id}}", reason: "Independent grants regression", isImmediate: true }) ${COMMAND_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('GiveContractNotice', [succeeded('ended')])
	});
}

function withdrawOnlyGrant(c){
	const id = 'gc' + c + 'AllocationId';
	return [
		item('X reads the active grant of ' + c, `query GetContract { GetContract(input: { tenantId: "{{gcXId}}", contractId: "{{gc${c}Id}}" }) { contract { allocations { allocationId granteeTenantId isInForce } } errorMessage } }`, {
			auth: SESSIONS.A,
			test: accepted('GetContract', [
				"const active = (payload.contract && payload.contract.allocations || []).filter(function (a) { return a.isInForce && a.granteeTenantId === pm.environment.get('gcG1Id'); });",
				"pm.test('exactly one active grant for G1', function () { pm.expect(active).to.have.lengthOf(1); pm.expect(active[0].allocationId).to.be.a('string').and.not.empty; });",
				`if (active.length === 1) pm.environment.set(${js(id)}, active[0].allocationId);`
			])
		}),
		item('X withdraws the grant of ' + c, `mutation WithdrawContractPermissions { WithdrawContractPermissions(input: { tenantId: "{{gcXId}}", contractId: "{{gc${c}Id}}", allocationId: "{{${id}}}" }) ${COMMAND_FIELDS} }`, {
			auth: SESSIONS.A,
			test: accepted('WithdrawContractPermissions', [succeeded('withdrawn')])
		})
	];
}

function members(name, state, checks){
	const filter = state ? `, state: ${state}` : '';
	return item(name, `query GetContractMembers { GetContractMembers(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}"${filter} }) ${MEMBER_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('GetContractMembers', [
			"pm.test('no error', function () { pm.expect(payload.errorMessage || '', JSON.stringify(payload)).to.eql(''); });",
			"const byUser = {}; (payload.members || []).forEach(function (m) { byUser[m.userId] = m; });",
			...checks
		])
	});
}

// ---------------------------------------------------------------- the folder

const items = [
	item('Sign in SU', 'query Authorization { Authorization(input: { login: "{{su_login}}", password: "{{su_password}}", productId: "{{product_id}}" }) { userId token } }', {
		pre: [
			"const run = pm.variables.replaceIn('{{$timestamp}}');",
			"['X', 'Y'].forEach(function (l) { pm.environment.set('gc' + l + 'Name', 'GC ' + l + ' ' + run); });",
			"['C1', 'C2', 'C3', 'C4'].forEach(function (c) { pm.environment.set('gc' + c + 'Name', 'GC contract ' + c + ' ' + run); });",
			"pm.environment.set('gcRun', run);",
			"pm.environment.set('gcPassword', 'GcMember_2026!');"
		],
		test: accepted('Authorization', [], { gcSuToken: 'payload.token' })
	}),
	createTenant('X', 'a_owner_user_id'),
	createTenant('Y', 'b_owner_user_id'),
	scope('SU gives X its scope', [FIRST, SECOND, THIRD]),
	signIn('Sign in A owner', 'a_owner_login', 'a_owner_password', 'gcAToken'),
	select('A owner works in X', 'gcAToken', 'gcXId'),
	signIn('Sign in B owner', 'b_owner_login', 'b_owner_password', 'gcBToken'),
	select('B owner works in Y', 'gcBToken', 'gcYId'),

	// G1 is bound by the contracts; G2 is not; GY is a group of Y
	createGroup('X creates the group G1', SESSIONS.A, 'gcG1Id', 'Operators'),
	createGroup('X creates the group G2', SESSIONS.A, 'gcG2Id', 'Others'),
	createGroup('Y creates the group GY', SESSIONS.B, 'gcGYId', 'Foreign'),
	...createMember('M1', 'Group member one'),
	...createMember('M2', 'Group member two'),
	...createMember('N', 'Not bound'),
	...createMember('W', 'Contract manager'),
	assignGroupMembers('gcG1Id', 'Operators', ['gcM1User', 'gcM2User']),
	assignGroupMembers('gcG2Id', 'Others', ['gcNUser']),
	item('X finds the membership of W', 'query FindMembership { FindMembership(input: { userId: "{{gcWUser}}", tenantId: "{{gcXId}}" }) { membership { id isActive } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('FindMembership', ["pm.test('a member', function () { pm.expect(payload.membership && payload.membership.isActive, JSON.stringify(payload)).to.eql(true); });"], { gcWMembershipId: 'payload.membership ? payload.membership.id : ""' })
	}),
	item('X lets W view the contracts and give permissions, not touch the groups', 'mutation UpdateMembershipPermissions { UpdateMembershipPermissions(input: { membershipId: "{{gcWMembershipId}}", permissions: ["/OrganizationManagement/Contracts/View", "/OrganizationManagement/Contracts/Give"] }) { success errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('UpdateMembershipPermissions', [succeeded('given')])
	}),

	// The parties of an internal contract: the organization and groups of it
	refused('A group of another organization is no party', SESSIONS.A, `mutation CreateContract { CreateContract(input: { tenantId: "{{gcXId}}", draft: { name: "{{gcC3Name}}", termDays: 365, parties: [{ tenantId: "{{gcXId}}" }, { tenantId: "{{gcGYId}}", kind: Group }] } }) ${COMMAND_FIELDS} }`, 'CreateContract', /is not a group of the organization/),
	refused('A negative transition period is refused', SESSIONS.A, `mutation CreateContract { CreateContract(input: { tenantId: "{{gcXId}}", draft: { name: "{{gcC3Name}}", termDays: 365, transitionPeriodDays: -1, parties: [{ tenantId: "{{gcXId}}" }, { tenantId: "{{gcG1Id}}", kind: Group }] } }) ${COMMAND_FIELDS} }`, 'CreateContract', /not negative/),
	createInternal('C1', ['gcG1Id']),
	item('C1 is internal, the group a party', 'query GetContract { GetContract(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}" }) { contract { isInternal personalAcceptanceRequired transitionPeriodDays parties { tenantId tenantName kind state } links { isMessagingAllowed isSharingAllowed } } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContract', [
			"const contract = payload.contract || {};",
			"pm.test('internal, acceptance by default', function () { pm.expect(contract.isInternal, JSON.stringify(payload)).to.eql(true); pm.expect(contract.personalAcceptanceRequired).to.eql(true); pm.expect(contract.transitionPeriodDays).to.eql(30); });",
			"const group = (contract.parties || []).filter(function (p) { return p.tenantId === pm.environment.get('gcG1Id'); })[0];",
			"pm.test('the group is a party by its name, agreed already', function () { pm.expect(group, JSON.stringify(contract)).to.be.an('object'); pm.expect(group.kind).to.eql('Group'); pm.expect(group.tenantName).to.include('Operators'); pm.expect(group.state).to.eql('Signed'); });",
			"pm.test('the link carries no messages and no documents', function () { (contract.links || []).forEach(function (l) { pm.expect(l.isMessagingAllowed).to.eql(false); pm.expect(l.isSharingAllowed).to.eql(false); }); });"
		])
	}),
	command('X sends C1', SESSIONS.A, 'SubmitContract', 'C1'),
	command('X signs C1: it is concluded', SESSIONS.A, 'SignContract', 'C1'),
	item('C1 is in force', 'query GetContract { GetContract(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}" }) { contract { state revision } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContract', ["pm.test('active', function () { pm.expect(payload.contract.state, JSON.stringify(payload)).to.eql('Active'); });"], { gcC1Rev: 'payload.contract ? payload.contract.revision : 0' })
	}),

	// Permissions to a group need the right to change the groups too
	refused('W cannot give permissions to a group', SESSIONS.W, give('C1', [FIRST, SECOND]), 'GiveContractPermissions', /insufficient permissions to manage tenant/),
	item('X gives G1 two permissions in C1', give('C1', [FIRST, SECOND]), {
		auth: SESSIONS.A,
		test: accepted('GiveContractPermissions', [succeeded('given')], { gcC1Rev: 'payload.revision', gcC1WrongRev: 'payload.revision + 1' })
	}),

	// Each user of G1 is asked; the users of other groups are not
	memberContracts('M1 is asked to accept C1', SESSIONS.M1, [stateOf('C1', 'Pending')]),
	memberContracts('M2 is asked to accept C1', SESSIONS.M2, [stateOf('C1', 'Pending')]),
	permissionsOf('M1 has no C1 permissions before accepting', SESSIONS.M1, [], [FIRST, SECOND]),
	permissionsOf('M2 has no C1 permissions before accepting', SESSIONS.M2, [], [FIRST, SECOND]),
	memberContracts('N is not bound by C1', SESSIONS.N, [notListed('C1')]),
	item('M1 reads the terms of C1 without the records of X', 'query GetContract { GetContract(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}" }) { contract { name isReadOnly memberState } privateInfo { notes } errorMessage } }', {
		auth: SESSIONS.M1,
		test: accepted('GetContract', [
			"pm.test('the terms, read only', function () { pm.expect(payload.contract, JSON.stringify(payload)).to.be.an('object'); pm.expect(payload.contract.name).to.eql(pm.environment.get('gcC1Name')); pm.expect(payload.contract.isReadOnly).to.eql(true); pm.expect(payload.contract.memberState).to.eql('Pending'); });",
			"pm.test('no records of the organization', function () { pm.expect(payload.privateInfo || null).to.eql(null); });"
		])
	}),
	queryRefused('N cannot read C1', SESSIONS.N, 'query GetContract { GetContract(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}" }) { contract { name } errorMessage } }', 'GetContract', /insufficient permissions to manage tenant/),
	item('M1 is told to accept the terms', 'query NotificationsList { NotificationsList(input: { offset: 0, pageSize: 100 }) { items { id typeId subject { id } } } }', {
		auth: SESSIONS.M1,
		test: accepted('NotificationsList', ["pm.test('told of C1', function () { pm.expect((payload.items || []).filter(function (n) { return n.typeId === 'imtauth.ContractTermsOffered' && n.subject && n.subject.id === pm.environment.get('gcC1Id'); }), JSON.stringify(payload)).to.have.lengthOf(1); });"])
	}),
	permissionsOf('M1 gets nothing before the answer', SESSIONS.M1, [], [FIRST, SECOND]),
	members('X sees both users of G1 waiting', null, [
		"pm.test('two users, nobody accepted', function () { pm.expect(payload.memberCount, JSON.stringify(payload)).to.eql(2); pm.expect(payload.totalCount).to.eql(2); pm.expect(payload.acceptedCount).to.eql(0); });",
		"pm.test('both pending, in G1', function () { ['gcM1User', 'gcM2User'].forEach(function (v) { const m = byUser[pm.environment.get(v)]; pm.expect(m, JSON.stringify(payload)).to.be.an('object'); pm.expect(m.state).to.eql('Pending'); pm.expect(m.groupIds).to.eql([pm.environment.get('gcG1Id')]); pm.expect(m.groupNames[0]).to.include('Operators'); }); });",
		"pm.test('N is not one of them', function () { pm.expect(byUser[pm.environment.get('gcNUser')]).to.eql(undefined); });"
	]),
	queryRefused('W cannot see the answers without the groups', SESSIONS.W, 'query GetContractMembers { GetContractMembers(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}" }) { totalCount errorMessage } }', 'GetContractMembers', /insufficient permissions to manage tenant/),
	command('X reminds the users who did not answer', SESSIONS.A, 'RemindContractMembers', 'C1'),
	refused('M1 cannot remind', SESSIONS.M1, 'mutation RemindContractMembers { RemindContractMembers(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}" }) ' + COMMAND_FIELDS + ' }', 'RemindContractMembers', /insufficient permissions to manage tenant/),

	// The answers
	refused('A refusal gives its reason', SESSIONS.M2, answer('C1', false), 'AnswerContract', /gives its reason/),
	refused('N answers no contract of its groups', SESSIONS.N, answer('C1', true), 'AnswerContract', /in no group of the contract/),
	refused('An answer with a mismatched revision is refused', SESSIONS.M1, 'mutation AnswerContract { AnswerContract(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}", revision: {{gcC1WrongRev}}, isAccepted: true }) ' + COMMAND_FIELDS + ' }', 'AnswerContract', /was changed meanwhile/),
	item('M1 accepts C1', answer('C1', true), {
		auth: SESSIONS.M1,
		test: accepted('AnswerContract', [succeeded('accepted')])
	}),
	permissionsOf('M1 gets what C1 gives G1', SESSIONS.M1, [FIRST, SECOND], []),
	mayReadMember('M1 can use the user-view right after accepting C1', SESSIONS.M1),
	permissionsOf('M2 gains no permissions when only M1 accepts', SESSIONS.M2, [], [FIRST, SECOND]),
	mayReadMember('M2 cannot use the user-view right before accepting C1', SESSIONS.M2, false),
	permissionsOf('An unrelated group member gets no C1 permissions', SESSIONS.N, [], [FIRST, SECOND]),
	item('M2 declines C1', answer('C1', false, 'Not my job'), {
		auth: SESSIONS.M2,
		test: accepted('AnswerContract', [succeeded('declined')])
	}),
	permissionsOf('M2 gets nothing', SESSIONS.M2, [], [FIRST, SECOND]),
	members('X sees one acceptance', null, [
		"pm.test('one of two accepted', function () { pm.expect(payload.memberCount, JSON.stringify(payload)).to.eql(2); pm.expect(payload.acceptedCount).to.eql(1); });",
		"pm.test('M1 accepted, M2 declined', function () { pm.expect(byUser[pm.environment.get('gcM1User')].state, JSON.stringify(payload)).to.eql('Accepted'); pm.expect(byUser[pm.environment.get('gcM2User')].state).to.eql('Declined'); pm.expect(byUser[pm.environment.get('gcM1User')].answeredAt).to.be.a('string').and.not.empty; });"
	]),
	members('X lists the refusals with their reasons', 'Declined', [
		"pm.test('only M2, with the reason', function () { pm.expect(payload.totalCount, JSON.stringify(payload)).to.eql(1); pm.expect(payload.memberCount).to.eql(2); pm.expect(payload.members[0].userId).to.eql(pm.environment.get('gcM2User')); pm.expect(payload.members[0].comment).to.eql('Not my job'); });"
	]),
	item('The journal of C1 tells the answers', 'query GetContractEvents { GetContractEvents(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}" }) { events { eventType userId } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractEvents', ["pm.test('accepted once, declined once', function () { const types = (payload.events || []).map(function (e) { return e.eventType; }); pm.expect(types.filter(function (t) { return t === 'TermsAccepted'; }), JSON.stringify(types)).to.have.lengthOf(1); pm.expect(types.filter(function (t) { return t === 'TermsDeclined'; })).to.have.lengthOf(1); pm.expect(types).to.include('ReminderSent'); });"])
	}),
	// The journal is read a page at a time, the newest first, and narrowed to kinds of records
	item('The journal of C1 a record at a time', 'query GetContractEvents { GetContractEvents(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}", offset: 0, count: 1 }) { totalCount events { eventType time } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractEvents', ["pm.test('one record of several', function () { pm.expect(payload.events, JSON.stringify(payload)).to.have.lengthOf(1); pm.expect(payload.totalCount).to.be.above(2); });"])
	}),
	item('The journal of C1 narrowed to the answers', 'query GetContractEvents { GetContractEvents(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}", eventTypes: [TermsAccepted, TermsDeclined] }) { totalCount events { eventType } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractEvents', ["pm.test('the two answers only', function () { const types = (payload.events || []).map(function (e) { return e.eventType; }).sort(); pm.expect(types, JSON.stringify(payload)).to.eql(['TermsAccepted', 'TermsDeclined']); pm.expect(payload.totalCount).to.eql(2); });"])
	}),
	// The client of the GUI sends the kinds as text
	item('The journal of C1 narrowed to the reminders as the GUI asks', 'query GetContractEvents { GetContractEvents(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}", eventTypes: ["ReminderSent"], offset: 0, count: 50 }) { totalCount events { eventType } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractEvents', ["pm.test('reminders only', function () { const types = (payload.events || []).map(function (e) { return e.eventType; }); pm.expect(types.length, JSON.stringify(payload)).to.be.above(0); pm.expect(types.every(function (t) { return t === 'ReminderSent'; }), JSON.stringify(types)).to.eql(true); pm.expect(payload.totalCount).to.eql(types.length); });"])
	}),
	item('The journal of C1 behind its end', 'query GetContractEvents { GetContractEvents(input: { tenantId: "{{gcXId}}", contractId: "{{gcC1Id}}", offset: 100000, count: 50 }) { totalCount events { eventType } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractEvents', ["pm.test('no records, the count stays', function () { pm.expect(payload.events || [], JSON.stringify(payload)).to.have.lengthOf(0); pm.expect(payload.totalCount).to.be.above(2); });"])
	}),

	// C2 replaces C1: neither accepting nor declining C1 answers C2
	createInternal('C2', ['gcG1Id'], '', 'C1'),
	command('X sends C2', SESSIONS.A, 'SubmitContract', 'C2'),
	command('X signs C2: it replaces C1', SESSIONS.A, 'SignContract', 'C2'),
	item('X gives G1 the new permissions in C2', give('C2', [SECOND, THIRD]), {
		auth: SESSIONS.A,
		test: accepted('GiveContractPermissions', [succeeded('given')], { gcC2Rev: 'payload.revision' })
	}),
	memberContracts('M1 must accept C2 again', SESSIONS.M1, [stateOf('C2', 'Pending'), notListed('C1')]),
	memberContracts('M2 waits for its answer', SESSIONS.M2, [stateOf('C2', 'Pending')]),
	permissionsOf('M1 gets no contract permissions before accepting C2', SESSIONS.M1, [], [FIRST, SECOND, THIRD]),
	permissionsOf('M2 gets nothing meanwhile', SESSIONS.M2, [], [FIRST, SECOND, THIRD]),
	item('M1 accepts C2', answer('C2', true), {
		auth: SESSIONS.M1,
		test: accepted('AnswerContract', [succeeded('accepted')])
	}),
	permissionsOf('M1 gets what C2 gives', SESSIONS.M1, [SECOND, THIRD], [FIRST]),
	memberContracts('C2 is accepted by M1', SESSIONS.M1, [stateOf('C2', 'Accepted')]),
	permissionsOf('M2 still has no C2 permissions after M1 accepts', SESSIONS.M2, [], [FIRST, SECOND, THIRD]),
	item('M2 accepts C2 independently', answer('C2', true), {
		auth: SESSIONS.M2,
		test: accepted('AnswerContract', [succeeded('accepted')])
	}),
	permissionsOf('M2 gets what C2 gives after its own acceptance', SESSIONS.M2, [SECOND, THIRD], [FIRST]),

	// When C3 becomes effective, its independent grant adds A and overlaps C2 on B.
	createInternal('C3', ['gcG1Id'], ', personalAcceptanceRequired: false'),
	grant('X configures the overlapping C3 grant while still a draft', 'C3', [FIRST, SECOND]),
	permissionSet('M1 keeps only C2 rights while C3 is a draft', SESSIONS.M1, [SECOND, THIRD]),
	mayReadMember('A draft grant cannot authorize a request', SESSIONS.M1, false),
	command('X sends C3', SESSIONS.A, 'SubmitContract', 'C3'),
	permissionSet('M2 keeps only C2 rights before C3 is signed', SESSIONS.M2, [SECOND, THIRD]),
	command('X signs C3 without personal acceptance', SESSIONS.A, 'SignContract', 'C3'),
	permissionSet('M1 receives the union of C2 and C3 without duplicate rights', SESSIONS.M1, [FIRST, SECOND, THIRD]),
	permissionSet('M2 receives the same union without signing in again', SESSIONS.M2, [FIRST, SECOND, THIRD]),
	permissionSet('An unrelated group member receives neither grant', SESSIONS.N, []),
	mayReadMember('M1 can use the C3 right without accepting', SESSIONS.M1),
	mayReadMember('M2 can use the C3 right without accepting', SESSIONS.M2),
	mayReadMember('An unrelated group member cannot use the C3 right', SESSIONS.N, false),

	assignGroupMembers('gcG1Id', 'Operators', ['gcM1User']),
	permissionSet('Removing M2 from G1 removes both grants for M2', SESSIONS.M2, []),
	mayReadMember('M2 can no longer use the former permission', SESSIONS.M2, false),
	permissionSet('Removing M2 leaves M1 rights unchanged', SESSIONS.M1, [FIRST, SECOND, THIRD]),
	assignGroupMembers('gcG1Id', 'Operators', ['gcM1User', 'gcM2User']),
	permissionSet('Rejoining restores the still applicable grants for M2', SESSIONS.M2, [FIRST, SECOND, THIRD]),

	...withdrawOnlyGrant('C3'),
	permissionSet('Withdrawing C3 removes its unique right but preserves C2 and the shared right', SESSIONS.M1, [SECOND, THIRD]),
	permissionSet('The same withdrawal applies independently to M2', SESSIONS.M2, [SECOND, THIRD]),
	mayReadMember('The withdrawn unique right no longer authorizes a request', SESSIONS.M1, false),
	grant('X reissues the C3 grant', 'C3', [FIRST, SECOND]),
	permissionSet('Reissuing C3 restores the complete union', SESSIONS.M1, [FIRST, SECOND, THIRD]),
	endNow('C2'),
	memberContracts('The ended C2 is no longer listed', SESSIONS.M1, [notListed('C2')]),
	permissionSet('Ending C2 removes its unique right but preserves the shared C3 right', SESSIONS.M1, [FIRST, SECOND]),
	permissionSet('The surviving C3 grant still applies to M2', SESSIONS.M2, [FIRST, SECOND]),

	// C4 overlaps on A. Personal decisions affect C4, not the independent automatic C3 grant.
	createInternal('C4', ['gcG1Id']),
	command('X sends C4', SESSIONS.A, 'SubmitContract', 'C4'),
	command('X signs C4 with personal acceptance required', SESSIONS.A, 'SignContract', 'C4'),
	grant('X grants A and C in C4', 'C4', [FIRST, THIRD]),
	memberContracts('M1 is asked to accept the independent C4', SESSIONS.M1, [stateOf('C4', 'Pending')]),
	permissionSet('M1 keeps the C3 grant while C4 is pending', SESSIONS.M1, [FIRST, SECOND]),
	item('M1 declines C4', answer('C4', false, 'Independent contracts'), {
		auth: SESSIONS.M1,
		test: accepted('AnswerContract', [succeeded('declined')])
	}),
	permissionSet('Declining C4 does not revoke independently granted C3 rights', SESSIONS.M1, [FIRST, SECOND]),
	mayReadMember('M1 can still use the independent C3 grant after declining C4', SESSIONS.M1),
	item('M2 accepts C4', answer('C4', true), {
		auth: SESSIONS.M2,
		test: accepted('AnswerContract', [succeeded('accepted')])
	}),
	permissionSet('Only the accepting user gets the complete C3 and C4 union', SESSIONS.M2, [FIRST, SECOND, THIRD]),
	permissionSet('M1 remains on C3 alone after M2 accepts C4', SESSIONS.M1, [FIRST, SECOND]),
	endNow('C3'),
	memberContracts('The ended C3 is no longer listed', SESSIONS.M2, [notListed('C3'), stateOf('C4', 'Accepted')]),
	permissionSet('M1 loses access when its last independent contract ends', SESSIONS.M1, []),
	mayReadMember('M1 cannot use a right from the ended C3', SESSIONS.M1, false),
	permissionSet('M2 keeps the shared right in C4 but loses C3-only rights', SESSIONS.M2, [FIRST, THIRD]),
	mayReadMember('The shared right still authorizes an actual request through C4', SESSIONS.M2),
	permissionSet('The unrelated group remains without contract permissions', SESSIONS.N, []),
	...withdrawOnlyGrant('C4'),
	permissionSet('Withdrawing its last active grant leaves M2 with no contract permissions', SESSIONS.M2, []),
	mayReadMember('The last withdrawn grant no longer authorizes an actual request', SESSIONS.M2, false),

	item('SU removes the organizations of this folder', 'mutation RemoveElements { RemoveElements(input: { collectionId: "Tenants", elementIds: ["{{gcXId}}", "{{gcYId}}"] }) { success } }', {
		auth: '{{gcSuToken}}',
		test: accepted('RemoveElements', [succeeded('removed')])
	})
];

const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
const folder = {
	name: FOLDER,
	description: 'Internal contracts of an organization with its own groups: signed by the organization, accepted by each user of a bound group, with fresh acceptance when a contract replaces another.',
	item: items
};
const index = collection.item.findIndex((i) => i.name === FOLDER);
if (index >= 0){
	collection.item[index] = folder;
}
else{
	const cleanupIndex = collection.item.findIndex((i) => i.name.startsWith('99 '));
	collection.item.splice(cleanupIndex >= 0 ? cleanupIndex : collection.item.length, 0, folder);
}

fs.writeFileSync(collectionPath, JSON.stringify(collection, null, 4).replace(/\n/g, '\r\n'));
console.log(FOLDER + ': ' + items.length + ' requests');
