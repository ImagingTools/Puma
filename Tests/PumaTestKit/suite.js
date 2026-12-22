// SPDX-License-Identifier: LGPL-2.1-or-later OR GPL-2.0-or-later OR GPL-3.0-or-later OR LicenseRef-ImtCore-Commercial
'use strict';

const fs = require('node:fs');

function createSuite() {
	let junitPath, reportName, reportClass;
	const results = [];

	async function test(name, fn) {
		const started = Date.now();
		try {
			await fn();
			results.push({ name, ok: true, ms: Date.now() - started });
			console.log(`  PASS  ${name}`);
		} catch (err) {
			results.push({ name, ok: false, ms: Date.now() - started, error: err && err.message ? err.message : String(err) });
			console.log(`  FAIL  ${name}\n        ${err && err.message ? err.message : err}`);
		}
		writeJUnit(junitPath);
	}

	// A case of a known open defect: it runs and reports its outcome, and a skipped result fails strict CI
	async function muted(name, reason, fn) {
		const started = Date.now();
		let outcome = 'passes now - unmute it';
		try {
			await fn();
		} catch (err) {
			outcome = err && err.message ? err.message : String(err);
		}
		results.push({ name, ok: true, skipped: `${reason}: ${outcome}`, ms: Date.now() - started });
		console.log(`  MUTED ${name} (${reason})\n        ${outcome}`);
		writeJUnit(junitPath);
	}

	// Cases downstream of a failed one must not run their assertions against undefined
	// state - that reports a second, misleading defect. They fail explicitly instead.
	function requires(value, what) {
		if (value === null || value === undefined || value === '') {
			throw new Error(`precondition not met: ${what} - an earlier case did not produce it, so this case was not verified`);
		}
		return value;
	}

	function writeJUnit(filePath) {
		const failures = results.filter(r => !r.ok).length;
		const totalMs = results.reduce((sum, r) => sum + r.ms, 0);
		const escape = (s) => String(s).replace(/[<>&"']/g, c => (
			{ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

		const cases = results.map(r => {
			const head = `    <testcase classname="${escape(reportClass)}" name="${escape(r.name)}" time="${(r.ms / 1000).toFixed(3)}"`;
			if (r.skipped){
				return head + `>\n      <skipped message="${escape(r.skipped)}"/>\n    </testcase>`;
			}
			return r.ok
				? head + '/>'
				: head + `>\n      <failure message="${escape(r.error)}"/>\n    </testcase>`;
		}).join('\n');
		const skipped = results.filter(r => r.skipped).length;

		const xml =
			'<?xml version="1.0" encoding="UTF-8"?>\n' +
			`<testsuites name="${escape(reportName)}" tests="${results.length}" failures="${failures}" skipped="${skipped}" time="${(totalMs / 1000).toFixed(3)}">\n` +
			`  <testsuite name="${escape(reportClass)}" tests="${results.length}" failures="${failures}" skipped="${skipped}" time="${(totalMs / 1000).toFixed(3)}">\n` +
			cases + '\n  </testsuite>\n</testsuites>\n';

		fs.writeFileSync(filePath, xml, 'utf8');
	}

	// Names the report and runs the suite; returns a non-zero code when any case failed.
	function runSuite(options, main) {
		if (junitPath) { throw new Error('Create a fresh suite for each run'); }
		reportName = options.name;
		reportClass = options.className;
		junitPath = options.report;

		return Promise.resolve().then(main)
			.catch((err) => {
				results.push({ name: 'suite bootstrap', ok: false, ms: 0, error: err && err.message ? err.message : String(err) });
				console.error(`\nSuite aborted: ${err && err.message ? err.message : err}`);
			})
			.finally(() => {
				if (!results.length) { results.push({ name: 'suite bootstrap', ok: false, ms: 0, error: 'No tests executed' }); }
				writeJUnit(junitPath);
				const failures = results.filter(r => !r.ok).length;
				const mutedCount = results.filter(r => r.skipped).length;
				console.log(`\n${results.length - failures - mutedCount}/${results.length} passed, ${mutedCount} muted. JUnit: ${junitPath}`);
			})
			.then(() => results.every(r => r.ok && !r.skipped) ? 0 : 1);
	}

	return { test, muted, requires, runSuite };
}

module.exports = { createSuite };
