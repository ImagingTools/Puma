'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const WebSocket = require('ws');
const { SubscriptionSession } = require('../../PumaTestKit/subscription-session');

async function pair(t, frameTimeoutMs = 2000) {
	const server = new WebSocket.Server({ host: '127.0.0.1', port: 0 });
	t.after(() => {
		for (const client of server.clients) { client.terminate(); }
		server.close();
	});
	await once(server, 'listening');
	const url = 'ws://127.0.0.1:' + server.address().port;
	const session = new SubscriptionSession('test', url, null, { extra: 'value' }, {
		WebSocket, productId: 'Product', frameTimeoutMs
	});
	const connected = once(server, 'connection');
	await session.connect();
	const [peer] = await connected;
	return { session, peer };
}

test('product routing, mixed batch outcomes and duplicate acknowledgements', async t => {
	const { session, peer } = await pair(t);
	assert.deepEqual(session.headers(), { productId: 'Product', extra: 'value' });
	session.omitsProduct = true;
	assert.deepEqual(session.headers(), { extra: 'value' });

	const first = session.beginSubscribe('First', 'subscription First');
	const second = session.beginSubscribe('Second', 'subscription Second');
	const ack = JSON.stringify({ type: 'start_ack', id: first });
	peer.send(JSON.stringify({ type: 'error', id: second, payload: [{ message: 'denied', extensions: { type: 'Forbidden' } }] }));
	peer.send(ack);
	await session.settleAll([first, second]);
	assert.equal(session.confirmAccepted(first), first);
	assert.equal(session.confirmRefused(second).id, second);
	assert.deepEqual(session.violations, []);

	const mark = session.mark();
	peer.send(ack);
	await session.waitFor(f => f.id === first, 2000, mark);
	assert.match(session.violations[0], /second start_ack/);
});

test('silence never confirms a subscription', async t => {
	const { session } = await pair(t);
	const id = session.beginSubscribe('First', 'subscription First');
	await assert.rejects(session.settle(id, 10), /Timed out/);
	assert.throws(() => session.confirmAccepted(id), /neither confirmed/);
	assert.equal(session.waiters.length, 0);
});

test('closing a socket rejects all pending and subsequent waits', async t => {
	const { session, peer } = await pair(t);
	const pending = [session.waitForData('first'), session.settleAll(['second'])];
	peer.close();
	await Promise.all(pending.map(result => assert.rejects(result, /WS closed/)));
	assert.equal(session.waiters.length, 0);
	await assert.rejects(session.waitForData('third'), /WS closed/);
});
