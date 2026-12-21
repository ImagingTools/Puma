'use strict';

const fs = require('node:fs');
const assert = require('node:assert/strict');

// Compare the executed requests with Newman's resolved collection, including repeated IDs.
function checkNewman({ collection, run }, folder) {
	const pending = new Map();
	const keyOf = item => JSON.stringify([item.id, item.name]);
	function visit(items) {
		for (const item of items) {
			if (item.item) {
				visit(item.item);
				continue;
			}
			assert(item.id, 'Missing collection request ID');
			const key = keyOf(item);
			pending.set(key, (pending.get(key) || 0) + 1);
		}
	}
	const selected = folder ? collection.item.filter(item => item.name === folder) : collection.item;
	if (folder) assert.equal(selected.length, 1, 'Expected one bootstrap folder');
	visit(selected);
	assert(pending.size > 0, 'No requests selected');
	assert.equal(run.failures.length, 0, 'Newman reported failures');
	// Newman stores one execution per cursor and appends the same object for pm.sendRequest.
	const seen = new Map();
	let assertions = 0;
	for (const { item, assertions: checks, response, cursor } of run.executions) {
		assert(response && checks?.length, 'Missing response or assertions for ' + item.name);
		assert(checks.every(check => !check.skipped && !check.error), 'Skipped or failed assertion for ' + item.name);
		const key = keyOf(item);
		assert(cursor?.ref, 'Missing Newman cursor');
		if (seen.has(cursor.ref)) {
			assert.equal(seen.get(cursor.ref), key, 'Reused cursor for a different request');
			continue;
		}
		seen.set(cursor.ref, key);
		assertions += checks.length;
		if (pending.has(key)) {
			const count = pending.get(key);
			if (count === 1) pending.delete(key);
			else pending.set(key, count - 1);
		}
	}
	assert.equal(pending.size, 0, 'Missing collection requests: ' + Array.from(pending.keys()).slice(0, 3).map(key => JSON.parse(key)[1]).join(', '));
	assert.equal(run.stats.items.total, seen.size, 'Missing item executions');
	assert.equal(run.stats.assertions.total, assertions, 'Assertion count differs from execution details');
	assert.equal(run.stats.assertions.pending, 0);
	assert.equal(run.stats.assertions.failed, 0);
	console.log('Newman coverage: ' + run.executions.length + ' requests, ' + assertions + ' assertions');
}

if (require.main === module) {
	checkNewman(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), process.argv[3]);
}
module.exports = { checkNewman };
