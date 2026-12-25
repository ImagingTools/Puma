// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
//
// Shared runtime of the Tenant API WebSocket suites: configuration from the Postman
// environment, the HTTP GraphQL client, the subscription session speaking the
// ImtCore WS protocol, assertions and the JUnit-writing test harness.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WebSocket = require('ws');

// ---------------------------------------------------------------- configuration

function parseArgs(argv) {
	const out = {};
	for (let i = 2; i < argv.length; i++) {
		const a = argv[i];
		if (a.startsWith('--')) {
			const key = a.slice(2);
			const next = argv[i + 1];
			if (next && !next.startsWith('--')) { out[key] = next; i++; }
			else { out[key] = true; }
		}
	}
	return out;
}

const args = parseArgs(process.argv);

const envPath = args.env || path.join(__dirname, '..', 'Tenant_System_Full.postman_environment.json');
const envValues = {};
if (fs.existsSync(envPath)) {
	const parsed = JSON.parse(fs.readFileSync(envPath, 'utf8'));
	for (const entry of (parsed.values || [])) {
		envValues[entry.key] = entry.value;
	}
}

const httpUrl = args.http || process.env.WS_TEST_HTTP_URL || envValues.base_url || 'http://localhost:17788/Puma/graphql';
const wsUrl = args.ws || process.env.WS_TEST_WS_URL || deriveWsUrl(httpUrl);
const suLogin = args['su-login'] || envValues.su_login || 'su';
const suPassword = args['su-password'] || envValues.su_password || '';
const productId = args['product-id'] || envValues.product_id || '';
// The setup token of a server that requires one to create the superuser (ImtCore Docs/Security/SetupToken.md),
// read from the token file of the server. The server removes the file once the superuser exists: then, and
// without a file, no token is sent.
const setupToken = readSetupToken(args['setup-token-file'] || process.env.SETUP_TOKEN_PATH || '');
const frameTimeoutMs = Number(args.timeout || 15000);
// A change without an event is found by the control check of the server: MaxCheckInterval of the test servers (30 s) and a margin.
// The event scenarios wait frameTimeoutMs, less than it, so a server that misses an event fails them.
const controlCheckTimeoutMs = Number(args.controlTimeout || 45000);
// Legacy batch grace exported for callers; acceptance itself always requires start_ack.
const registrationGraceMs = Number(args['grace'] || 2500);
// The WS listener is a separate port from HTTP (PumaServerPgTest.acc: HttpPort 17788,
// WebSocketPort 18788). Derive it by convention, override with --ws when it differs.
function deriveWsUrl(httpEndpoint) {
	const u = new URL(httpEndpoint);
	const httpPort = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
	const wsPort = process.env.WS_TEST_WS_PORT || (httpPort + 1000);
	const scheme = u.protocol === 'https:' ? 'wss:' : 'ws:';
	return `${scheme}//${u.hostname}:${wsPort}`;
}

// ---------------------------------------------------------------- http graphql

function readSetupToken(filePath) {
	if (!filePath || !fs.existsSync(filePath)) {
		return '';
	}

	const token = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)[0].trim();
	if (!/^imt_stp_[A-Za-z0-9_-]{32}$/.test(token)) {
		throw new Error(`The setup token file does not hold a setup token: ${filePath}`);
	}

	return token;
}

const { gqlString, request, mutate: executeMutation, postGraphQl } = require('../../PumaTestKit/graphql');

function gql(query, token, productOverride, extraHeaders) {
	return request(httpUrl, query, token, productOverride || productId, extraHeaders);
}

const mutate = executeMutation.bind(null, gql);

// A server of a product registers itself, su authorizes it, its next request brings the token
async function enrollServer(product, scopes, suToken) {
	const instanceId = crypto.randomUUID();
	const secret = crypto.randomBytes(32).toString('hex');
	const enroll = () => mutate('RequestServerEnrollment',
		`mutation RequestServerEnrollment { RequestServerEnrollment(input: { productId: ${gqlString(product)}, instanceId: ${gqlString(instanceId)},` +
		` instanceName: "ws", productName: ${gqlString(product)}, productVersion: "1", hostName: "ws", secret: ${gqlString(secret)} }) { status token } }`);
	const registered = await enroll();
	if (registered.status !== 'Pending') {
		throw new Error(`The server of ${product} does not wait for the authorization: ${JSON.stringify(registered)}`);
	}
	await mutate('AuthorizeServerInstance',
		`mutation AuthorizeServerInstance { AuthorizeServerInstance(input: { id: ${gqlString(instanceId)}, scopes: ${JSON.stringify(scopes)} }) { success } }`, suToken);
	const issued = await enroll();
	if (issued.status !== 'Authorized' || !issued.token) {
		throw new Error(`The server of ${product} got no token: ${JSON.stringify(issued)}`);
	}
	return { id: instanceId, token: issued.token };
}

async function removeServer(server, suToken) {
	return mutate('RemoveServerInstance', `mutation RemoveServerInstance { RemoveServerInstance(input: { id: ${gqlString(server.id)} }) { success } }`, suToken);
}

async function login(loginName, password) {
	const res = await gql(
		`query Authorization { Authorization(input: { login: ${gqlString(loginName)}, password: ${gqlString(password)},` +
		` productId: ${gqlString(productId)} })` +
		' { userId username token permissions } }');
	const auth = res && res.data && res.data.Authorization;
	if (!auth || !auth.token) {
		throw new Error(`Authorization failed for '${loginName}': ${JSON.stringify(res).slice(0, 300)}`);
	}
	return auth;
}

// ---------------------------------------------------------------- ws client

const {
	SubscriptionSession: BaseSession, notificationOf, assert, assertRefusalReason, assertRoutingRefusal, documentNotification
} = require('../../PumaTestKit/subscription-session');

class SubscriptionSession extends BaseSession {
	constructor(label, url, token, extraHeaders) {
		super(label, url, token, extraHeaders, { WebSocket, productId, frameTimeoutMs });
	}
}

// Reads one claim of a JWT access token without verifying it: the server signed it,
// the suite only needs to know which session it names.
function jwtClaim(token, claim) {
	const parts = String(token || '').split('.');
	if (parts.length !== 3) { return undefined; }
	try {
		const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
		return JSON.parse(json)[claim];
	}
	catch (e) {
		return undefined;
	}
}

function delay(ms) {
	return new Promise(r => setTimeout(r, ms));
}

// ---------------------------------------------------------------- test harness

const { createSessionClient } = require('../../PumaTestKit/session-client');
const suite = require('../../PumaTestKit/suite').createSuite();
const { test, muted, requires } = suite;

function runSuite(options, main) {
	const report = args.junit || path.join(__dirname, '..', options.junitFile);
	return suite.runSuite({ ...options, report }, main).then(code => process.exit(code));
}

module.exports = {
	httpUrl, wsUrl, suLogin, suPassword, productId, setupToken, frameTimeoutMs, controlCheckTimeoutMs, registrationGraceMs, envValues,
	gqlString, gql, postGraphQl, createSessionClient, mutate, login, enrollServer, removeServer,
	SubscriptionSession, notificationOf,
	assert, assertRefusalReason, assertRoutingRefusal, documentNotification, jwtClaim, delay,
	test, muted, requires, runSuite
};
