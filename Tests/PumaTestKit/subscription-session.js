'use strict';

const crypto = require('node:crypto');

// How long a notification already in flight may still land after its "complete".
const drainGraceMs = 750;

// Types the client (Qml/imtguigql/SubscriptionClient.qml) and CWebSocketServletComp
// between them can produce. Anything else on the wire is a protocol violation.
const KNOWN_FRAME_TYPES = new Set(['connection_ack', 'data', 'error', 'complete', 'ka', 'pong', 'start_ack']);

class SubscriptionSession {
	// extraHeaders: headers of every frame on top of the token, e.g. the token of a product server
	constructor(label, url, token, extraHeaders, options) {
		this.options = options;
		this.label = label;
		this.url = url;
		this.token = token;
		this.extraHeaders = extraHeaders || {};
		this.ackedIds = new Set();
		this.frames = [];
		this.waiters = [];
		this.socket = null;

		// Frame accounting. Every data/error/complete frame has to be attributable to
		// something the suite asked for; whatever is not is collected in violations
		// and fails the run in the final case.
		this.violations = [];
		this.activeIds = new Map();      // id -> command id its data frames must carry
		this.retiredIds = new Map();     // id -> { commandId, at } once its complete arrived
		this.expectErrorIds = new Set();
		this.expectCompleteIds = new Set();
	}

	connect() {
		return new Promise((resolve, reject) => {
			const { WebSocket } = this.options;
			const socket = new WebSocket(this.url);
			this.socket = socket;
			this.disconnectError = null;

			const failTimer = setTimeout(() => {
				reject(new Error('WS connect timeout: ' + this.url));
				socket.terminate();
			}, this.options.frameTimeoutMs);

			const disconnected = (error) => {
				clearTimeout(failTimer);
				reject(error);
				if (this.socket !== socket || this.disconnectError) { return; }
				this.disconnectError = error;
				for (const waiter of this.waiters.splice(0)) {
					clearTimeout(waiter.timer);
					waiter.reject(error);
				}
			};
			socket.on('open', () => { clearTimeout(failTimer); resolve(); });
			socket.on('error', disconnected);
			socket.on('close', code => disconnected(new Error('WS closed (' + this.label + ', code ' + code + ')')));
			socket.on('message', (raw) => this.onFrame(raw.toString()));
		});
	}

	violation(text) {
		this.violations.push(`[${this.label}] ${text}`);
	}

	onFrame(raw) {
		let frame;
		try { frame = JSON.parse(raw); }
		catch (e) {
			this.violation(`unparsable frame: ${raw.slice(0, 200)}`);
			frame = { type: 'unparsable', raw };
		}

		this.frames.push(frame);
		this.audit(frame);

		for (let i = this.waiters.length - 1; i >= 0; i--) {
			const waiter = this.waiters[i];
			if (waiter.predicate(frame)) {
				this.waiters.splice(i, 1);
				clearTimeout(waiter.timer);
				waiter.resolve(frame);
			}
		}
	}

	// Shape and attribution checks applied to every inbound frame.
	audit(frame) {
		if (frame.type === 'unparsable') { return; }

		if (!KNOWN_FRAME_TYPES.has(frame.type)) {
			this.violation(`unknown frame type "${frame.type}": ${JSON.stringify(frame).slice(0, 200)}`);
			return;
		}

		if (frame.type === 'connection_ack') {
			const timeout = frame.payload && frame.payload.connectionTimeoutMs;
			if (typeof timeout !== 'number' || timeout <= 0) {
				this.violation(`connection_ack without a usable connectionTimeoutMs: ${JSON.stringify(frame).slice(0, 200)}`);
			}
			return;
		}

		if (frame.type === 'ka' || frame.type === 'pong') { return; }

		if (typeof frame.id !== 'string') {
			this.violation(`"${frame.type}" frame carries no string id: ${JSON.stringify(frame).slice(0, 200)}`);
			return;
		}

		if (frame.type === 'error') {
			this.auditErrorShape(frame);
			if (!this.expectErrorIds.has(frame.id)) {
				this.violation(`unsolicited error for id "${frame.id}": ${JSON.stringify(frame.payload).slice(0, 250)}`);
			}
			return;
		}

		// The server confirms every subscription it accepts, once
		if (frame.type === 'start_ack') {
			if (!this.activeIds.has(frame.id) && !this.expectErrorIds.has(frame.id)) {
				this.violation(`start_ack for an id the suite never started: "${frame.id}"`);
			}
			if (this.ackedIds.has(frame.id)) {
				this.violation(`second start_ack for "${frame.id}"`);
			}
			this.ackedIds.add(frame.id);
			return;
		}

		if (frame.type === 'complete') {
			if (!this.activeIds.has(frame.id) && !this.retiredIds.has(frame.id) && !this.expectCompleteIds.has(frame.id)) {
				this.violation(`complete for an id the suite never registered: "${frame.id}"`);
			}
			return;
		}

		const expectedCommand = this.activeIds.has(frame.id)
			? this.activeIds.get(frame.id)
			: this.retiredCommandWithinGrace(frame.id);

		if (expectedCommand === undefined) {
			this.violation(`data frame for id "${frame.id}", which holds no live subscription: ` +
				JSON.stringify(frame.payload).slice(0, 250));
			return;
		}

		const data = frame.payload && frame.payload.data;
		if (!data || typeof data !== 'object') {
			this.violation(`data frame for "${frame.id}" has no payload.data object: ${JSON.stringify(frame).slice(0, 250)}`);
			return;
		}
		if (!Object.prototype.hasOwnProperty.call(data, expectedCommand)) {
			this.violation(`data frame for "${frame.id}" carries ${JSON.stringify(Object.keys(data))} ` +
				`instead of the subscribed command "${expectedCommand}"`);
		}
	}

	auditErrorShape(frame) {
		const payload = frame.payload;
		if (!Array.isArray(payload) || payload.length === 0) {
			this.violation(`error frame payload is not a non-empty array: ${JSON.stringify(frame).slice(0, 250)}`);
			return;
		}
		for (const entry of payload) {
			if (!entry || typeof entry.message !== 'string' || entry.message.length === 0) {
				this.violation(`error entry without a message: ${JSON.stringify(entry).slice(0, 250)}`);
			}
			if (!entry || !entry.extensions || typeof entry.extensions.type !== 'string') {
				this.violation(`error entry without extensions.type: ${JSON.stringify(entry).slice(0, 250)}`);
			}
		}
	}

	retiredCommandWithinGrace(id) {
		const retired = this.retiredIds.get(id);
		if (retired === undefined) { return undefined; }
		if (Date.now() - retired.at > drainGraceMs) { return undefined; }
		return retired.commandId;
	}

	// Index into frames, so a wait can be scoped to what arrives after this point.
	// Without it a predicate matching on type alone is satisfied by a frame from an
	// earlier case and the wait proves nothing.
	mark() {
		return this.frames.length;
	}

	waitFor(predicate, timeoutMs, fromIndex, optional = false) {
		const start = fromIndex === undefined ? 0 : fromIndex;
		for (let i = start; i < this.frames.length; ++i) {
			if (predicate(this.frames[i])) { return Promise.resolve(this.frames[i]); }
		}
		if (this.disconnectError) { return Promise.reject(this.disconnectError); }

		return new Promise((resolve, reject) => {
			const waiter = { predicate, resolve, reject };
			waiter.timer = setTimeout(() => {
				const index = this.waiters.indexOf(waiter);
				if (index >= 0) { this.waiters.splice(index, 1); }
				if (optional) { resolve(null); return; }
				reject(new Error(`Timed out after ${timeoutMs}ms waiting for a matching frame. Seen since mark: ` +
					JSON.stringify(this.frames.slice(start).map(f => ({ type: f.type, id: f.id }))).slice(0, 500)));
			}, timeoutMs);
			this.waiters.push(waiter);
		});
	}

	send(obj) {
		this.socket.send(JSON.stringify(obj));
	}

	async init() {
		const mark = this.mark();
		this.send({ type: 'connection_init' });
		return this.waitFor(f => f.type === 'connection_ack', this.options.frameTimeoutMs, mark);
	}

	// Frames are built exactly as Qml/imtguigql/SubscriptionManager.qml builds them
	// for a Qml/imtguigql/SubscriptionClient.qml. Two details are easy to get wrong
	// and both are load-bearing: the payload carries the query as a JSON *string*
	// ({"query": "subscription ..."}) rather than raw GraphQL, and the access token
	// and productId travel in the frame's own headers, not the socket's. Any other
	// shape tests a protocol the client does not speak - and a malformed payload is
	// refused by CGqlRequest::ParseQuery before the case under test is ever reached,
	// which turns a negative case into a pass for the wrong reason.
	headers() {
		const headers = {};
		if (this.token) { headers['x-authentication-token'] = this.token; }
		if (this.options.productId && !this.omitsProduct) { headers.productId = this.options.productId; }
		return Object.assign(headers, this.extraHeaders);
	}

	startFrame(id, query) {
		return { id, headers: this.headers(), type: 'start', payload: { data: JSON.stringify({ query }) } };
	}

	stopFrame(id) {
		return { id, headers: this.headers(), type: 'stop', payload: {} };
	}

	// Batch callers check each missing acknowledgement with confirmAccepted or confirmRefused.
	settleAll(ids) {
		return Promise.all(ids.map(id => this.waitFor(
			f => f.id === id && (f.type === 'error' || f.type === 'start_ack'),
			this.options.frameTimeoutMs, 0, true)));
	}

	// The counterpart of confirmAccepted for a batch: the refusal the server gave, or an error when it accepted
	confirmRefused(id) {
		const refusal = this.frames.find(f => f.id === id && f.type === 'error');
		if (!refusal) {
			throw new Error(this.ackedIds.has(id)
				? `Subscription ${id} was accepted (start_ack) where a refusal was expected`
				: `Subscription ${id} was neither refused nor confirmed by start_ack`);
		}
		this.activeIds.delete(id);
		return refusal;
	}

	// Silence is not acceptance: wait for the registration outcome, including a fresh authorization read.
	async settle(id, waitMs) {
		const isOutcome = (f) => f.id === id && (f.type === 'error' || f.type === 'start_ack');
		const frame = await this.waitFor(isOutcome, waitMs === undefined ? this.options.frameTimeoutMs : waitMs);
		return frame.type === 'error' ? frame : null;
	}

	// Registers without waiting, so a batch can await its registration outcomes together.
	beginSubscribe(commandId, query) {
		const id = crypto.randomUUID();
		this.activeIds.set(id, commandId);
		this.expectErrorIds.add(id);
		this.send(this.startFrame(id, query));
		return id;
	}

	// Read after settle(): a refusal, or null. A later unrequested error is a violation.
	outcomeOf(id) {
		const refusal = this.frames.find(f => f.id === id && f.type === 'error');
		if (refusal) {
			this.activeIds.delete(id);
			return refusal;
		}
		this.expectErrorIds.delete(id);
		return null;
	}

	// Turns an id whose registration outcome arrived into an accepted subscription, or
	// throws with the refusal the server gave. Accepted means confirmed by start_ack.
	confirmAccepted(id) {
		const refusal = this.outcomeOf(id);
		if (refusal) {
			throw new Error(`Subscription refused: ${JSON.stringify(refusal.payload).slice(0, 400)}`);
		}
		if (!this.ackedIds.has(id)) {
			throw new Error(`Subscription ${id} was neither confirmed by start_ack nor refused`);
		}
		return id;
	}

	// An accepted subscription the server is expected to end with an error frame
	expectError(id) {
		this.expectErrorIds.add(id);
	}

	async subscribe(commandId, query) {
		const id = this.beginSubscribe(commandId, query);
		await this.settle(id);
		return this.confirmAccepted(id);
	}

	// Registers and requires the server to refuse. Returns the error frame so the
	// caller can assert on the reason; returns null when the server accepted it.
	async subscribeExpectingRefusal(commandId, query) {
		const id = crypto.randomUUID();
		this.expectErrorIds.add(id);
		this.send(this.startFrame(id, query));

		const refusal = await this.settle(id);
		if (!refusal) {
			// Accepted after all - register it properly so the cleanup stop and any
			// notification it now produces are accounted for rather than reported twice.
			this.activeIds.set(id, commandId);
			await this.stop(id);
			return null;
		}

		return refusal;
	}

	async stop(id) {
		const mark = this.mark();
		const commandId = this.activeIds.get(id);
		this.expectCompleteIds.add(id);
		this.send(this.stopFrame(id));

		const frame = await this.waitFor(f => f.id === id && (f.type === 'complete' || f.type === 'error'),
			this.options.frameTimeoutMs, mark);

		if (this.activeIds.has(id)) {
			this.activeIds.delete(id);
			this.retiredIds.set(id, { commandId, at: Date.now() });
		}
		return frame;
	}

	dataFrames(id) {
		return this.frames.filter(f => f.type === 'data' && f.id === id);
	}

	waitForData(id, matcher, fromIndex) {
		return this.waitFor(f => f.type === 'data' && f.id === id && (!matcher || matcher(f)), this.options.frameTimeoutMs, fromIndex);
	}

	close() {
		if (this.socket) { this.socket.close(); }
	}
}

// A data frame wraps the notification as {"data": {"<CommandId>": {...}}} - the
// same shape SubscriptionClient.deliverReady() unwraps before handing it to the
// view. Reading frame.payload directly finds nothing, which fails slowly and
// looks exactly like "the notification never arrived".
function notificationOf(frame, commandId) {
	const data = frame && frame.payload && frame.payload.data;
	if (!data) { return null; }

	return commandId ? data[commandId] : data[Object.keys(data)[0]];
}

// ---------------------------------------------------------------- assertions

function assert(condition, message) {
	if (!condition) { throw new Error(message); }
}

// A refusal only counts when the server refused for the reason under test. Without
// this, a case that accidentally sends a malformed payload or a broken token still
// gets its error frame and passes while proving nothing.
function assertRefusalReason(frame, expectations) {
	assert(frame !== null && frame !== undefined, expectations.absent);

	const message = frame.payload && frame.payload[0] && frame.payload[0].message;
	assert(typeof message === 'string' && message.length > 0,
		`refusal carries no message: ${JSON.stringify(frame).slice(0, 300)}`);

	assert(!/Error when parsing/.test(message),
		'the server refused this because the frame itself was malformed, not because of the case under ' +
		`test - the case would prove nothing as written: "${message}"`);

	for (const forbidden of (expectations.mustNotMatch || [])) {
		assert(!forbidden.test(message), `refused for the wrong reason (matched ${forbidden}): "${message}"`);
	}

	assert(expectations.mustMatch.test(message),
		`refusal message does not match ${expectations.mustMatch}: "${message}"`);

	return message;
}

// What the routing cases require: the publisher's IsRequestSupported rejected the
// request, so no servlet claimed it (CWebSocketServletComp::RegisterSubscription).
function assertRoutingRefusal(frame, commandId, absent) {
	return assertRefusalReason(frame, {
		absent,
		mustMatch: new RegExp(`No servlet was found for the given command: '${commandId}`),
		mustNotMatch: [/^Unauthorized:/, /^Forbidden:/]
	});
}

function documentNotification(frame, commandId, documentId, documentOperation) {
	const notification = notificationOf(frame, commandId);
	return !!notification && notification.documentId === documentId &&
		(documentOperation === undefined || notification.documentOperation === documentOperation);
}

module.exports = { SubscriptionSession, notificationOf, assert, assertRefusalReason, assertRoutingRefusal, documentNotification };
