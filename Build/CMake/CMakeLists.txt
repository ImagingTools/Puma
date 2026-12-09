cmake_minimum_required(VERSION 3.26)

project(Puma)


if(NOT DEFINED QT_VERSION_MAJOR)
	find_package(QT NAMES Qt6 Qt5 COMPONENTS Core)
	find_package("Qt${QT_VERSION_MAJOR}" COMPONENTS Core Widgets QuickWidgets Core Gui Xml Network Svg Sql WebSockets Qml Concurrent REQUIRED)

	if(QT_VERSION_MAJOR EQUAL 6)
		find_package("Qt${QT_VERSION_MAJOR}" COMPONENTS Core5Compat REQUIRED)
	endif()

	if (BUILD_TESTING)
		find_package("Qt${QT_VERSION_MAJOR}" COMPONENTS Test REQUIRED)
	endif()
endif()

set(ACF_MODERN_CMAKE ON)
set(ACF_PACKAGE_NAME "Puma")

if(NOT DEFINED WEB_COMPILE)
	set(WEB_COMPILE ON CACHE BOOL "Build the web console")
endif()

include("${CMAKE_CURRENT_LIST_DIR}/../../Config/CMake/PumaEnv.cmake")

set(INCLUDE_DIR		"${PUMADIR}/Include")
set(IMPL_DIR		"${PUMADIR}/Impl")
set(AUX_INCLUDE_DIR "${PUMADIR_BUILD}/AuxInclude/${TARGETNAME}/GeneratedFiles")

if(USE_FIND_PACKAGE)
	find_program(NODE_EXE NAMES node)
	message("NODE_EXE found: ${NODE_EXE}")
endif()

# Include
add_subdirectory("${INCLUDE_DIR}/pumaqml/CMake" "${AUX_INCLUDE_DIR}/pumaqml")

# Localization
add_subdirectory("${IMPL_DIR}/PumaLoc/CMake" "${AUX_INCLUDE_DIR}/PumaLoc")

# Plug-ins
add_subdirectory("${IMPL_DIR}/Plugins/PumaSettingsPlugin/CMake" "${AUX_INCLUDE_DIR}/PumaSettingsPlugin")

# Impl
add_subdirectory("${IMPL_DIR}/PumaServerPg/CMake" "${AUX_INCLUDE_DIR}/PumaServerPg")
imt_chain_windeploy_target(PumaServerPg)

add_subdirectory("${IMPL_DIR}/PumaServerSl/CMake" "${AUX_INCLUDE_DIR}/PumaServerSl")
imt_chain_windeploy_target(PumaServerSl)

add_subdirectory("${IMPL_DIR}/PumaServerPgTest/CMake" "${AUX_INCLUDE_DIR}/PumaServerPgTest")
imt_chain_windeploy_target(PumaServerPgTest)

add_subdirectory("${IMPL_DIR}/PumaServerSlTest/CMake" "${AUX_INCLUDE_DIR}/PumaServerSlTest")
imt_chain_windeploy_target(PumaServerSlTest)

add_subdirectory("${IMPL_DIR}/PumaServerConfigurator/CMake" "${AUX_INCLUDE_DIR}/PumaServerConfigurator")
imt_chain_windeploy_target(PumaServerConfigurator)

if(WIN32)
	add_subdirectory("${IMPL_DIR}/PumaClient/CMake" "${AUX_INCLUDE_DIR}/PumaClient")
	imt_chain_windeploy_target(PumaClient)

	add_subdirectory("${IMPL_DIR}/AuthClientSdk/CMake" "${AUX_INCLUDE_DIR}/AuthClientSdk")
	add_subdirectory("${IMPL_DIR}/AuthServerSdk/CMake" "${AUX_INCLUDE_DIR}/AuthServerSdk")

	# Tests
	if (BUILD_TESTING)
		# Qt::Test must be found in this directory scope, not only inside pumatest/CMake:
		# imported targets are directory-scoped, and PumaLibraryDependencies.cmake (included
		# below, from here) links pumatest to Qt::Test only if the target is visible here -
		# declare_target_dependencies() skips missing targets silently. In a superbuild
		# (DevAll) QT_VERSION_MAJOR is already defined, so the find_package() block at the
		# top of this file is skipped and does not provide it.
		find_package("Qt${QT_VERSION_MAJOR}" COMPONENTS Test REQUIRED)

		add_subdirectory("${INCLUDE_DIR}/pumatest/CMake" "${AUX_INCLUDE_DIR}/pumatest")
	endif()
endif()

# Declare target-based deps so include paths/link order propagate transitively across Puma
# libraries and onto the underlying ImtCore::/Acf::/AcfSln::/IAcf:: libraries.
include("${CMAKE_CURRENT_LIST_DIR}/../../Config/CMake/PumaLibraryDependencies.cmake")

# SBOM of the build (Docs/Security/Sbom.md)
include("${CMAKE_CURRENT_LIST_DIR}/../../Config/CMake/PumaSbom.cmake")
