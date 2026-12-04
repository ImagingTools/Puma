"""Tests of Build/Sbom/GenerateSbom.py. Run: python -m unittest discover -s Tests/Sbom"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "Build" / "Sbom"))

import GenerateSbom  # noqa: E402


# What Config/CMake/PumaSbom.cmake writes for a complete build
COMPONENTS = [
	{"name": "Qt", "version": "6.8.3"},
	{"name": "OpenSSL", "version": "3.0.15"},
	{"name": "libpq", "version": "15.5"},
	{"name": "SQLite", "version": "3.45.1"},
	{"name": "ImtCore", "version": "v1.4.2"},
	{"name": "ACF", "version": "v1.9.0"},
	{"name": "CMake", "version": "3.29.2"},
	{"name": "Node.js", "version": "20.11.1"},
]


def run(components, *extra):
	with tempfile.TemporaryDirectory() as directory:
		components_path = Path(directory) / "components.json"
		output_path = Path(directory) / "Puma.spdx.json"
		components_path.write_text(json.dumps(components), encoding="utf-8")
		code = GenerateSbom.main(["--components", str(components_path), "--product-version", "1.0.1",
			"--output", str(output_path), *extra])
		document = json.loads(output_path.read_text(encoding="utf-8")) if output_path.exists() else None
		return code, document


def without(name):
	return [c for c in COMPONENTS if c["name"] != name]


def package(document, name):
	return next(p for p in document["packages"] if p["name"] == name)


def related(document, relationship, element_id):
	return {r["relatedSpdxElement"] for r in document["relationships"]
		if r["relationshipType"] == relationship and r["spdxElementId"] == element_id}


def locators(document, name):
	return {r["referenceLocator"] for r in package(document, name)["externalRefs"]}


class GenerateSbomTest(unittest.TestCase):
	def test_exact_versions_of_the_build(self):
		code, document = run(COMPONENTS)
		self.assertEqual(code, 0)
		self.assertEqual(package(document, "Puma")["versionInfo"], "1.0.1")
		self.assertEqual(package(document, "Qt")["versionInfo"], "6.8.3")
		self.assertEqual(package(document, "ImtCore")["versionInfo"], "v1.4.2")
		self.assertEqual(package(document, "SQLite")["versionInfo"], "3.45.1")

	def test_curated_metadata(self):
		_, document = run(COMPONENTS)
		openssl = package(document, "OpenSSL")
		self.assertEqual(openssl["supplier"], "Organization: OpenSSL Software Foundation")
		self.assertNotEqual(openssl["licenseDeclared"], "NOASSERTION")

	def test_purl_and_cpe_carry_the_version(self):
		_, document = run(COMPONENTS)
		self.assertIn("pkg:generic/openssl@3.0.15", locators(document, "OpenSSL"))
		self.assertIn("cpe:2.3:a:openssl:openssl:3.0.15:*:*:*:*:*:*:*", locators(document, "OpenSSL"))
		self.assertIn("cpe:2.3:a:postgresql:postgresql:15.5:*:*:*:*:*:*:*", locators(document, "libpq"))

	def test_dependencies_from_the_curated_list(self):
		_, document = run(COMPONENTS)
		direct = related(document, "DEPENDS_ON", "SPDXRef-Package-Puma")
		self.assertIn(package(document, "ImtCore")["SPDXID"], direct)
		self.assertIn(package(document, "Qt")["SPDXID"], direct)
		self.assertIn(package(document, "ACF")["SPDXID"], related(document, "DEPENDS_ON", package(document, "ImtCore")["SPDXID"]))

	def test_build_tools_are_not_runtime_dependencies(self):
		_, document = run(COMPONENTS)
		for name in ("CMake", "Node.js"):
			element_id = package(document, name)["SPDXID"]
			self.assertNotIn(element_id, related(document, "DEPENDS_ON", "SPDXRef-Package-Puma"))
			self.assertIn("SPDXRef-Package-Puma", related(document, "BUILD_TOOL_OF", element_id))

	def test_missing_build_tool_version_is_no_error(self):
		code, _ = run(without("Node.js"), "--strict")
		self.assertEqual(code, 0)

	def test_strict_fails_on_missing_runtime_component(self):
		code, document = run(without("SQLite"), "--strict")
		self.assertEqual(code, 1)
		self.assertIsNone(document)

	def test_strict_fails_on_version_range(self):
		components = without("Qt") + [{"name": "Qt", "version": "6.8 or later"}]
		code, _ = run(components, "--strict")
		self.assertEqual(code, 1)

	def test_strict_fails_on_sentinel_version(self):
		for version in ("unknown", "NOASSERTION"):
			code, document = run(without("SQLite"), "--strict", "--component", f"SQLite={version}")
			self.assertEqual(code, 1)
			self.assertIsNone(document)

	def test_without_strict_missing_version_is_noassertion(self):
		code, document = run(without("SQLite"))
		self.assertEqual(code, 0)
		self.assertEqual(package(document, "SQLite")["versionInfo"], "NOASSERTION")

	def test_component_argument_sets_and_overrides(self):
		code, document = run(without("SQLite"), "--strict", "--component", "SQLite=3.46.0", "--component", "OpenSSL=3.0.16")
		self.assertEqual(code, 0)
		self.assertEqual(package(document, "SQLite")["versionInfo"], "3.46.0")
		self.assertEqual(package(document, "OpenSSL")["versionInfo"], "3.0.16")

	def test_unknown_component_is_listed(self):
		_, document = run(COMPONENTS + [{"name": "zlib", "version": "1.3.1"}])
		self.assertEqual(package(document, "zlib")["versionInfo"], "1.3.1")
		self.assertIn(package(document, "zlib")["SPDXID"], related(document, "DEPENDS_ON", "SPDXRef-Package-Puma"))

	def test_license_references_are_declared(self):
		_, document = run(COMPONENTS)
		declared = {info["licenseId"] for info in document["hasExtractedLicensingInfos"]}
		used = set()
		for item in document["packages"]:
			for field in ("licenseConcluded", "licenseDeclared"):
				used.update(part for part in item[field].replace("(", " ").replace(")", " ").split() if part.startswith("LicenseRef-"))
		self.assertTrue(used)
		self.assertLessEqual(used, declared)

	def test_exact_version_rule(self):
		for version in ("6.8.3", "15.5", "v1.4.2", "eedf5d8", "1.0.0-rc1"):
			self.assertTrue(GenerateSbom.is_exact_version(version), version)
		for version in ("6.8 or later", "1.x", "[>=6.8]", "3.26 or higher", "unknown", "NOASSERTION",
			" noassertion ", "", None, "~1"):
			self.assertFalse(GenerateSbom.is_exact_version(version), version)


if __name__ == "__main__":
	unittest.main()
