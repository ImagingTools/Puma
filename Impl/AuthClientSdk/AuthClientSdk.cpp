// SPDX-License-Identifier: LicenseRef-Puma-Commercial
/**
	\file AuthClientSdk.cpp
	\brief Implementation of the Authorization Client SDK.

	This file contains the implementation of the CAuthorizationController
	class and its internal implementation class CAuthorizationControllerImpl.
	It provides the bridge between the public SDK API and the underlying
	ACF/ImtCore component infrastructure.

	\section implementation_overview Implementation Overview

	The implementation uses the PIMPL pattern with:
	- CAuthorizationController: Public API facade
	- CAuthorizationControllerImpl: Internal implementation
	- CAuthClientSdk: ACF component wrapper (auto-generated)

	Component dependencies (via ACF interfaces):
	- iauth::ILogin - User authentication
	- iauth::IRightsProvider - Permission checking
	- imtauth::IAccessTokenProvider - Token management
	- imtauth::IUserManager - User CRUD operations
	- imtauth::IRoleManager - Role management
	- imtauth::IUserGroupManager - Group management
	- imtauth::ISuperuserController - Superuser operations
	- imtbase::IApplicationInfo - Product information
	- imtcom::IServerConnectionInterface - Network settings

	\note All operations use Qt's warning/debug logging for diagnostics.
	      Check console output for detailed error messages.

	\ingroup AuthClientSdk
*/

#include <AuthClientSdk/AuthClientSdk.h>


// Qt includes
#include <QDebug>
#include <QDateTime>

// ACF includes
#include <ibase/IApplicationInfo.h>
#include <iauth/ILogin.h>
#include <iauth/IRightsProvider.h>

// ImtCore includes
#include <imtbase/IApplicationInfoController.h>
#include <imtauth/IAccessTokenProvider.h>
#include <imtauth/ISecondFactorLogin.h>
#include <imtauth/IUserPermissionsController.h>
#include <imtauth/ISuperuserController.h>
#include <imtauth/ISuperuserProvider.h>
#include <imtauth/ISuperuserSetupController.h>
#include <imtauth/IUserManager.h>
#include <imtauth/IRoleManager.h>
#include <imtauth/IUserGroupManager.h>
#include <imtauth/IPersonalAccessTokenManager.h>
#include <imtcom/IServerConnectionInterface.h>

// Local includes
#include <GeneratedFiles/AuthClientSdk/CAuthClientSdk.h>


namespace AuthClientSdk
{


/**
	\brief Internal implementation class for CAuthorizationController.

	This class implements the actual functionality of the authorization
	controller using ACF component interfaces. It is hidden from the
	public API via the PIMPL pattern.

	The implementation maintains a CAuthClientSdk instance that provides
	access to required ACF interfaces through dependency injection.

	\note All public methods check for interface availability and log
	      warnings if required interfaces are not found.
*/
class CAuthorizationControllerImpl
{
public:
	CAuthorizationControllerImpl()
	{
	}

	bool Login(const QString& login, const QString& password, Login& out)
	{
		return LoginWithSecondFactor(login, password, QString(), out) == LoginStatus::Ok;
	}

	LoginStatus LoginWithSecondFactor(const QString& login, const QString& password, const QString& secondFactorCode, struct Login& out)
	{
		out.Clear();

		iauth::ILogin* loginPtr = m_sdk.GetInterface<iauth::ILogin>();
		if (loginPtr == nullptr){
			qWarning() << "[Login] Failed: iauth::ILogin interface not found";
			return LoginStatus::Failed;
		}

		// Automatically logout any previously active session before attempting a new
		// login. This prevents failures when a prior session was not explicitly
		// terminated (e.g. after a crash or missing Logout() call).
		loginPtr->Logout();

		imtauth::ISecondFactorLogin* secondFactorLoginPtr = m_sdk.GetInterface<imtauth::ISecondFactorLogin>();
		imtauth::ISecondFactorLogin::LoginResult result = imtauth::ISecondFactorLogin::LR_FAILED;
		if (secondFactorLoginPtr != nullptr){
			result = secondFactorLoginPtr->LoginWithSecondFactor(login, password, secondFactorCode);
		}
		else if (loginPtr->Login(login, password)){
			result = imtauth::ISecondFactorLogin::LR_OK;
		}

		if (result == imtauth::ISecondFactorLogin::LR_SECOND_FACTOR_REQUIRED){
			return LoginStatus::SecondFactorRequired;
		}

		if (result == imtauth::ISecondFactorLogin::LR_SECOND_FACTOR_SETUP_REQUIRED){
			return LoginStatus::SecondFactorSetupRequired;
		}

		if (result != imtauth::ISecondFactorLogin::LR_OK){
			qWarning() << "[Login] Failed: the server refused the sign-in";
			return LoginStatus::Failed;
		}

		// Detect and resolve LDAP vs. local user conflict.
		//
		// When an LDAP user successfully authenticates, there must be no local
		// (non-LDAP) user entry with the same login name.  Such a stale local
		// entry would cause role-management operations to operate on the wrong
		// record and make subsequent logins unreliable.  If one is found it is
		// removed automatically so that the authoritative LDAP identity takes
		// precedence.
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			imtauth::IUserInfo::SystemInfo systemInfo;
			if (userManagerPtr->GetUserAuthSystem(login.toUtf8(), systemInfo)){
				if (!systemInfo.systemId.isEmpty()){
					// The authenticated user is an LDAP user.
					// Obtain the authoritative objectId for this login after the
					// successful LDAP authentication.  Any other user record that
					// carries the same login name is a conflicting local entry and
					// must be removed.
					QByteArray ldapObjectId = userManagerPtr->GetUserObjectId(login.toUtf8());

					QByteArrayList allUserIds = userManagerPtr->GetUserIds();
					for (const QByteArray& uid : allUserIds) {
						if (uid == ldapObjectId){
							continue; // This is the LDAP user record – keep it.
						}

						imtauth::IUserInfoUniquePtr infoPtr = userManagerPtr->GetUser(uid);
						if (!infoPtr.IsValid()){
							continue;
						}

						if (infoPtr->GetId() != login.toUtf8()){
							continue; // Different login name – not related.
						}

						// Same login name, different objectId from the LDAP entry.
						// This is a stale local (non-LDAP) user record – remove it.
						qWarning() << "[Login] Removing conflicting local user with login" << login
								   << "to allow LDAP identity to take precedence.";
						if (!userManagerPtr->RemoveUser(uid)){
							qWarning() << "[Login] Failed to remove conflicting local user with id" << uid
									   << "for login" << login << "- conflict may remain.";
						}
					}
				}
			}
		}

		iauth::CUser* userPtr = loginPtr->GetLoggedUser();
		if (userPtr == nullptr){
			qWarning() << "[Login] Failed: GetLoggedUser() returned nullptr";
			return LoginStatus::Failed;
		}

		imtauth::IAccessTokenProvider* tokenProviderPtr = m_sdk.GetInterface<imtauth::IAccessTokenProvider>();
		if (tokenProviderPtr == nullptr){
			qWarning() << "[Login] Failed: imtauth::IAccessTokenProvider interface not found";
			return LoginStatus::Failed;
		}

		ibase::IApplicationInfo* applicationInfoPtr = m_sdk.GetInterface<ibase::IApplicationInfo>();
		if (applicationInfoPtr == nullptr){
			qWarning() << "[Login] Failed: ibase::IApplicationInfo interface not found";
			return LoginStatus::Failed;
		}

		imtauth::IUserPermissionsController* userPermissionsControllerPtr = m_sdk.GetInterface<imtauth::IUserPermissionsController>();
		if (userPermissionsControllerPtr == nullptr){
			qWarning() << "[Login] Failed: imtauth::IUserPermissionsController interface not found";
			return LoginStatus::Failed;
		}

		out.productId = applicationInfoPtr->GetApplicationAttribute(ibase::IApplicationInfo::AA_APPLICATION_ID).toUtf8();
		out.userName = userPtr->GetUserName();
		out.accessToken = tokenProviderPtr->GetToken(QByteArray());
		out.permissions = userPermissionsControllerPtr->GetPermissions(QByteArray());

		return LoginStatus::Ok;
	}

	bool Logout()
	{
		iauth::ILogin* loginPtr = m_sdk.GetInterface<iauth::ILogin>();
		if (loginPtr == nullptr){
			qWarning() << "[Logout] Failed: iauth::ILogin interface not found";
			return false;
		}

		return loginPtr->Logout();
	}

	/**
		\brief Configures server connection parameters.
	
		Sets host, ports, and SSL mode for connecting to the authorization server.
	
		\note When sslConfig is provided, this method sets the CF_SECURE flag
		      on the connection interface to enable HTTPS/WSS. The detailed SSL
		      configuration fields (certificates, protocols, etc.) in SslConfig
		      are available for advanced scenarios but are handled by the
		      underlying IServerConnectionInterface implementation. For basic
		      HTTPS client connections, the presence of sslConfig is sufficient.
	
		\param config Server configuration with host, ports, and optional SSL.
		\return true if parameters were applied successfully, false otherwise.
	*/
	bool SetConnectionParam(const ServerConfig& config)
	{
		imtcom::IServerConnectionInterface* connectionInterfacePtr = m_sdk.GetInterface<imtcom::IServerConnectionInterface>();
		if (connectionInterfacePtr == nullptr){
			qWarning() << "[SetConnectionParam] Failed: imtcom::IServerConnectionInterface interface not found";
			return false;
		}

		// Enable secure mode if SSL configuration is provided
		if (config.sslConfig.has_value()){
			connectionInterfacePtr->SetConnectionFlags(imtcom::IServerConnectionInterface::CF_SECURE);
		}

		connectionInterfacePtr->SetHost(config.host);
		connectionInterfacePtr->SetPort(imtcom::IServerConnectionInterface::PT_HTTP, config.httpPort);
		connectionInterfacePtr->SetPort(imtcom::IServerConnectionInterface::PT_WEBSOCKET, config.wsPort);

		return true;
	}

	bool HasPermission(const QByteArray& permissionId)
	{
		iauth::IRightsProvider* rightsProviderPtr = m_sdk.GetInterface<iauth::IRightsProvider>();
		if (rightsProviderPtr == nullptr){
			qWarning() << "[HasPermission] Failed: iauth::IRightsProvider interface not found";
			return false;
		}

		return rightsProviderPtr->HasRight(permissionId);
	}

	QByteArrayList GetTokenPermissions(const QByteArray& accessToken) const
	{
		imtauth::IUserPermissionsController* userPermissionsControllerPtr = m_sdk.GetInterface<imtauth::IUserPermissionsController>();
		if (userPermissionsControllerPtr != nullptr){
			return userPermissionsControllerPtr->GetPermissions(accessToken);
		}

		qWarning() << "[GetTokenPermissions] Failed: imtauth::IUserPermissionsController interface not found";

		return QByteArrayList();
	}

	QByteArray GetToken() const
	{
		imtauth::IAccessTokenProvider* accessTokenProviderPtr = m_sdk.GetInterface<imtauth::IAccessTokenProvider>();
		if (accessTokenProviderPtr != nullptr){
			return accessTokenProviderPtr->GetToken("");
		}

		qWarning() << "[GetToken] Failed: imtauth::IAccessTokenProvider interface not found";

		return QByteArray();
	}

	void SetProductId(const QByteArray& productId)
	{
		imtbase::IApplicationInfoController* applicationInfoControllerPtr = m_sdk.GetInterface<imtbase::IApplicationInfoController>();
		if (applicationInfoControllerPtr != nullptr){
			applicationInfoControllerPtr->SetApplicationAttribute(
						imtbase::IApplicationInfoController::ApplicationAttribute::AA_APPLICATION_ID,
						productId);
		}
		else{
			qWarning() << "[SetProductId] Failed: IApplicationInfoController not found";
		}
	}

	SuperuserStatus SuperuserExists(QString& errorMessage)
	{
		imtauth::ISuperuserProvider* superuserProviderPtr = m_sdk.GetInterface<imtauth::ISuperuserProvider>();
		if (superuserProviderPtr != nullptr){
			imtauth::ISuperuserProvider::ExistsStatus status = superuserProviderPtr->SuperuserExists(errorMessage);
			switch (status){
			case imtauth::ISuperuserProvider::ES_EXISTS:
				return SuperuserStatus::Exists;
			case imtauth::ISuperuserProvider::ES_NOT_EXISTS:
				return SuperuserStatus::NotExists;
			case imtauth::ISuperuserProvider::ES_UNKNOWN:
				return SuperuserStatus::Unknown;
			}
		}

		qWarning() << "[SuperuserExists] Failed: imtauth::ISuperuserProvider interface not found";

		return SuperuserStatus::Unknown;
	}

	bool CreateSuperuser(const QByteArray& password)
	{
		imtauth::ISuperuserController* superuserControllerPtr = m_sdk.GetInterface<imtauth::ISuperuserController>();
		if (superuserControllerPtr != nullptr){
			return superuserControllerPtr->SetSuperuserPassword(password);
		}

		qWarning() << "[CreateSuperuser] Failed: imtauth::ISuperuserController interface not found";

		return false;
	}

	bool IsSetupTokenRequired()
	{
		QString errorMessage;
		const SetupStatus status = GetSetupStatus(errorMessage);
		if (status == SetupStatus::Unknown){
			qWarning() << "[IsSetupTokenRequired] Failed:" << errorMessage;
		}

		return status == SetupStatus::TokenInputRequired;
	}

	SetupStatus GetSetupStatus(QString& errorMessage)
	{
		errorMessage.clear();

		imtauth::ISuperuserSetupController* setupControllerPtr = m_sdk.GetInterface<imtauth::ISuperuserSetupController>();
		if (setupControllerPtr == nullptr){
			// A client without the setup controller cannot read a setup token; it only tells whether a superuser exists
			switch (SuperuserExists(errorMessage)){
			case SuperuserStatus::Exists:
				return SetupStatus::SuperuserExists;
			case SuperuserStatus::NotExists:
				return SetupStatus::NoTokenRequired;
			default:
				break;
			}

			if (errorMessage.isEmpty()){
				errorMessage = QStringLiteral("The superuser status cannot be determined");
			}

			return SetupStatus::Unknown;
		}

		using ImtSetupStatus = imtauth::ISuperuserSetupController::SetupStatus;
		switch (setupControllerPtr->GetSetupStatus(errorMessage)){
		case ImtSetupStatus::ExistingUser:
			return SetupStatus::SuperuserExists;
		case ImtSetupStatus::NoTokenRequired:
			return SetupStatus::NoTokenRequired;
		case ImtSetupStatus::LocalToken:
			return SetupStatus::TokenFromFile;
		case ImtSetupStatus::InputRequired:
			return SetupStatus::TokenInputRequired;
		case ImtSetupStatus::Error:
			break;
		}

		if (errorMessage.isEmpty()){
			errorMessage = QStringLiteral("The superuser status cannot be determined");
		}

		return SetupStatus::Unknown;
	}

	bool CreateSuperuser(const QByteArray& password, const QByteArray& setupToken, QString& errorMessage)
	{
		errorMessage.clear();

		imtauth::ISuperuserSetupController* setupControllerPtr = m_sdk.GetInterface<imtauth::ISuperuserSetupController>();
		if (setupControllerPtr != nullptr){
			return setupControllerPtr->CreateSuperuser(password, setupToken, errorMessage);
		}

		qWarning() << "[CreateSuperuser] Failed: imtauth::ISuperuserSetupController interface not found";
		errorMessage = QStringLiteral("The superuser cannot be created by this client");

		return false;
	}

	QByteArrayList GetUserIds() const
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			return userManagerPtr->GetUserIds();
		}

		qWarning() << "[GetUserIds] Failed: imtauth::IUserManager interface not found";

		return QByteArrayList();
	}

	QList<User> GetUserList() const
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr == nullptr){
			qWarning() << "[GetUserList] Failed: imtauth::IUserManager interface not found";
			return QList<User>();
		}

		QList<User> retVal;

		QList<imtauth::IUserManager::User> userList = userManagerPtr->GetUserList();

		for (int i = 0; i < userList.size(); ++i){
			imtauth::IUserManager::User externUser = userList[i];

			User internUser;

			internUser.id = externUser.uuid;
			internUser.name = externUser.name;
			internUser.login = externUser.login;
			internUser.email = externUser.email;
			internUser.roleIds = externUser.roleIds;
			internUser.groupIds = externUser.groupIds;
			imtauth::IUserInfo::SystemInfo systemInfo;
			if (userManagerPtr->GetUserAuthSystem(externUser.login, systemInfo)){
				internUser.systemType = systemInfo.systemId.isEmpty() ? SystemType::Local : SystemType::Ldap;
			}

			retVal << internUser;
		}

		return retVal;
	}

	bool GetUser(const QByteArray& userId, User& userData) const
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			imtauth::IUserInfoUniquePtr userInfoPtr = userManagerPtr->GetUser(userId);
			if (!userInfoPtr.IsValid()){
				return false;
			}

			QByteArray productId = GetProductId();

			userData.id = userId;
			userData.name = userInfoPtr->GetName();
			userData.email = userInfoPtr->GetMail();
			userData.login = userInfoPtr->GetId();
			userData.roleIds = userInfoPtr->GetRoles(productId);
			userData.groupIds = userInfoPtr->GetGroups();

			imtauth::IUserInfo::SystemInfo systemInfo;
			if (userManagerPtr->GetUserAuthSystem(userData.login, systemInfo)){
				userData.systemType = systemInfo.systemId.isEmpty() ? SystemType::Local : SystemType::Ldap;
			}
	
			return true;
		}

		qWarning() << "[GetUser] Failed: imtauth::IUserManager interface not found";

		return false;
	}

	bool GetUserByLogin(const QByteArray& login, User& userData) const
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			QByteArray objectId = userManagerPtr->GetUserObjectId(login);
			imtauth::IUserInfoUniquePtr userInfoPtr = userManagerPtr->GetUser(objectId);
			if (!userInfoPtr.IsValid()){
				return false;
			}

			QByteArray productId = GetProductId();

			userData.id = objectId;
			userData.name = userInfoPtr->GetName();
			userData.email = userInfoPtr->GetMail();
			userData.login = userInfoPtr->GetId();
			userData.roleIds = userInfoPtr->GetRoles(productId);
			userData.groupIds = userInfoPtr->GetGroups();

			imtauth::IUserInfo::SystemInfo systemInfo;
			if (userManagerPtr->GetUserAuthSystem(login, systemInfo)){
				userData.systemType = systemInfo.systemId.isEmpty() ? SystemType::Local : SystemType::Ldap;
			}
	
			return true;
		}

		qWarning() << "[GetUser] Failed: imtauth::IUserManager interface not found";

		return false;
	}

	bool RemoveUser(const QByteArray& userId)
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			return userManagerPtr->RemoveUser(userId);
		}

		qWarning() << "[RemoveUser] Failed: imtauth::IUserManager interface not found";

		return false;
	}

	QByteArray CreateUser(const QString& userName, const QByteArray& login, const QByteArray& password, const QString& email)
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			return userManagerPtr->CreateUser(userName, login, password, email);
		}

		qWarning() << "[CreateUser] Failed: imtauth::IUserManager interface not found";

		return QByteArray();
	}

	bool ChangeUserPassword(const QByteArray& login, const QByteArray& oldPassword, const QByteArray& newPassword)
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			return userManagerPtr->ChangeUserPassword(login, oldPassword, newPassword);
		}

		qWarning() << "[ChangeUserPassword] Failed: imtauth::IUserManager interface not found";

		return false;
	}

	bool AddRolesToUser(const QByteArray& userId, const QByteArrayList& roleIds)
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			QByteArray productId = GetProductId();
			return userManagerPtr->AddRolesToUser(userId, productId, roleIds);
		}

		qWarning() << "[AddRolesToUser] Failed: imtauth::IUserManager interface not found";

		return false;
	}

	bool RemoveRolesFromUser(const QByteArray& userId, const QByteArrayList& roleIds)
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			QByteArray productId = GetProductId();
			return userManagerPtr->RemoveRolesFromUser(userId, productId, roleIds);
		}

		qWarning() << "[RemoveRolesFromUser] Failed: imtauth::IUserManager interface not found";

		return false;
	}

	QByteArrayList GetUserPermissions(const QByteArray& userId) const
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			return userManagerPtr->GetUserPermissions(userId, GetProductId());
		}

		qWarning() << "[GetUserPermissions] Failed: imtauth::IUserManager interface not found";

		return QByteArrayList();
	}

	SystemType GetUserAuthSystem(const QByteArray& login) const
	{
		imtauth::IUserManager* userManagerPtr = m_sdk.GetInterface<imtauth::IUserManager>();
		if (userManagerPtr != nullptr){
			imtauth::IUserInfo::SystemInfo systemInfo;
			if (!userManagerPtr->GetUserAuthSystem(login, systemInfo)){
				return SystemType::Unknown;
			}

			if (!systemInfo.systemId.isEmpty()){
				return SystemType::Ldap;
			}

			return SystemType::Local;
		}

		qWarning() << "[GetUserAuthSystem] Failed: imtauth::IUserManager interface not found";

		return SystemType::Unknown;
	}

	QByteArrayList GetRoleIds() const
	{
		imtauth::IRoleManager* roleManagerPtr = m_sdk.GetInterface<imtauth::IRoleManager>();
		if (roleManagerPtr != nullptr){
			return roleManagerPtr->GetRoleIds();
		}

		qWarning() << "[GetRoleIds] Failed: imtauth::IRoleManager interface not found";

		return QByteArrayList();
	}


	bool GetRole(const QByteArray& roleId, Role& roleData) const
	{
		imtauth::IRoleManager* roleManagerPtr = m_sdk.GetInterface<imtauth::IRoleManager>();
		if (roleManagerPtr != nullptr){
			imtauth::IRoleUniquePtr roleInfoPtr = roleManagerPtr->GetRole(roleId);
			if (!roleInfoPtr.IsValid()){
				return false;
			}

			roleData.name = roleInfoPtr->GetRoleName();
			roleData.description = roleInfoPtr->GetRoleDescription();
			roleData.permissionIds = roleInfoPtr->GetPermissions();

			return true;
		}

		qWarning() << "[GetRole] Failed: imtauth::IRoleManager interface not found";

		return false;
	}

	
	QByteArray CreateRole(
				const QString& roleName,
				const QString& roleDescription,
				const QByteArrayList& permissions)
	{
		imtauth::IRoleManager* roleManagerPtr = m_sdk.GetInterface<imtauth::IRoleManager>();
		if (roleManagerPtr != nullptr){
			QByteArray productId = GetProductId();
			return roleManagerPtr->CreateRole(productId, roleName, roleDescription, permissions);
		}

		qWarning() << "[CreateRole] Failed: imtauth::IRoleManager interface not found";

		return QByteArray();
	}


	bool RemoveRole(const QByteArray& roleId)
	{
		imtauth::IRoleManager* roleManagerPtr = m_sdk.GetInterface<imtauth::IRoleManager>();
		if (roleManagerPtr != nullptr){
			return roleManagerPtr->RemoveRole(roleId);
		}

		qWarning() << "[RemoveRole] Failed: imtauth::IRoleManager interface not found";

		return false;
	}


	QByteArrayList GetRolePermissions(const QByteArray& roleId) const
	{
		imtauth::IRoleManager* roleManagerPtr = m_sdk.GetInterface<imtauth::IRoleManager>();
		if (roleManagerPtr != nullptr){
			return roleManagerPtr->GetRolePermissions(roleId);
		}

		qWarning() << "[GetRolePermissions] Failed: imtauth::IRoleManager interface not found";

		return QByteArrayList();
	}


	bool AddPermissionsToRole(const QByteArray& roleId, const QByteArrayList& permissions)
	{
		imtauth::IRoleManager* roleManagerPtr = m_sdk.GetInterface<imtauth::IRoleManager>();
		if (roleManagerPtr != nullptr){
			return roleManagerPtr->AddPermissionsToRole(roleId, permissions);
		}

		qWarning() << "[AddPermissionsToRole] Failed: imtauth::IRoleManager interface not found";

		return false;
	}


	bool RemovePermissionsFromRole(const QByteArray& roleId, const QByteArrayList& permissions)
	{
		imtauth::IRoleManager* roleManagerPtr = m_sdk.GetInterface<imtauth::IRoleManager>();
		if (roleManagerPtr != nullptr){
			return roleManagerPtr->RemovePermissionsFromRole(roleId, permissions);
		}

		qWarning() << "[RemovePermissionsFromRole] Failed: imtauth::IRoleManager interface not found";

		return false;
	}


	QByteArrayList GetGroupIds() const
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			return groupManagerPtr->GetGroupIds();
		}

		qWarning() << "[GetGroupIds] Failed: imtauth::IUserGroupManager interface not found";

		return QByteArrayList();
	}


	QByteArray CreateGroup(const QString& groupName, const QString& description)
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			return groupManagerPtr->CreateGroup(groupName, description);
		}

		qWarning() << "[CreateGroup] Failed: imtauth::IUserGroupManager interface not found";

		return QByteArray();
	}


	bool RemoveGroup(const QByteArray& groupId)
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			return groupManagerPtr->RemoveGroup(groupId);
		}

		qWarning() << "[RemoveGroup] Failed: imtauth::IUserGroupManager interface not found";

		return false;
	}


	bool GetGroup(const QByteArray& groupId, Group& groupData) const
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			imtauth::IUserGroupInfoSharedPtr groupPtr = groupManagerPtr->GetGroup(groupId);
			if (!groupPtr.IsValid()){
				return false;
			}

			QByteArray productId = GetProductId();

			groupData.name = groupPtr->GetName();
			groupData.description = groupPtr->GetDescription();
			groupData.roleIds = groupPtr->GetRoles(productId);
			groupData.userIds = groupPtr->GetUsers();

			return true;
		}

		qWarning() << "[GetGroup] Failed: imtauth::IUserGroupManager interface not found";

		return false;
	}


	bool AddUsersToGroup(const QByteArray& groupId, const QByteArrayList& userIds)
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			return groupManagerPtr->AddUsersToGroup(groupId, userIds);
		}

		qWarning() << "[AddUsersToGroup] Failed: imtauth::IUserGroupManager interface not found";

		return false;
	}


	bool RemoveUsersFromGroup(const QByteArray& groupId, const QByteArrayList& userIds)
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			return groupManagerPtr->RemoveUsersFromGroup(groupId, userIds);
		}

		qWarning() << "[RemoveUsersFromGroup] Failed: imtauth::IUserGroupManager interface not found";

		return false;
	}


	bool AddRolesToGroup(const QByteArray& groupId, const QByteArrayList& roleIds)
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			return groupManagerPtr->AddRolesToGroup(groupId, roleIds);
		}

		qWarning() << "[AddRolesToGroup] Failed: imtauth::IUserGroupManager interface not found";

		return false;
	}


	bool RemoveRolesFromGroup(const QByteArray& groupId, const QByteArrayList& roleIds)
	{
		imtauth::IUserGroupManager* groupManagerPtr = m_sdk.GetInterface<imtauth::IUserGroupManager>();
		if (groupManagerPtr != nullptr){
			return groupManagerPtr->RemoveRolesFromGroup(groupId, roleIds);
		}

		qWarning() << "[RemoveRolesFromGroup] Failed: imtauth::IUserGroupManager interface not found";

		return false;
	}


	QByteArray CreatePersonalAccessToken(
		const QByteArray& userId,
		const QByteArray& productId,
		const QString& name,
		const QByteArrayList& permissions,
		const QString& expirationDate)
	{
		imtauth::IPersonalAccessTokenManager* patManagerPtr = m_sdk.GetInterface<imtauth::IPersonalAccessTokenManager>();
		if (patManagerPtr == nullptr){
			qWarning() << "[CreatePersonalAccessToken] Failed: imtauth::IPersonalAccessTokenManager interface not found";
			return QByteArray();
		}

		QDateTime expiresAt;
		if (!expirationDate.isEmpty()){
			expiresAt = QDateTime::fromString(expirationDate, Qt::ISODate);
		}

		imtauth::IPersonalAccessTokenManager::TokenCreationResult result = patManagerPtr->CreateToken(
			userId, productId, name, QString(), permissions, expiresAt);
		if (!result.success){
			qWarning() << "[CreatePersonalAccessToken] Failed: token creation was rejected by the server";
			return QByteArray();
		}

		return result.rawToken;
	}

	bool RevokePersonalAccessToken(const QByteArray& tokenId)
	{
		imtauth::IPersonalAccessTokenManager* patManagerPtr = m_sdk.GetInterface<imtauth::IPersonalAccessTokenManager>();
		if (patManagerPtr != nullptr){
			return patManagerPtr->RevokeToken(tokenId);
		}

		qWarning() << "[RevokePersonalAccessToken] Failed: imtauth::IPersonalAccessTokenManager interface not found";

		return false;
	}

	QList<PersonalAccessToken> ListPersonalAccessTokens(
		const QByteArray& userId,
		const QByteArray& productId)
	{
		imtauth::IPersonalAccessTokenManager* patManagerPtr = m_sdk.GetInterface<imtauth::IPersonalAccessTokenManager>();
		if (patManagerPtr == nullptr){
			qWarning() << "[ListPersonalAccessTokens] Failed: imtauth::IPersonalAccessTokenManager interface not found";
			return QList<PersonalAccessToken>();
		}

		QList<PersonalAccessToken> retVal;

		QByteArrayList tokenIds = patManagerPtr->GetTokenIds(userId);
		for (const QByteArray& tokenId : tokenIds){
			imtauth::IPersonalAccessTokenSharedPtr tokenPtr = patManagerPtr->GetToken(tokenId);
			if (!tokenPtr.IsValid()){
				continue;
			}

			if (!productId.isEmpty() && tokenPtr->GetProductId() != productId){
				continue;
			}

			retVal << ToPersonalAccessToken(*tokenPtr);
		}

		return retVal;
	}

	PersonalAccessTokenValidation ValidatePersonalAccessToken(const QByteArray& token)
	{
		PersonalAccessTokenValidation retVal;

		imtauth::IPersonalAccessTokenManager* patManagerPtr = m_sdk.GetInterface<imtauth::IPersonalAccessTokenManager>();
		if (patManagerPtr == nullptr){
			qWarning() << "[ValidatePersonalAccessToken] Failed: imtauth::IPersonalAccessTokenManager interface not found";
			return retVal;
		}

		QByteArray userId;
		QByteArray tokenId;
		QByteArrayList scopes;
		if (!patManagerPtr->ValidateToken(token, userId, tokenId, scopes)){
			return retVal;
		}

		retVal.isValid = true;
		retVal.userId = userId;
		retVal.permissions = scopes;

		if (!tokenId.isEmpty()){
			imtauth::IPersonalAccessTokenSharedPtr tokenPtr = patManagerPtr->GetToken(tokenId);
			if (tokenPtr.IsValid()){
				retVal.productId = tokenPtr->GetProductId();
			}
		}

		return retVal;
	}

private:
	/**
		\brief Helper method to retrieve the current product ID.
	
		Queries the application info interface for the product identifier.
		Used internally by methods that need to scope operations to the
		current product.
	
		\return Current product ID as byte array.
		\return Empty QByteArray if product ID is not set or interface unavailable.
	*/
	QByteArray GetProductId() const
	{
		ibase::IApplicationInfo* applicationInfoPtr = m_sdk.GetInterface<ibase::IApplicationInfo>();
		if (applicationInfoPtr == nullptr){
			return QByteArray();
		}

		return applicationInfoPtr->GetApplicationAttribute(ibase::IApplicationInfo::AA_APPLICATION_ID).toUtf8();
	}

	/**
		\brief Helper method to convert an ImtCore PAT record to the public API struct.
	*/
	static PersonalAccessToken ToPersonalAccessToken(const imtauth::IPersonalAccessToken& token)
	{
		PersonalAccessToken retVal;

		retVal.id = token.GetId();
		retVal.userId = token.GetUserId();
		retVal.productId = token.GetProductId();
		retVal.name = token.GetName();
		retVal.description = token.GetDescription();
		retVal.permissions = token.GetScopes();
		retVal.creationDate = token.GetCreatedAt().isValid() ? token.GetCreatedAt().toString(Qt::ISODate) : QString();
		retVal.expirationDate = token.GetExpiresAt().isValid() ? token.GetExpiresAt().toString(Qt::ISODate) : QString();
		retVal.lastUsedDate = token.GetLastUsedAt().isValid() ? token.GetLastUsedAt().toString(Qt::ISODate) : QString();
		retVal.isActive = token.IsValid();

		return retVal;
	}

	/**
		\brief ACF SDK component instance.
	
		Provides access to ACF component interfaces through the
		GetInterface<T>() method. Automatically initialized and
		maintained throughout the controller's lifetime.
	*/
	mutable CAuthClientSdk m_sdk;
};


// public methods

CAuthorizationController::CAuthorizationController()
	: m_implPtr(nullptr)
{
	m_implPtr = new CAuthorizationControllerImpl;
}


CAuthorizationController::~CAuthorizationController()
{
	if (m_implPtr != nullptr){
		// Perform a best-effort logout to ensure the server-side session is
		// cleaned up and to avoid debug-mode assertions in the underlying
		// authentication framework when the controller is destroyed while a
		// user session is still active.
		m_implPtr->Logout();
		delete m_implPtr;
	}
}


bool CAuthorizationController::Login(const QString& login, const QString& password, struct Login& out) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->Login(login, password, out);
	}

	return false;
}


LoginStatus CAuthorizationController::LoginWithSecondFactor(const QString& login, const QString& password, const QString& secondFactorCode, struct Login& out) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->LoginWithSecondFactor(login, password, secondFactorCode, out);
	}

	return LoginStatus::Failed;
}


bool CAuthorizationController::Logout() const
{
	if (m_implPtr != nullptr){
		return m_implPtr->Logout();
	}

	return false;
}


bool CAuthorizationController::SetConnectionParam(const ServerConfig& config) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->SetConnectionParam(config);
	}

	return false;
}


bool CAuthorizationController::HasPermission(const QByteArray& permissionId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->HasPermission(permissionId);
	}

	return false;
}


QByteArrayList CAuthorizationController::GetTokenPermissions(const QByteArray& accessToken) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetTokenPermissions(accessToken);
	}

	return QByteArrayList();
}


QByteArray CAuthorizationController::GetToken() const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetToken();
	}

	return QByteArray();
}


void CAuthorizationController::SetProductId(const QByteArray& productId) const 
{
	if (m_implPtr != nullptr){
		m_implPtr->SetProductId(productId);
	}
}


SuperuserStatus CAuthorizationController::SuperuserExists(QString& errorMessage) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->SuperuserExists(errorMessage);
	}

	return SuperuserStatus::Unknown;
}


bool CAuthorizationController::CreateSuperuser(const QByteArray& password) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->CreateSuperuser(password);
	}

	return false;
}


QByteArrayList CAuthorizationController::GetUserIds() const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetUserIds();
	}

	return QByteArrayList();
}


QList<User> CAuthorizationController::GetUserList() const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetUserList();
	}

	return QList<User>();
}


bool CAuthorizationController::GetUser(const QByteArray& userId, User& userData) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetUser(userId, userData);
	}

	return false;
}


bool CAuthorizationController::GetUserByLogin(const QByteArray& login, User& userData) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetUserByLogin(login, userData);
	}

	return false;
}


bool CAuthorizationController::RemoveUser(const QByteArray& userId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RemoveUser(userId);
	}

	return false;
}


QByteArray CAuthorizationController::CreateUser(const QString& userName, const QByteArray& login, const QByteArray& password, const QString& email) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->CreateUser(userName, login, password, email);
	}

	return QByteArray();
}


bool CAuthorizationController::ChangeUserPassword(const QByteArray& login, const QByteArray& oldPassword, const QByteArray& newPassword) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->ChangeUserPassword(login, oldPassword, newPassword);
	}

	return false;
}


bool CAuthorizationController::AddRolesToUser(const QByteArray& userId, const QByteArrayList& roleIds) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->AddRolesToUser(userId, roleIds);
	}

	return false;
}


bool CAuthorizationController::RemoveRolesFromUser(const QByteArray& userId, const QByteArrayList& roleIds) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RemoveRolesFromUser(userId, roleIds);
	}

	return false;
}


QByteArrayList CAuthorizationController::GetUserPermissions(const QByteArray& userId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetUserPermissions(userId);
	}

	return QByteArrayList();
}


SystemType CAuthorizationController::GetUserAuthSystem(const QByteArray& login) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetUserAuthSystem(login);
	}

	return SystemType::Unknown;
}


QByteArrayList CAuthorizationController::GetRoleIds() const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetRoleIds();
	}

	return QByteArrayList();
}


bool CAuthorizationController::GetRole(const QByteArray& roleId, Role& roleData) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetRole(roleId, roleData);
	}

	return false;
}


QByteArray CAuthorizationController::CreateRole(
			const QString& roleName,
			const QString& roleDescription,
			const QByteArrayList& permissions)
{
	if (m_implPtr != nullptr){
		return m_implPtr->CreateRole(roleName, roleDescription, permissions);
	}

	return QByteArray();
}


bool CAuthorizationController::RemoveRole(const QByteArray& roleId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RemoveRole(roleId);
	}

	return false;
}


QByteArrayList CAuthorizationController::GetRolePermissions(const QByteArray& roleId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetRolePermissions(roleId);
	}

	return QByteArrayList();
}


bool CAuthorizationController::AddPermissionsToRole(const QByteArray& roleId, const QByteArrayList& permissions) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->AddPermissionsToRole(roleId, permissions);
	}

	return false;
}


bool CAuthorizationController::RemovePermissionsFromRole(const QByteArray& roleId, const QByteArrayList& permissions) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RemovePermissionsFromRole(roleId, permissions);
	}

	return false;
}


QByteArrayList CAuthorizationController::GetGroupIds() const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetGroupIds();
	}

	return QByteArrayList();
}


QByteArray CAuthorizationController::CreateGroup(const QString& groupName, const QString& description) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->CreateGroup(groupName, description);
	}

	return QByteArray();
}


bool CAuthorizationController::RemoveGroup(const QByteArray& groupId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RemoveGroup(groupId);
	}

	return false;
}


bool CAuthorizationController::GetGroup(const QByteArray& groupId, Group& groupData) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->GetGroup(groupId, groupData);
	}

	return false;
}


bool CAuthorizationController::AddUsersToGroup(const QByteArray& groupId, const QByteArrayList& userIds) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->AddUsersToGroup(groupId, userIds);
	}

	return false;
}


bool CAuthorizationController::RemoveUsersFromGroup(const QByteArray& groupId, const QByteArrayList& userIds) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RemoveUsersFromGroup(groupId, userIds);
	}

	return false;
}


bool CAuthorizationController::AddRolesToGroup(const QByteArray& groupId, const QByteArrayList& roleIds) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->AddRolesToGroup(groupId, roleIds);
	}

	return false;
}


bool CAuthorizationController::RemoveRolesFromGroup(const QByteArray& groupId, const QByteArrayList& roleIds) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RemoveRolesFromGroup(groupId, roleIds);
	}

	return false;
}


QByteArray CAuthorizationController::CreatePersonalAccessToken(
	const QByteArray& userId,
	const QByteArray& productId,
	const QString& name,
	const QByteArrayList& permissions,
	const QString& expirationDate) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->CreatePersonalAccessToken(userId, productId, name, permissions, expirationDate);
	}

	return QByteArray();
}


bool CAuthorizationController::RevokePersonalAccessToken(const QByteArray& tokenId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->RevokePersonalAccessToken(tokenId);
	}

	return false;
}


QList<PersonalAccessToken> CAuthorizationController::ListPersonalAccessTokens(
	const QByteArray& userId,
	const QByteArray& productId) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->ListPersonalAccessTokens(userId, productId);
	}

	return QList<PersonalAccessToken>();
}


PersonalAccessTokenValidation CAuthorizationController::ValidatePersonalAccessToken(
	const QByteArray& token) const
{
	if (m_implPtr != nullptr){
		return m_implPtr->ValidatePersonalAccessToken(token);
	}

	return PersonalAccessTokenValidation();
}


bool CAuthorizationController::IsSetupTokenRequired() const
{
	if (m_implPtr != nullptr){
		return m_implPtr->IsSetupTokenRequired();
	}

	return false;
}


bool CAuthorizationController::CreateSuperuser(const QByteArray& password, const QByteArray& setupToken, QString& errorMessage) const
{
	errorMessage.clear();

	if (m_implPtr != nullptr){
		return m_implPtr->CreateSuperuser(password, setupToken, errorMessage);
	}

	errorMessage = QStringLiteral("The SDK is not initialized");

	return false;
}


SetupStatus CAuthorizationController::GetSetupStatus(QString& errorMessage) const
{
	errorMessage.clear();

	if (m_implPtr != nullptr){
		return m_implPtr->GetSetupStatus(errorMessage);
	}

	errorMessage = QStringLiteral("The SDK is not initialized");

	return SetupStatus::Unknown;
}


} // namespace AuthClientSdk
