// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
'use strict';

const http = require('node:http');
const https = require('node:https');

function gqlString(value) {
	return JSON.stringify(String(value));
}

// Expiry scenarios need the original status even for a non-JSON refusal.
function postGraphQl(url, query, token, productId, extraHeaders, timeoutMs = 30000) {
	return new Promise((resolve, reject) => {
		const u = new URL(url);
		const body = JSON.stringify({ query });
		const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) };
		if (token) { headers['x-authentication-token'] = token; }
		if (productId) { headers.productId = productId; }
		Object.assign(headers, extraHeaders);

		const lib = u.protocol === 'https:' ? https : http;
		const req = lib.request(u, { method: 'POST', headers }, res => {
			let raw = '';
			res.setEncoding('utf8');
			res.on('error', reject);
			res.on('data', chunk => { raw += chunk; });
			res.on('end', () => {
				let json;
				try { json = JSON.parse(raw); } catch { json = undefined; }
				resolve({ status: res.statusCode, json, raw });
			});
		});
		const timer = setTimeout(() => req.destroy(new Error('GraphQL request timed out after ' + timeoutMs + ' ms')), timeoutMs);
		req.on('close', () => clearTimeout(timer));
		req.on('error', reject);
		req.end(body);
	});
}

async function request(url, query, token, productId, extraHeaders) {
	const { status, json } = await postGraphQl(url, query, token, productId, extraHeaders);
	if (json === undefined) { throw new Error('Non-JSON response (HTTP ' + status + ')'); }
	return json;
}

// Fails on a GraphQL "errors" array too - a mutation that did not happen must not
// be read as a missing notification three assertions later.
async function mutate(gql, label, query, token) {
	const res = await gql(query, token);
	if (res && res.errors) {
		throw new Error(`${label} returned GraphQL errors: ${JSON.stringify(res.errors).slice(0, 400)}`);
	}
	const payload = res && res.data && res.data[label];
	if (!payload) {
		throw new Error(`${label} returned no data: ${JSON.stringify(res).slice(0, 400)}`);
	}
	return payload;
}

// The access and session probes only address the local test stack.
async function postLocal(target, query, token) {
	const url = new URL(target.path, 'http://localhost:' + target.port);
	if (url.hostname !== 'localhost') { throw new Error('Expected a local test endpoint'); }
	const result = await postGraphQl(url, query, token, target.productId);
	if (result.status >= 500 || (result.status === 200 && !result.json)) {
		throw new Error('Invalid response from ' + target.name + ', HTTP ' + result.status);
	}
	return result;
}

module.exports = { gqlString, postGraphQl, postLocal, request, mutate };
