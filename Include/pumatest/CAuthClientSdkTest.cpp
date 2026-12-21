// SPDX-License-Identifier: LicenseRef-Puma-Commercial
#include "CAuthClientSdkTest.h"


// STL includes
#include <algorithm>

// ACF includes
#include <itest/CStandardTestExecutor.h>


using namespace AuthClientSdk;


// Passwords that satisfy the password policy of the server (length, frequently used passwords)
static const char* const s_superuserPassword = "Su_Test_Pass_8314";
static const char* const s_userPassword = "User_Test_Pass_5927";
static const char* const s_newUserPassword = "User_Test_Pass_6038";
static const char* const s_otherPassword = "Wrong_Test_Pass_7149";


static const QByteArrayList s_roleNames = {"Test1", "Test2", "Test3", "Test4", "Test5"};
static const QByteArrayList s_userNames = {"Test1", "Test2", "Test3", "Test4", "Test5"};
static const QByteArrayList s_groupNames = {"Test1", "Test2", "Test3", "Test4", "Test5"};


void CAuthClientSdkTest::initTestCase()
{
	qDebug() << "=== [Init] AuthClientSdk tests start ===";

	// Ports match PumaServerSlTest.acc (isolated, disposable-DB test server),
	// not the plain PumaServerSl.exe (17789/18789 vs. 7788/8788) - this suite
	// must never touch a developer's persistent local Puma database.
	AuthServerSdk::ServerConfig pumaConfig;
	pumaConfig.wsPort = 18789;
	pumaConfig.httpPort = 17789;

	m_authorizableServer.SetPumaConnectionParam(pumaConfig);
	m_authorizableServer.SetProductId("Test");

	AuthServerSdk::ServerConfig config;
	config.wsPort = 8888;
	config.httpPort = 7777;

	QVERIFY(m_authorizableServer.Start(config));

	m_authorizationController.SetProductId("Test");

	AuthClientSdk::ServerConfig serverConfig;
	serverConfig.wsPort = 8888;
	serverConfig.httpPort = 7777;
	m_authorizationController.SetConnectionParam(serverConfig);
	QVERIFY(m_authorizationController.GetToken().isEmpty());
}


void CAuthClientSdkTest::SuperuserExistsTest()
{
	qDebug() << "=== [SuperuserExistsTest] ===";
	QString err;
	SuperuserStatus status = m_authorizationController.SuperuserExists(err);

	QVERIFY2(err.isEmpty(), qPrintable(err));
	QVERIFY(status == SuperuserStatus::NotExists ||
			status == SuperuserStatus::Exists ||
			status == SuperuserStatus::Unknown);

	if (status == SuperuserStatus::NotExists){
		qDebug() << "Superuser not found — creating new superuser...";
		// The test server has no setup token configured
		QVERIFY(!m_authorizationController.IsSetupTokenRequired());
		QString setupError;
		QCOMPARE(m_authorizationController.GetSetupStatus(setupError), SetupStatus::NoTokenRequired);
		QVERIFY2(setupError.isEmpty(), qPrintable(setupError));

		bool created = m_authorizationController.CreateSuperuser(s_superuserPassword);
		QVERIFY2(created, "Failed to create superuser");

		QString err2;
		auto status2 = m_authorizationController.SuperuserExists(err2);
		QCOMPARE(status2, SuperuserStatus::Exists);
	}
	else if (status == SuperuserStatus::Exists){
		qDebug() << "Superuser already exists — trying to recreate (should fail)";
		bool created = m_authorizationController.CreateSuperuser(s_superuserPassword);
		QVERIFY(!created);

		// The overload with the setup token gives the reason of the refusal
		QString createError;
		QVERIFY(!m_authorizationController.CreateSuperuser(s_superuserPassword, QByteArray(), createError));
		QVERIFY(!createError.isEmpty());
		QVERIFY(!m_authorizationController.IsSetupTokenRequired());
		QString setupError;
		QCOMPARE(m_authorizationController.GetSetupStatus(setupError), SetupStatus::SuperuserExists);
		QVERIFY2(setupError.isEmpty(), qPrintable(setupError));
	}
	else{
		qWarning("Superuser status is Unknown — skipping create test");
	}
}


void CAuthClientSdkTest::LoginLogoutTest()
{
	qDebug() << "=== [LoginLogoutTest] ===";

	Login loginData;

	bool ok = m_authorizationController.Login("su", s_otherPassword, loginData);
	QVERIFY2(!ok, "Login succesful");
	QVERIFY(loginData.accessToken.isEmpty());
	QVERIFY(loginData.productId.isEmpty());
	QVERIFY(loginData.userName.isEmpty());

	bool ok2 = m_authorizationController.Login("su", s_superuserPassword, loginData);
	QVERIFY2(ok2, "Login failed");

	qDebug() << "Logged in as:" << loginData.userName;
	QVERIFY(!loginData.accessToken.isEmpty());
	QVERIFY(!loginData.productId.isEmpty());
	QVERIFY(!loginData.userName.isEmpty());
	QVERIFY(loginData.permissions.isEmpty());

	// Auto-logout: a second Login() call without an explicit Logout() must
	// succeed because the SDK automatically terminates the previous session.
	Login loginData2;
	bool ok3 = m_authorizationController.Login("su", s_superuserPassword, loginData2);
	QVERIFY2(ok3, "Re-login without prior Logout() failed (auto-logout not working)");
	QVERIFY(!loginData2.accessToken.isEmpty());

	bool logoutOk = m_authorizationController.Logout();
	QVERIFY2(logoutOk, "Logout failed");
	QVERIFY(m_authorizationController.GetToken().isEmpty());
	QVERIFY(!m_authorizationController.HasPermission("*"));

	// Try to create without authorization
	QVERIFY(m_authorizationController.CreateUser(s_userNames[0], s_userNames[0], s_userPassword, "test@example.com").isEmpty());

	QVERIFY(m_authorizationController.Login("su", s_superuserPassword, loginData));
	QByteArray userId = m_authorizationController.CreateUser(s_userNames[0], s_userNames[0], s_userPassword, "test@example.com");
	QVERIFY(!userId.isEmpty());
	QByteArray roleId = m_authorizationController.CreateRole(s_roleNames[0], "", {"PermissionA", "PermissionB"});
	QVERIFY(!roleId.isEmpty());
	QVERIFY(m_authorizationController.AddRolesToUser(userId, {roleId}));
	QVERIFY(m_authorizationController.Logout());

	QVERIFY(!m_authorizationController.Login(s_userNames[0], s_newUserPassword, loginData));
	QVERIFY(loginData.accessToken.isEmpty());

	QVERIFY(m_authorizationController.Login(s_userNames[0], s_userPassword, loginData));
	QVERIFY(!loginData.accessToken.isEmpty());
	QVERIFY(loginData.permissions.size() == 2);
	QVERIFY(loginData.permissions.contains("PermissionA"));
	QVERIFY(loginData.permissions.contains("PermissionB"));
	QVERIFY(m_authorizationController.Logout());

	QVERIFY(m_authorizationController.GetToken().isEmpty());
	QVERIFY(!m_authorizationController.HasPermission("PermissionA"));
	QVERIFY(!m_authorizationController.HasPermission("PermissionB"));

	QVERIFY(m_authorizationController.Login("su", s_superuserPassword, loginData));
	QVERIFY(m_authorizationController.RemoveUser(userId));
	QVERIFY(m_authorizationController.RemoveRole(roleId));
	QVERIFY(m_authorizationController.Logout());
}


void CAuthClientSdkTest::GetTokenPermissionsTest()
{
	qDebug() << "=== [GetTokenPermissionsTest] ===";

	// Login as superuser and create a user with permissions
	Login loginData;
	QVERIFY(m_authorizationController.Login("su", s_superuserPassword, loginData));

	QByteArray userId = m_authorizationController.CreateUser("TokenTestUser", "tokentestuser", s_userPassword, "tokentest@example.com");
	QVERIFY(!userId.isEmpty());

	QByteArray roleId = m_authorizationController.CreateRole("TokenTestRole", "", {"ReadData", "WriteData"});
	QVERIFY(!roleId.isEmpty());

	QVERIFY(m_authorizationController.AddRolesToUser(userId, {roleId}));
	QVERIFY(m_authorizationController.Logout());

	// Login as the test user and retrieve the access token
	QVERIFY(m_authorizationController.Login("tokentestuser", s_userPassword, loginData));
	QByteArray token = loginData.accessToken;
	QVERIFY(!token.isEmpty());

	// Query permissions using the access token
	QByteArrayList tokenPermissions = m_authorizationController.GetTokenPermissions(token);
	QVERIFY(tokenPermissions.size() == 2);
	QVERIFY(tokenPermissions.contains("ReadData"));
	QVERIFY(tokenPermissions.contains("WriteData"));

	// Empty token should return empty permissions (no crash)
	QByteArrayList emptyTokenPermissions = m_authorizationController.GetTokenPermissions(QByteArray());
	Q_UNUSED(emptyTokenPermissions);

	QVERIFY(m_authorizationController.Logout());

	// Cleanup
	QVERIFY(m_authorizationController.Login("su", s_superuserPassword, loginData));
	QVERIFY(m_authorizationController.RemoveUser(userId));
	QVERIFY(m_authorizationController.RemoveRole(roleId));
	QVERIFY(m_authorizationController.Logout());
}


void CAuthClientSdkTest::UserCrudTest()
{
	qDebug() << "=== [UserCrudTest] ===";

	QByteArray userId = m_authorizationController.CreateUser(s_userNames[0], s_userNames[0], s_userPassword, "test@example.com");
	QVERIFY2(userId.isEmpty(), "The user was created without authorization");

	QByteArrayList userIds = m_authorizationController.GetUserIds();
	QVERIFY2(userIds.isEmpty(), "The User-IDs received without authorization");

	Login loginData;

	bool ok = m_authorizationController.Login("su", s_superuserPassword, loginData);
	QVERIFY(ok);

	userId = m_authorizationController.CreateUser(s_userNames[0], s_userNames[0], s_userPassword, "test@example.com");
	QVERIFY2(!userId.isEmpty(), "User creation failed");

	auto allUsers = m_authorizationController.GetUserIds();
	QVERIFY(allUsers.contains(userId));

	QVERIFY2(m_authorizationController.CreateUser(s_userNames[0], s_userNames[0], s_userPassword, "test2@example.com").isEmpty(), "User with this login already exists");

	User u;
	bool got = m_authorizationController.GetUser(userId, u);
	QVERIFY(got);
	// The internal object identifier must be populated and must match the
	// userId returned by CreateUser() / GetUserIds().
	QCOMPARE(u.id, userId);
	QCOMPARE(u.login, s_userNames[0]);
	QCOMPARE(u.name, s_userNames[0]);
	QCOMPARE(u.email, QString("test@example.com"));
	QVERIFY(u.roleIds.isEmpty());
	QVERIFY(u.groupIds.isEmpty());
	QCOMPARE(u.systemType, SystemType::Local);

	// Verify GetUserByLogin also exposes the internal object id so that
	// callers can use it directly with AddRolesToUser / RemoveUser etc.
	User uByLogin;
	QVERIFY(m_authorizationController.GetUserByLogin(s_userNames[0], uByLogin));
	QCOMPARE(uByLogin.id, userId);
	QCOMPARE(uByLogin.login, s_userNames[0]);
	QCOMPARE(uByLogin.systemType, SystemType::Local);

	// GetUserAuthSystem() must independently agree with the systemType
	// already exposed via GetUser()/GetUserByLogin().
	QCOMPARE(m_authorizationController.GetUserAuthSystem(s_userNames[0]), SystemType::Local);

	// GetUserList() must include the same user with the same fields as
	// the single-user accessors.
	QList<User> userList = m_authorizationController.GetUserList();
	auto listedIter = std::find_if(userList.begin(), userList.end(), [&userId](const User& candidate){
		return candidate.id == userId;
	});
	QVERIFY2(listedIter != userList.end(), "GetUserList() did not include the newly created user");
	QCOMPARE(listedIter->login, s_userNames[0]);
	QCOMPARE(listedIter->name, s_userNames[0]);
	QCOMPARE(listedIter->systemType, SystemType::Local);

	QByteArray roleId = m_authorizationController.CreateRole(s_roleNames[0], "", {"A", "B", "C"});
	QVERIFY2(!roleId.isEmpty(), "Role was not created");

	// Use the id from GetUserByLogin to add roles (simulates how a caller
	// would manage an LDAP user whose objectId was obtained via GetUserByLogin).
	QVERIFY(m_authorizationController.AddRolesToUser(uByLogin.id, {roleId}));

	User u2;
	bool got2 = m_authorizationController.GetUser(userId, u2);
	QVERIFY(got2);
	QCOMPARE(u2.login, s_userNames[0]);
	QCOMPARE(u2.name, s_userNames[0]);
	QCOMPARE(u2.email, QString("test@example.com"));
	QVERIFY(u2.roleIds.size() == 1);
	QVERIFY(u2.roleIds.contains(roleId));
	QVERIFY(u2.groupIds.isEmpty());

	QByteArrayList userPermissions = m_authorizationController.GetUserPermissions(userId);
	QVERIFY(!userPermissions.isEmpty());
	QVERIFY(userPermissions.size() == 3);
	QVERIFY(userPermissions.contains("A"));
	QVERIFY(userPermissions.contains("B"));
	QVERIFY(userPermissions.contains("C"));

	QVERIFY(!m_authorizationController.RemoveRolesFromUser(userId, {}));
	QVERIFY(m_authorizationController.GetUserPermissions(userId).size() == 3);

	QVERIFY(m_authorizationController.RemoveRolesFromUser(userId, {"12345"}));
	QVERIFY(m_authorizationController.GetUserPermissions(userId).size() == 3);

	QVERIFY(m_authorizationController.RemoveRolesFromUser(userId, {roleId}));
	QVERIFY(m_authorizationController.GetUserPermissions(userId).size() == 0);

	QVERIFY(m_authorizationController.Logout());

	Login loginData2;
	QVERIFY(!m_authorizationController.Login(s_userNames[0], s_newUserPassword, loginData2));
	QVERIFY(m_authorizationController.Login(s_userNames[0], s_userPassword, loginData2));
	QVERIFY(!loginData2.accessToken.isEmpty());
	QVERIFY(m_authorizationController.Logout());

	QVERIFY(m_authorizationController.Login("su", s_superuserPassword, loginData2));
	QVERIFY(m_authorizationController.ChangeUserPassword(s_userNames[0], s_userPassword, s_newUserPassword));
	QVERIFY(m_authorizationController.Logout());

	QVERIFY(!m_authorizationController.Login(s_userNames[0], s_userPassword, loginData2));
	QVERIFY(m_authorizationController.Login(s_userNames[0], s_newUserPassword, loginData2));
	QVERIFY(m_authorizationController.Logout());
}


void CAuthClientSdkTest::RoleCrudTest()
{
	qDebug() << "=== [RoleCrudTest] ===";

	Login loginData;

	bool ok = m_authorizationController.Login("su", s_superuserPassword, loginData);
	QVERIFY(ok);

	QByteArray roleId = m_authorizationController.CreateRole(s_roleNames[1], "Test description");
	QVERIFY2(!roleId.isEmpty(), "Failed to create role");

	auto roles = m_authorizationController.GetRoleIds();
	QVERIFY(roles.contains(roleId));

	Role role;
	bool got = m_authorizationController.GetRole(roleId, role);
	QVERIFY(got);
	QCOMPARE(role.name, QString(s_roleNames[1]));
	QCOMPARE(role.description, QString("Test description"));
	QVERIFY(role.permissionIds.isEmpty());

	QVERIFY(m_authorizationController.AddPermissionsToRole(roleId, {"AddOrder", "RemoveOrder"}));

	// GetRolePermissions() must agree with the permissionIds embedded in
	// GetRole()'s Role structure.
	QByteArrayList standalonePermissions = m_authorizationController.GetRolePermissions(roleId);
	QCOMPARE(standalonePermissions.size(), 2);
	QVERIFY(standalonePermissions.contains("AddOrder"));
	QVERIFY(standalonePermissions.contains("RemoveOrder"));

	Role role2;
	QVERIFY(m_authorizationController.GetRole(roleId, role2));
	QCOMPARE(role2.name, s_roleNames[1]);
	QCOMPARE(role2.description, QString("Test description"));
	QVERIFY(role2.permissionIds.size() == 2);
	QVERIFY(role2.permissionIds.contains("AddOrder"));
	QVERIFY(role2.permissionIds.contains("RemoveOrder"));

	QVERIFY(!m_authorizationController.RemovePermissionsFromRole(roleId, {}));
	QVERIFY(m_authorizationController.RemovePermissionsFromRole(roleId, {"A"}));
	QVERIFY(m_authorizationController.GetRole(roleId, role2));
	QVERIFY(role2.permissionIds.size() == 2);

	QVERIFY(m_authorizationController.RemovePermissionsFromRole(roleId, {"AddOrder"}));

	Role role3;
	QVERIFY(m_authorizationController.GetRole(roleId, role3));
	QVERIFY(role3.permissionIds.size() == 1);
	QVERIFY(!role3.permissionIds.contains("AddOrder"));
	QVERIFY(role3.permissionIds.contains("RemoveOrder"));

	QVERIFY(m_authorizationController.RemovePermissionsFromRole(roleId, {"RemoveOrder"}));
	QVERIFY(m_authorizationController.GetRole(roleId, role3));
	QVERIFY(role3.permissionIds.isEmpty());
	QVERIFY(m_authorizationController.RemoveRole(roleId));
	QVERIFY(!m_authorizationController.GetRoleIds().contains(roleId));

	m_authorizationController.Logout();
}


void CAuthClientSdkTest::GroupCrudTest()
{
	qDebug() << "=== [GroupCrudTest] ===";

	Login loginData;

	bool ok = m_authorizationController.Login("su", s_superuserPassword, loginData);
	QVERIFY(ok);

	QByteArray groupId = m_authorizationController.CreateGroup(s_groupNames[0], "Test group description");
	QVERIFY2(!groupId.isEmpty(), "Failed to create group");

	auto groups = m_authorizationController.GetGroupIds();
	QVERIFY(groups.contains(groupId));

	Group g;
	QVERIFY(m_authorizationController.GetGroup(groupId, g));
	QCOMPARE(g.name, s_groupNames[0]);
	QCOMPARE(g.description, QString("Test group description"));
	QVERIFY(g.userIds.isEmpty());
	QVERIFY(g.roleIds.isEmpty());

	QVERIFY(!m_authorizationController.AddUsersToGroup(groupId, {}));
	QVERIFY(!m_authorizationController.AddRolesToGroup(groupId, {}));
	QVERIFY(!m_authorizationController.RemoveUsersFromGroup(groupId, {}));
	QVERIFY(!m_authorizationController.RemoveRolesFromGroup(groupId, {}));

	QByteArray userId1 = m_authorizationController.CreateUser(s_userNames[2], s_userNames[2], s_userPassword, "test1@mail.ru");
	QVERIFY(!userId1.isEmpty());

	QByteArray userId2 = m_authorizationController.CreateUser(s_userNames[3], s_userNames[3], s_userPassword, "test2@mail.ru");
	QVERIFY(!userId2.isEmpty());

	QVERIFY(m_authorizationController.AddUsersToGroup(groupId, {userId1, userId2}));
	QVERIFY(m_authorizationController.GetGroup(groupId, g));
	QVERIFY(g.userIds.size() == 2);
	QVERIFY(g.userIds.contains(userId1));
	QVERIFY(g.userIds.contains(userId2));
	QVERIFY(g.roleIds.isEmpty());
	QCOMPARE(g.name, s_groupNames[0]);
	QCOMPARE(g.description, QString("Test group description"));

	QVERIFY(m_authorizationController.RemoveUsersFromGroup(groupId, {userId1, userId2}));
	QVERIFY(m_authorizationController.GetGroup(groupId, g));
	QVERIFY(g.userIds.isEmpty());
	QVERIFY(!g.userIds.contains(userId1));
	QVERIFY(!g.userIds.contains(userId2));
	QVERIFY(g.roleIds.isEmpty());
	QCOMPARE(g.name, s_groupNames[0]);
	QCOMPARE(g.description, QString("Test group description"));

	QByteArray roleId1 = m_authorizationController.CreateRole(s_roleNames[2], "", {"A", "B", "C"});
	QVERIFY(!roleId1.isEmpty());

	QByteArray roleId2 = m_authorizationController.CreateRole(s_roleNames[3], "", {"D", "E"});
	QVERIFY(!roleId2.isEmpty());

	QVERIFY(m_authorizationController.AddRolesToGroup(groupId, {roleId1, roleId2}));
	QVERIFY(m_authorizationController.GetGroup(groupId, g));
	QVERIFY(g.userIds.isEmpty());
	QVERIFY(g.roleIds.size() == 2);
	QVERIFY(g.roleIds.contains(roleId1));
	QVERIFY(g.roleIds.contains(roleId2));

	QVERIFY(m_authorizationController.RemoveRolesFromGroup(groupId, {roleId1}));
	QVERIFY(m_authorizationController.GetGroup(groupId, g));
	QVERIFY(g.userIds.isEmpty());
	QVERIFY(g.roleIds.size() == 1);
	QVERIFY(!g.roleIds.contains(roleId1));
	QVERIFY(g.roleIds.contains(roleId2));

	QVERIFY(m_authorizationController.RemoveRole(roleId2));

	m_authorizationController.Logout();
}


void CAuthClientSdkTest::cleanupTestCase()
{
	qDebug() << "=== [Cleanup] All tests completed ===";

	Login loginData;
	m_authorizationController.Login("su", s_superuserPassword, loginData);

	QByteArrayList userIds = m_authorizationController.GetUserIds();
	for (const QByteArray& userId : userIds){
		User userData;
		if (m_authorizationController.GetUser(userId, userData)){
			if (s_userNames.contains(userData.login)){
				QVERIFY(m_authorizationController.RemoveUser(userId));
			}
		}
	}

	QByteArrayList roleIds = m_authorizationController.GetRoleIds();
	for (const QByteArray& roleId : roleIds){
		Role roleData;
		if (m_authorizationController.GetRole(roleId, roleData)){
			if (s_roleNames.contains(roleData.name)){
				QVERIFY(m_authorizationController.RemoveRole(roleId));
			}
		}
	}

	QByteArrayList groupIds = m_authorizationController.GetGroupIds();
	for (const QByteArray& groupId : groupIds){
		Group groupData;
		if (m_authorizationController.GetGroup(groupId, groupData)){
			if (s_groupNames.contains(groupData.name)){
				QVERIFY(m_authorizationController.RemoveGroup(groupId));
			}
		}
	}

	m_authorizationController.Logout();
}


I_ADD_TEST(CAuthClientSdkTest);
