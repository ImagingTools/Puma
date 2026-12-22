// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
'use strict';

function createSessionClient(lib, log) {
	const { gqlString, suPassword, assert, delay } = lib;
	const protectedQuery = 'query GetExternalIdentities { GetExternalIdentities { items { providerId } } }';

	function post(query, token, endpoint = lib.httpUrl, timeoutMs) {
		return lib.postGraphQl(endpoint, query, token, lib.productId, undefined, timeoutMs);
	}

	async function signIn() {
		const res = await post(`query Authorization { Authorization(input: { login: ${gqlString(lib.suLogin)}, password: ${gqlString(suPassword)}, productId: ${gqlString(lib.productId)} }) { userId token refreshToken } }`);
		const auth = res.json && res.json.data && res.json.data.Authorization;
		assert(res.status === 200 && auth && !res.json.errors && auth.token && auth.refreshToken, `sign-in failed, HTTP ${res.status}`);
		return { token: auth.token, refreshToken: auth.refreshToken };
	}

	// As the client does: without the expired access token
	async function refresh(refreshToken) {
		const res = await post(`mutation RefreshToken { RefreshToken(input: { refreshToken: ${gqlString(refreshToken)} }) { ok userSession { userId accessToken refreshToken } } }`);
		const payload = res.json && res.json.data && res.json.data.RefreshToken;
		const ok = res.status === 200 && payload?.ok === true && !res.json.errors && !!payload.userSession?.accessToken;
		const rejected = res.status === 200 && !!payload && !res.json.errors && payload.ok === false && payload.userSession == null;
		assert(ok || rejected, 'Invalid RefreshToken response, HTTP ' + res.status);
		return { ok, rejected, status: res.status, raw: res.raw, token: ok ? payload.userSession.accessToken : null, refreshToken: ok ? payload.userSession.refreshToken : null };
	}

	async function requestStatus(token) {
		const res = await post(protectedQuery, token);
		if (res.status === 200 && !res.json?.data?.GetExternalIdentities) { return '200 without GetExternalIdentities'; }
		if (res.status === 200 && res.json && res.json.errors) { return `200+errors ${JSON.stringify(res.json.errors).slice(0, 120)}`; }
		return res.status;
	}

	async function waitUntil(secs) {
		assert(Number.isFinite(secs), 'Missing or invalid expiry time');
		const ms = secs * 1000 - Date.now();
		if (ms > 0) { log(`waiting ${(ms / 1000).toFixed(1)} s`); await delay(ms); }
	}

	return { post, signIn, refresh, requestStatus, waitUntil };
}

module.exports = { createSessionClient };
