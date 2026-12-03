project(pumaqml LANGUAGES CXX)

include(${IMTCOREDIR}/Config/CMake/WebCompiler.cmake)
include(${ACFDIR}/Config/CMake/StaticConfig.cmake)

set(buildwebdir ${PUMADIR_BUILD}/AuxInclude/Web)

# Pairs of a source folder and its folder in the web build; a source folder with .ts files is embedded as translations
list(APPEND webdirs ${PUMADIR}/Include/pumaqml/Qml)
list(APPEND webdirs ${buildwebdir}/src)

getImtCoreQmlWebDirs(webdirs "${buildwebdir}")

if(DEFINED WEB_COMPILE AND WEB_COMPILE)
	# overridden by JQML_VERSION and JQML_WEB_ALL_VERSIONS
	set(jqmlversion "v4")
	set(jqmlallversions OFF)

	set(resname "puma")
	set(inputjs "${PUMADIR}/Include/pumaqml/puma.json")
	set(appicon "../Icons/PumaIcon.svg")
	set(dataroot "/Puma/Views/")
	set(startqml "${PUMADIR}/Include/pumaqml/Qml/PumaWeb.qml")
	list(APPEND envvar "IMTCOREDIR=${IMTCOREDIR}")
	list(APPEND envvar "IMTCOREDIR_BUILD=${IMTCOREDIR_BUILD}")
	list(APPEND envvar "PUMADIR=${PUMADIR}")
	jq_compile_web("${webdirs}" "${buildwebdir}" "${resname}" "${inputjs}" "${appicon}" "${dataroot}" "${startqml}" "${envvar}")
endif()

