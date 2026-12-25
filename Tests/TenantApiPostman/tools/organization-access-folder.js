// Builds the folder "36 Organization access": run "node tools/organization-access-folder.js" after editing it.
// Roles and groups are opened and saved as documents only in the organization, or the personal space, they belong to.
// UpdateTenant checks each changed field by its own right, before it changes anything.
// The changes are seen in the audit log of the organization by those who may read it.
const fs = require('fs');
const path = require('path');

const collectionPath = path.join(__dirname, '..', 'Tenant_System_Full.postman_collection.json');
const FOLDER = '36 Organization access';

const SU = '{{oaSuToken}}';
const A = '{{oaAToken}}';	// the owner of X, works in X
const B = '{{oaBToken}}';	// the owner of Y, works in Y
const W = '{{oaWToken}}';	// a member of X, works in X
const P = '{{oaPToken}}';	// works in the personal space

const ADMINISTRATION = ['Roles/View', 'Roles/Edit/Add', 'Roles/Edit/Change', 'Groups/View', 'Groups/Edit/Add', 'Groups/Edit/Change'].map((p) => '/Administration/' + p);
const FOREIGN = /Document does not exist/;
const NOT_OPENED_HERE = /Invalid user-ID/;	// the opened documents belong to the user and the organization

const js = (value) => JSON.stringify(value);

function item(name, query, options){
	const event = [];
	if (options.pre){
		event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: options.pre } });
	}
	event.push({ listen: 'test', script: { type: 'text/javascript', exec: options.test } });

	return {
		name: 'OA ' + name,
		event,
		request: {
			method: 'POST',
			header: options.auth ? [{ key: 'x-authentication-token', value: options.auth }] : [],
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

function guids(names){
	return names.map((n) => `pm.environment.set(${js(n)}, pm.variables.replaceIn('{{$guid}}'));`);
}

// ---------------------------------------------------------------- the world

function signIn(name, login, password, tokenVar, pre){
	return item(name, `query Authorization { Authorization(input: { login: "${login}", password: "${password}", productId: "{{product_id}}" }) { userId token } }`, {
		pre,
		test: accepted('Authorization', ["pm.test('signed in', function () { pm.expect(payload.token).to.be.a('string').and.not.empty; });"], { [tokenVar]: 'payload.token' })
	});
}

function select(name, tokenVar, tenantVar){
	return item(name, `mutation SelectTenant { SelectTenant(input: { tenantId: "{{${tenantVar}}}" }) { ok userSession { tenantId accessToken } errorMessage } }`, {
		auth: '{{' + tokenVar + '}}',
		test: accepted('SelectTenant', ["pm.test('works in the organization', function () { pm.expect(payload.ok, JSON.stringify(payload)).to.eql(true); });"],
			{ [tokenVar]: 'payload.userSession ? payload.userSession.accessToken : ""' })
	});
}

function createTenant(letter, ownerVar){
	return item(`SU creates ${letter}`, `mutation CreateTenant { CreateTenant(input: { name: "{{oa${letter}Name}}", description: "Organization access", ownerId: "{{${ownerVar}}}" }) { tenantId errorMessage } }`, {
		auth: SU,
		test: accepted('CreateTenant', ["pm.test('created', function () { pm.expect(payload.tenantId, JSON.stringify(payload)).to.be.a('string').and.not.empty; });"], { ['oa' + letter + 'Id']: 'payload.tenantId' })
	});
}

function addObject(name, token, command, query, idVar){
	return item(name, `mutation ${command} { ${command}(input: ${query}) { id } }`, {
		auth: token,
		test: accepted(command, [`pm.test('stored', function () { pm.expect(payload.id, JSON.stringify(payload)).to.eql(pm.environment.get(${js(idVar)})); });`])
	});
}

function addRole(name, token, key, permissions){
	const idVar = 'oaRole' + key;
	const list = (permissions || []).map((p) => `{id: "${p}", direct: true}`).join(', ');
	return addObject(name, token, 'RoleAdd', `{ id: "{{${idVar}}}", typeId: "Role", productId: "{{product_id}}", item: { id: "{{${idVar}}}", name: "Role ${key} {{oaRun}}", roleId: "OaRole${key}{{oaRun}}", productId: "{{product_id}}", parentRoles: [], permissions: [${list}] } }`, idVar);
}

function addGroup(name, token, key){
	const idVar = 'oaGroup' + key;
	return addObject(name, token, 'GroupAdd', `{ id: "{{${idVar}}}", typeId: "Group", productId: "{{product_id}}", item: { id: "{{${idVar}}}", productId: "{{product_id}}", name: "Group ${key} {{oaRun}}", description: "Organization access", roles: [], users: [], parentGroups: [] } }`, idVar);
}

function addUser(name, token, letter, roles){
	const idVar = `oa${letter}User`;
	return addObject(name, token, 'UserAdd', `{ id: "{{${idVar}}}", typeId: "User", productId: "{{product_id}}", item: { id: "{{${idVar}}}", productId: "{{product_id}}", name: "User ${letter}", username: "{{oa${letter}Login}}", password: "{{oaPassword}}", email: "{{oa${letter}Login}}@oa.test", groups: [], roles: [${roles}], permissions: [], systemInfos: [] } }`, idVar);
}

// ---------------------------------------------------------------- the documents

const KINDS = {
	Role: {
		collection: 'Roles',
		read: 'GetRoleRepresentation',
		update: 'UpdateRoleFromRepresentation',
		content: (key, suffix) => `role: { id: "{{oaRole${key}}}", name: "Role ${key} {{oaRun}}${suffix}", description: "Organization access", roleId: "OaRole${key}{{oaRun}}", productId: "{{product_id}}", parentRoles: [], permissions: [], isDefault: false, isGuest: false }`
	},
	Group: {
		collection: 'Groups',
		read: 'GetGroupRepresentation',
		update: 'UpdateGroupFromRepresentation',
		content: (key, suffix) => `group: { id: "{{oaGroup${key}}}", productId: "{{product_id}}", name: "Group ${key} {{oaRun}}${suffix}", description: "Organization access", roles: [], users: [], parentGroups: [] }`
	}
};

const openQuery = (kind, key) => `mutation OpenDocument { OpenDocument(input: { collectionId: "${KINDS[kind].collection}", id: "{{oa${kind}${key}}}" }) { documentId } }`;
const saveQuery = (kind) => `mutation SaveDocument { SaveDocument(input: { collectionId: "${KINDS[kind].collection}", documentId: "{{oaDoc}}", documentName: "" }) { status message } }`;

function statusOf(command){
	return accepted(command, ["pm.test('done', function () { pm.expect(payload.status, JSON.stringify(payload)).to.eql('Success'); });"]);
}

// Opens the document and waits until it is loaded on the server
function open(who, token, kind, key, note = ''){
	const wait = `OA ${who} waits for the document of ${kind} ${key}${note}`;
	return [
		item(`${who} opens ${kind} ${key}${note}`, openQuery(kind, key), {
			auth: token,
			pre: ["pm.environment.set('oaWait', '0');"],
			test: accepted('OpenDocument', ["pm.test('opened', function () { pm.expect(payload.documentId, JSON.stringify(payload)).to.be.a('string').and.not.empty; });"], { oaDoc: 'payload.documentId' })
		}),
		item(wait.substring(3), `query ${KINDS[kind].read} { ${KINDS[kind].read}(input: { collectionId: "${KINDS[kind].collection}", id: "{{oaDoc}}" }) { id name } }`, {
			auth: token,
			pre: ["if (pm.environment.get('oaWait') !== '0') { setTimeout(function () {}, 250); }"],
			test: [
				'const json = pm.response.json();',
				`const payload = json.data ? json.data.${KINDS[kind].read} : null;`,
				"const attempt = parseInt(pm.environment.get('oaWait'), 10);",
				'if (!(payload && payload.id) && attempt < 60) {',
				"  pm.environment.set('oaWait', String(attempt + 1));",
				`  postman.setNextRequest(${js(wait)});`,
				'} else {',
				`  pm.test('loaded', function () { pm.expect(payload && payload.id, JSON.stringify(json)).to.eql(pm.environment.get(${js('oa' + kind + key)})); });`,
				'}'
			]
		})
	];
}

function openAndSave(who, token, kind, key){
	return [
		...open(who, token, kind, key),
		item(`${who} renames ${kind} ${key}`, `mutation ${KINDS[kind].update} { ${KINDS[kind].update}(input: { documentId: "{{oaDoc}}", ${KINDS[kind].content(key, ' saved')} }) { status message } }`, {
			auth: token,
			test: statusOf(KINDS[kind].update)
		}),
		item(`${who} saves ${kind} ${key}`, saveQuery(kind), { auth: token, test: statusOf('SaveDocument') }),
		item(`${who} closes ${kind} ${key}`, `mutation CloseDocument { CloseDocument(input: { collectionId: "${KINDS[kind].collection}", id: "{{oaDoc}}" }) { status message } }`, {
			auth: token,
			test: statusOf('CloseDocument')
		})
	];
}

function openRefused(who, token, kind, key){
	return item(`${who} cannot open ${kind} ${key}`, openQuery(kind, key), {
		auth: token,
		test: [
			'const json = pm.response.json();',
			'const payload = json.data ? json.data.OpenDocument : null;',
			"pm.test('no document', function () { pm.expect(payload && payload.documentId, JSON.stringify(json)).to.not.be.ok; });",
			`pm.test('refused', function () { pm.expect((json.errors || []).map(function (e) { return e.message; }).join('; '), JSON.stringify(json)).to.match(${FOREIGN}); });`
		]
	});
}

// The user opens the document in one place and saves it from a session that works in another one
function saveRefusedElsewhere(who, token, otherToken, kind, key){
	return [
		...open(who, token, kind, key, ' once more'),
		item(`${who} cannot save ${kind} ${key} from another place`, saveQuery(kind), {
			auth: otherToken,
			test: [
				'const json = pm.response.json();',
				'const payload = json.data ? json.data.SaveDocument : null;',
				"const text = [payload && payload.message].concat((json.errors || []).map(function (e) { return e.message; })).join('; ');",
				"pm.test('not saved', function () { pm.expect(payload && payload.status, JSON.stringify(json)).to.not.eql('Success'); });",
				`pm.test('refused', function () { pm.expect(text, JSON.stringify(json)).to.match(${NOT_OPENED_HERE}); });`
			]
		})
	];
}

// ---------------------------------------------------------------- UpdateTenant

function updateTenant(name, token, fields, checks){
	return item(name, `mutation UpdateTenant { UpdateTenant(input: { tenantId: "{{oaXId}}", ${fields} }) { success errorMessage } }`, {
		auth: token,
		test: accepted('UpdateTenant', checks)
	});
}

const refusedFor = (reason) => [`pm.test('refused: ' + ${js(String(reason))}, function () { pm.expect(payload.success, JSON.stringify(payload)).to.not.eql(true); pm.expect(payload.errorMessage).to.match(${reason}); });`];

// ---------------------------------------------------------------- the audit log

function audit(name, token, logType, checks){
	return item(name, `query GetAuditMessages { GetAuditMessages(input: { tenantId: "{{oaXId}}", logType: "${logType}", count: 100 }) { totalCount errorMessage messages { eventId actorId subjectId text } } }`, {
		auth: token,
		test: accepted('GetAuditMessages', checks)
	});
}

const hasEvent = (eventId, actorVar, subjectVar) => `pm.test(${js(eventId + ' is in the log')}, function () { const found = (payload.messages || []).filter(function (m) { return m.eventId === ${js(eventId)} && m.actorId === pm.environment.get(${js(actorVar)})${subjectVar ? ` && m.subjectId === pm.environment.get(${js(subjectVar)})` : ''}; }); pm.expect(payload.errorMessage || '').to.eql(''); pm.expect(found.length, JSON.stringify(payload)).to.be.above(0); });`;
const noMessages = "pm.test('no message is given', function () { pm.expect(payload.messages || [], JSON.stringify(payload)).to.eql([]); pm.expect(payload.errorMessage).to.match(/permission|access/i); });";

// ---------------------------------------------------------------- the folder

const items = [
	signIn('Sign in SU', '{{su_login}}', '{{su_password}}', 'oaSuToken', [
		"const run = pm.variables.replaceIn('{{$timestamp}}');",
		"pm.environment.set('oaRun', run);",
		"['X', 'Y'].forEach(function (l) { pm.environment.set('oa' + l + 'Name', 'OA ' + l + ' ' + run); });",
		"['W', 'P'].forEach(function (l) { pm.environment.set('oa' + l + 'Login', 'oa' + l.toLowerCase() + run); });",
		"pm.environment.set('oaPassword', 'OaMember_2026!');",
		...guids(['oaRoleX', 'oaGroupX', 'oaRoleY', 'oaGroupY', 'oaRoleP', 'oaGroupP', 'oaRoleAdmin', 'oaWUser', 'oaPUser'])
	]),
	createTenant('X', 'a_owner_user_id'),
	createTenant('Y', 'b_owner_user_id'),
	signIn('Sign in A', '{{a_owner_login}}', '{{a_owner_password}}', 'oaAToken'),
	select('A works in X', 'oaAToken', 'oaXId'),
	signIn('Sign in B', '{{b_owner_login}}', '{{b_owner_password}}', 'oaBToken'),
	select('B works in Y', 'oaBToken', 'oaYId'),
	addRole('A adds the role of X', A, 'X'),
	addGroup('A adds the group of X', A, 'X'),
	addRole('B adds the role of Y', B, 'Y'),
	addGroup('B adds the group of Y', B, 'Y'),
	addRole('SU adds the role of P', SU, 'Admin', ADMINISTRATION),
	addUser('SU creates P', SU, 'P', '{id: "{{oaRoleAdmin}}", direct: true}'),
	signIn('Sign in P', '{{oaPLogin}}', '{{oaPassword}}', 'oaPToken'),
	addRole('P adds a personal role', P, 'P'),
	addGroup('P adds a personal group', P, 'P'),

	// Roles and groups as documents
	...['Role', 'Group'].flatMap((kind) => [
		...openAndSave('A', A, kind, 'X'),
		...openAndSave('P', P, kind, 'P'),
		openRefused('A', A, kind, 'Y'),
		openRefused('A', A, kind, 'P'),
		openRefused('P', P, kind, 'X')
	]),
	signIn('Sign in A once more, in the personal space', '{{a_owner_login}}', '{{a_owner_password}}', 'oaAPersonalToken'),
	...saveRefusedElsewhere('A', A, '{{oaAPersonalToken}}', 'Role', 'X'),
	...saveRefusedElsewhere('A', A, '{{oaAPersonalToken}}', 'Group', 'X'),

	// Every field of UpdateTenant has its own right
	addUser('A creates W in X', A, 'W', ''),
	signIn('Sign in W', '{{oaWLogin}}', '{{oaPassword}}', 'oaWToken'),
	select('W works in X', 'oaWToken', 'oaXId'),
	item('A finds the membership of W', 'query FindMembership { FindMembership(input: { userId: "{{oaWUser}}", tenantId: "{{oaXId}}" }) { membership { id isActive } errorMessage } }', {
		auth: A,
		test: accepted('FindMembership', ["pm.test('a member', function () { pm.expect(payload.membership && payload.membership.isActive, JSON.stringify(payload)).to.eql(true); });"], { oaWMembershipId: 'payload.membership ? payload.membership.id : ""' })
	}),
	item('A lets W change the name of X only', 'mutation UpdateMembershipPermissions { UpdateMembershipPermissions(input: { membershipId: "{{oaWMembershipId}}", permissions: ["/OrganizationManagement/Edit/ChangeName"] }) { success errorMessage } }', {
		auth: A,
		test: accepted('UpdateMembershipPermissions', [succeeded('given')])
	}),
	updateTenant('W cannot become the owner', W, 'name: "{{oaXName}}", ownerId: "{{oaWUser}}"', refusedFor(/owner/i)),
	updateTenant('W cannot change the description', W, 'name: "{{oaXName}}", description: "By W"', refusedFor(/ChangeDescription/)),
	updateTenant('W cannot add a member', W, 'name: "{{oaXName}}", members: [{ id: "{{a_owner_user_id}}" }, { id: "{{oaWUser}}" }, { id: "{{b_owner_user_id}}" }]', refusedFor(/Members/)),
	updateTenant('A refused field leaves the allowed one unchanged', W, 'name: "{{oaXName}} refused", ownerId: "{{oaWUser}}"', refusedFor(/owner/i)),
	item('X is as it was', 'query GetTenant { GetTenant(input: { tenantId: "{{oaXId}}" }) { tenant { name description ownerId } errorMessage } }', {
		auth: A,
		test: accepted('GetTenant', ["pm.test('nothing changed', function () { const t = payload.tenant || {}; pm.expect(t.ownerId, JSON.stringify(payload)).to.eql(pm.environment.get('a_owner_user_id')); pm.expect(t.name).to.eql(pm.environment.get('oaXName')); pm.expect(t.description).to.eql('Organization access'); });"])
	}),
	updateTenant('W renames X', W, 'name: "{{oaXName}} renamed"', [succeeded('renamed')]),

	// The changes are in the audit log of X
	audit('A sees the rename and the new member in the application log', A, 'Application', [
		hasEvent('OrganizationChanged', 'oaWLogin', 'oaXId'),
		hasEvent('MemberAdded', 'a_owner_login', 'oaWUser')
	]),
	signIn('Sign in W once more', '{{oaWLogin}}', '{{oaPassword}}', 'oaWSecondToken'),
	select('W works in X in the second session', 'oaWSecondToken', 'oaXId'),
	item('W signs out of the second session', 'mutation Logout { Logout(input: { accessToken: "{{oaWSecondToken}}" }) { ok } }', {
		auth: '{{oaWSecondToken}}',
		test: accepted('Logout', ["pm.test('signed out', function () { pm.expect(payload.ok, JSON.stringify(payload)).to.eql(true); });"])
	}),
	audit('A sees the sign-out in the security log', A, 'Security', [
		hasEvent('SignOut', 'oaWLogin')
	]),
	audit('W cannot read the application log', W, 'Application', [noMessages]),
	audit('B cannot read the log of X', B, 'Application', [noMessages]),

	updateTenant('The owner makes W the owner', A, 'name: "{{oaXName}} renamed", ownerId: "{{oaWUser}}"', [succeeded('transferred')]),
	audit('The new owner sees the transfer', W, 'Application', [
		hasEvent('OwnershipTransferred', 'a_owner_login', 'oaWUser')
	]),
	updateTenant('The former owner cannot take X back', A, 'name: "{{oaXName}} renamed", ownerId: "{{a_owner_user_id}}"', refusedFor(/owner|Access denied/i)),

	item('SU removes the organizations of this folder', 'mutation RemoveElements { RemoveElements(input: { collectionId: "Tenants", elementIds: ["{{oaXId}}", "{{oaYId}}"] }) { success } }', {
		auth: SU,
		test: accepted('RemoveElements', [succeeded('removed')])
	})
];

const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
const folder = {
	name: FOLDER,
	description: 'Roles and groups are opened and saved as documents only where they belong; each field of an organization is changed by its own right; the changes are in the audit log.',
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
