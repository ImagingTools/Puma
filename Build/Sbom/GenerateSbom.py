#!/usr/bin/env python3
"""
Generate the SBOM of a Puma build (SPDX 2.3, JSON).

The exact versions come from the build: `Config/CMake/PumaSbom.cmake` writes them at configure time into
`components.json` (Qt, OpenSSL, libpq, ImtCore, ACF, ... as CMake found them). Supplier, license, description, CPE and
the dependencies between the components come from the curated list `Docs/SBOM.json`, matched by name.

  components.json: [{"name": "Qt", "version": "6.8.3"}, {"name": "CMake", "version": "3.29.2"}, ...]

`--component NAME=VERSION` sets or overrides a version, e.g. for SQLite bundled with Qt.
With --strict (release builds) the script fails if a runtime component of the curated list has no exact version.

See Docs/Security/Sbom.md.
"""

import argparse
import datetime
import hashlib
import json
import re
import sys
import uuid
from pathlib import Path


SPDX_VERSION = "SPDX-2.3"
NAMESPACE_BASE = "https://github.com/ImagingTools/Puma/sbom"
PRODUCT_ID = "SPDXRef-Package-Puma"

# A version is exact if it has no range or wildcard parts
_RANGE_PATTERN = re.compile(r"[\[\]\*<>~^]|\bor\b|\blater\b|\bhigher\b|\.x\b", re.IGNORECASE)


def is_exact_version(version):
	return (bool(version) and str(version).strip().lower() not in ("unknown", "noassertion")
		and not _RANGE_PATTERN.search(str(version)))


def spdx_id(name):
	return "SPDXRef-Package-" + re.sub(r"[^A-Za-z0-9.\-]", "-", name)


class Curated:
	"""The curated list (an SPDX document such as Docs/SBOM.json)."""

	def __init__(self, document):
		self.document = document
		self.packages = {}
		for package in document.get("packages", []):
			self.packages[package["name"].lower()] = package

		names = {package["SPDXID"]: package["name"].lower() for package in document.get("packages", [])}
		self.build_tools = set()
		self.depends_on = {}  # lower-case name -> set of lower-case names
		for relationship in document.get("relationships", []):
			source = names.get(relationship.get("spdxElementId"))
			target = names.get(relationship.get("relatedSpdxElement"))
			kind = relationship.get("relationshipType")
			if kind == "BUILD_TOOL_OF" and source:
				self.build_tools.add(source)
			elif kind == "DEPENDS_ON" and source and target:
				self.depends_on.setdefault(source, set()).add(target)

	@property
	def product(self):
		return next((p for p in self.packages.values() if p.get("SPDXID") == PRODUCT_ID), {})

	@property
	def product_key(self):
		return self.product.get("name", "Puma").lower()

	def runtime_keys(self):
		return [key for key in self.packages if key != self.product_key and key not in self.build_tools]


def make_package(name, version, curated):
	source = curated.packages.get(name.lower(), {})
	package = {
		"SPDXID": spdx_id(source.get("name", name)),
		"name": source.get("name", name),
		"versionInfo": version or "NOASSERTION",
		"supplier": source.get("supplier", "NOASSERTION"),
		"downloadLocation": source.get("downloadLocation", "NOASSERTION"),
		"filesAnalyzed": False,
		"licenseConcluded": source.get("licenseConcluded", "NOASSERTION"),
		"licenseDeclared": source.get("licenseDeclared", "NOASSERTION"),
		"copyrightText": source.get("copyrightText", "NOASSERTION"),
	}

	references = []
	for reference in source.get("externalRefs", []):
		locator = reference["referenceLocator"]
		if reference.get("referenceType") == "purl":
			locator = locator.split("@")[0] + (f"@{version}" if version else "")
		elif reference.get("referenceType") == "cpe23Type" and version:
			parts = locator.split(":")
			if len(parts) > 5:
				parts[5] = version
				locator = ":".join(parts)
		references.append(dict(reference, referenceLocator=locator))
	if not any(r.get("referenceType") == "purl" for r in references):
		key = re.sub(r"[^a-z0-9.\-]", "", package["name"].lower())
		references.insert(0, {
			"referenceCategory": "PACKAGE-MANAGER",
			"referenceType": "purl",
			"referenceLocator": f"pkg:generic/{key}" + (f"@{version}" if version else ""),
		})
	package["externalRefs"] = references

	for field in ("description", "comment"):
		if source.get(field):
			package[field] = source[field]

	return package


def generate(product_version, versions, curated, strict, created=None):
	"""
	Make the SPDX document from the versions (lower-case name -> version) and the curated list.
	Returns (document or None, problems).
	"""
	problems = []

	for key in curated.runtime_keys():
		version = versions.get(key)
		name = curated.packages[key]["name"]
		if not version:
			problems.append(f"{name}: no version found by the build (give --component {name}=<version>)")
		elif not is_exact_version(version):
			problems.append(f"{name}: version '{version}' is not exact")

	if strict and problems:
		return None, problems

	product = dict(make_package(curated.product.get("name", "Puma"), product_version, curated))
	product["SPDXID"] = PRODUCT_ID
	product["primaryPackagePurpose"] = "APPLICATION"
	packages = [product]

	# Every component of the curated list, plus the ones the build added that the list does not know
	keys = [key for key in curated.packages if key != curated.product_key]
	keys += sorted(key for key in versions if key not in curated.packages and key != curated.product_key)

	ids = {}
	for key in keys:
		name = curated.packages.get(key, {}).get("name", key)
		package = make_package(name, versions.get(key), curated)
		ids[key] = package["SPDXID"]
		packages.append(package)

	relationships = [{"spdxElementId": "SPDXRef-DOCUMENT", "relationshipType": "DESCRIBES", "relatedSpdxElement": PRODUCT_ID}]
	for key in keys:
		if key in curated.build_tools:
			relationships.append({"spdxElementId": ids[key], "relationshipType": "BUILD_TOOL_OF", "relatedSpdxElement": PRODUCT_ID})
	for source, targets in sorted(curated.depends_on.items()):
		source_id = PRODUCT_ID if source == curated.product_key else ids.get(source)
		for target in sorted(targets):
			if source_id and target in ids:
				relationships.append({"spdxElementId": source_id, "relationshipType": "DEPENDS_ON", "relatedSpdxElement": ids[target]})
	# A component the curated list does not know: a direct dependency, to be described in Docs/SBOM.json
	for key in keys:
		if key not in curated.packages:
			relationships.append({"spdxElementId": PRODUCT_ID, "relationshipType": "DEPENDS_ON", "relatedSpdxElement": ids[key]})

	# Every LicenseRef- in a license expression must be declared, or the document is not valid SPDX
	licenses = list(curated.document.get("hasExtractedLicensingInfos", []))
	declared = {info["licenseId"] for info in licenses}
	for package in packages:
		for field in ("licenseConcluded", "licenseDeclared"):
			for reference in re.findall(r"LicenseRef-[A-Za-z0-9.\-]+", package.get(field) or ""):
				if reference not in declared:
					declared.add(reference)
					licenses.append({"licenseId": reference, "name": reference,
						"extractedText": f"License of the package {package['name']}, see its distribution."})

	created = created or datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
	fingerprint = hashlib.sha256(json.dumps(packages, sort_keys=True).encode("utf-8")).hexdigest()[:16]

	document = {
		"spdxVersion": SPDX_VERSION,
		"dataLicense": "CC0-1.0",
		"SPDXID": "SPDXRef-DOCUMENT",
		"name": f"Puma {product_version}",
		"documentNamespace": f"{NAMESPACE_BASE}/{product_version}-{fingerprint}-{uuid.uuid4()}",
		"creationInfo": {
			"created": created.strftime("%Y-%m-%dT%H:%M:%SZ"),
			"creators": ["Organization: ImagingTools GmbH", "Tool: Puma-GenerateSbom"],
		},
		"packages": packages,
		"relationships": relationships,
	}
	if licenses:
		document["hasExtractedLicensingInfos"] = licenses

	return document, problems


def parse_component_argument(value):
	if "=" not in value:
		raise argparse.ArgumentTypeError(f"expected NAME=VERSION, got '{value}'")
	name, version = value.split("=", 1)
	return name.strip(), version.strip()


def main(argv=None):
	parser = argparse.ArgumentParser(description="Generate the SPDX SBOM of a Puma build.")
	parser.add_argument("--components", help="components.json written by Config/CMake/PumaSbom.cmake")
	parser.add_argument("--component", action="append", default=[], type=parse_component_argument,
		help="Version of a component, NAME=VERSION (repeatable); overrides components.json")
	parser.add_argument("--curated", default=str(Path(__file__).resolve().parents[2] / "Docs" / "SBOM.json"),
		help="Curated list (default: Docs/SBOM.json)")
	parser.add_argument("--product-version", required=True, help="Version of Puma, e.g. 1.0.1")
	parser.add_argument("--output", required=True, help="SPDX JSON file to write")
	parser.add_argument("--strict", action="store_true", help="Fail if a runtime component has no exact version")
	args = parser.parse_args(argv)

	with open(args.curated, encoding="utf-8") as f:
		curated = Curated(json.load(f))

	versions = {}
	if args.components:
		with open(args.components, encoding="utf-8") as f:
			for item in json.load(f):
				if item.get("version"):
					versions[item["name"].lower()] = str(item["version"])
	for name, version in args.component:
		versions[name.lower()] = version

	document, problems = generate(args.product_version, versions, curated, args.strict)

	for problem in problems:
		print(("ERROR: " if args.strict else "WARNING: ") + problem, file=sys.stderr)

	if document is None:
		return 1

	Path(args.output).parent.mkdir(parents=True, exist_ok=True)
	with open(args.output, "w", encoding="utf-8", newline="\n") as f:
		json.dump(document, f, indent=2, ensure_ascii=False)
		f.write("\n")

	print(f"Written {args.output} ({len(document['packages'])} packages)")

	return 0


if __name__ == "__main__":
	sys.exit(main())
