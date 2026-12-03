// Builds the folder "33 Contract permission templates": run "node tools/contract-permission-templates-folder.js" after editing it.
// An organization gives the same permissions to the parties of many contracts by the template of one of its roles
// of the parties: the roles of the organization it grants. Once to all of them, again without a second allocation;
// a change of a granted role changes every allocation by itself. A role whose template is given by itself gives it
// when the organization signs.
const fs = require('fs');
const path = require('path');

const collectionPath = path.join(__dirname, '..', 'Tenant_System_Full.postman_collection.json');
const FOLDER = '33 Contract permission templates';

const SESSIONS = {
	A: '{{ptAToken}}',
	B: '{{ptBToken}}',
	O: '{{ptOToken}}'
};

const OWN_PERMISSIONS = ['Contracts/View', 'Contracts/Edit', 'Contracts/Approve', 'Contracts/Sign', 'Contracts/Give', 'Contracts/Distribute', 'PartyRoles/Edit']
	.map((p) => '"/OrganizationManagement/' + p + '"');
const FIRST = '/Administration/Users/View';
const SECOND = '/Administration/Groups/View';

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
function organizationRole(name, idVar, title, permissions, isUpdate){
	const mutation = isUpdate ? 'RoleUpdate' : 'RoleAdd';
	const list = permissions.map((p) => `{id: "${p}", direct: true}`).join(', ');
	return item(name, `mutation ${mutation} { ${mutation}(input: { id: "{{${idVar}}}", typeId: "Role", productId: "{{product_id}}", item: { id: "{{${idVar}}}", name: "${title} {{ptRun}}", roleId: "PT${title}{{ptRun}}", productId: "{{product_id}}", parentRoles: [], permissions: [${list}] } }) { id } }`, {
		auth: SESSIONS.A,
		pre: isUpdate ? [] : [`pm.environment.set(${js(idVar)}, pm.variables.replaceIn('{{$guid}}'));`],
		test: accepted(mutation, [`pm.test('saved', function () { pm.expect(payload.id, JSON.stringify(payload)).to.eql(pm.environment.get(${js(idVar)})); });`])
	});
}

// A role of the parties of X whose template grants the roles of X
function saveRole(name, roleVar, nameVar, grantedRoleVars, isAutoGiven, checks){
	const roleId = roleVar ? `roleId: "{{${roleVar}}}", ` : '';
	const granted = grantedRoleVars.map((v) => `"{{${v}}}"`).join(', ');
	return item(name, `mutation SavePartyRole { SavePartyRole(input: { tenantId: "{{ptXId}}", role: { ${roleId}name: "{{${nameVar}}}", isPartyRole: true, isLinkRole: true, grantedRoleIds: [${granted}], isTemplateAutoGiven: ${isAutoGiven} } }) ${CATALOG_FIELDS} }`, {
		auth: SESSIONS.A,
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

// ---------------------------------------------------------------- the folder

const items = [
	item('Sign in SU', 'query Authorization { Authorization(input: { login: "{{su_login}}", password: "{{su_password}}", productId: "{{product_id}}" }) { userId token } }', {
		pre: [
			"const run = pm.variables.replaceIn('{{$timestamp}}');",
			"['X', 'Y', 'Z'].forEach(function (l) { pm.environment.set('pt' + l + 'Name', 'PT ' + l + ' ' + run); });",
			"['C1', 'C2', 'C3', 'C4'].forEach(function (c) { pm.environment.set('pt' + c + 'Name', 'PT contract ' + c + ' ' + run); });",
			"pm.environment.set('ptSubscriberName', 'Subscriber ' + run);",
			"pm.environment.set('ptAutoName', 'Auto subscriber ' + run);",
			"pm.environment.set('ptBulkName', 'Bulk subscriber ' + run);",
			"pm.environment.set('ptRun', run);"
		],
		test: accepted('Authorization', [], { ptSuToken: 'payload.token' })
	}),
	createTenant('X', 'a_owner_user_id'),
	createTenant('Y', 'b_owner_user_id'),
	createTenant('Z', 'outsider_user_id'),
	item('SU gives X its scope', `mutation UpdateTenant { UpdateTenant(input: { tenantId: "{{ptXId}}", name: "{{ptXName}}", tenantPermissions: [${OWN_PERMISSIONS.join(', ')}, "${FIRST}", "${SECOND}"] }) { success errorMessage } }`, {
		auth: '{{ptSuToken}}',
		test: accepted('UpdateTenant', [succeeded('the scope is set')])
	}),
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
			"pm.test('refused', function () { pm.expect(json.errors !== undefined || (payload && payload.errorMessage), JSON.stringify(json)).to.be.ok; });"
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
			"pm.test('refused', function () { pm.expect(json.errors !== undefined || (payload && payload.success !== true), JSON.stringify(json)).to.eql(true); });"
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
