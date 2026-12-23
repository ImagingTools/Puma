// Builds isolated bootstrap users and server token folders: run "node tools/server-tokens-folder.js"
// after editing the cases here. The receiver's permission tree is authoritative; refusals pin their reason.
const fs = require('fs');
const path = require('path');

const collectionPath = path.join(__dirname, '..', 'Tenant_System_Full.postman_collection.json');

// Shared clients stay registered; only these probe products belong to this run.
const probeProducts = ['StProbe', 'StAdded', 'StOther', 'StCyr'];
const clientProductId = (id) => probeProducts.includes(id) ? `${id}{{stRun}}` : id;

function item(name, query, options = {}){
	query = query.replace(/"(StProbe|StAdded|StOther|StCyr)"/g, (_, id) => `"${clientProductId(id)}"`);
	const headers = [];
	if (options.auth){
		headers.push({ key: 'x-authentication-token', value: options.auth });
	}
	if (options.server){
		headers.push({ key: 'x-server-token', value: options.server });
	}

	const prerequest = [];
	if (options.product){
		prerequest.push(`pm.request.headers.upsert({ key: 'productid', value: pm.variables.replaceIn('${clientProductId(options.product)}') });`);
	}
	else if (options.server || options.bare){
		// A request of another product: the collection names Puma on every request otherwise
		prerequest.push("pm.request.headers.remove('productid');");
	}
	if (options.status){
		prerequest.push(`pm.variables.set('expectedHttpStatus', ${options.status});`);
	}
	if (options.pre){
		prerequest.push(...options.pre);
	}

	const event = [];
	if (prerequest.length){
		event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: prerequest } });
	}
	event.push({ listen: 'test', script: { type: 'text/javascript', exec: options.test } });

	return {
		name,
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

// A JS string literal safe to embed in generated code
const unsafeChars = new RegExp('[<>/' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
const jsString = (value) => JSON.stringify(value).replace(unsafeChars, (c) => String.fromCharCode(92) + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

// A refusal: the GraphQL errors carry the reason
function refused(pattern){
	const source = pattern.slice(1, -1).replace(/'(StProbe|StAdded|StOther)'/g, (_, id) => `'${clientProductId(id)}'`);
	return [
		'const json = pm.response.json();',
		"const messages = (json.errors || []).map(function (e) { return e.message || ''; }).join(' | ');",
		`pm.test(${jsString('refused: ' + pattern.replace(/\\/g, '').replace(/'/g, ''))}, function () { pm.expect(messages, JSON.stringify(json)).to.match(new RegExp(pm.variables.replaceIn(${jsString(source)}))); });`,
		"pm.test('no data', function () { const data = json.data || {}; Object.keys(data).forEach(function (k) { pm.expect(data[k], k).to.eql(null); }); });"
	];
}

// The data of the command with no GraphQL error
function accepted(command, checks){
	return [
		'const json = pm.response.json();',
		`const payload = json.data && json.data.${command};`,
		`pm.test('${command} answered', function () { pm.expect(json.errors, JSON.stringify(json.errors)).to.eql(undefined); pm.expect(payload, JSON.stringify(json)).to.be.an('object'); });`,
		...(checks || [])
	];
}

const readUsers = 'query UsersList { UsersList(input: { viewParams: { offset: 0, count: 1, filterModel: { textFilter: { text: "{{pbAdminLogin}}", fieldIds: ["name"] } } } }) { items { id } } }';
const readRoles = 'query RolesList { RolesList(input: { viewParams: { offset: 0, count: 1 } }) { items { id } } }';
const appInfo = 'query GetApplicationInfo { GetApplicationInfo(input: {}) { applicationId } }';
const catalogList = 'query ConnectedProductsList { ConnectedProductsList(input: { viewParams: { offset: 0, count: -1 } }) { items { id productId status productVersion tokenCreatedAt lastUsedAt } } }';
const probeTree = '{ groups: [{ groupId: "/StProbe", groupName: "Probe", entries: [{ permissionId: "/StProbe/View", displayName: "View the probe" }] }] }';
const publish = (product, version) => `mutation PublishProductPermissions { PublishProductPermissions(input: { productId: "${product}", productVersion: "${version}", tree: ${probeTree} }) { success changed } }`;

// A server of a product registers itself with an instance ID and a secret it generated at its first start
const newServer = (key) => [
	`pm.environment.set('${key}InstanceId', require('uuid').v4());`,
	`pm.environment.set('${key}Secret', Array.from({ length: 64 }, function () { return '0123456789abcdef'[Math.floor(Math.random() * 16)]; }).join(''));`
];
const enroll = (key, product, extra) => `mutation RequestServerEnrollment { RequestServerEnrollment(input: { productId: "${product}", instanceId: "{{${key}InstanceId}}", instanceName: "${key}", productName: "${product} server", productVersion: "1", hostName: "postman", secret: "{{${key}Secret}}"${extra || ''} }) { status clientProductId verificationCode token serverTokensEnabled } }`;
const authorize = (key, scopes) => `mutation AuthorizeServerInstance { AuthorizeServerInstance(input: { id: "{{${key}InstanceId}}", scopes: ${scopes} }) { success scopes } }`;
const updateScopes = (key, scopes) => `mutation UpdateServerInstanceScopes { UpdateServerInstanceScopes(input: { id: "{{${key}InstanceId}}", scopes: ${scopes} }) { success scopes } }`;
const byId = (mutation, key) => `mutation ${mutation} { ${mutation}(input: { id: "{{${key}InstanceId}}" }) { success } }`;
const listInstances = (product) => `query GetServerInstanceList { GetServerInstanceList(input: { clientProductId: "${product}" }) { instances { id productId clientProductId instanceName productName hostName status verificationCode scopes tokenCreatedAt tokenLastUsedAt } } }`;
// The collection of the servers: the product of the card comes as the header clientProductId
const instancesList = (filterModel) => `query ServerInstancesList { ServerInstancesList(input: { viewParams: { offset: 0, count: -1${filterModel ? ', filterModel: ' + filterModel : ''} } }) { items { id typeId instanceName status clientProductId lastSeenAt firstSeenAt verificationCode } notification { totalCount } } }`;
const fieldFilter = (fieldId, value) => `{ fieldsFilter: { logicalOperation: And, fieldFilters: [{ __typename: "FieldFilter", fieldId: "${fieldId}", filterValue: "${value}", filterValueType: String, filterOperations: [Equal] }] } }`;
const ofProduct = (product) => [`pm.request.headers.upsert({ key: 'clientProductId', value: pm.variables.replaceIn('${clientProductId(product)}') });`];
const listedNames = [
	"const names = (payload.items || []).map(function (i) { return i.instanceName; });"
];
const onlyNames = (title, names) => accepted('ServerInstancesList', [...listedNames,
	`pm.test('${title}', function () { pm.expect(names, JSON.stringify(payload.items)).to.eql(${JSON.stringify(names)}); pm.expect(payload.notification.totalCount).to.eql(${names.length}); });`]);
const unknownId = (query, key) => query.replace(`{{${key}InstanceId}}`, '{{stCard2}}');
const superuserOnly = '/The servers of products are managed by a superuser session/';

const pending = (key) => [
	"pm.test('waits for the authorization, without a token', function () { pm.expect(payload.status).to.eql('Pending'); pm.expect(payload.token).to.not.exist; pm.expect(payload.serverTokensEnabled).to.eql(true); pm.expect(payload.verificationCode).to.match(/^[0-9A-F]{4}-[0-9A-F]{4}$/); });",
	`pm.environment.set('${key}Code', payload.verificationCode);`
];
const tokenIssued = (variable) => [
	"pm.test('authorized, the token is given to the server', function () { pm.expect(payload.status).to.eql('Authorized'); pm.expect(payload.token).to.match(/^imt_srv_/); });",
	`pm.environment.set('${variable}', payload.token);`
];
const success = (command, title) => accepted(command, [`pm.test('${title}', function () { pm.expect(payload.success).to.eql(true); });`]);

function catalogEntry(product){
	return [
		'const json = pm.response.json();',
		'const items = (json.data && json.data.ConnectedProductsList && json.data.ConnectedProductsList.items) || [];',
		`const entry = items.find(function (i) { return i.productId === pm.variables.replaceIn('${clientProductId(product)}'); });`,
		`pm.test('the catalog has ${product}', function () { pm.expect(entry, JSON.stringify(items)).to.be.an('object'); });`
	];
}

// ---------------------------------------------------------------- 00E: the servers of ProLife and of another product

const seedFolder = {
	name: '00E Server tokens of the products',
	description: 'ProLife and PbOther, another product of the boundary folder, reach Puma through their servers. A server of each registers itself here and su authorizes it with every permission a server may get, so the forwarded requests of later folders are decided by the rights of the user.',
	item: [
		item('SRV every permission a server may hold', 'query GetServerTokenReceiver { GetServerTokenReceiver { groups { entries { permissionId } } } }', {
			auth: '{{su_token}}',
			pre: ["pm.environment.set('product_id', 'Puma');", "['srvProLifeToken', 'srvOtherToken'].forEach(function (key) { pm.environment.unset(key); });", ...newServer('srvProLife'), ...newServer('srvOther')],
			test: accepted('GetServerTokenReceiver', [
				'const ids = []; (payload.groups || []).forEach(function (g) { (g.entries || []).forEach(function (e) { ids.push(e.permissionId); }); });',
				"pm.test('the receiver permission leaves are offered', function () { pm.expect(ids).to.include('/Administration/Roles/Edit/Change'); pm.expect(ids).to.include('/Administration/Users/Edit/Change'); });",
				"pm.environment.set('srvAllScopes', JSON.stringify(ids));"
			])
		})
	]
};
for (const [product, key] of [['ProLife', 'srvProLife'], ['PbOther', 'srvOther']]){
	seedFolder.item.push(
		item(`SRV a server of ${product} registers itself`, enroll(key, product), { test: accepted('RequestServerEnrollment', pending(key)) }),
		item(`SRV su authorizes the server of ${product}`, authorize(key, '{{srvAllScopes}}'), {
			auth: '{{su_token}}',
			test: accepted('AuthorizeServerInstance', ["pm.test('authorized with every permission', function () { pm.expect(payload.success).to.eql(true); pm.expect(payload.scopes).to.include.members(JSON.parse(pm.environment.get('srvAllScopes'))); });"])
		}),
		item(`SRV the server of ${product} gets its token`, enroll(key, product), { test: accepted('RequestServerEnrollment', tokenIssued(`${key}Token`)) })
	);
}

// ---------------------------------------------------------------- 28: server tokens

const st = [];

// The actors
st.push(item('ST seed: auth su', 'query Authorization { Authorization(input: { login: "{{su_login}}", password: "{{su_password}}", productId: "Puma" }) { token userId } }', {
	pre: ["pm.environment.set('product_id', 'Puma');", "pm.environment.set('stRun', pm.variables.replaceIn('{{$guid}}').replace(/-/g, ''));", "pm.environment.set('stCard', pm.variables.replaceIn('{{$guid}}'));", "pm.environment.set('stCard2', pm.variables.replaceIn('{{$guid}}'));", "['stAddedCard', 'stToken', 'stSecondToken', 'stRemovedToken', 'stAgainToken'].forEach(function (key) { pm.environment.unset(key); });",
		...['stProbe', 'stSecond', 'stEdit', 'stAdded', 'stAdded2', 'stRemoved', 'stOther', 'stCyr'].flatMap(newServer)],
	test: [
		'const auth = pm.response.json().data.Authorization;',
		"pm.test('su authorized', function () { pm.expect(auth.token).to.be.a('string').and.not.empty; });",
		"pm.environment.set('su_token', auth.token);",
		"pm.environment.set('st_su_id', auth.userId);"
	]
}));
st.push(item('ST seed: auth an ordinary user', 'query Authorization { Authorization(input: { login: "{{pbAdminLogin}}", password: "Bound_2026!x", productId: "Puma" }) { token } }', {
	test: [
		'const auth = pm.response.json().data.Authorization;',
		"pm.test('authorized', function () { pm.expect(auth.token).to.be.a('string').and.not.empty; });",
		"pm.environment.set('stUserToken', auth.token);"
	]
}));
st.push(item('ST seed: personal token of su', 'mutation CreateToken { CreateToken(input: { userId: "{{st_su_id}}", productId: "Puma", name: "st su pat {{stRun}}", scopes: ["/StAny"] }) { token success } }', {
	auth: '{{su_token}}',
	test: accepted('CreateToken', ["pm.test('created', function () { pm.expect(payload.success).to.eql(true); });", "pm.environment.set('stSuPat', payload.token);"])
}));

// Catalog
st.push(item('ST: su adds the product to the catalog', 'mutation ConnectedProductAdd { ConnectedProductAdd(input: { id: "{{stCard}}", typeId: "ConnectedProduct", item: { id: "{{stCard}}", productId: "StProbe", name: "StProbe", description: "catalog probe" } }) { id } }', {
	auth: '{{su_token}}',
	test: accepted('ConnectedProductAdd', ["pm.test('the entry is added', function () { pm.expect(payload.id).to.eql(pm.environment.get('stCard')); });"])
}));
st.push(item('ST: the same product cannot be added twice', 'mutation ConnectedProductAdd { ConnectedProductAdd(input: { id: "{{stCard2}}", typeId: "ConnectedProduct", item: { id: "{{stCard2}}", productId: "StProbe", name: "StProbe again" } }) { id } }', { auth: '{{su_token}}', test: refused("/The product 'StProbe' is already connected/") }));
st.push(item('ST: a product needs an ID', 'mutation ConnectedProductAdd { ConnectedProductAdd(input: { id: "{{stCard2}}", typeId: "ConnectedProduct", item: { id: "{{stCard2}}", name: "No id" } }) { id } }', { auth: '{{su_token}}', test: refused("/Product-ID can.t be empty/") }));
st.push(item('ST: the catalog lists this server and the new product without a token', catalogList, {
	auth: '{{su_token}}',
	test: [
		...catalogEntry('StProbe'),
		"const own = items.find(function (i) { return i.productId === 'Puma'; });",
		"pm.test('Puma is this server', function () { pm.expect(own && own.status, JSON.stringify(items)).to.eql('This server'); });",
		"pm.test('StProbe has no token yet', function () { pm.expect(entry.status).to.eql('No token'); pm.expect(entry.productVersion).to.eql(''); });"
	]
}));
st.push(item('ST: su renames the product', 'mutation ConnectedProductUpdate { ConnectedProductUpdate(input: { id: "{{stCard}}", typeId: "ConnectedProduct", item: { id: "{{stCard}}", productId: "StProbe", name: "StProbe renamed", description: "catalog probe" } }) { id } }', {
	auth: '{{su_token}}',
	test: accepted('ConnectedProductUpdate')
}));
st.push(item('ST: the rename is stored', 'query ConnectedProductItem { ConnectedProductItem(input: { id: "{{stCard}}" }) { id productId name description } }', {
	auth: '{{su_token}}',
	test: accepted('ConnectedProductItem', ["pm.test('renamed', function () { pm.expect(payload.productId).to.eql(pm.variables.replaceIn('StProbe{{stRun}}')); pm.expect(payload.name).to.eql('StProbe renamed'); pm.expect(payload.description).to.eql('catalog probe'); });"])
}));
st.push(item('ST: the product ID cannot be changed', 'mutation ConnectedProductUpdate { ConnectedProductUpdate(input: { id: "{{stCard}}", typeId: "ConnectedProduct", item: { id: "{{stCard}}", productId: "StOther", name: "x" } }) { id } }', { auth: '{{su_token}}', test: refused('/product ID cannot be changed/') }));
st.push(item('ST: an ordinary user does not see the catalog', 'query ConnectedProductsList { ConnectedProductsList(input: { viewParams: { offset: 0, count: 1 } }) { items { id } } }', { auth: '{{stUserToken}}', test: refused('/Invalid permissions for the user/') }));
st.push(item('ST: an ordinary user does not change the catalog', 'mutation ConnectedProductUpdate { ConnectedProductUpdate(input: { id: "{{stCard}}", typeId: "ConnectedProduct", item: { id: "{{stCard}}", productId: "StProbe", name: "hacked" } }) { id } }', { auth: '{{stUserToken}}', test: refused('/Invalid permissions for the user/') }));

// The permissions a token may hold
st.push(item('ST: su reads the permissions a server may get', 'query GetServerTokenReceiver { GetServerTokenReceiver { productId groups { groupId entries { permissionId } } } }', {
	auth: '{{su_token}}',
	test: accepted('GetServerTokenReceiver', [
		'const ids = []; (payload.groups || []).forEach(function (g) { (g.entries || []).forEach(function (e) { ids.push(e.permissionId); }); });',
		"pm.test('this server receives', function () { pm.expect(payload.productId).to.eql('Puma'); });",
		"pm.test('the receiver offers separate product and organization administration scopes', function () { pm.expect(ids).to.include.members(['/Administration/Users/View', '/Administration/Roles/Edit/Change', '/OrganizationManagement/View', '/OrganizationManagement/Groups/View', '/OrganizationManagement/Groups/Edit/Add', '/OrganizationManagement/Groups/Edit/Change', '/OrganizationManagement/Roles/Edit/Add', '/OrganizationManagement/Roles/Edit/Change']); });"
	])
}));
st.push(item('ST: an ordinary user does not read the permissions', 'query GetServerTokenReceiver { GetServerTokenReceiver { productId } }', { auth: '{{stUserToken}}', test: refused(superuserOnly) }));
st.push(item('ST: anonymous does not read the permissions', 'query GetServerTokenReceiver { GetServerTokenReceiver { productId } }', { test: refused(superuserOnly) }));

// A server registers itself and waits
st.push(item('ST: a server of StProbe registers itself and waits', enroll('stProbe', 'StProbe'), {
	test: accepted('RequestServerEnrollment', [...pending('stProbe'), "pm.test('for its product', function () { pm.expect(payload.clientProductId).to.eql(pm.variables.replaceIn('StProbe{{stRun}}')); });"])
}));
st.push(item('ST: asking again it still waits with the same code', enroll('stProbe', 'StProbe'), {
	test: accepted('RequestServerEnrollment', ["pm.test('the same code', function () { pm.expect(payload.status).to.eql('Pending'); pm.expect(payload.verificationCode).to.eql(pm.environment.get('stProbeCode')); });"])
}));
st.push(item('ST: the instance of a server is not taken with another secret', enroll('stProbe', 'StProbe').replace('{{stProbeSecret}}', '{{stOtherSecret}}'), { test: refused('/Another server is registered with this instance ID/') }));
st.push(item('ST: a product ID with a dash is refused', enroll('stOther', 'St-Probe'), { test: refused('/The product ID consists of letters, digits/') }));
st.push(item('ST: an instance ID that is no UUID is refused', enroll('stOther', 'StProbe').replace('{{stOtherInstanceId}}', 'not-a-uuid'), { test: refused('/The instance ID is not a UUID/') }));
st.push(item('ST: a short secret is refused', enroll('stOther', 'StProbe').replace('{{stOtherSecret}}', '0123456789'), { test: refused('/The secret of the server is too short/') }));
st.push(item('ST: a server of this server itself is refused', enroll('stOther', 'Puma'), { test: refused('/A server token is issued to the server of another product/') }));
st.push(item('ST: su sees the waiting server with its code', listInstances('StProbe'), {
	auth: '{{su_token}}',
	test: accepted('GetServerInstanceList', [
		"const server = (payload.instances || []).find(function (i) { return i.id === pm.environment.get('stProbeInstanceId'); });",
		"pm.test('pending with the code the server got', function () { pm.expect(server, JSON.stringify(payload.instances)).to.include({ status: 'Pending', instanceName: 'stProbe', hostName: 'postman', verificationCode: pm.environment.get('stProbeCode') }); pm.expect(server.productName).to.eql('StProbe server'); pm.expect(server.tokenCreatedAt).to.not.be.ok; });",
		"pm.test('the refused requests registered nothing', function () { pm.expect(payload.instances.map(function (i) { return i.id; })).to.not.include(pm.environment.get('stOtherInstanceId')); });"
	])
}));
st.push(item('ST: an ordinary user does not see the servers', listInstances('StProbe'), { auth: '{{stUserToken}}', test: refused(superuserOnly) }));
st.push(item('ST: a personal token of su does not see the servers', listInstances('StProbe'), { auth: '{{stSuPat}}', test: refused(superuserOnly) }));

// The administrator authorizes it
st.push(item('ST: an ordinary user does not authorize', authorize('stProbe', '[]'), { auth: '{{stUserToken}}', test: refused(superuserOnly) }));
st.push(item('ST: anonymous does not authorize', authorize('stProbe', '[]'), { test: refused(superuserOnly) }));
st.push(item('ST: a personal token of su does not authorize', authorize('stProbe', '[]'), { auth: '{{stSuPat}}', test: refused(superuserOnly) }));
st.push(item('ST: an unknown permission is refused', authorize('stProbe', '["/StNoSuchPermission"]'), { auth: '{{su_token}}', test: refused("/The permission '\\/StNoSuchPermission' cannot be given to a server token/") }));
st.push(item('ST: a permission outside the receiver tree is refused', authorize('stProbe', '["/StProbe/View"]'), { auth: '{{su_token}}', test: refused("/The permission '\\/StProbe\\/View' cannot be given to a server token/") }));
st.push(item('ST: an unknown server is not authorized', unknownId(authorize('stProbe', '[]'), 'stProbe'), { auth: '{{su_token}}', test: refused('/is not registered/') }));
st.push(item('ST: su authorizes the server with the view of users', authorize('stProbe', '["/Administration/Users/View"]'), {
	auth: '{{su_token}}',
	test: accepted('AuthorizeServerInstance', ["pm.test('only the requested permission is held', function () { pm.expect(payload.success).to.eql(true); pm.expect(payload.scopes).to.have.members(['/Administration/Users/View']); });"])
}));
st.push(item('ST: an authorized server is not authorized again', authorize('stProbe', '[]'), { auth: '{{su_token}}', test: refused('/The server is authorized already/') }));
st.push(item('ST: the server gets its token at its next request', enroll('stProbe', 'StProbe'), { test: accepted('RequestServerEnrollment', tokenIssued('stToken')) }));
st.push(item('ST: a server holding its token gets no other', enroll('stProbe', 'StProbe', ', tokenHash: "{{stTokenHash}}"'), {
	pre: ["pm.environment.set('stTokenHash', CryptoJS.SHA256(pm.environment.get('stToken')).toString());"],
	test: accepted('RequestServerEnrollment', ["pm.test('authorized, no new token', function () { pm.expect(payload.status).to.eql('Authorized'); pm.expect(payload.token).to.not.exist; });"])
}));
st.push(item('ST: the catalog shows a product that has never connected', catalogList, {
	auth: '{{su_token}}',
	test: [...catalogEntry('StProbe'), "pm.test('never connected', function () { pm.expect(entry.status).to.eql('Never connected'); pm.expect(entry.tokenCreatedAt).to.match(/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/); pm.expect(new Date(entry.tokenCreatedAt).toISOString()).to.eql(entry.tokenCreatedAt.slice(0, -1) + '.000Z'); pm.expect(entry.lastUsedAt).to.eql(undefined); });"]
}));
st.push(item('ST: a second server of StProbe registers itself', enroll('stSecond', 'StProbe'), { test: accepted('RequestServerEnrollment', pending('stSecond')) }));
st.push(item('ST: su authorizes the second server without permissions', authorize('stSecond', '[]'), {
	auth: '{{su_token}}',
	test: accepted('AuthorizeServerInstance', ["pm.test('empty scopes grant no product permissions', function () { pm.expect(payload.scopes).to.eql([]); });"])
}));
st.push(item('ST: the second server gets a token of its own', enroll('stSecond', 'StProbe'), {
	test: accepted('RequestServerEnrollment', [...tokenIssued('stSecondToken'), "pm.test('another token than the first server', function () { pm.expect(payload.token).to.not.eql(pm.environment.get('stToken')); });"])
}));
st.push(item('ST: a third server registers itself', enroll('stEdit', 'StProbe'), { test: accepted('RequestServerEnrollment', pending('stEdit')) }));
st.push(item('ST: an edit permission brings its view permission', authorize('stEdit', '["/Administration/Roles/Edit"]'), {
	auth: '{{su_token}}',
	test: accepted('AuthorizeServerInstance', ["pm.test('Roles/Edit expands to its leaves and requires Roles/View', function () { pm.expect(payload.scopes).to.have.members(['/Administration/Roles/View', '/Administration/Roles/Edit/Add', '/Administration/Roles/Edit/Change', '/Administration/Roles/Edit/Remove']); });"])
}));
st.push(item('ST: the list shows the servers of the product', listInstances('StProbe'), {
	auth: '{{su_token}}',
	test: accepted('GetServerInstanceList', [
		'const byId = {}; (payload.instances || []).forEach(function (i) { byId[i.id] = i; });',
		"pm.test('the three servers of StProbe', function () { pm.expect(Object.keys(byId)).to.have.members([pm.environment.get('stProbeInstanceId'), pm.environment.get('stSecondInstanceId'), pm.environment.get('stEditInstanceId')]); });",
		"pm.test('a server names its products and its permissions', function () { const first = byId[pm.environment.get('stProbeInstanceId')]; pm.expect(first.clientProductId).to.eql(pm.variables.replaceIn('StProbe{{stRun}}')); pm.expect(first.status).to.eql('Authorized'); pm.expect(first.scopes).to.eql(['/Administration/Users/View']); pm.expect(first.tokenCreatedAt).to.not.be.empty; pm.expect(first.tokenLastUsedAt).to.not.be.ok; });"
	])
}));
st.push(item('ST: ValidateToken names both products', 'query ValidateToken { ValidateToken(input: { token: "{{stToken}}" }) { valid userId productId clientProductId scopes } }', {
	auth: '{{su_token}}',
	test: accepted('ValidateToken', ["pm.test('a token of the server of StProbe for Puma, owned by nobody', function () { pm.expect(payload.valid).to.eql(true); pm.expect(payload.productId).to.eql('Puma'); pm.expect(payload.clientProductId).to.eql(pm.variables.replaceIn('StProbe{{stRun}}')); pm.expect(payload.userId || '').to.eql(''); });"])
}));

// Using the token: the server alone
st.push(item('ST: the server reads what is open to everybody', appInfo, {
	server: '{{stToken}}',
	test: accepted('GetApplicationInfo', ["pm.test('Puma answers', function () { pm.expect(payload.applicationId).to.eql('Puma'); });"])
}));
st.push(item('ST: the catalog shows the product online once its server is heard', catalogList, {
	auth: '{{su_token}}',
	test: [...catalogEntry('StProbe'), "pm.test('online', function () { pm.expect(entry.status).to.eql('Online'); pm.expect(entry.lastUsedAt).to.match(/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/); const lastUsedAt = new Date(entry.lastUsedAt); pm.expect(lastUsedAt.toISOString()).to.eql(entry.lastUsedAt.slice(0, -1) + '.000Z'); pm.expect(lastUsedAt.getTime()).to.be.at.least(Date.parse(entry.tokenCreatedAt)); });"]
}));
st.push(item('ST: a service principal reads with its own view permission', readUsers, {
	auth: '{{stToken}}', product: 'StProbe',
	test: accepted('UsersList', ["pm.test('the ordinary user is read', function () { pm.expect(payload.items.map(function (i) { return i.id; })).to.eql([pm.environment.get('pbAdmin')]); });"])
}));
st.push(item('ST: a reading outside the permissions is refused', readRoles, { auth: '{{stToken}}', product: 'StProbe', test: refused("/Invalid permissions for the user 'StProbe'/") }));
st.push(item('ST: a change outside the permissions is refused', 'mutation UserAdd { UserAdd(input: { id: "{{stCard2}}", typeId: "User", productId: "StProbe", item: { username: "st" } }) { id } }', { auth: '{{stToken}}', product: 'StProbe', test: refused("/Invalid permissions for the user 'StProbe'/") }));
st.push(item('ST: a collection read follows the view permission of the collection', 'query GetElementIds { GetElementIds(input: { collectionId: "Roles", offset: 0, count: 1 }) { elementIds } }', { auth: '{{stToken}}', product: 'StProbe', test: refused("/Invalid permissions for the user 'StProbe'/") }));
// What a server asks with no user at hand: the group a document names, the contracts of an organization and of a person
const readGroup = 'query GetObjectData { GetObjectData(input: { collectionId: "Groups", objectId: "{{stGroupId}}" }) { objectData } }';
const relatedTenants = 'query GetRelatedTenants { GetRelatedTenants(input: { tenantId: "{{stOrgId}}" }) { tenantName relatedTenants { tenantId } errorMessage } }';
const personalTargets = (input) => `query GetPersonalShareTargets { GetPersonalShareTargets(input: { ${input} }) { relatedTenants { tenantId } errorMessage } }`;
const answeredWith = (command, message) => accepted(command, [`pm.test('refused by the command', function () { pm.expect(payload.errorMessage).to.match(new RegExp(${jsString(message)})); });`]);

st.push(item('ST: a command without its input is refused', 'mutation CreateTenant { CreateTenant { tenantId errorMessage } }', { auth: '{{su_token}}', test: refused('/Bad request/') }));
st.push(item('ST seed: an organization', 'mutation CreateTenant { CreateTenant(input: { name: "st organization {{stRun}}" }) { tenantId errorMessage } }', {
	auth: '{{su_token}}',
	test: accepted('CreateTenant', ["pm.test('created', function () { pm.expect(payload.tenantId, payload.errorMessage).to.not.be.empty; });", "pm.environment.set('stOrgId', payload.tenantId);"])
}));
// The session goes on with a new token
const enterOrganization = (name, tenantId) => item(name, `mutation SelectTenant { SelectTenant(input: { tenantId: "${tenantId}" }) { ok userSession { accessToken } errorMessage } }`, {
	auth: '{{su_token}}',
	test: accepted('SelectTenant', ["pm.test('switched', function () { pm.expect(payload.ok, payload.errorMessage).to.eql(true); });", "pm.environment.set('su_token', payload.userSession.accessToken);"])
});

st.push(enterOrganization('ST seed: su enters the organization', '{{stOrgId}}'));
st.push(item('ST seed: a group of the organization', 'mutation GroupAdd { GroupAdd(input: { id: "{{stGroupId}}", typeId: "Group", productId: "Puma", item: { id: "{{stGroupId}}", productId: "Puma", name: "st group {{stRun}}", description: "", roles: [], users: [], parentGroups: [] } }) { id } }', {
	auth: '{{su_token}}',
	pre: ["pm.environment.set('stGroupId', require('uuid').v4());"],
	test: accepted('GroupAdd', ["pm.test('added', function () { pm.expect(payload.id).to.eql(pm.environment.get('stGroupId')); });"])
}));
st.push(enterOrganization('ST seed: su leaves the organization', ''));
st.push(item('ST: a server without the view of groups does not read the group of an organization', readGroup, { auth: '{{stToken}}', product: 'StProbe', test: refused('/Object does not exist/') }));
st.push(item('ST: su gives the server the view of groups', updateScopes('stProbe', '["/Administration/Users/View", "/Administration/Groups/View"]'), { auth: '{{su_token}}', test: success('UpdateServerInstanceScopes', 'given') }));
st.push(item('ST: the server reads the group of an organization by its ID', readGroup, {
	auth: '{{stToken}}', product: 'StProbe',
	test: accepted('GetObjectData', ["pm.test('the group is read', function () { pm.expect(payload.objectData).to.not.be.empty; });"])
}));
st.push(item('ST: the list of the groups has none of an organization for the server', 'query GetElementIds { GetElementIds(input: { collectionId: "Groups", offset: 0, count: -1 }) { elementIds } }', {
	auth: '{{stToken}}', product: 'StProbe',
	test: accepted('GetElementIds', ["pm.test('not listed', function () { pm.expect(payload.elementIds || []).to.not.include(pm.environment.get('stGroupId')); });"])
}));
st.push(item('ST: the server does not remove the group', 'mutation RemoveElements { RemoveElements(input: { collectionId: "Groups", elementIds: ["{{stGroupId}}"] }) { success } }', { auth: '{{stToken}}', product: 'StProbe', test: refused("/Invalid permissions for the user 'StProbe'/") }));
st.push(item('ST: a request the server forwards for nobody does not read the group', readGroup, { server: '{{stToken}}', test: refused('/Object does not exist/') }));
st.push(item('ST: an ordinary user does not read the group of an organization', readGroup, { auth: '{{stUserToken}}', test: refused('/Object does not exist/') }));
st.push(item('ST: the server reads the contracts of an organization', relatedTenants, {
	auth: '{{stToken}}', product: 'StProbe',
	test: accepted('GetRelatedTenants', ["pm.test('answered', function () { pm.expect(payload.errorMessage || '').to.eql(''); pm.expect(payload.relatedTenants || []).to.eql([]); });"])
}));
st.push(item('ST: an ordinary user does not read them', relatedTenants, { auth: '{{stUserToken}}', test: answeredWith('GetRelatedTenants', 'outside current user scope') }));
st.push(item('ST: a request the server forwards for nobody does not read them', relatedTenants, { server: '{{stToken}}', test: answeredWith('GetRelatedTenants', 'unauthenticated') }));
st.push(item('ST: the server reads the contracts of the user it names', personalTargets('userId: "{{pbAdmin}}"'), {
	auth: '{{stToken}}', product: 'StProbe',
	test: accepted('GetPersonalShareTargets', ["pm.test('answered', function () { pm.expect(payload.errorMessage || '').to.eql(''); pm.expect(payload.relatedTenants || []).to.eql([]); });"])
}));
st.push(item('ST: the server has to name the user', personalTargets(''), { auth: '{{stToken}}', product: 'StProbe', test: answeredWith('GetPersonalShareTargets', 'The user is required') }));
st.push(item('ST: nobody else is asked for a user by its ID', personalTargets('userId: "{{pbAdmin}}"'), { test: answeredWith('GetPersonalShareTargets', 'Nobody is signed in') }));
st.push(item('ST: su takes the view of groups away', updateScopes('stProbe', '["/Administration/Users/View"]'), { auth: '{{su_token}}', test: success('UpdateServerInstanceScopes', 'taken') }));
st.push(item('ST cleanup: su removes the organization', 'mutation RemoveTenant { RemoveTenant(input: { tenantId: "{{stOrgId}}" }) { success errorMessage } }', { auth: '{{su_token}}', test: success('RemoveTenant', 'removed') }));

st.push(item('ST: empty scopes do not read protected users', readUsers, { auth: '{{stSecondToken}}', product: 'StProbe', test: refused("/Invalid permissions for the user 'StProbe'/") }));
st.push(item('ST: a service without organization creation permission cannot create one', 'mutation CreateTenant { CreateTenant(input: { name: "st forbidden organization" }) { tenantId errorMessage } }', {
	auth: '{{stToken}}', product: 'StProbe',
	test: accepted('CreateTenant', ["pm.test('organization creation refused', function () { pm.expect(payload.tenantId || '').to.eql(''); pm.expect(payload.errorMessage).to.eql('Permission denied: /OrganizationManagement/Add'); });"])
}));
st.push(item('ST: an anonymous forwarded request has no service principal', readUsers, { server: '{{stToken}}', test: refused("/Invalid permissions for the user ''/") }));
st.push(item('ST: a server does not authorize servers', authorize('stEdit', '[]'), { auth: '{{stToken}}', product: 'StProbe', test: refused(superuserOnly) }));
st.push(item('ST: a server validates a token without an extra scope', 'query ValidateToken { ValidateToken(input: { token: "{{stSecondToken}}" }) { valid clientProductId } }', {
	auth: '{{stSecondToken}}', product: 'StProbe',
	test: accepted('ValidateToken', ["pm.test('the token is validated for the connected product', function () { pm.expect(payload.valid).to.eql(true); pm.expect(payload.clientProductId).to.eql(pm.variables.replaceIn('StProbe{{stRun}}')); });"])
}));
st.push(item('ST: the token is refused under the header of another product', appInfo, { server: '{{stToken}}', product: 'PbOther', status: 403, test: refused("/The token of the server is not the token of the product 'PbOther'/") }));
st.push(item('ST: the token is refused under the header of Puma', appInfo, { server: '{{stToken}}', product: 'Puma', status: 403, test: refused("/The token of the server is not the token of the product 'Puma'/") }));
st.push(item('ST: a value that is no token is refused', appInfo, { server: 'not-a-token', status: 403, test: refused('/The token of the server is not valid/') }));
st.push(item('ST: an unknown token is refused', appInfo, { server: 'imt_srv_000000000000000000000000000000', status: 403, test: refused('/Invalid personal access token/') }));
st.push(item('ST: a server token as the token of its own requests is refused for another product', appInfo, { auth: '{{stToken}}', bare: true, product: 'PbOther', status: 403, test: refused('/The personal access token is not valid for this product/') }));

// The token of a user travelling with the token of the server
// A PAT carries an explicit boundary; its scopes must include the receiver leaves used by both positive probes.
st.push(item('ST seed: personal token of su for StProbe', 'mutation CreateToken { CreateToken(input: { userId: "{{st_su_id}}", productId: "StProbe", name: "st su pat for StProbe", scopes: ["/Administration/Users/View", "/Administration/Roles/View"] }) { token success } }', {
	auth: '{{su_token}}',
	test: accepted('CreateToken', ["pm.test('created', function () { pm.expect(payload.success).to.eql(true); });", "pm.environment.set('stProbePat', payload.token);"])
}));
st.push(item('ST seed: personal token of su for PbOther', 'mutation CreateToken { CreateToken(input: { userId: "{{st_su_id}}", productId: "PbOther", name: "st su pat for PbOther", scopes: ["/Administration"] }) { token success } }', {
	auth: '{{su_token}}',
	test: accepted('CreateToken', ["pm.test('created', function () { pm.expect(payload.success).to.eql(true); });", "pm.environment.set('stOtherPat', payload.token);"])
}));
st.push(item('ST: a personal token comes through the server of its product', readUsers, {
	auth: '{{stProbePat}}', bare: true, server: '{{stToken}}',
	test: accepted('UsersList', ["pm.test('the ordinary user is read within both token boundaries', function () { pm.expect(payload.items.map(function (i) { return i.id; })).to.eql([pm.environment.get('pbAdmin')]); });"])
}));
st.push(item('ST: the permissions of the server bound even a superuser PAT', readRoles, { auth: '{{stProbePat}}', bare: true, server: '{{stToken}}', test: refused('/Invalid permissions for the user/') }));
st.push(item('ST seed: superuser session opened through the product server', 'query Authorization { Authorization(input: { login: "{{su_login}}", password: "{{su_password}}", productId: "StProbe" }) { token } }', {
	server: '{{stToken}}', product: 'StProbe',
	test: accepted('Authorization', ["pm.test('the product session is issued', function () { pm.expect(payload.token).to.be.a('string').and.not.empty; });", "pm.environment.set('stForwardedSuToken', payload.token);"])
}));
st.push(item('ST: a forwarded superuser session reads within the server boundary', readUsers, {
	auth: '{{stForwardedSuToken}}', server: '{{stToken}}', product: 'StProbe',
	test: accepted('UsersList', ["pm.test('the granted view permission works', function () { pm.expect(payload.items.map(function (i) { return i.id; })).to.eql([pm.environment.get('pbAdmin')]); });"])
}));
st.push(item('ST: a forwarded superuser session is not a global administrator', readRoles, { auth: '{{stForwardedSuToken}}', server: '{{stToken}}', product: 'StProbe', test: refused('/Invalid permissions for the user/') }));
st.push(item('ST: a forwarded superuser session cannot authorize servers', authorize('stEdit', '[]'), { auth: '{{stForwardedSuToken}}', server: '{{stToken}}', product: 'StProbe', test: refused(superuserOnly) }));
st.push(item('ST: a personal token of another product does not come through this server', readUsers, { auth: '{{stOtherPat}}', bare: true, server: '{{stToken}}', status: 403, test: refused('/The personal access token is not for the product of the server/') }));
st.push(item('ST: a personal token of Puma does not come through the server of another product', readUsers, { auth: '{{stSuPat}}', server: '{{stToken}}', status: 403, test: refused('/The personal access token is not for the product of the server/') }));
st.push(item('ST: a personal token of another product is refused without the token of its server', readUsers, { auth: '{{stProbePat}}', bare: true, status: 403, test: refused('/StProbe{{stRun}} is not connected to Puma: its server has no valid server token/') }));
st.push(item('ST: the same with the header of its product', readUsers, { auth: '{{stProbePat}}', bare: true, product: 'StProbe', status: 403, test: refused('/StProbe{{stRun}} is not connected to Puma: its server has no valid server token/') }));

// Another product without the token of its server
st.push(item('ST: a superuser session works for another product', readRoles, {
	auth: '{{su_token}}', product: 'StProbe',
	test: accepted('RolesList', ["pm.test('the console of Puma administers the product', function () { pm.expect(payload.items).to.be.an('array'); });"])
}));
st.push(item('ST: a personal token of su does not work for another product', readRoles, { auth: '{{stSuPat}}', product: 'StProbe', status: 403, test: refused('/The personal access token is not valid for this product/') }));
st.push(item('ST: an ordinary user does not work for another product', readRoles, { auth: '{{stUserToken}}', product: 'StProbe', status: 403, test: refused('/StProbe{{stRun}} is not connected to Puma: its server has no valid server token/') }));
st.push(item('ST: anonymous does not work for another product', appInfo, { product: 'StProbe', status: 403, test: refused('/StProbe{{stRun}} is not connected to Puma: its server has no valid server token/') }));

// The permissions change while the token is in use
st.push(item('ST: su gives the server the view of roles', updateScopes('stProbe', '["/Administration/Users/View", "/Administration/Roles/View"]'), {
	auth: '{{su_token}}',
	test: accepted('UpdateServerInstanceScopes', ["pm.test('changed', function () { pm.expect(payload.success).to.eql(true); pm.expect(payload.scopes).to.have.members(['/Administration/Users/View', '/Administration/Roles/View']); });"])
}));
st.push(item('ST: the new permission takes effect at once', readRoles, {
	auth: '{{stProbePat}}', bare: true, server: '{{stToken}}',
	test: accepted('RolesList', ["pm.test('the roles are read', function () { pm.expect(payload.items).to.be.an('array'); });"])
}));
st.push(item('ST: su takes the view of users away', updateScopes('stProbe', '["/Administration/Roles/View"]'), {
	auth: '{{su_token}}',
	test: accepted('UpdateServerInstanceScopes', ["pm.test('changed', function () { pm.expect(payload.scopes).to.have.members(['/Administration/Roles/View']); });"])
}));
st.push(item('ST: the removed permission is refused at once', readUsers, { auth: '{{stProbePat}}', bare: true, server: '{{stToken}}', test: refused('/Invalid permissions for the user/') }));
st.push(item('ST: an unknown permission is not given', updateScopes('stProbe', '["/StNoSuchPermission"]'), { auth: '{{su_token}}', test: refused("/The permission '\\/StNoSuchPermission' cannot be given to a server token/") }));
st.push(item('ST: the permissions of an unknown server are not changed', unknownId(updateScopes('stProbe', '[]'), 'stProbe'), { auth: '{{su_token}}', test: refused('/is not registered/') }));
st.push(item('ST: an ordinary user does not change the permissions', updateScopes('stProbe', '[]'), { auth: '{{stUserToken}}', test: refused(superuserOnly) }));

// The permissions of this server given to the products
st.push(item('ST: the server of a product reads the permissions of Puma for its roles', 'query GetServerTokenFeatures { GetServerTokenFeatures { features { featureId subFeatures { featureId } } } }', {
	auth: '{{stToken}}', bare: true,
	test: accepted('GetServerTokenFeatures', ["pm.test('the administration of Puma', function () { const ids = payload.features.map(function (f) { return f.featureId; }); pm.expect(ids).to.include('Administration'); });"])
}));
st.push(item('ST: a superuser session does not read them', 'query GetServerTokenFeatures { GetServerTokenFeatures { features { featureId } } }', { auth: '{{su_token}}', test: refused('/The permissions of Puma are given only to a product server with a valid server token/') }));
st.push(item('ST: anonymous does not read them', 'query GetServerTokenFeatures { GetServerTokenFeatures { features { featureId } } }', { test: refused('/The permissions of Puma are given only to a product server with a valid server token/') }));

// Publishing the permissions of a product
st.push(item('ST: the server of the product publishes its permissions with empty scopes', publish('StProbe', '7.1.0'), {
	auth: '{{stSecondToken}}', bare: true,
	test: accepted('PublishProductPermissions', ["pm.test('stored', function () { pm.expect(payload.success).to.eql(true); pm.expect(payload.changed).to.eql(true); });"])
}));
st.push(item('ST: the same tree again changes nothing', publish('StProbe', '7.1.0'), {
	auth: '{{stToken}}', bare: true,
	test: accepted('PublishProductPermissions', ["pm.test('unchanged', function () { pm.expect(payload.success).to.eql(true); pm.expect(payload.changed).to.eql(false); });"])
}));
st.push(item('ST: a server does not publish for another product', publish('StOther', '1'), { auth: '{{stToken}}', bare: true, test: refused("/The permissions of the product 'StOther' are published by its server only/") }));
st.push(item('ST: a forwarded request does not publish', publish('StProbe', '7.1.1'), { server: '{{stToken}}', test: refused("/The permissions of the product 'StProbe' are published by its server only/") }));
st.push(item('ST: su does not publish for a product', publish('StProbe', '7.1.1'), { auth: '{{su_token}}', test: refused("/The permissions of the product 'StProbe' are published by its server only/") }));
st.push(item('ST: the catalog shows the published version', catalogList, {
	auth: '{{su_token}}',
	test: [...catalogEntry('StProbe'), "pm.test('version 7.1.0', function () { pm.expect(entry.productVersion).to.eql('7.1.0'); });"]
}));
st.push(item('ST: su reads the published permissions with those of Puma', 'query GetProductPermissions { GetProductPermissions(input: { productId: "StProbe" }) { groups { groupId entries { permissionId } } } }', {
	auth: '{{su_token}}',
	test: accepted('GetProductPermissions', [
		'const ids = []; (payload.groups || []).forEach(function (g) { (g.entries || []).forEach(function (e) { ids.push(e.permissionId); }); });',
		"pm.test('the published tree', function () { pm.expect(ids).to.include('/StProbe/View'); });",
		"pm.test('the administration of Puma for the roles of the product', function () { pm.expect(ids.filter(function (id) { return id.indexOf('/Administration/') === 0; })).to.not.be.empty; });"
	])
}));

// Rejecting a server
st.push(item('ST: an unknown server is not rejected', unknownId(byId('RejectServerInstance', 'stSecond'), 'stSecond'), { auth: '{{su_token}}', test: refused('/is not registered/') }));
st.push(item('ST: an ordinary user does not reject', byId('RejectServerInstance', 'stSecond'), { auth: '{{stUserToken}}', test: refused(superuserOnly) }));
st.push(item('ST: su rejects the second server', byId('RejectServerInstance', 'stSecond'), { auth: '{{su_token}}', test: success('RejectServerInstance', 'rejected') }));
st.push(item('ST: the token of a rejected server is refused at once', appInfo, { server: '{{stSecondToken}}', status: 403, test: refused('/Invalid personal access token/') }));
st.push(item('ST: the token of a rejected server is reported invalid', 'query ValidateToken { ValidateToken(input: { token: "{{stSecondToken}}" }) { valid } }', {
	auth: '{{su_token}}',
	test: accepted('ValidateToken', ["pm.test('invalid', function () { pm.expect(payload.valid).to.eql(false); });"])
}));
st.push(item('ST: the permissions of a rejected server are not changed', updateScopes('stSecond', '[]'), { auth: '{{su_token}}', test: refused('/The server is not authorized/') }));
st.push(item('ST: the rejected server is told so and gets no token', enroll('stSecond', 'StProbe'), {
	test: accepted('RequestServerEnrollment', ["pm.test('rejected, no token', function () { pm.expect(payload.status).to.eql('Rejected'); pm.expect(payload.token).to.not.exist; });"])
}));
st.push(item('ST: the list marks the rejected server', listInstances('StProbe'), {
	auth: '{{su_token}}',
	test: accepted('GetServerInstanceList', [
		'const byId = {}; (payload.instances || []).forEach(function (i) { byId[i.id] = i; });',
		"pm.test('rejected without a token, the first one in use', function () { const second = byId[pm.environment.get('stSecondInstanceId')]; const first = byId[pm.environment.get('stProbeInstanceId')]; pm.expect(second.status).to.eql('Rejected'); pm.expect(second.tokenCreatedAt).to.not.be.ok; pm.expect(first.status).to.eql('Authorized'); pm.expect(first.tokenLastUsedAt).to.not.be.empty; });"
	])
}));
// The servers as a collection: filter, search and sorting by the columns only
st.push(item('ST: the collection lists the servers of the product of the header', instancesList('{ sortingInfo: [{ fieldId: "instanceName", sortingOrder: "ASC" }] }'), {
	auth: '{{su_token}}', pre: ofProduct('StProbe'),
	test: accepted('ServerInstancesList', [...listedNames,
		"pm.test('the three servers, sorted by their names', function () { pm.expect(names, JSON.stringify(payload.items)).to.eql(['stEdit', 'stProbe', 'stSecond']); });",
		"const second = payload.items.find(function (i) { return i.instanceName === 'stSecond'; });",
		"pm.test('a row has its state and times', function () { pm.expect(second.status).to.eql('Rejected'); pm.expect(second.typeId).to.eql('ServerInstance'); pm.expect(second.clientProductId).to.eql(pm.variables.replaceIn('StProbe{{stRun}}')); pm.expect(new Date(second.lastSeenAt).getTime()).to.be.at.least(new Date(second.firstSeenAt).getTime()); });"
	])
}));
st.push(item('ST: the collection sorts descending', instancesList('{ sortingInfo: [{ fieldId: "instanceName", sortingOrder: "DESC" }] }'), {
	auth: '{{su_token}}', pre: ofProduct('StProbe'),
	test: onlyNames('reversed', ['stSecond', 'stProbe', 'stEdit'])
}));
st.push(item('ST: the collection filters the rejected servers', instancesList(fieldFilter('Status', 'Rejected')), {
	auth: '{{su_token}}', pre: ofProduct('StProbe'),
	test: onlyNames('only the rejected one', ['stSecond'])
}));
st.push(item('ST: the collection filters the authorized servers', instancesList(fieldFilter('status', 'Authorized').replace('}] } }', '}] }, sortingInfo: [{ fieldId: "instanceName", sortingOrder: "ASC" }] }')), {
	auth: '{{su_token}}', pre: ofProduct('StProbe'),
	test: onlyNames('the two authorized ones, the field in any case', ['stEdit', 'stProbe'])
}));
st.push(item('ST: the collection filters by the product without the header', instancesList(fieldFilter('ClientProductId', 'StProbe').replace('}] } }', '}] }, sortingInfo: [{ fieldId: "instanceName", sortingOrder: "ASC" }] }')), {
	auth: '{{su_token}}',
	test: onlyNames('the servers of the product', ['stEdit', 'stProbe', 'stSecond'])
}));
st.push(item('ST: the collection searches the names in any case', instancesList('{ textFilter: { text: "STED", fieldIds: ["instanceName"] } }'), {
	auth: '{{su_token}}', pre: ofProduct('StProbe'),
	test: onlyNames('found by a part of the name', ['stEdit'])
}));
st.push(item('ST: the collection takes the search text literally', instancesList('{ textFilter: { text: "st%", fieldIds: ["instanceName"] } }'), {
	auth: '{{su_token}}', pre: ofProduct('StProbe'),
	test: onlyNames('a wildcard finds nothing', [])
}));
// A name in other letters than Latin is found as typed, on PostgreSQL and on SQLite
st.push(item('ST: a server with a Cyrillic name registers itself', enroll('stCyr', 'StCyr').replace('instanceName: "stCyr"', 'instanceName: "Сервер Москва"'), { test: accepted('RequestServerEnrollment', pending('stCyr')) }));
st.push(item('ST: the collection finds a Cyrillic name as typed', instancesList('{ textFilter: { text: "Москва", fieldIds: ["instanceName"] } }'), {
	auth: '{{su_token}}', pre: ofProduct('StCyr'),
	test: onlyNames('found by a part of the name', ['Сервер Москва'])
}));
st.push(item('ST cleanup: su removes the server with the Cyrillic name', byId('RemoveServerInstance', 'stCyr'), { auth: '{{su_token}}', test: success('RemoveServerInstance', 'removed') }));
st.push(item('ST: the collection finds nothing by a field that is no column', instancesList(fieldFilter('verificationCode', 'x')), {
	auth: '{{su_token}}', pre: ofProduct('StProbe'),
	test: onlyNames('no rows', [])
}));
st.push(item('ST: the header keeps the servers of another product out', instancesList(), {
	auth: '{{su_token}}', pre: ofProduct('StOther'),
	test: onlyNames('no servers of StProbe', [])
}));
st.push(item('ST: an ordinary user does not list the servers', instancesList(), { auth: '{{stUserToken}}', test: refused('/Invalid permissions for the user/') }));
st.push(item('ST: a personal token of su does not list the servers', instancesList(), { auth: '{{stSuPat}}', test: refused('/Invalid permissions for the user/') }));
st.push(item('ST: anonymous does not list the servers', instancesList(), { test: refused("/Invalid permissions for the user ''/") }));
st.push(item('ST: su authorizes the rejected server again', authorize('stSecond', '[]'), { auth: '{{su_token}}', test: success('AuthorizeServerInstance', 'authorized') }));
st.push(item('ST: the server gets a new token', enroll('stSecond', 'StProbe'), {
	test: accepted('RequestServerEnrollment', [...tokenIssued('stAgainToken'), "pm.test('not the revoked one', function () { pm.expect(payload.token).to.not.eql(pm.environment.get('stSecondToken')); });"])
}));
st.push(item('ST: the new token works', appInfo, {
	server: '{{stAgainToken}}',
	test: accepted('GetApplicationInfo', ["pm.test('Puma answers', function () { pm.expect(payload.applicationId).to.eql('Puma'); });"])
}));

// Removing a server
st.push(item('ST: an ordinary user does not remove', byId('RemoveServerInstance', 'stSecond'), { auth: '{{stUserToken}}', test: refused(superuserOnly) }));
st.push(item('ST: su removes the second server', byId('RemoveServerInstance', 'stSecond'), { auth: '{{su_token}}', test: success('RemoveServerInstance', 'removed') }));
st.push(item('ST: the list has no removed server', listInstances('StProbe'), {
	auth: '{{su_token}}',
	test: accepted('GetServerInstanceList', [
		'const ids = (payload.instances || []).map(function (i) { return i.id; });',
		"pm.test('gone, the others stay', function () { pm.expect(ids).to.not.include(pm.environment.get('stSecondInstanceId')); pm.expect(ids).to.include(pm.environment.get('stProbeInstanceId')); });"
	])
}));
st.push(item('ST: the token of a removed server is refused', appInfo, { server: '{{stAgainToken}}', status: 403, test: refused('/Invalid personal access token/') }));
st.push(item('ST: a removed server is not removed again', byId('RemoveServerInstance', 'stSecond'), { auth: '{{su_token}}', test: refused('/is not registered/') }));
st.push(item('ST: a removed server registers anew and waits', enroll('stSecond', 'StProbe'), { test: accepted('RequestServerEnrollment', pending('stSecond')) }));
st.push(item('ST: su rejects the remaining servers', byId('RejectServerInstance', 'stEdit'), {
	auth: '{{su_token}}',
	pre: ["pm.sendRequest({ url: pm.environment.get('base_url'), method: 'POST', header: { 'Content-Type': 'application/json', 'x-authentication-token': pm.environment.get('su_token'), 'productid': 'Puma' }, body: { mode: 'raw', raw: JSON.stringify({ query: 'mutation RejectServerInstance { RejectServerInstance(input: { id: \"' + pm.environment.get('stProbeInstanceId') + '\" }) { success } }' }) } }, function (err, res) { pm.environment.set('stFirstRejected', String(!err && res.json().data && res.json().data.RejectServerInstance && res.json().data.RejectServerInstance.success)); });"],
	test: accepted('RejectServerInstance', ["pm.test('both rejected', function () { pm.expect(payload.success).to.eql(true); pm.expect(pm.environment.get('stFirstRejected')).to.eql('true'); });"])
}));
st.push(item('ST: a product whose servers are all rejected has no token', catalogList, {
	auth: '{{su_token}}',
	test: [...catalogEntry('StProbe'), "pm.test('no token', function () { pm.expect(entry.status).to.eql('No token'); pm.expect(entry.productVersion).to.eql('7.1.0'); });"]
}));

// A product becomes a client when its first server is authorized
st.push(item('ST: a server of a new product registers itself', enroll('stAdded', 'StAdded'), { test: accepted('RequestServerEnrollment', pending('stAdded')) }));
st.push(item('ST: a waiting server adds nothing to the catalog', catalogList, {
	auth: '{{su_token}}',
	test: ['const json = pm.response.json();', 'const ids = ((json.data && json.data.ConnectedProductsList && json.data.ConnectedProductsList.items) || []).map(function (i) { return i.productId; });',
		"pm.test('StAdded is no client yet', function () { pm.expect(ids).to.not.include('StAdded' + pm.environment.get('stRun')); });"]
}));
st.push(item('ST: su authorizes the server of the new product', authorize('stAdded', '[]'), { auth: '{{su_token}}', test: success('AuthorizeServerInstance', 'authorized') }));
st.push(item('ST: a second server of the new product registers itself', enroll('stAdded2', 'StAdded'), { test: accepted('RequestServerEnrollment', pending('stAdded2')) }));
st.push(item('ST: su authorizes the second server of the new product', authorize('stAdded2', '[]'), { auth: '{{su_token}}', test: success('AuthorizeServerInstance', 'authorized') }));
st.push(item('ST: the new product is in the catalog once', catalogList, {
	auth: '{{su_token}}',
	test: [...catalogEntry('StAdded'),
		"pm.test('once and without a token', function () { pm.expect(entry.status).to.eql('No token'); pm.expect(items.filter(function (i) { return i.productId === pm.variables.replaceIn('StAdded{{stRun}}'); }).length).to.eql(1); });",
		"pm.environment.set('stAddedCard', entry ? entry.id : 'missing');"]
}));
for (const key of ['stAdded', 'stAdded2']){
	st.push(item(`ST cleanup: su removes the server ${key}`, byId('RemoveServerInstance', key), { auth: '{{su_token}}', test: success('RemoveServerInstance', 'removed') }));
}
st.push(item('ST cleanup: the new product is removed', 'mutation RemoveElements { RemoveElements(input: { collectionId: "ConnectedProducts", elementIds: ["{{stAddedCard}}"] }) { success } }', { auth: '{{su_token}}', test: success('RemoveElements', 'removed') }));

// Removing the product
st.push(item('ST seed: a server of the product to remove registers', enroll('stRemoved', 'StProbe'), { test: accepted('RequestServerEnrollment', pending('stRemoved')) }));
st.push(item('ST seed: su authorizes it', authorize('stRemoved', '[]'), { auth: '{{su_token}}', test: success('AuthorizeServerInstance', 'authorized') }));
st.push(item('ST seed: it gets its token', enroll('stRemoved', 'StProbe'), { test: accepted('RequestServerEnrollment', tokenIssued('stRemovedToken')) }));
st.push(item('ST: removing the product revokes the tokens of its servers', 'mutation RemoveElements { RemoveElements(input: { collectionId: "ConnectedProducts", elementIds: ["{{stCard}}"] }) { success } }', { auth: '{{su_token}}', test: success('RemoveElements', 'removed') }));
st.push(item('ST: the token of a removed product is invalid', 'query ValidateToken { ValidateToken(input: { token: "{{stRemovedToken}}" }) { valid } }', {
	auth: '{{su_token}}',
	test: accepted('ValidateToken', ["pm.test('invalid', function () { pm.expect(payload.valid).to.eql(false); });"])
}));
st.push(item('ST: the server of a removed product is refused', appInfo, { server: '{{stRemovedToken}}', status: 403, test: refused('/Invalid personal access token/') }));
st.push(item('ST: the server of a removed product waits for a new authorization', enroll('stRemoved', 'StProbe'), {
	test: accepted('RequestServerEnrollment', ["pm.test('pending, no token', function () { pm.expect(payload.status).to.eql('Pending'); pm.expect(payload.token).to.not.exist; });"])
}));

// Only the servers of this suite are removed
for (const key of ['stProbe', 'stSecond', 'stEdit', 'stRemoved', 'srvProLife', 'srvOther']){
	st.push(item(`ST cleanup: su removes the server ${key}`, byId('RemoveServerInstance', key), { auth: '{{su_token}}', test: success('RemoveServerInstance', 'removed with its token') }));
}

// ---------------------------------------------------------------- apply

const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
const folders = collection.item;

// Never reuse the fixed bootstrap accounts from a previous run on a persistent database.
const bootstrap = folders.find((f) => f.name === '00 System bootstrap').item.find((i) => i.name === 'Ensure superuser exists (su)');
const bootstrapPre = bootstrap.event.find((e) => e.listen === 'prerequest').script.exec;
for (const line of [
	"pm.environment.set('fixture_run', pm.variables.replaceIn('{{$guid}}').replace(/-/g, ''));",
	"['a_owner', 'b_owner', 'a_member', 'outsider'].forEach(function (name) { pm.environment.set(name + '_login', name + '_' + pm.environment.get('fixture_run')); });"
]){
	if (!bootstrapPre.includes(line)){
		bootstrapPre.push(line);
	}
}
for (const registration of folders.find((f) => f.name === '00B Register users').item){
	const body = registration.request.body.graphql;
	body.query = body.query
		.replace(/username: "(a_owner|b_owner|a_member|outsider)"/g, (_, name) => `username: "{{${name}_login}}"`)
		.replace(/email: "(a_owner|b_owner|a_member|outsider)@test\.local"/g, (_, name) => `email: "{{${name}_login}}@test.local"`);
}

const seedIndex = folders.findIndex((f) => f.name === seedFolder.name);
if (seedIndex >= 0){
	folders[seedIndex] = seedFolder;
}
else{
	folders.splice(folders.findIndex((f) => f.name.startsWith('00C')) + 1, 0, seedFolder);
}

const tokensFolder = folders.find((f) => f.name === '28 Server tokens');
tokensFolder.item = st;

// The ProLife user signs in through the server of ProLife
const signIn = folders.find((f) => f.name.startsWith('18 ')).item.find((i) => i.name === 'PI the ProLife-only user holds the ProLife role permissions in ProLife');
signIn.request.header = [{ key: 'x-server-token', value: '{{srvProLifeToken}}' }];

// A forged product header against the request through the server of that product
const boundary = folders.find((f) => f.name.startsWith('27 '));
const forgedIndex = boundary.item.findIndex((i) => i.name === 'PB role of another product: forged product header');
const forged = boundary.item[forgedIndex];
const forgedQuery = forged.request.body.graphql.query;
boundary.item[forgedIndex] = item('PB role of another product: forged product header', forgedQuery, {
	auth: '{{pbAdminToken}}', product: 'PbOther', status: 403,
	test: refused("/PbOther is not connected to Puma: its server has no valid server token/")
});
const otherSession = item('PB role of another product: authorize through its server',
	'query Authorization { Authorization(input: { login: "{{pbAdminLogin}}", password: "Bound_2026!x", productId: "PbOther" }) { token } }', {
		server: '{{srvOtherToken}}', product: 'PbOther',
		test: accepted('Authorization', ["pm.test('the session of the other product is issued', function () { pm.expect(payload.token).to.be.a('string').and.not.empty; });", "pm.environment.set('pbOtherToken', payload.token);"])
	});
const throughOther = item('PB role of another product: through the server of that product', forgedQuery, {
	auth: '{{pbOtherToken}}', server: '{{srvOtherToken}}', product: 'PbOther',
	test: refused('/Invalid permissions for the user/')
});
boundary.item = boundary.item.filter((i) => i.name !== otherSession.name && i.name !== throughOther.name);
boundary.item.splice(forgedIndex + 1, 0, otherSession, throughOther);

fs.writeFileSync(collectionPath, JSON.stringify(collection, null, 4).replace(/\n/g, '\r\n'));
console.log(`00E: ${seedFolder.item.length} requests, 28: ${st.length} requests`);
