project(PumaServerSlTest LANGUAGES CXX)


set(ARXC_CONFIG "${PROJECT_SOURCE_DIR}/../../../Config/PumaServer.awc")
set(ARXC_FILES "${PROJECT_SOURCE_DIR}/../${PROJECT_NAME}.acc")
set(ARXC_OUTDIR "${AUX_INCLUDE_DIR}")

if(WIN32)
#	set(CMAKE_WIN32_EXECUTABLE "on")
	set(ACF_CONVERT_FILES "${PROJECT_SOURCE_DIR}/../VC/PumaServerSlTest.rc.xtracf")
	set(ACF_CONVERT_REGISTRY "${PROJECT_SOURCE_DIR}/../VC/FileSubstitCopyApp.acc")
	set(ACF_CONVERT_CONFIG "${PROJECT_SOURCE_DIR}/../../../Config/BaseOnly.awc")
	set(RC_FILE "${AUX_INCLUDE_DIR}/${PROJECT_NAME}/PumaServerSlTest.rc")
endif()

include(${ACFDIR}/Config/CMake/CustomBuild.cmake)
include(${ACFDIR}/Config/CMake/ApplicationConfig.cmake)

# Settings resources of the test server, PumaServerSlTest.settingsResources.zip next to the binary, with the schema of a part
# of the settings: the test server keeps those values in its own file next to its ACF settings file
# (PumaServerSlTestSettings.json), see ImtCore/Config/CMake/SettingsResources.cmake. Without them it would take the
# settings resources of another server of the folder.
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
	# The test server: its own ports and database, as its ACC
	SETTINGS_DEFAULTS
		"Server/HttpPort=17789"
		"Server/WebSocketPort=18789"
		"Database/DatabaseName=\"puma_test\""
	OUTPUT_DIR "${AUX_INCLUDE_DIR}/${PROJECT_NAME}/SettingsResources"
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

target_link_libraries(PumaServerSlTest PRIVATE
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

