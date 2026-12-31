// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
// Sign-in on the page of the server in the browser: the flow of a desktop application, the browser that stays signed in, and what ends it.
const crypto = require('crypto');
const lib = require('./ws-lib.js');
const { gqlString, assert, mutate, login, test, requires, runSuite } = lib;

const pageUrl = new URL('/Puma/SignIn', lib.httpUrl);
const userPassword = 'Browser_Probe_2026!';
const tag = crypto.randomBytes(4).toString('hex');
const loginName = `browser_${tag}`;

async function begin(link = false, token) {
	return mutate('BeginExternalLogin', `mutation BeginExternalLogin { BeginExternalLogin(input: { providerId: "account", productId: ${gqlString(lib.productId)}, link: ${link} }) { loginId authorizationUrl message } }`, token);
}

async function complete(loginId) {
	return mutate('CompleteExternalLogin', `mutation CompleteExternalLogin { CompleteExternalLogin(input: { loginId: ${gqlString(loginId)} }) { status message authorization { userId token } } }`);
}

// A browser: it keeps the cookie of the page and names the origin of a form
class Browser {
	constructor() {
		this.cookie = '';
	}

	async open(url) {
		return this.read(await fetch(url, { headers: this.headers() }));
	}

	async submit(url, fields, origin = new URL(url).origin) {
		const headers = { ...this.headers(), 'Content-Type': 'application/x-www-form-urlencoded' };
		if (origin) { headers.Origin = origin; }
		const body = new URLSearchParams({ state: new URL(url).searchParams.get('state'), ...fields });
		return this.read(await fetch(url, { method: 'POST', headers, body: body.toString() }));
	}

	headers() {
		return this.cookie ? { Cookie: this.cookie } : {};
	}

	async read(response) {
		const setCookie = response.headers.get('set-cookie');
		if (setCookie) { this.cookie = setCookie.split(';')[0]; }
		return { status: response.status, headers: response.headers, setCookie, text: await response.text() };
	}
}

const isConfirmation = (page) => page.text.includes('You are signed in as') && !page.text.includes('type="password"');

async function isSignedIn(browser) {
	return isConfirmation(await browser.open((await begin()).authorizationUrl));
}

async function getUserId(token) {
	const res = await lib.postGraphQl(lib.httpUrl, 'query GetExternalIdentities { GetExternalIdentities { items { providerId } } }', token, lib.productId);
	return res.status;
}

runSuite({ name: 'Browser sign-in', className: 'BrowserSignIn', junitFile: 'junit-report-ws-browser-sign-in.xml' }, async () => {
	const browser = new Browser();
	let userId = null;
	let firstToken = null;

	await test('a plain user exists', async () => {
		const su = await login(lib.suLogin, lib.suPassword);
		const id = crypto.randomUUID();
		await mutate('UserAdd', `mutation UserAdd { UserAdd(input: { id: ${gqlString(id)}, typeId: "User", productId: "Puma",` +
			` item: { id: ${gqlString(id)}, productId: "Puma", name: ${gqlString(loginName)}, username: ${gqlString(loginName)},` +
			` password: ${gqlString(userPassword)}, email: ${gqlString(loginName + '@probe.test')}, groups: [], roles: [], permissions: [], systemInfos: [] } }) { id } }`, su.token);
		userId = id;
	});

	await test('the server is offered as provider', async () => {
		const list = await mutate('GetExternalLoginProviders', 'query GetExternalLoginProviders { GetExternalLoginProviders { providers { id name providerType } } }');
		const own = list.providers.find(provider => provider.id === 'account');
		assert(own && own.providerType === 'Account' && own.name, `providers: ${JSON.stringify(list)}`);
	});

	await test('an account of the server cannot be linked', async () => {
		const user = await login(loginName, userPassword);
		const res = await begin(true, user.token);
		assert(!res.loginId && !res.authorizationUrl && res.message, `link: ${JSON.stringify(res)}`);
	});

	await test('the page is protected and an unknown sign-in is refused', async () => {
		const page = await browser.open((await begin()).authorizationUrl);
		assert(page.status === 200 && page.text.includes('type="password"'), `HTTP ${page.status}`);
		assert(page.headers.get('x-frame-options') === 'DENY' && page.headers.get('cache-control') === 'no-store', 'headers of the page');
		assert(page.headers.get('referrer-policy') === 'same-origin', `referrer-policy: ${page.headers.get('referrer-policy')}`);
		const unknown = await browser.open(`${pageUrl}?state=unknown`);
		assert(unknown.text.includes('Sign-in expired'), 'an unknown state was accepted');
	});

	await test('a wrong password signs nobody in and the sign-in goes on waiting', async () => {
		const started = await begin();
		const page = await browser.submit(started.authorizationUrl, { login: loginName, password: 'wrong', action: 'AccountSignIn' });
		assert(page.text.includes('type="password"') && !page.setCookie, 'no second try');
		const { status } = await complete(started.loginId);
		assert(status === 'Pending', `status ${status}`);
	});

	await test('a form of another site is refused', async () => {
		const started = await begin();
		for (const origin of ['https://evil.example', 'null', '']) {
			const page = await browser.submit(started.authorizationUrl, { login: loginName, password: userPassword, action: 'AccountSignIn' }, origin);
			assert(page.status === 403, `origin '${origin}': HTTP ${page.status}`);
		}
		const { status } = await complete(started.loginId);
		assert(status === 'Pending', `status ${status}`);
	});

	await test('the sign-in on the page opens a session of the application, once', async () => {
		const started = await begin();
		const page = await browser.submit(started.authorizationUrl, { login: loginName, password: userPassword, action: 'AccountSignIn' });
		assert(page.text.includes('You are signed in'), page.text.slice(-300));
		assert(/HttpOnly/i.test(page.setCookie) && /SameSite=Lax/i.test(page.setCookie), `cookie: ${String(page.setCookie).replace(/=[^;]*/, '=...')}`);
		const res = await complete(started.loginId);
		assert(res.status === 'SignedIn' && res.authorization.userId === requires(userId, 'the user'), `status ${res.status} ${res.message}`);
		firstToken = res.authorization.token;
		assert(await getUserId(firstToken) === 200, 'the token does not open a request');
		const again = await complete(started.loginId);
		assert(again.status === 'Failed' && !(again.authorization && again.authorization.token), `status ${again.status}`);
	});

	await test('the next application asks for a confirmation only', async () => {
		const started = await begin();
		const page = await browser.open(started.authorizationUrl);
		assert(isConfirmation(page), 'the browser is not signed in');
		const waiting = await complete(started.loginId);
		assert(waiting.status === 'Pending', `opening the page signed in: ${waiting.status}`);
		await browser.submit(started.authorizationUrl, { action: 'continue' });
		const res = await complete(started.loginId);
		assert(res.status === 'SignedIn' && res.authorization.userId === userId, `status ${res.status} ${res.message}`);
	});

	await test('another browser is not signed in', async () => {
		const stranger = new Browser();
		assert(!await isSignedIn(stranger), 'a browser without the cookie is signed in');
		const started = await begin();
		await stranger.submit(started.authorizationUrl, { action: 'continue' });
		const { status } = await complete(started.loginId);
		assert(status === 'Pending', `status ${status}`);
	});

	await test('a cancelled sign-in fails in the application', async () => {
		const started = await begin();
		await browser.submit(started.authorizationUrl, { action: 'cancel' });
		const res = await complete(started.loginId);
		assert(res.status === 'Failed' && res.message, `status ${res.status}`);
	});

	await test('the sign-out in the application ends the sign-in of the browser', async () => {
		assert(await isSignedIn(browser), 'the browser is not signed in');
		await mutate('Logout', `mutation Logout { Logout(input: { accessToken: ${gqlString(requires(firstToken, 'the session'))} }) { ok } }`, firstToken);
		assert(!await isSignedIn(browser), 'the browser is still signed in');
	});
});
