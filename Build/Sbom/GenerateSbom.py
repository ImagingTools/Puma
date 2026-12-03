#!/usr/bin/env python3
"""
Generate the SBOM of a Puma build (SPDX 2.3, JSON) from the resolved dependency graph.

The versions come from the build itself, so the SBOM names the exact versions that are in the release: Conan
resolves `qt/[>=6.8]` or `imtcore/[~1]` to one version, and that version is written. Supplier, license and
description come from the curated list `Docs/SBOM.json`, matched by name.

Inputs:
  * the dependency graph of `conan graph info <dir> --format=json` (option --graph), or
  * the list that `conanfile.py` writes during `generate()` (option --dependencies), and
  * components that are not Conan packages of this build, with their exact version (option --component NAME=VERSION),
    for example Qt or OpenSSL of the system.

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

# Conan package name -> name in the curated list (Docs/SBOM.json), where they differ
CONAN_NAME_ALIASES = {
	"qt": "Qt",
	"openssl": "OpenSSL",
	"sqlite3": "SQLite",
	"imtcore": "ImtCore",
	"acf": "ACF",
	"libpq": "libpq",
	"nodejs": "Node.js",
	"cmake": "CMake",
}

# A version is exact if it has no range or wildcard characters
_RANGE_PATTERN = re.compile(r"[\[\]\*<>~^]|\bor\b|\blater\b|\bhigher\b|\.x\b", re.IGNORECASE)


def is_exact_version(version):
	return bool(version) and not _RANGE_PATTERN.search(str(version))


def spdx_id(name):
	return "SPDXRef-Package-" + re.sub(r"[^A-Za-z0-9.\-]", "-", name)


class Component:
	def __init__(self, name, version, context="host", purl=None, license=None, supplier=None, description=None,
			homepage=None, revision=None):
		self.name = name
		self.version = version
		self.context = context  # "host" (in the product) or "build" (build tool only)
		self.purl = purl
		self.license = license
		self.supplier = supplier
		self.description = description
		self.homepage = homepage
		self.revision = revision
		self.from_conan = False
		self.conan_name = None
		self.dependencies = set()  # names of components this one depends on

	@property
	def key(self):
		return self.name.lower()


def load_curated(path):
	"""Curated metadata by lower-case name, from an SPDX document such as Docs/SBOM.json, the product package and
	the names of the build tools (BUILD_TOOL_OF)."""
	if not path:
		return {}, None, set()

	with open(path, encoding="utf-8") as f:
		document = json.load(f)

	curated = {}
	product = None
	for package in document.get("packages", []):
		curated[package["name"].lower()] = package
		if package.get("SPDXID") == "SPDXRef-Package-Puma":
			product = package

	ids = {package["SPDXID"]: package["name"].lower() for package in document.get("packages", [])}
	build_tools = {ids[r["spdxElementId"]] for r in document.get("relationships", [])
		if r.get("relationshipType") == "BUILD_TOOL_OF" and r.get("spdxElementId") in ids}

	return curated, product, build_tools


def components_from_graph(graph_document):
	"""Components of `conan graph info --format=json` (Conan 2). The root node is the product."""
	nodes = graph_document["graph"]["nodes"]
	by_id = {}
	root = None
	for node_id, node in nodes.items():
		name = node.get("name")
		if not name:
			continue

		component = Component(
			name=name,
			version=str(node.get("version") or ""),
			context=node.get("context", "host"),
			purl=None,
			license=node.get("license"),
			description=node.get("description"),
			homepage=node.get("homepage") or node.get("url"),
			revision=node.get("rrev"))
		by_id[node_id] = (component, node)
		if str(node_id) == "0":
			root = component

	for node_id, (component, node) in by_id.items():
		for dep_id, edge in (node.get("dependencies") or {}).items():
			if dep_id not in by_id:
				continue
			# Only direct edges: the transitive ones are listed again by Conan
			if edge.get("direct", True):
				dep_component = by_id[dep_id][0]
				if edge.get("build") or dep_component.context == "build":
					dep_component.context = "build"
				component.dependencies.add(dep_component.key)

	components = [c for c, _ in by_id.values() if c is not root]

	return root, components


def components_from_list(dependency_list):
	"""Components of the list that conanfile.py writes: [{"name", "version", "context", "direct", "requires": [...]}]."""
	components = []
	direct = set()
	for item in dependency_list:
		component = Component(
			name=item["name"],
			version=str(item.get("version") or ""),
			context=item.get("context", "host"),
			license=item.get("license"),
			description=item.get("description"),
			homepage=item.get("homepage"),
			revision=item.get("revision"))
		component.dependencies = {name.lower() for name in item.get("requires", [])}
		components.append(component)
		if item.get("direct", False):
			direct.add(component.key)

	return direct, components


def apply_curated(component, curated):
	package = curated.get(CONAN_NAME_ALIASES.get(component.key, component.name).lower())
	if package is None:
		return

	component.name = package["name"] if component.key in CONAN_NAME_ALIASES else component.name
	component.supplier = component.supplier or package.get("supplier")
	component.license = package.get("licenseDeclared") or component.license
	component.description = component.description or package.get("description")
	component.homepage = component.homepage or package.get("downloadLocation")


def build_purl(component):
	if component.from_conan:
		return f"pkg:conan/{component.conan_name}@{component.version}"
	return f"pkg:generic/{component.key}@{component.version}"


def cpe_for(component, curated):
	package = curated.get(component.key)
	if package is None:
		return None
	for ref in package.get("externalRefs", []):
		if ref.get("referenceType") == "cpe23Type":
			parts = ref["referenceLocator"].split(":")
			if len(parts) > 5:
				parts[5] = component.version
				return ":".join(parts)
	return None


def make_package(component, curated):
	package = {
		"SPDXID": spdx_id(component.name),
		"name": component.name,
		"versionInfo": component.version,
		"supplier": component.supplier or "NOASSERTION",
		"downloadLocation": component.homepage or "NOASSERTION",
		"filesAnalyzed": False,
		"licenseConcluded": component.license or "NOASSERTION",
		"licenseDeclared": component.license or "NOASSERTION",
		"copyrightText": "NOASSERTION",
		"externalRefs": [{
			"referenceCategory": "PACKAGE-MANAGER",
			"referenceType": "purl",
			"referenceLocator": build_purl(component),
		}],
	}

	cpe = cpe_for(component, curated)
	if cpe:
		package["externalRefs"].append({
			"referenceCategory": "SECURITY",
			"referenceType": "cpe23Type",
			"referenceLocator": cpe,
		})

	if component.description:
		package["description"] = component.description

	if component.revision:
		package["comment"] = f"Conan recipe revision {component.revision}"

	return package


def generate(product_version, direct_names, components, curated, product_package, build_tools, extra_licenses,
		strict, created=None):
	"""Make the SPDX document. Returns (document, problems)."""
	problems = []

	direct_names = {CONAN_NAME_ALIASES.get(name, name).lower() for name in direct_names}
	for component in components:
		for name in list(component.dependencies):
			component.dependencies.discard(name)
			component.dependencies.add(CONAN_NAME_ALIASES.get(name, name).lower())
		apply_curated(component, curated)

	by_key = {c.key: c for c in components}

	# Runtime components of the curated list that the graph does not have, e.g. OpenSSL bundled with a system Qt
	for key, package in curated.items():
		if package.get("SPDXID") == "SPDXRef-Package-Puma" or key in by_key or key in build_tools:
			continue
		problems.append(f"{package['name']}: not in the dependency graph, no exact version (give --component {package['name']}=<version>)")

	for component in components:
		if component.context == "host" and not is_exact_version(component.version):
			problems.append(f"{component.name}: version '{component.version}' is not exact")

	product_id = "SPDXRef-Package-Puma"
	product = {
		"SPDXID": product_id,
		"name": "Puma",
		"versionInfo": product_version,
		"supplier": (product_package or {}).get("supplier", "Organization: ImagingTools GmbH"),
		"downloadLocation": "https://github.com/ImagingTools/Puma",
		"filesAnalyzed": False,
		"licenseConcluded": (product_package or {}).get("licenseDeclared", "LicenseRef-Puma-Commercial"),
		"licenseDeclared": (product_package or {}).get("licenseDeclared", "LicenseRef-Puma-Commercial"),
		"copyrightText": (product_package or {}).get("copyrightText", "NOASSERTION"),
		"primaryPackagePurpose": "APPLICATION",
	}

	packages = [product]
	relationships = [{
		"spdxElementId": "SPDXRef-DOCUMENT",
		"relationshipType": "DESCRIBES",
		"relatedSpdxElement": product_id,
	}]

	for component in sorted(components, key=lambda c: c.key):
		packages.append(make_package(component, curated))

	for component in sorted(components, key=lambda c: c.key):
		element_id = spdx_id(component.name)
		if component.context == "build":
			if component.key in direct_names:
				relationships.append({
					"spdxElementId": element_id,
					"relationshipType": "BUILD_TOOL_OF",
					"relatedSpdxElement": product_id,
				})
			continue

		if component.key in direct_names:
			relationships.append({
				"spdxElementId": product_id,
				"relationshipType": "DEPENDS_ON",
				"relatedSpdxElement": element_id,
			})

		for dependency_key in sorted(component.dependencies):
			dependency = by_key.get(dependency_key)
			if dependency is not None and dependency.context == "host":
				relationships.append({
					"spdxElementId": element_id,
					"relationshipType": "DEPENDS_ON",
					"relatedSpdxElement": spdx_id(dependency.name),
				})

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

	# Every LicenseRef- in a license expression must be declared, or the document is not valid SPDX
	licenses = list(extra_licenses or [])
	declared = {info["licenseId"] for info in licenses}
	for item in packages:
		for field in ("licenseConcluded", "licenseDeclared"):
			for reference in re.findall(r"LicenseRef-[A-Za-z0-9.\-]+", item.get(field) or ""):
				if reference not in declared:
					declared.add(reference)
					licenses.append({
						"licenseId": reference,
						"name": reference,
						"extractedText": f"License of the package {item['name']}, see its distribution.",
					})

	if licenses:
		document["hasExtractedLicensingInfos"] = licenses

	if problems and strict:
		return None, problems

	return document, problems


def parse_component_argument(value):
	if "=" not in value:
		raise argparse.ArgumentTypeError(f"expected NAME=VERSION, got '{value}'")
	name, version = value.split("=", 1)
	return name.strip(), version.strip()


def main(argv=None):
	parser = argparse.ArgumentParser(description="Generate the SPDX SBOM of a Puma build.")
	source = parser.add_mutually_exclusive_group(required=True)
	source.add_argument("--graph", help="JSON of 'conan graph info <dir> --format=json'")
	source.add_argument("--dependencies", help="JSON list written by conanfile.py")
	parser.add_argument("--curated", default=str(Path(__file__).resolve().parents[2] / "Docs" / "SBOM.json"),
		help="Curated metadata (default: Docs/SBOM.json)")
	parser.add_argument("--product-version", required=True, help="Version of Puma, e.g. 1.0.1")
	parser.add_argument("--component", action="append", default=[], type=parse_component_argument,
		help="Component outside the Conan graph with its exact version, NAME=VERSION (repeatable)")
	parser.add_argument("--output", required=True, help="SPDX JSON file to write")
	parser.add_argument("--strict", action="store_true", help="Fail if a runtime component has no exact version")
	args = parser.parse_args(argv)

	curated, product_package, build_tools = load_curated(args.curated)

	if args.graph:
		with open(args.graph, encoding="utf-8") as f:
			root, components = components_from_graph(json.load(f))
		direct_names = root.dependencies if root else set()
	else:
		with open(args.dependencies, encoding="utf-8") as f:
			direct_names, components = components_from_list(json.load(f))

	for component in components:
		component.from_conan = True
		component.conan_name = component.key

	for name, version in args.component:
		existing = [c for c in components if c.key == name.lower()
			or CONAN_NAME_ALIASES.get(c.key, "").lower() == name.lower()]
		if existing:
			existing[0].version = version
			continue
		component = Component(name=name, version=version)
		components.append(component)
		direct_names = set(direct_names) | {component.key}

	extra_licenses = []
	if args.curated:
		with open(args.curated, encoding="utf-8") as f:
			extra_licenses = json.load(f).get("hasExtractedLicensingInfos", [])

	document, problems = generate(args.product_version, set(direct_names), components, curated, product_package,
		build_tools, extra_licenses, args.strict)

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
