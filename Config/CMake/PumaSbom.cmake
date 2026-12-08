# SBOM of the build (Docs/Security/Sbom.md)
#
# At configure time: write the exact versions of the components this build uses into
#   <PUMADIR_BUILD>/Sbom/<config>_<TARGETNAME>/components.json
# Target PumaSbom (part of ALL when PowerShell is found): writes Puma.spdx.json next to it with Build/Sbom/GenerateSbom.ps1
# (PowerShell 7 "pwsh" on Linux and Windows, or Windows PowerShell 5.1).
#
# Versions that CMake cannot find (e.g. SQLite bundled with Qt) are given as cache variables:
#   -DPUMA_SBOM_SQLITE_VERSION=3.45.1 -DPUMA_SBOM_OPENSSL_VERSION=3.0.15
# Release builds: -DPUMA_SBOM_STRICT=ON, the build fails if a runtime component has no exact version.

option(PUMA_SBOM "Write the SBOM of the build" ON)
option(PUMA_SBOM_STRICT "Fail if a runtime component of the SBOM has no exact version (release builds)" OFF)
set(PUMA_SBOM_SQLITE_VERSION "" CACHE STRING "Version of SQLite (bundled with Qt), for the SBOM")
set(PUMA_SBOM_OPENSSL_VERSION "" CACHE STRING "Version of OpenSSL, for the SBOM; empty: as found by find_package(OpenSSL)")
set(PUMA_SBOM_LIBPQ_VERSION "" CACHE STRING "Version of libpq, for the SBOM; empty: as found by find_package(PostgreSQL)")

if(NOT PUMA_SBOM)
	return()
endif()

# Version of a source tree: its tag, or the commit if it has no tag
function(puma_sbom_git_version directory outputVariable)
	set(${outputVariable} "" PARENT_SCOPE)
	if(NOT directory OR NOT EXISTS "${directory}")
		return()
	endif()

	execute_process(
		COMMAND git -C "${directory}" describe --tags --always --dirty
		OUTPUT_VARIABLE version
		OUTPUT_STRIP_TRAILING_WHITESPACE
		ERROR_QUIET
		RESULT_VARIABLE result)
	if(result EQUAL 0)
		set(${outputVariable} "${version}" PARENT_SCOPE)
	endif()
endfunction()

set(_pumaSbomComponents "")

function(puma_sbom_add name version)
	if(version)
		set(_pumaSbomComponents "${_pumaSbomComponents}  {\"name\": \"${name}\", \"version\": \"${version}\"},\n" PARENT_SCOPE)
		message(STATUS "SBOM: ${name} ${version}")
	else()
		message(STATUS "SBOM: ${name} - version unknown")
	endif()
endfunction()

# Qt (found by Build/CMake/CMakeLists.txt)
puma_sbom_add("Qt" "${Qt${QT_VERSION_MAJOR}_VERSION}")

# OpenSSL
set(_pumaSbomOpenSsl "${PUMA_SBOM_OPENSSL_VERSION}")
if(NOT _pumaSbomOpenSsl)
	if(NOT WIN32 OR USE_FIND_PACKAGE)
		find_package(OpenSSL QUIET)
		if(OPENSSL_FOUND)
			set(_pumaSbomOpenSsl "${OPENSSL_VERSION}")
		endif()
	endif()
endif()
if(WIN32 AND NOT USE_FIND_PACKAGE AND PUMA_SBOM_STRICT AND NOT _pumaSbomOpenSsl)
	message(FATAL_ERROR "SBOM: set PUMA_SBOM_OPENSSL_VERSION for strict legacy Windows builds")
endif()
puma_sbom_add("OpenSSL" "${_pumaSbomOpenSsl}")

# libpq
set(_pumaSbomLibpq "${PUMA_SBOM_LIBPQ_VERSION}")
if(NOT _pumaSbomLibpq)
	find_package(PostgreSQL QUIET)
	if(PostgreSQL_FOUND)
		set(_pumaSbomLibpq "${PostgreSQL_VERSION_STRING}")
	endif()
endif()
puma_sbom_add("libpq" "${_pumaSbomLibpq}")

# SQLite: bundled with the Qt SQL driver, CMake cannot see its version
puma_sbom_add("SQLite" "${PUMA_SBOM_SQLITE_VERSION}")

# ImtCore and ACF: version of their source trees
puma_sbom_git_version("${IMTCOREDIR}" _pumaSbomImtCore)
puma_sbom_add("ImtCore" "${_pumaSbomImtCore}")

set(_pumaSbomAcfDir "${ACFDIR}")
if(NOT _pumaSbomAcfDir)
	file(TO_CMAKE_PATH "$ENV{ACFDIR}" _pumaSbomAcfDir)
endif()
puma_sbom_git_version("${_pumaSbomAcfDir}" _pumaSbomAcf)
puma_sbom_add("ACF" "${_pumaSbomAcf}")

# Build tools
puma_sbom_add("CMake" "${CMAKE_VERSION}")
if(NODE_EXE)
	execute_process(COMMAND "${NODE_EXE}" --version OUTPUT_VARIABLE _pumaSbomNode OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
	string(REGEX REPLACE "^v" "" _pumaSbomNode "${_pumaSbomNode}")
	puma_sbom_add("Node.js" "${_pumaSbomNode}")
endif()

# Puma itself
puma_sbom_git_version("${PUMADIR}" PUMA_SBOM_PRODUCT_VERSION)
if(NOT PUMA_SBOM_PRODUCT_VERSION)
	if(PUMA_SBOM_STRICT)
		message(FATAL_ERROR "SBOM: Puma product version is unavailable; strict mode requires a Git checkout")
	else()
		set(PUMA_SBOM_PRODUCT_VERSION "unknown")
	endif()
endif()

string(REGEX REPLACE ",\n$" "\n" _pumaSbomComponents "${_pumaSbomComponents}")
if(CMAKE_CONFIGURATION_TYPES)
	foreach(_pumaSbomConfig IN LISTS CMAKE_CONFIGURATION_TYPES)
		file(MAKE_DIRECTORY "${PUMADIR_BUILD}/Sbom/${_pumaSbomConfig}_${TARGETNAME}")
	endforeach()
	set(PUMA_SBOM_DIR "${PUMADIR_BUILD}/Sbom/$<CONFIG>_${TARGETNAME}")
	file(GENERATE OUTPUT "${PUMA_SBOM_DIR}/components.json" CONTENT "[\n${_pumaSbomComponents}]\n")
else()
	set(PUMA_SBOM_DIR "${PUMADIR_BUILD}/Sbom/${CMAKE_BUILD_TYPE}_${TARGETNAME}")
	file(MAKE_DIRECTORY "${PUMA_SBOM_DIR}")
	file(WRITE "${PUMA_SBOM_DIR}/components.json" "[\n${_pumaSbomComponents}]\n")
endif()

find_program(PUMA_SBOM_POWERSHELL NAMES pwsh powershell DOC "PowerShell used to write the SBOM")
if(NOT PUMA_SBOM_POWERSHELL)
	if(PUMA_SBOM_STRICT)
		message(FATAL_ERROR "SBOM: PowerShell (pwsh or powershell) is required when PUMA_SBOM_STRICT is enabled")
	else()
		message(WARNING "SBOM: PowerShell (pwsh or powershell) not found, Puma.spdx.json is not written (components.json is)")
		return()
	endif()
endif()

set(_pumaSbomStrict "")
if(PUMA_SBOM_STRICT)
	set(_pumaSbomStrict "-Strict")
endif()

add_custom_target(PumaSbom ALL
	COMMAND "${PUMA_SBOM_POWERSHELL}" -NoProfile -NonInteractive -ExecutionPolicy Bypass
		-File "${PUMADIR}/Build/Sbom/GenerateSbom.ps1"
		-Components "${PUMA_SBOM_DIR}/components.json"
		-Curated "${PUMADIR}/Docs/SBOM.json"
		-ProductVersion "${PUMA_SBOM_PRODUCT_VERSION}"
		-Output "${PUMA_SBOM_DIR}/Puma.spdx.json"
		${_pumaSbomStrict}
	BYPRODUCTS "${PUMA_SBOM_DIR}/Puma.spdx.json"
	COMMENT "Writing the SBOM ${PUMA_SBOM_DIR}/Puma.spdx.json"
	VERBATIM)
