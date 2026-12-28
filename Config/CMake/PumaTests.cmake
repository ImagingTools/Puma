# Tests of Puma, included by Build/CMake/CMakeLists.txt when BUILD_TESTING is ON.


enable_testing()

# CTest registration of the tests: add_tests, add_qml_tests, add_node_test_suite, set_tests_environment
include("${IMTCOREDIR}/Config/CMake/ImtCoreTestRegistration.cmake")


# add_api_suite_run(<name> SUITE <file> SERVER <target>)
#
# Registers one more run of the runner of ServerApiPostman, with another suite file and another server program. It uses
# the Node.js packages that ServerApiPostmanInstall has installed.
function(add_api_suite_run testName)
	cmake_parse_arguments(PARSE_ARGV 1 ARG "" "SUITE;SERVER" "")

	add_test(NAME ${testName}
		COMMAND "${NODE_EXECUTABLE}" run-tests.mjs --suite ${ARG_SUITE} --bin "$<TARGET_FILE:${ARG_SERVER}>"
		WORKING_DIRECTORY "${TESTS_DIR}/TenantApiPostman"
	)
	set_tests_properties(${testName} PROPERTIES
		LABELS api
		TIMEOUT 1800
		FIXTURES_REQUIRED ServerApiPostmanModules
		ENVIRONMENT "IMTCOREDIR=${IMTCOREDIR}"
	)
endfunction()


# Servers of the API tests, with their own settings, ports and databases. The API tests of the products that use Puma as
# the authorization server start PumaServerPgTest too
add_subdirectory("${IMPL_DIR}/PumaServerPgTest/CMake" "${AUX_INCLUDE_DIR}/PumaServerPgTest")
imt_chain_windeploy_target(PumaServerPgTest)

add_subdirectory("${IMPL_DIR}/PumaServerSlTest/CMake" "${AUX_INCLUDE_DIR}/PumaServerSlTest")
imt_chain_windeploy_target(PumaServerSlTest)

# API on PostgreSQL
add_node_test_suite(ServerApiPostman
	DIRECTORY "${TESTS_DIR}/TenantApiPostman"
	LABEL api
	SERVER PumaServerPgTest
)

# Without Node.js or npm the suite above is not registered, and nothing below can run
if(TEST ServerApiPostman)
	# Expiry of the tokens and of the sessions, on a server with short sessions
	add_api_suite_run(ServerApiShortSessions SUITE suite-short-sessions.json SERVER PumaServerPgTest)

	# API on SQLite
	add_api_suite_run(ServerApiSqlite SUITE suite-sqlite.json SERVER PumaServerSlTest)

	# Both suites start PumaServerPgTest. The SQLite one has its own ports and may run next to them
	set_tests_properties(ServerApiPostman ServerApiShortSessions PROPERTIES RESOURCE_LOCK PumaServerPgTest)

	# Helpers of the suites
	add_test(NAME TestKitTest
		COMMAND "${NODE_EXECUTABLE}" --test
			"${TESTS_DIR}/PumaTestKit/runtime.test.js"
			"${TESTS_DIR}/TenantApiPostman/ws/subscription-session.test.js"
	)
	set_tests_properties(TestKitTest PROPERTIES LABELS unit TIMEOUT 300 FIXTURES_REQUIRED ServerApiPostmanModules)
endif()

# PowerShell stages of the CI runner of ProLife
if(WIN32)
	add_test(NAME TestStagesTest
		COMMAND powershell -NoProfile -ExecutionPolicy Bypass -File "${TESTS_DIR}/PumaTestKit/TestStages.test.ps1"
	)
	set_tests_properties(TestStagesTest PROPERTIES LABELS unit TIMEOUT 300)
endif()

# After the last test
set_tests_environment()

