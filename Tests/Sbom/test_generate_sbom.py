"""Tests of Build/Sbom/GenerateSbom.py. Run: python -m unittest discover -s Tests/Sbom"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "Build" / "Sbom"))

import GenerateSbom  # noqa: E402


# The shape of 'conan graph info . --format=json' (Conan 2), reduced to the fields the script reads
GRAPH = {
	"graph": {
		"nodes": {
			"0": {"name": "puma", "version": "git.1234abcd", "context": "host",
				"dependencies": {
					"1": {"direct": True, "build": False},
					"2": {"direct": True, "build": False},
					"3": {"direct": True, "build": False},
					"4": {"direct": True, "build": False},
					"5": {"direct": True, "build": False},
					"6": {"direct": True, "build": True},
					"7": {"direct": False, "build": False},
				}},
			"1": {"name": "qt", "version": "6.8.3", "context": "host", "rrev": "abc", "dependencies": {"7": {"direct": True}}},
			"2": {"name": "imtcore", "version": "1.4.2", "context": "host", "dependencies": {"3": {"direct": True}}},
			"3": {"name": "acf", "version": "1.9.0", "context": "host", "dependencies": {}},
			"4": {"name": "acfsln", "version": "1.9.0", "context": "host", "license": "LicenseRef-ACF", "dependencies": {}},
			"5": {"name": "libpq", "version": "15.5", "context": "host", "dependencies": {}},
			"6": {"name": "nodejs", "version": "18.15.0", "context": "build", "dependencies": {}},
			"7": {"name": "openssl", "version": "3.0.15", "context": "host", "dependencies": {}},
		}
	}
}


def run(graph, *extra):
	with tempfile.TemporaryDirectory() as directory:
		graph_path = Path(directory) / "graph.json"
		output_path = Path(directory) / "sbom.spdx.json"
		graph_path.write_text(json.dumps(graph), encoding="utf-8")
		code = GenerateSbom.main(["--graph", str(graph_path), "--product-version", "1.0.1",
			"--output", str(output_path), *extra])
		document = json.loads(output_path.read_text(encoding="utf-8")) if output_path.exists() else None
		return code, document


def package(document, name):
	return next(p for p in document["packages"] if p["name"] == name)


def related(document, relationship, element_id):
	return {r["relatedSpdxElement"] for r in document["relationships"]
		if r["relationshipType"] == relationship and r["spdxElementId"] == element_id}


class GenerateSbomTest(unittest.TestCase):
	def test_exact_versions_from_graph(self):
		code, document = run(GRAPH, "--component", "SQLite=3.45.1")
		self.assertEqual(code, 0)
		self.assertEqual(package(document, "Qt")["versionInfo"], "6.8.3")
		self.assertEqual(package(document, "ImtCore")["versionInfo"], "1.4.2")
		self.assertEqual(package(document, "OpenSSL")["versionInfo"], "3.0.15")
		self.assertEqual(package(document, "SQLite")["versionInfo"], "3.45.1")
		self.assertEqual(package(document, "Puma")["versionInfo"], "1.0.1")

	def test_curated_metadata_and_identifiers(self):
		_, document = run(GRAPH, "--component", "SQLite=3.45.1")
		openssl = package(document, "OpenSSL")
		self.assertEqual(openssl["supplier"], "Organization: OpenSSL Software Foundation")
		locators = {r["referenceLocator"] for r in openssl["externalRefs"]}
		self.assertIn("pkg:conan/openssl@3.0.15", locators)
		self.assertIn("cpe:2.3:a:openssl:openssl:3.0.15:*:*:*:*:*:*:*", locators)
		self.assertIn("pkg:generic/sqlite@3.45.1", {r["referenceLocator"] for r in package(document, "SQLite")["externalRefs"]})

	def test_transitive_dependencies(self):
		_, document = run(GRAPH, "--component", "SQLite=3.45.1")
		self.assertIn(package(document, "ImtCore")["SPDXID"], related(document, "DEPENDS_ON", "SPDXRef-Package-Puma"))
		self.assertIn(package(document, "ACF")["SPDXID"], related(document, "DEPENDS_ON", package(document, "ImtCore")["SPDXID"]))
		self.assertIn(package(document, "OpenSSL")["SPDXID"], related(document, "DEPENDS_ON", package(document, "Qt")["SPDXID"]))
		# OpenSSL comes through Qt, not directly
		self.assertNotIn(package(document, "OpenSSL")["SPDXID"], related(document, "DEPENDS_ON", "SPDXRef-Package-Puma"))

	def test_build_tools_are_not_runtime_dependencies(self):
		_, document = run(GRAPH, "--component", "SQLite=3.45.1")
		node = package(document, "Node.js")
		self.assertNotIn(node["SPDXID"], related(document, "DEPENDS_ON", "SPDXRef-Package-Puma"))
		self.assertIn("SPDXRef-Package-Puma", related(document, "BUILD_TOOL_OF", node["SPDXID"]))

	def test_strict_fails_on_missing_component(self):
		# SQLite is not in the graph and not given
		code, document = run(GRAPH, "--strict")
		self.assertEqual(code, 1)
		self.assertIsNone(document)

	def test_strict_fails_on_version_range(self):
		graph = json.loads(json.dumps(GRAPH))
		graph["graph"]["nodes"]["1"]["version"] = "6.8 or later"
		code, _ = run(graph, "--strict", "--component", "SQLite=3.45.1")
		self.assertEqual(code, 1)

	def test_strict_passes_when_complete(self):
		code, document = run(GRAPH, "--strict", "--component", "SQLite=3.45.1")
		self.assertEqual(code, 0)
		self.assertEqual(document["spdxVersion"], "SPDX-2.3")

	def test_component_overrides_graph_version(self):
		_, document = run(GRAPH, "--component", "SQLite=3.45.1", "--component", "OpenSSL=3.0.16")
		self.assertEqual(package(document, "OpenSSL")["versionInfo"], "3.0.16")

	def test_dependency_list_of_conanfile(self):
		dependencies = [
			{"name": "qt", "version": "6.8.3", "context": "host", "direct": True, "requires": ["openssl"]},
			{"name": "openssl", "version": "3.0.15", "context": "host", "direct": False},
			{"name": "nodejs", "version": "18.15.0", "context": "build", "direct": True},
		]
		with tempfile.TemporaryDirectory() as directory:
			path = Path(directory) / "dependencies.json"
			output = Path(directory) / "sbom.json"
			path.write_text(json.dumps(dependencies), encoding="utf-8")
			code = GenerateSbom.main(["--dependencies", str(path), "--product-version", "1.0.1", "--output", str(output)])
			document = json.loads(output.read_text(encoding="utf-8"))
		self.assertEqual(code, 0)
		self.assertIn(package(document, "Qt")["SPDXID"], related(document, "DEPENDS_ON", "SPDXRef-Package-Puma"))
		self.assertIn(package(document, "OpenSSL")["SPDXID"], related(document, "DEPENDS_ON", package(document, "Qt")["SPDXID"]))

	def test_license_references_are_declared(self):
		# acfsln has a license of its own that is not in the curated list
		_, document = run(GRAPH, "--component", "SQLite=3.45.1")
		declared = {info["licenseId"] for info in document["hasExtractedLicensingInfos"]}
		self.assertIn("LicenseRef-ACF", declared)
		self.assertIn("LicenseRef-Puma-Commercial", declared)

	def test_exact_version_rule(self):
		for version in ("6.8.3", "15.5", "git.1234abcd", "1.0.0-rc1"):
			self.assertTrue(GenerateSbom.is_exact_version(version), version)
		for version in ("6.8 or later", "1.x", "[>=6.8]", "3.26 or higher", "", None, "~1"):
			self.assertFalse(GenerateSbom.is_exact_version(version), version)


if __name__ == "__main__":
	unittest.main()
