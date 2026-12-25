project(PumaServerSl LANGUAGES CXX)


set(ARXC_CONFIG "${PROJECT_SOURCE_DIR}/../../../Config/PumaServer.awc")
set(ARXC_FILES "${PROJECT_SOURCE_DIR}/../${PROJECT_NAME}.acc")
set(ARXC_OUTDIR "${AUX_INCLUDE_DIR}")

if(WIN32)
#	set(CMAKE_WIN32_EXECUTABLE "on")
	set(ACF_CONVERT_FILES "${PROJECT_SOURCE_DIR}/../VC/PumaServerSl.rc.xtracf")
	set(ACF_CONVERT_REGISTRY "${PROJECT_SOURCE_DIR}/../VC/FileSubstitCopyApp.acc")
	set(ACF_CONVERT_CONFIG "${PROJECT_SOURCE_DIR}/../../../Config/BaseOnly.awc")
	set(RC_FILE "${AUX_INCLUDE_DIR}/${PROJECT_NAME}/PumaServerSl.rc")
endif()

include(${ACFDIR}/Config/CMake/CustomBuild.cmake)
include(${ACFDIR}/Config/CMake/ApplicationConfig.cmake)

# Settings resources of the service, PumaServerSl.settingsResources.zip next to the binary: SettingsConfigurator.qml
# (Agentino gets the path of the settings file, the connections and the tracing level of the service from it), the
# main QML of the GUI of the settings and the schema of a part of the settings (PumaSettings.schema.json),
# see ImtCore/Config/CMake/SettingsResources.cmake.
set(settingsResourcesInstall "")
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
	set(settingsResourcesInstall INSTALL_DESTINATION bin INSTALL_COMPONENT ${PROJECT_NAME})
endif()
include(${IMTCOREDIR}/Config/CMake/SettingsResources.cmake)
imt_add_settings_resources(
	TARGET ${PROJECT_NAME}
	SETTINGS_ACC "${PROJECT_SOURCE_DIR}/../../../Partitura/PumaVoce.arp/PumaSettings.acc"
	SETTINGS_ELEMENT FileAutoPersistence
	APPLICATION_ACC "${PROJECT_SOURCE_DIR}/../${PROJECT_NAME}.acc"
	APPLICATION_ELEMENT Application
	SETTINGS_INSTANCE_ELEMENT PumaServerBase/PumaSettings
	CONNECTIONS_ELEMENT ConnectionCollection
	VIEW_QML "${PROJECT_SOURCE_DIR}/../../PumaServerConfigurator/Qml/PumaServerConfigurator.qml"
	SETTINGS_SCHEMA "${PROJECT_SOURCE_DIR}/../../../Partitura/PumaVoce.arp/PumaSettings.schema.json"
	OUTPUT_DIR "${AUX_INCLUDE_DIR}/${PROJECT_NAME}/SettingsResources"
	${settingsResourcesInstall}
)

include(${IMTCOREDIR}/Config/CMake/OpenSSL.cmake)
include(${IMTCOREDIR}/Config/CMake/Quazip.cmake)
include(${ACFDIR}/Config/CMake/DeployQt.cmake)

if(WIN32 AND NOT USE_FIND_PACKAGE)
	file(COPY ${OPENSSLDIR}/lib/x64/libcrypto-3-x64.dll DESTINATION ${PROJECT_SOURCE_DIR}/../../../Bin/${CMAKE_BUILD_TYPE}_${TARGETNAME})
	file(COPY ${OPENSSLDIR}/lib/x64/libssl-3-x64.dll DESTINATION ${PROJECT_SOURCE_DIR}/../../../Bin/${CMAKE_BUILD_TYPE}_${TARGETNAME})
endif()

if(WEB_COMPILE)
	add_compile_definitions(WEB_COMPILE)
endif()

target_link_libraries(PumaServerSl PRIVATE
	ImtCore::imtsettings
	pumaqml
	PumaLoc
	ImtCore::imtstyle
	ImtCore::imtgui
	ImtCore::imtguigql
	ImtCore::imtauthgui
	ImtCore::imtstylecontrolsqml
	ImtCore::imtserverapp
	ImtCore::imtauthgql
	ImtCore::imtauthdb
	ImtCore::imtnotifydb
	ImtCore::imtlog
	ImtCore::imtchat
	ImtCore::imtchatdb
	ImtCore::ImtCoreLoc
	Acf::iqtdoc
)

include(${IACFDIR}/Config/CMake/zlib.cmake)

set(DEPLOY_QT_QML_DIRS "${IMTCOREDIR}/Qml")
deploy_qt(TARGET ${PROJECT_NAME})
unset(DEPLOY_QT_QML_DIRS)

