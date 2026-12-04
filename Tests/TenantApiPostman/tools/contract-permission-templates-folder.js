// Builds the folder "33 Contract permission templates": run "node tools/contract-permission-templates-folder.js" after editing it.
// An organization gives the same permissions to the parties of many contracts by the template of one of its roles
// of the parties: the roles of the organization it grants. Once to all of them, again without a second allocation;
// a change of a granted role changes every allocation by itself. A role whose template is given by itself gives it
// when the organization signs. The template follows the included roles, the permissions of the organization and a
// removed role, and tells only the parties of signed contracts. A system role and a system type of contracts take
// the own template and slots of each organization. A member needs Contracts/Give to change what is given.
const fs = require('fs');
const path = require('path');

const collectionPath = path.join(__dirname, '..', 'Tenant_System_Full.postman_collection.json');
const FOLDER = '33 Contract permission templates';

const SESSIONS = {
	A: '{{ptAToken}}',
	B: '{{ptBToken}}',
	O: '{{ptOToken}}',
	M: '{{ptMToken}}'
};

const OWN_PERMISSIONS = ['Contracts/View', 'Contracts/Edit', 'Contracts/Approve', 'Contracts/Sign', 'Contracts/Give', 'Contracts/Distribute', 'PartyRoles/Edit', 'ContractTypes/Edit']
	.map((p) => '"/OrganizationManagement/' + p + '"');
const FIRST = '/Administration/Users/View';
const SECOND = '/Administration/Groups/View';
const THIRD = '/Administration/Roles/View';

const js = (value) => JSON.stringify(value);
const COMMAND_FIELDS = '{ success contractId revision errorMessage }';
const CATALOG_FIELDS = '{ success itemId errorMessage changedAllocationCount failedAllocationMessages }';
const MANY_FIELDS = '{ success errorMessage results { contractId granteeTenantId allocationId status errorMessage } }';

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
		name: 'PT ' + name,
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
	return item(`SU creates ${letter}`, `mutation CreateTenant { CreateTenant(input: { name: "{{pt${letter}Name}}", description: "Permission templates", ownerId: "{{${ownerVar}}}" }) { tenantId errorMessage } }`, {
		auth: '{{ptSuToken}}',
		test: accepted('CreateTenant', [`pm.test('created', function () { pm.expect(payload.tenantId, JSON.stringify(payload)).to.be.a('string').and.not.empty; });`], { ['pt' + letter + 'Id']: 'payload.tenantId' })
	});
}

function connect(letter, token){
	return [
		item(`${letter} gives its connection code`, `query GetConnectionCode { GetConnectionCode(input: { tenantId: "{{pt${letter}Id}}" }) { connectionCode { connectionCode } errorMessage } }`, {
			auth: token,
			test: accepted('GetConnectionCode', [], { ['pt' + letter + 'Code']: 'payload.connectionCode ? payload.connectionCode.connectionCode : ""' })
		}),
		item(`X asks ${letter} for a connection`, `mutation CreateConnectionRequest { CreateConnectionRequest(input: { sourceTenantId: "{{ptXId}}", connectionCode: "{{pt${letter}Code}}", message: "subscription" }) { requestId errorMessage } }`, {
			auth: SESSIONS.A,
			test: accepted('CreateConnectionRequest', ["pm.test('asked', function () { pm.expect(payload.requestId, JSON.stringify(payload)).to.be.a('string').and.not.empty; });"], { ['ptX' + letter + 'RequestId']: 'payload.requestId' })
		}),
		item(`${letter} approves`, `mutation ApproveConnectionRequest { ApproveConnectionRequest(input: { requestId: "{{ptX${letter}RequestId}}", tenantId: "{{pt${letter}Id}}" }) { connectionId errorMessage } }`, {
			auth: token,
			test: accepted('ApproveConnectionRequest', ["pm.test('connected', function () { pm.expect(payload.connectionId, JSON.stringify(payload)).to.be.a('string').and.not.empty; });"])
		})
	];
}

// ---------------------------------------------------------------- roles and contracts

// A role of X in the product: a new one gets its id here
function organizationRole(name, idVar, title, permissions, isUpdate, parentVars){
	const mutation = isUpdate ? 'RoleUpdate' : 'RoleAdd';
	const list = permissions.map((p) => `{id: "${p}", direct: true}`).join(', ');
	const parents = (parentVars || []).map((v) => `{id: "{{${v}}}", direct: true}`).join(', ');
	return item(name, `mutation ${mutation} { ${mutation}(input: { id: "{{${idVar}}}", typeId: "Role", productId: "{{product_id}}", item: { id: "{{${idVar}}}", name: "${title} {{ptRun}}", roleId: "PT${title}{{ptRun}}", productId: "{{product_id}}", parentRoles: [${parents}], permissions: [${list}] } }) { id } }`, {
		auth: SESSIONS.A,
		pre: isUpdate ? [] : [`pm.environment.set(${js(idVar)}, pm.variables.replaceIn('{{$guid}}'));`],
		test: accepted(mutation, [`pm.test('saved', function () { pm.expect(payload.id, JSON.stringify(payload)).to.eql(pm.environment.get(${js(idVar)})); });`])
	});
}

// A role of the parties of X whose template grants the roles of X
function saveRole(name, roleVar, nameVar, grantedRoleVars, isAutoGiven, checks, token, pre){
	const roleId = roleVar ? `roleId: "{{${roleVar}}}", ` : '';
	const granted = grantedRoleVars.map((v) => `"{{${v}}}"`).join(', ');
	return item(name, `mutation SavePartyRole { SavePartyRole(input: { tenantId: "{{ptXId}}", role: { ${roleId}name: "{{${nameVar}}}", isPartyRole: true, isLinkRole: true, grantedRoleIds: [${granted}], isTemplateAutoGiven: ${isAutoGiven} } }) ${CATALOG_FIELDS} }`, {
		auth: token || SESSIONS.A,
		pre: pre ? [pre] : undefined,
		test: accepted('SavePartyRole', [succeeded('saved'), ...(checks || [])], roleVar ? {} : { [nameVar.replace('Name', 'Id')]: 'payload.itemId' })
	});
}

// X, the provider, with one subscriber in the role of the template
function createContract(c, letter, roleVar){
	const draft = `{ name: "{{pt${c}Name}}", termDays: 365, parties: [{ tenantId: "{{ptXId}}", roleId: "ServiceProvider" }, { tenantId: "{{pt${letter}Id}}", roleId: "{{${roleVar}}}" }], links: [{ tenantAId: "{{ptXId}}", tenantBId: "{{pt${letter}Id}}", roleAId: "ServiceProvider", roleBId: "{{${roleVar}}}" }] }`;
	return item(`X creates the contract ${c} with ${letter}`, `mutation CreateContract { CreateContract(input: { tenantId: "{{ptXId}}", draft: ${draft} }) ${COMMAND_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('CreateContract', [succeeded('created')], { ['pt' + c + 'Id']: 'payload.contractId', ['pt' + c + 'Rev']: 'payload.revision' })
	});
}

function command(name, token, mutation, c, tenantLetter){
	return item(name, `mutation ${mutation} { ${mutation}(input: { tenantId: "{{pt${tenantLetter}Id}}", contractId: "{{pt${c}Id}}", revision: {{pt${c}Rev}} }) ${COMMAND_FIELDS} }`, {
		auth: token,
		test: accepted(mutation, [succeeded('done')],
			{ ['pt' + c + 'Rev']: 'payload.revision !== undefined && payload.revision !== null ? payload.revision : pm.environment.get(' + js('pt' + c + 'Rev') + ')' })
	});
}

function giveToMany(name, targets, expected){
	const list = targets.map((t) => `{ contractId: "{{pt${t[0]}Id}}", granteeTenantId: "{{pt${t[1]}Id}}" }`).join(', ');
	return item(name, `mutation GiveContractPermissionsToMany { GiveContractPermissionsToMany(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}", permissionIds: ["${SECOND}"], targets: [${list}] }) ${MANY_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('GiveContractPermissionsToMany', [
			succeeded('tried'),
			`pm.test(${js('results: ' + expected.join(', '))}, function () { pm.expect((payload.results || []).map(function (r) { return r.status; }), JSON.stringify(payload)).to.eql(${js(expected)}); });`,
			"pm.test('a refusal tells why', function () { (payload.results || []).forEach(function (r) { if (r.status === 'Failed') { pm.expect(r.errorMessage).to.be.a('string').and.not.empty; } }); });"
		])
	});
}

// The allocation X gave the subscriber in the contract, as the subscriber sees it
function allocationOf(name, c, letter, token, roleVar, permissions){
	return item(name, `query GetContract { GetContract(input: { tenantId: "{{pt${letter}Id}}", contractId: "{{pt${c}Id}}" }) { contract { allocations { allocationId grantorTenantId templateRoleId templateRoleName permissionIds } } errorMessage } }`, {
		auth: token,
		test: accepted('GetContract', [
			"const given = ((payload.contract && payload.contract.allocations) || []).filter(function (a) { return a.grantorTenantId === pm.environment.get('ptXId'); });",
			"pm.test('one allocation of X', function () { pm.expect(given, JSON.stringify(payload)).to.have.lengthOf(1); });",
			`pm.test('by the template', function () { pm.expect(given[0].templateRoleId).to.eql(pm.environment.get(${js(roleVar)})); pm.expect(given[0].templateRoleName).to.be.a('string').and.not.empty; });`,
			`pm.test('with the permissions of the template', function () { pm.expect(given[0].permissionIds.slice().sort()).to.eql(${js(permissions.slice().sort())}); });`
		])
	});
}

// The permissions of the organization: the scope its roles give in
function scope(name, permissions){
	const list = permissions.map((p) => `"${p}"`).join(', ');
	return item(name, `mutation UpdateTenant { UpdateTenant(input: { tenantId: "{{ptXId}}", name: "{{ptXName}}", tenantPermissions: [${OWN_PERMISSIONS.join(', ')}, ${list}] }) { success errorMessage } }`, {
		auth: '{{ptSuToken}}',
		test: accepted('UpdateTenant', [succeeded('the scope is set')])
	});
}

// The template of a role of the parties of X as X reads it
function templateOf(name, roleVar, grantedVars, permissions){
	return item(name, 'query GetPartyRoles { GetPartyRoles(input: { tenantId: "{{ptXId}}" }) { roles { roleId name grantedRoleIds templatePermissionIds } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetPartyRoles', [
			`const role = (payload.roles || []).filter(function (r) { return r.roleId === pm.environment.get(${js(roleVar)}); })[0];`,
			`pm.test('grants ${grantedVars.length} role(s) of X', function () { pm.expect(role, JSON.stringify(payload)).to.be.an('object'); pm.expect(role.grantedRoleIds.slice().sort()).to.eql(${js(grantedVars)}.map(function (v) { return pm.environment.get(v); }).sort()); });`,
			`pm.test('gives ${permissions.length} permission(s)', function () { pm.expect(role.templatePermissionIds.slice().sort()).to.eql(${js(permissions.slice().sort())}); });`
		])
	});
}

// What the owner of Y was told: a notification is new or grouped with one more
function notesOfY(name, check){
	return item(name, 'query NotificationsList { NotificationsList(input: { offset: 0, pageSize: 100 }) { items { id typeId groupCount subject { id } } } }', {
		auth: SESSIONS.B,
		test: accepted('NotificationsList', [
			"const items = payload.items || [];",
			"const before = JSON.parse(pm.environment.get('ptYNotes') || '{}');",
			"const fresh = items.filter(function (n) { return (before[n.id] || 0) < (n.groupCount || 1); });",
			"const about = function (c, type) { return fresh.filter(function (n) { return n.subject && n.subject.id === pm.environment.get('pt' + c + 'Id') && (!type || n.typeId === type); }); };",
			...(check || []),
			"const seen = {}; items.forEach(function (n) { seen[n.id] = n.groupCount || 1; }); pm.environment.set('ptYNotes', JSON.stringify(seen));"
		])
	});
}

const toldOf = (c, type) => `pm.test(${js('told of ' + type.replace('imtauth.', '') + ' in ' + c)}, function () { pm.expect(about(${js(c)}, ${js(type)}), JSON.stringify(fresh)).to.have.lengthOf.at.least(1); });`;
const notToldOf = (c) => `pm.test(${js('nothing told of ' + c + ', it is not signed')}, function () { pm.expect(about(${js(c)}), JSON.stringify(fresh)).to.have.lengthOf(0); });`;

// A command refused for the reason given
function refused(name, token, query, command, reason){
	return item(name, query, {
		auth: token,
		test: accepted(command, [`pm.test('refused: ' + ${js(String(reason))}, function () { pm.expect(payload.success, JSON.stringify(payload)).to.not.eql(true); pm.expect(payload.errorMessage).to.match(${reason}); });`])
	});
}

// The roles of the parties of a system type for the organization
function typeRoles(name, token, tenantLetter, slots, starRoleId, checks){
	const list = slots.map((s) => `{ roleId: "${s[0]}", minCount: ${s[1]}, maxCount: ${s[2]} }`).join(', ');
	return item(name, `mutation SaveContractType { SaveContractType(input: { tenantId: "{{pt${tenantLetter}Id}}", contractType: { typeId: "Services", name: "Renamed services", numberPrefix: "REN", linkScheme: Star, starRoleId: "${starRoleId}", roleSlots: [${list}] } }) ${CATALOG_FIELDS} }`, {
		auth: token,
		test: accepted('SaveContractType', checks)
	});
}

// The system type Services as an organization reads it
function servicesOf(name, token, tenantLetter, checks){
	return item(name, `query GetContractTypes { GetContractTypes(input: { tenantId: "{{pt${tenantLetter}Id}}" }) { types { typeId name numberPrefix isSystem hasOwnRoles starRoleId roleSlots { roleId minCount maxCount } } errorMessage } }`, {
		auth: token,
		test: accepted('GetContractTypes', [
			"const services = (payload.types || []).filter(function (t) { return t.typeId === 'Services'; });",
			"pm.test('listed once, as the system type', function () { pm.expect(services, JSON.stringify(payload)).to.have.lengthOf(1); pm.expect(services[0].isSystem).to.eql(true); pm.expect(services[0].name).to.not.eql('Renamed services'); pm.expect(services[0].numberPrefix).to.eql('SRV'); });",
			"pm.test('no record of the roles is listed', function () { (payload.types || []).forEach(function (t) { pm.expect(t.typeId).to.not.include('@'); }); });",
			"const slots = services.length ? services[0].roleSlots.map(function (s) { return s.roleId; }) : [];",
			...checks
		])
	});
}

// ---------------------------------------------------------------- the folder

const items = [
	item('Sign in SU', 'query Authorization { Authorization(input: { login: "{{su_login}}", password: "{{su_password}}", productId: "{{product_id}}" }) { userId token } }', {
		pre: [
			"const run = pm.variables.replaceIn('{{$timestamp}}');",
			"['X', 'Y', 'Z'].forEach(function (l) { pm.environment.set('pt' + l + 'Name', 'PT ' + l + ' ' + run); });",
			"['C1', 'C2', 'C3', 'C4'].forEach(function (c) { pm.environment.set('pt' + c + 'Name', 'PT contract ' + c + ' ' + run); });",
			"['C5', 'C6'].forEach(function (c) { pm.environment.set('pt' + c + 'Name', 'PT ' + c + ' ' + run); });",
			"pm.environment.set('ptSubscriberName', 'Subscriber ' + run);",
			"pm.environment.set('ptAutoName', 'Auto subscriber ' + run);",
			"pm.environment.set('ptBulkName', 'Bulk subscriber ' + run);",
			"pm.environment.set('ptRun', run);",
			"pm.environment.set('ptPartnerId', 'Partner');",
			"pm.environment.set('ptMLogin', 'ptm' + run);",
			"pm.environment.set('ptMPassword', 'PtMember_2026!');",
			"pm.environment.set('ptYNotes', '{}');"
		],
		test: accepted('Authorization', [], { ptSuToken: 'payload.token' })
	}),
	createTenant('X', 'a_owner_user_id'),
	createTenant('Y', 'b_owner_user_id'),
	createTenant('Z', 'outsider_user_id'),
	scope('SU gives X its scope', [FIRST, SECOND, THIRD]),
	signIn('Sign in A owner', 'a_owner_login', 'a_owner_password', 'ptAToken'),
	select('A owner works in X', 'ptAToken', 'ptXId'),
	signIn('Sign in B owner', 'b_owner_login', 'b_owner_password', 'ptBToken'),
	select('B owner works in Y', 'ptBToken', 'ptYId'),
	signIn('Sign in outsider', 'outsider_login', 'outsider_password', 'ptOToken'),
	select('Outsider works in Z', 'ptOToken', 'ptZId'),
	...connect('Y', SESSIONS.B),
	...connect('Z', SESSIONS.O),

	// The template grants a role of X; X holds the permission of it
	organizationRole('X creates its role Operator', 'ptOperatorId', 'Operator', [FIRST], false),
	item('X lists the roles a template may grant', 'query GetPartyRoleGrantableRoles { GetPartyRoleGrantableRoles(input: { tenantId: "{{ptXId}}" }) { roles { roleId permissionIds excludedPermissionIds } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetPartyRoleGrantableRoles', [
			`pm.test('the Operator gives its permission', function () { const role = (payload.roles || []).find(function (r) { return r.roleId === pm.environment.get('ptOperatorId'); }); pm.expect(role, JSON.stringify(payload)).to.be.an('object'); pm.expect(role.permissionIds).to.eql(${js([FIRST])}); pm.expect(role.excludedPermissionIds || []).to.eql([]); });`
		])
	}),
	item('X cannot grant a role that is not one of its roles', `mutation SavePartyRole { SavePartyRole(input: { tenantId: "{{ptXId}}", role: { name: "Foreign", isPartyRole: true, isLinkRole: true, grantedRoleIds: ["{{$guid}}"] } }) ${CATALOG_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('SavePartyRole', ["pm.test('refused', function () { pm.expect(payload.success, JSON.stringify(payload)).to.not.eql(true); pm.expect(payload.errorMessage).to.match(/not a role of your organization/); });"])
	}),
	saveRole('X creates the role Subscriber granting the Operator', null, 'ptSubscriberName', ['ptOperatorId'], false),
	createContract('C1', 'Y', 'ptSubscriberId'),
	createContract('C2', 'Z', 'ptSubscriberId'),
	command('X sends C1', SESSIONS.A, 'SubmitContract', 'C1', 'X'),
	command('X sends C2', SESSIONS.A, 'SubmitContract', 'C2', 'X'),

	item('X lists the parties it may give the template to, a page of one', 'query GetContractAllocationTargets { GetContractAllocationTargets(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}", filter: { text: "PT contract C" }, offset: 1, count: 1 }) { totalCount notGivenCount targets { contractId granteeTenantId granteeRoleId isGiven } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractAllocationTargets', [
			"pm.test('both subscribers match, one is on the page', function () { pm.expect(payload.totalCount, JSON.stringify(payload)).to.eql(2); pm.expect(payload.notGivenCount).to.eql(2); pm.expect(payload.targets).to.have.lengthOf(1); });",
			"pm.test('in the role, not given yet', function () { pm.expect(payload.targets[0].granteeRoleId).to.eql(pm.environment.get('ptSubscriberId')); pm.expect(payload.targets[0].isGiven).to.eql(false); });"
		])
	}),
	item('A text that matches nothing lists nothing', 'query GetContractAllocationTargets { GetContractAllocationTargets(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}", filter: { text: "no such contract" } }) { totalCount targets { contractId } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractAllocationTargets', ["pm.test('nothing', function () { pm.expect(payload.totalCount, JSON.stringify(payload)).to.eql(0); pm.expect(payload.targets).to.have.lengthOf(0); });"])
	}),
	item('Y cannot list the parties of X', 'query GetContractAllocationTargets { GetContractAllocationTargets(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}" }) { targets { contractId } errorMessage } }', {
		auth: SESSIONS.B,
		test: [
			'const json = pm.response.json();',
			'const payload = json.data ? json.data.GetContractAllocationTargets : null;',
			"pm.test('refused: not its organization', function () { pm.expect(json.errors, JSON.stringify(json.errors)).to.eql(undefined); pm.expect(payload.errorMessage, JSON.stringify(json)).to.match(/does not match current tenant context/); });"
		]
	}),
	giveToMany('X gives the template to both subscribers at once', [['C1', 'Y'], ['C2', 'Z'], ['C1', 'Z']], ['Done', 'Done', 'Failed']),
	giveToMany('Given again, nothing is added', [['C1', 'Y'], ['C2', 'Z']], ['Unchanged', 'Unchanged']),
	allocationOf('Y has the template of X in C1', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST]),
	allocationOf('Z has the template of X in C2', 'C2', 'Z', SESSIONS.O, 'ptSubscriberId', [FIRST]),
	item('Y cannot give the template of X', 'mutation GiveContractPermissions { GiveContractPermissions(input: { tenantId: "{{ptYId}}", contractId: "{{ptC1Id}}", granteeTenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}" }) ' + COMMAND_FIELDS + ' }', {
		auth: SESSIONS.B,
		test: [
			'const json = pm.response.json();',
			'const payload = json.data ? json.data.GiveContractPermissions : null;',
			"pm.test('refused: not a role of Y', function () { pm.expect(json.errors, JSON.stringify(json.errors)).to.eql(undefined); pm.expect(payload.success, JSON.stringify(json)).to.not.eql(true); pm.expect(payload.errorMessage).to.match(/gives the template of one of its own roles/); });"
		]
	}),

	// The role of X changes: the allocations follow it, the role of the parties is not saved again
	organizationRole('X adds a permission to its role Operator', 'ptOperatorId', 'Operator', [FIRST, SECOND], true),
	allocationOf('Y has the changed template in C1', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST, SECOND]),
	allocationOf('Z has the changed template in C2', 'C2', 'Z', SESSIONS.O, 'ptSubscriberId', [FIRST, SECOND]),

	// The template of a role is given to the parties in this role only; giving to all found sends the filter:
	// only the parties in the role that match it and have not the template get it
	saveRole('X creates a second role with a template', null, 'ptBulkName', ['ptOperatorId'], false),
	createContract('C4', 'Z', 'ptBulkId'),
	command('X sends C4', SESSIONS.A, 'SubmitContract', 'C4', 'X'),
	item('The template of the subscribers lists the subscribers only', 'query GetContractAllocationTargets { GetContractAllocationTargets(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}", filter: { text: "PT contract C" } }) { totalCount targets { contractId granteeRoleId } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractAllocationTargets', [
			"pm.test('C1 and C2, not C4', function () { const ids = (payload.targets || []).map(function (t) { return t.contractId; }); pm.expect(payload.totalCount, JSON.stringify(payload)).to.eql(2); pm.expect(ids).to.not.include(pm.environment.get('ptC4Id')); });",
			"pm.test('all in the role of the template', function () { (payload.targets || []).forEach(function (t) { pm.expect(t.granteeRoleId).to.eql(pm.environment.get('ptSubscriberId')); }); });"
		])
	}),
	giveToMany('The template of the subscribers is not given to a party in another role', [['C4', 'Z']], ['Failed']),
	item('X gives the second template to all found', `mutation GiveContractPermissionsToMany { GiveContractPermissionsToMany(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptBulkId}}", allMatching: true, filter: { text: "PT contract C" } }) ${MANY_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('GiveContractPermissionsToMany', [
			succeeded('tried'),
			"pm.test('only the party of C4, in the role', function () { pm.expect(payload.results, JSON.stringify(payload)).to.have.lengthOf(1); pm.expect(payload.results[0].contractId).to.eql(pm.environment.get('ptC4Id')); pm.expect(payload.results[0].status).to.eql('Done'); });"
		])
	}),
	allocationOf('Z has the second template in C4', 'C4', 'Z', SESSIONS.O, 'ptBulkId', [FIRST, SECOND]),
	item('Given again to all found, nobody is left', `mutation GiveContractPermissionsToMany { GiveContractPermissionsToMany(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptBulkId}}", allMatching: true, filter: { text: "PT contract C" } }) ${MANY_FIELDS} }`, {
		auth: SESSIONS.A,
		test: [
			'const json = pm.response.json();',
			'const payload = json.data ? json.data.GiveContractPermissionsToMany : null;',
			"pm.test('nothing to give', function () { pm.expect(payload && payload.success === true && (payload.results || []).length > 0, JSON.stringify(json)).to.eql(false); });"
		]
	}),
	item('The journal of C1 tells the change', 'query GetContractEvents { GetContractEvents(input: { tenantId: "{{ptXId}}", contractId: "{{ptC1Id}}" }) { events { eventType } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractEvents', ["pm.test('given once, changed once', function () { const types = (payload.events || []).map(function (e) { return e.eventType; }); pm.expect(types.filter(function (t) { return t === 'PermissionsGiven'; })).to.have.lengthOf(1); pm.expect(types.filter(function (t) { return t === 'PermissionsChanged'; })).to.have.lengthOf(1); });"])
	}),
	saveRole('Saved unchanged, nothing changes', 'ptSubscriberId', 'ptSubscriberName', ['ptOperatorId'], false, [
		"pm.test('no allocation changed', function () { pm.expect(payload.changedAllocationCount, JSON.stringify(payload)).to.eql(0); });"
	]),

	// A template given by itself when X signs
	saveRole('X creates a role whose template is given by itself', null, 'ptAutoName', ['ptOperatorId'], true),
	createContract('C3', 'Y', 'ptAutoId'),
	command('X sends C3', SESSIONS.A, 'SubmitContract', 'C3', 'X'),
	command('Y signs C3', SESSIONS.B, 'SignContract', 'C3', 'Y'),
	command('X signs C3: the template is given', SESSIONS.A, 'SignContract', 'C3', 'X'),
	allocationOf('Y has the template of X in C3 without a command', 'C3', 'Y', SESSIONS.B, 'ptAutoId', [FIRST, SECOND]),

	// A system role of the parties: each organization has its own template of it, the role itself stays
	item('X gives its Operator to the parties in the system role Partner', `mutation SavePartyRole { SavePartyRole(input: { tenantId: "{{ptXId}}", role: { roleId: "Partner", name: "Renamed partner", isPartyRole: true, isLinkRole: true, grantedRoleIds: ["{{ptOperatorId}}"], isTemplateAutoGiven: true } }) ${CATALOG_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('SavePartyRole', ["pm.test('saved as the system role', function () { pm.expect(payload.success, JSON.stringify(payload)).to.eql(true); pm.expect(payload.itemId).to.eql('Partner'); });"])
	}),
	item('X has its template of the system role, the role itself stays', 'query GetPartyRoles { GetPartyRoles(input: { tenantId: "{{ptXId}}" }) { roles { roleId name isSystem ownerTenantId grantedRoleIds isTemplateAutoGiven templatePermissionIds } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetPartyRoles', [
			"const partners = (payload.roles || []).filter(function (r) { return r.roleId === 'Partner'; });",
			"pm.test('listed once, as the system role', function () { pm.expect(partners, JSON.stringify(payload)).to.have.lengthOf(1); pm.expect(partners[0].isSystem).to.eql(true); pm.expect(partners[0].ownerTenantId).to.eql(''); });",
			"pm.test('the name is not changed by an organization', function () { pm.expect(partners[0].name).to.not.eql('Renamed partner'); });",
			`pm.test('with the template of X', function () { pm.expect(partners[0].grantedRoleIds).to.eql([pm.environment.get('ptOperatorId')]); pm.expect(partners[0].isTemplateAutoGiven).to.eql(true); pm.expect(partners[0].templatePermissionIds.slice().sort()).to.eql(${js([FIRST, SECOND].sort())}); });`,
			"pm.test('no record of the template is listed', function () { (payload.roles || []).forEach(function (r) { pm.expect(r.roleId).to.not.include('@'); }); });"
		])
	}),
	item('Y has no template of X for the system role', 'query GetPartyRoles { GetPartyRoles(input: { tenantId: "{{ptYId}}" }) { roles { roleId grantedRoleIds isTemplateAutoGiven } errorMessage } }', {
		auth: SESSIONS.B,
		test: accepted('GetPartyRoles', [
			"const partner = (payload.roles || []).filter(function (r) { return r.roleId === 'Partner'; })[0];",
			"pm.test('the template of Y is its own, empty', function () { pm.expect(partner, JSON.stringify(payload)).to.be.an('object'); pm.expect(partner.grantedRoleIds).to.eql([]); pm.expect(partner.isTemplateAutoGiven).to.eql(false); });"
		])
	}),
	item('X creates the contract C5 with Y as partners', `mutation CreateContract { CreateContract(input: { tenantId: "{{ptXId}}", draft: { name: "{{ptC5Name}}", termDays: 365, parties: [{ tenantId: "{{ptXId}}", roleId: "Partner" }, { tenantId: "{{ptYId}}", roleId: "Partner" }], links: [{ tenantAId: "{{ptXId}}", tenantBId: "{{ptYId}}", roleAId: "Partner", roleBId: "Partner" }] } }) ${COMMAND_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('CreateContract', [succeeded('created')], { ptC5Id: 'payload.contractId', ptC5Rev: 'payload.revision' })
	}),
	command('X sends C5', SESSIONS.A, 'SubmitContract', 'C5', 'X'),
	command('Y signs C5', SESSIONS.B, 'SignContract', 'C5', 'Y'),
	command('X signs C5: its template of the system role is given', SESSIONS.A, 'SignContract', 'C5', 'X'),
	item('Y has the template of X for partners in C5, nothing of its own', 'query GetContract { GetContract(input: { tenantId: "{{ptYId}}", contractId: "{{ptC5Id}}" }) { contract { allocations { grantorTenantId granteeTenantId templateRoleId templateRoleName permissionIds } } errorMessage } }', {
		auth: SESSIONS.B,
		test: accepted('GetContract', [
			"const allocations = (payload.contract && payload.contract.allocations) || [];",
			"pm.test('one allocation, from X to Y', function () { pm.expect(allocations, JSON.stringify(payload)).to.have.lengthOf(1); pm.expect(allocations[0].grantorTenantId).to.eql(pm.environment.get('ptXId')); pm.expect(allocations[0].granteeTenantId).to.eql(pm.environment.get('ptYId')); });",
			`pm.test('by the system role, with the roles of X', function () { pm.expect(allocations[0].templateRoleId).to.eql('Partner'); pm.expect(allocations[0].templateRoleName).to.be.a('string').and.not.empty; pm.expect(allocations[0].permissionIds.slice().sort()).to.eql(${js([FIRST, SECOND].sort())}); });`
		])
	}),

	// A role included in a granted one gives through it: its change changes the allocations too.
	// Only the parties of signed contracts are told; C3 and C5 are signed, C1 and C2 are not
	notesOfY('Y notes what it was told so far'),
	organizationRole('X creates its role Base', 'ptBaseId', 'Base', [THIRD], false),
	organizationRole('X makes its Operator include the Base', 'ptOperatorId', 'Operator', [FIRST, SECOND], true, ['ptBaseId']),
	allocationOf('Y has the permission of the included role in C1', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST, SECOND, THIRD]),
	allocationOf('Y has it in C3, given by itself', 'C3', 'Y', SESSIONS.B, 'ptAutoId', [FIRST, SECOND, THIRD]),
	allocationOf('Y has it in C5 as a partner', 'C5', 'Y', SESSIONS.B, 'ptPartnerId', [FIRST, SECOND, THIRD]),
	templateOf('The template of the subscribers counts the included role', 'ptSubscriberId', ['ptOperatorId'], [FIRST, SECOND, THIRD]),
	notesOfY('Y is told of the received permissions in the signed contracts only', [
		toldOf('C3', 'imtauth.ContractPermissionsReceived'), toldOf('C5', 'imtauth.ContractPermissionsReceived'), notToldOf('C1')
	]),
	organizationRole('X takes the permission out of the included role', 'ptBaseId', 'Base', [], true),
	allocationOf('C1 follows the included role', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST, SECOND]),
	allocationOf('C3 follows the included role', 'C3', 'Y', SESSIONS.B, 'ptAutoId', [FIRST, SECOND]),
	notesOfY('Y is told the permissions were taken back in the signed contracts only', [
		toldOf('C3', 'imtauth.ContractPermissionsWithdrawn'), toldOf('C5', 'imtauth.ContractPermissionsWithdrawn'), notToldOf('C1')
	]),

	// The permissions of the organization bound what its roles give: a permission taken from X leaves every allocation
	scope('SU takes a permission from X', [FIRST, THIRD]),
	allocationOf('C1 keeps only what X may give', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST]),
	allocationOf('C5 keeps only what X may give', 'C5', 'Y', SESSIONS.B, 'ptPartnerId', [FIRST]),
	item('The role lists the permission it cannot give now', 'query GetPartyRoleGrantableRoles { GetPartyRoleGrantableRoles(input: { tenantId: "{{ptXId}}" }) { roles { roleId permissionIds excludedPermissionIds } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetPartyRoleGrantableRoles', [
			`pm.test('the Operator gives one, the other stays out', function () { const role = (payload.roles || []).find(function (r) { return r.roleId === pm.environment.get('ptOperatorId'); }); pm.expect(role, JSON.stringify(payload)).to.be.an('object'); pm.expect(role.permissionIds).to.eql(${js([FIRST])}); pm.expect(role.excludedPermissionIds).to.eql(${js([SECOND])}); });`
		])
	}),
	templateOf('The template of the subscribers gives what X may give', 'ptSubscriberId', ['ptOperatorId'], [FIRST]),
	notesOfY('Y is told of the narrowed permissions in the signed contracts only', [
		toldOf('C3', 'imtauth.ContractPermissionsWithdrawn'), toldOf('C5', 'imtauth.ContractPermissionsWithdrawn'), notToldOf('C1')
	]),
	scope('SU gives the permission back to X', [FIRST, SECOND, THIRD]),
	allocationOf('C1 gets it back', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST, SECOND]),
	allocationOf('C5 gets it back', 'C5', 'Y', SESSIONS.B, 'ptPartnerId', [FIRST, SECOND]),
	notesOfY('Y is told of the permissions received back', [
		toldOf('C3', 'imtauth.ContractPermissionsReceived'), toldOf('C5', 'imtauth.ContractPermissionsReceived'), notToldOf('C1')
	]),

	// Another choice of roles changes every allocation of the template; a removed role leaves the template
	organizationRole('X gives the Base its permission back', 'ptBaseId', 'Base', [THIRD], true),
	saveRole('X makes the subscribers get the Base only', 'ptSubscriberId', 'ptSubscriberName', ['ptBaseId'], false, [
		"pm.test('the allocations in C1 and C2 changed', function () { pm.expect(payload.changedAllocationCount, JSON.stringify(payload)).to.eql(2); pm.expect(payload.failedAllocationMessages || []).to.eql([]); });"
	]),
	allocationOf('Y has the Base only in C1', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [THIRD]),
	allocationOf('Z has the Base only in C2', 'C2', 'Z', SESSIONS.O, 'ptSubscriberId', [THIRD]),
	saveRole('X makes the subscribers get the Operator and the Base', 'ptSubscriberId', 'ptSubscriberName', ['ptOperatorId', 'ptBaseId'], false, [
		"pm.test('the allocations in C1 and C2 changed', function () { pm.expect(payload.changedAllocationCount, JSON.stringify(payload)).to.eql(2); });"
	]),
	allocationOf('Y has both roles in C1', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST, SECOND, THIRD]),
	item('X removes its role Base', 'mutation RemoveElements { RemoveElements(input: { collectionId: "Roles", elementIds: ["{{ptBaseId}}"] }) { success } }', {
		auth: SESSIONS.A,
		test: accepted('RemoveElements', [succeeded('removed')])
	}),
	templateOf('The template of the subscribers lost the removed role', 'ptSubscriberId', ['ptOperatorId'], [FIRST, SECOND]),
	allocationOf('C1 lost the permission of the removed role', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST, SECOND]),
	allocationOf('C3 lost the permission of the removed role, included by the Operator', 'C3', 'Y', SESSIONS.B, 'ptAutoId', [FIRST, SECOND]),

	// A member that may edit the roles of the parties but not give permissions changes the rest of the role only
	item('X creates its member M', 'mutation UserAdd { UserAdd(input: { id: "{{ptMUser}}", typeId: "User", productId: "{{product_id}}", item: { id: "{{ptMUser}}", productId: "{{product_id}}", name: "Template member", username: "{{ptMLogin}}", password: "{{ptMPassword}}", email: "{{ptMLogin}}@pt.test", groups: [], roles: [], permissions: [], systemInfos: [] } }) { id } }', {
		auth: SESSIONS.A,
		pre: ["pm.environment.set('ptMUser', pm.variables.replaceIn('{{$guid}}'));"],
		test: accepted('UserAdd', ["pm.test('created', function () { pm.expect(payload.id, JSON.stringify(payload)).to.eql(pm.environment.get('ptMUser')); });"])
	}),
	item('X finds the membership of M', 'query FindMembership { FindMembership(input: { userId: "{{ptMUser}}", tenantId: "{{ptXId}}" }) { membership { id isActive } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('FindMembership', ["pm.test('a member', function () { pm.expect(payload.membership && payload.membership.isActive, JSON.stringify(payload)).to.eql(true); });"], { ptMembershipId: 'payload.membership ? payload.membership.id : ""' })
	}),
	item('X lets M edit the roles of the parties, not give permissions', 'mutation UpdateMembershipPermissions { UpdateMembershipPermissions(input: { membershipId: "{{ptMembershipId}}", permissions: ["/OrganizationManagement/Contracts/View", "/OrganizationManagement/PartyRoles/Edit"] }) { success errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('UpdateMembershipPermissions', [succeeded('given')])
	}),
	signIn('Sign in M', 'ptMLogin', 'ptMPassword', 'ptMToken'),
	select('M works in X', 'ptMToken', 'ptXId'),
	saveRole('M renames the role of the subscribers, the template stays', 'ptSubscriberId', 'ptSubscriberName', ['ptOperatorId'], false, [
		"pm.test('nothing given changed', function () { pm.expect(payload.changedAllocationCount, JSON.stringify(payload)).to.eql(0); });"
	], SESSIONS.M, "pm.environment.set('ptSubscriberName', 'Renamed subscriber ' + pm.environment.get('ptRun'));"),
	refused('M cannot change the roles the template gives', SESSIONS.M, `mutation SavePartyRole { SavePartyRole(input: { tenantId: "{{ptXId}}", role: { roleId: "{{ptSubscriberId}}", name: "{{ptSubscriberName}}", isPartyRole: true, isLinkRole: true, grantedRoleIds: [], isTemplateAutoGiven: false } }) ${CATALOG_FIELDS} }`, 'SavePartyRole', /changed by the ones who give the permissions/),
	refused('M cannot make the template given by itself', SESSIONS.M, `mutation SavePartyRole { SavePartyRole(input: { tenantId: "{{ptXId}}", role: { roleId: "{{ptSubscriberId}}", name: "{{ptSubscriberName}}", isPartyRole: true, isLinkRole: true, grantedRoleIds: ["{{ptOperatorId}}"], isTemplateAutoGiven: true } }) ${CATALOG_FIELDS} }`, 'SavePartyRole', /changed by the ones who give the permissions/),
	templateOf('The template of the subscribers is as it was', 'ptSubscriberId', ['ptOperatorId'], [FIRST, SECOND]),
	refused('M cannot give the template to many', SESSIONS.M, `mutation GiveContractPermissionsToMany { GiveContractPermissionsToMany(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}", allMatching: true, filter: { text: "PT contract C" } }) ${MANY_FIELDS} }`, 'GiveContractPermissionsToMany', /insufficient permissions to manage tenant/),
	refused('M cannot set the roles of a system type', SESSIONS.M, `mutation SaveContractType { SaveContractType(input: { tenantId: "{{ptXId}}", contractType: { typeId: "Services", name: "Services", linkScheme: Star, starRoleId: "Customer", roleSlots: [{ roleId: "Customer", minCount: 1, maxCount: 1 }] } }) ${CATALOG_FIELDS} }`, 'SaveContractType', /insufficient permissions to manage tenant/),

	// A template allocation taken back by hand stays out of the template until it is given again
	item('X reads its allocation in C1', 'query GetContract { GetContract(input: { tenantId: "{{ptXId}}", contractId: "{{ptC1Id}}" }) { contract { allocations { allocationId grantorTenantId templateRoleId } } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContract', [
			"const own = ((payload.contract && payload.contract.allocations) || []).filter(function (a) { return a.grantorTenantId === pm.environment.get('ptXId'); });",
			"pm.test('one allocation by the template of the subscribers', function () { pm.expect(own, JSON.stringify(payload)).to.have.lengthOf(1); pm.expect(own[0].templateRoleId).to.eql(pm.environment.get('ptSubscriberId')); });"
		], { ptC1AllocationId: '((payload.contract && payload.contract.allocations) || []).filter(function (a) { return a.grantorTenantId === pm.environment.get("ptXId"); }).map(function (a) { return a.allocationId; })[0] || ""' })
	}),
	item('X takes back the template in C1 by hand', `mutation WithdrawContractPermissions { WithdrawContractPermissions(input: { tenantId: "{{ptXId}}", contractId: "{{ptC1Id}}", allocationId: "{{ptC1AllocationId}}" }) ${COMMAND_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('WithdrawContractPermissions', [succeeded('taken back')])
	}),
	item('C1 is listed as not given again', 'query GetContractAllocationTargets { GetContractAllocationTargets(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptSubscriberId}}", filter: { text: "PT contract C" } }) { totalCount notGivenCount targets { contractId isGiven } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractAllocationTargets', [
			"const byId = {}; (payload.targets || []).forEach(function (t) { byId[t.contractId] = t.isGiven; });",
			"pm.test('C1 not given, C2 given', function () { pm.expect(byId[pm.environment.get('ptC1Id')], JSON.stringify(payload)).to.eql(false); pm.expect(byId[pm.environment.get('ptC2Id')]).to.eql(true); pm.expect(payload.notGivenCount).to.eql(1); });"
		])
	}),
	saveRole('X takes every role out of the template of the subscribers', 'ptSubscriberId', 'ptSubscriberName', [], false, [
		"pm.test('only C2 follows, C1 was taken back', function () { pm.expect(payload.changedAllocationCount, JSON.stringify(payload)).to.eql(1); });"
	]),
	item('C1 has nothing of X', 'query GetContract { GetContract(input: { tenantId: "{{ptYId}}", contractId: "{{ptC1Id}}" }) { contract { allocations { grantorTenantId } } errorMessage } }', {
		auth: SESSIONS.B,
		test: accepted('GetContract', ["pm.test('no allocation of X', function () { pm.expect(((payload.contract && payload.contract.allocations) || []).filter(function (a) { return a.grantorTenantId === pm.environment.get('ptXId'); }), JSON.stringify(payload)).to.have.lengthOf(0); });"])
	}),
	saveRole('X gives the subscribers the Operator again', 'ptSubscriberId', 'ptSubscriberName', ['ptOperatorId'], false, [
		"pm.test('only C2 follows', function () { pm.expect(payload.changedAllocationCount, JSON.stringify(payload)).to.eql(1); });"
	]),
	giveToMany('X gives the template in C1 again', [['C1', 'Y']], ['Done']),
	allocationOf('Y has the template in C1 again', 'C1', 'Y', SESSIONS.B, 'ptSubscriberId', [FIRST, SECOND]),

	// An ended contract keeps what it had: a change of the template does not reach it
	item('X ends C3 at once', `mutation GiveContractNotice { GiveContractNotice(input: { tenantId: "{{ptXId}}", contractId: "{{ptC3Id}}", reason: "Template folder", isImmediate: true }) ${COMMAND_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('GiveContractNotice', [succeeded('ended')])
	}),
	item('C3 is terminated', 'query GetContract { GetContract(input: { tenantId: "{{ptXId}}", contractId: "{{ptC3Id}}" }) { contract { state } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContract', ["pm.test('terminated', function () { pm.expect(payload.contract.state, JSON.stringify(payload)).to.eql('Terminated'); });"])
	}),
	saveRole('X takes every role out of the template given by itself', 'ptAutoId', 'ptAutoName', [], false, [
		"pm.test('the ended C3 does not follow', function () { pm.expect(payload.changedAllocationCount, JSON.stringify(payload)).to.eql(0); });"
	]),
	allocationOf('C3 keeps what it had when it ended', 'C3', 'Y', SESSIONS.B, 'ptAutoId', [FIRST, SECOND]),
	item('The ended C3 is not offered for the template', 'query GetContractAllocationTargets { GetContractAllocationTargets(input: { tenantId: "{{ptXId}}", templateRoleId: "{{ptAutoId}}" }) { totalCount targets { contractId } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContractAllocationTargets', ["pm.test('C3 is not listed', function () { pm.expect((payload.targets || []).map(function (t) { return t.contractId; }), JSON.stringify(payload)).to.not.include(pm.environment.get('ptC3Id')); });"])
	}),

	// A system type of contracts takes the slots each organization sets; its name, prefix and terms stay
	typeRoles('X sets its roles of the parties of the system type', SESSIONS.A, 'X', [['ServiceProvider', 1, 0], ['Customer', 1, 1], ['{{ptSubscriberId}}', 0, 0]], '{{ptSubscriberId}}', [succeeded('saved')]),
	servicesOf('X has its own roles of the system type', SESSIONS.A, 'X', [
		"pm.test('marked as the own roles of X', function () { pm.expect(services[0].hasOwnRoles).to.eql(true); });",
		"pm.test('with the role of the subscribers in the middle', function () { pm.expect(slots).to.eql(['ServiceProvider', 'Customer', pm.environment.get('ptSubscriberId')]); pm.expect(services[0].starRoleId).to.eql(pm.environment.get('ptSubscriberId')); });"
	]),
	servicesOf('Y has the roles of the system', SESSIONS.B, 'Y', [
		"pm.test('the roles of the system', function () { pm.expect(services[0].hasOwnRoles).to.eql(false); pm.expect(slots).to.eql(['ServiceProvider', 'Customer']); pm.expect(services[0].starRoleId).to.eql('Customer'); });"
	]),
	refused('Y cannot put a role of X into its slots', SESSIONS.B, `mutation SaveContractType { SaveContractType(input: { tenantId: "{{ptYId}}", contractType: { typeId: "Services", name: "Services", linkScheme: Star, starRoleId: "Customer", roleSlots: [{ roleId: "Customer", minCount: 1, maxCount: 1 }, { roleId: "{{ptSubscriberId}}", minCount: 0, maxCount: 0 }] } }) ${CATALOG_FIELDS} }`, 'SaveContractType', /not available/),
	refused('The outsider cannot set the roles of X', SESSIONS.O, `mutation SaveContractType { SaveContractType(input: { tenantId: "{{ptXId}}", contractType: { typeId: "Services", name: "Services", linkScheme: Star, starRoleId: "Customer", roleSlots: [{ roleId: "Customer", minCount: 1, maxCount: 1 }] } }) ${CATALOG_FIELDS} }`, 'SaveContractType', /does not match current tenant context/),
	item('X creates the contract C6 of the system type', `mutation CreateContract { CreateContract(input: { tenantId: "{{ptXId}}", draft: { name: "{{ptC6Name}}", typeId: "Services", parties: [{ tenantId: "{{ptXId}}", roleId: "ServiceProvider" }] } }) ${COMMAND_FIELDS} }`, {
		auth: SESSIONS.A,
		test: accepted('CreateContract', [succeeded('created')], { ptC6Id: 'payload.contractId' })
	}),
	item('C6 takes the slots of X', 'query GetContract { GetContract(input: { tenantId: "{{ptXId}}", contractId: "{{ptC6Id}}" }) { contract { typeId roleSlots { roleId } } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContract', ["pm.test('the slots of X', function () { pm.expect(payload.contract.typeId, JSON.stringify(payload)).to.eql('Services'); pm.expect(payload.contract.roleSlots.map(function (s) { return s.roleId; })).to.eql(['ServiceProvider', 'Customer', pm.environment.get('ptSubscriberId')]); });"])
	}),
	item('X gets the roles of the system back', 'mutation SaveContractType { SaveContractType(input: { tenantId: "{{ptXId}}", contractType: { typeId: "Services", name: "Services", resetRoles: true } }) ' + CATALOG_FIELDS + ' }', {
		auth: SESSIONS.A,
		test: accepted('SaveContractType', [succeeded('reset')])
	}),
	servicesOf('X has the roles of the system again', SESSIONS.A, 'X', [
		"pm.test('the roles of the system', function () { pm.expect(services[0].hasOwnRoles).to.eql(false); pm.expect(slots).to.eql(['ServiceProvider', 'Customer']); pm.expect(services[0].starRoleId).to.eql('Customer'); });"
	]),
	item('C6 keeps the slots it took', 'query GetContract { GetContract(input: { tenantId: "{{ptXId}}", contractId: "{{ptC6Id}}" }) { contract { roleSlots { roleId } } errorMessage } }', {
		auth: SESSIONS.A,
		test: accepted('GetContract', ["pm.test('the slots of X stay', function () { pm.expect(payload.contract.roleSlots.map(function (s) { return s.roleId; }), JSON.stringify(payload)).to.eql(['ServiceProvider', 'Customer', pm.environment.get('ptSubscriberId')]); });"])
	}),

	item('SU removes the organizations of this folder', 'mutation RemoveElements { RemoveElements(input: { collectionId: "Tenants", elementIds: ["{{ptXId}}", "{{ptYId}}", "{{ptZId}}"] }) { success } }', {
		auth: '{{ptSuToken}}',
		test: accepted('RemoveElements', [succeeded('removed')])
	})
];

const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
const folder = {
	name: FOLDER,
	description: 'The template of a role given to many contracts at once, followed by every allocation when it changes, and given by itself on the signature.',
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
