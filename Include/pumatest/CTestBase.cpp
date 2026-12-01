// SPDX-License-Identifier: LicenseRef-Puma-Commercial
#include "CTestBase.h"


// ACF includes
#include <istd/TDelPtr.h>
#include <iser/CJsonMemWriteArchive.h>
#include <iser/CJsonMemReadArchive.h>
#include <itest/CStandardTestExecutor.h>

// ImtCore includes
#include <imtauth/CUserInfo.h>
#include <imtauthgql/CAssignmentCollector.h>
#include <GeneratedFiles/imtauthsdl/SDL/1.0/CPP/Users.h>
#include <GeneratedFiles/imtauthsdl/SDL/1.0/CPP/Roles.h>


namespace pumatest
{


static const QString s_usersTableName = "Users";
static const QString s_rolesTableName = "roles";
static const QString s_groupsTableName = "UserGroups";


// private slots

void CTestBase::initTestCase()
{
	QString pumaDir = qEnvironmentVariable("PUMADIR");
	m_registryFile = pumaDir + QString("/Partitura/PumaVoce.arp/PumaTestHandler.acc");
	m_configFile = pumaDir + "/Config/PumaServer.awc";

	ClearData();

	SetData();
}


void CTestBase::cleanupTestCase()
{
	ClearData();
}


// protected methods

void CTestBase::SetData() const
{
}


void CTestBase::ClearData()
{
	QSqlError sqlError;
	ExecuteQuery(QByteArray("DELETE FROM \"Users\";"), &sqlError);
	ExecuteQuery(QByteArray("DELETE FROM \"roles\";"), &sqlError);
	ExecuteQuery(QByteArray("DELETE FROM \"UserGroups\";"), &sqlError);
}


bool CTestBase::GetObjectFromTable(const QString& tableName, const QByteArray& userId, iser::ISerializable& object) const
{
	QString query = QString(R"(SELECT * FROM "%1" WHERE "IsActive" = true AND "DocumentId" = '%2')").arg(tableName, qPrintable(userId));

	QSqlError sqlError;
	QSqlQuery sqlQuery = ExecuteQuery(query.toUtf8(), &sqlError);
	if (sqlError.type() != QSqlError::NoError){
		qDebug() << sqlError.text();
		return false;
	}

	if (!sqlQuery.next()){
		return false;
	}

	imtbase::IIdentifiable* identifiableObjectPtr = dynamic_cast<imtbase::IIdentifiable*>(&object);
	if (identifiableObjectPtr == nullptr){
		return false;
	}

	QSqlRecord record = sqlQuery.record();

	QByteArray documentId;
	if (record.contains("DocumentId")){
		documentId = record.value("DocumentId").toByteArray();
	}

	identifiableObjectPtr->SetObjectUuid(documentId);

	if (record.contains("Document")){
		QByteArray documentContent = record.value("Document").toByteArray();

		iser::CJsonMemReadArchive archive(documentContent, false);
		if (!object.Serialize(archive)){
			return false;
		}
	}

	return true;
}


bool CTestBase::InsertObjectToTable(const QString& tableName, iser::ISerializable& object) const
{
	imtbase::IIdentifiable* identifiableObject = dynamic_cast<imtbase::IIdentifiable*>(&object);
	if (identifiableObject == nullptr){
		return false;
	}

	QByteArray jsonData;
	{
		iser::CJsonMemWriteArchive archive(nullptr);
		if (!object.Serialize(archive)){
			qDebug() << QString("Unable to serialize a change object collection");
		}

		jsonData = archive.GetData();
	}

	QByteArray insertQuery = QString("INSERT INTO \"%0\"(\"DocumentId\", \"Document\", \"RevisionNumber\", \"LastModified\", \"Checksum\", \"IsActive\") VALUES('%1', '%2', '%3', '%4', '%5', true);")
								 .arg(tableName)
								 .arg(qPrintable(identifiableObject->GetObjectUuid()))
								 .arg(qPrintable(jsonData))
								 .arg(1)
								 .arg(QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs))
								 .arg(0).toUtf8();

	QSqlError sqlError;
	ExecuteQuery(insertQuery, &sqlError);

	bool ok = sqlError.type() == QSqlError::NoError;
	if (!ok){
		qDebug() << sqlError.text();
	}

	return ok;
}


bool CTestBase::RemoveObjectFromTable(const QString& tableName, const QByteArray& userId) const
{
	QString query = QString(R"(DELETE FROM "%1" WHERE "DocumentId" = '%2';)").arg(tableName).arg(qPrintable(userId));

	QSqlError sqlError;
	ExecuteQuery(query.toUtf8(), &sqlError);

	return sqlError.type() == QSqlError::NoError;
}


bool CTestBase::AddUser(const imtauth::CIdentifiableUserInfo& userData) const
{
	return InsertObjectToTable("Users", const_cast<imtauth::CIdentifiableUserInfo&>(userData));
}


bool CTestBase::AddRole(const imtauth::CIdentifiableRoleInfo& roleData) const
{
	return InsertObjectToTable("roles", const_cast<imtauth::CIdentifiableRoleInfo&>(roleData));
}


bool CTestBase::AddGroup(const imtauth::CIdentifiableUserGroupInfo& groupData) const
{
	return InsertObjectToTable("UserGroups", const_cast<imtauth::CIdentifiableUserGroupInfo&>(groupData));
}


imtauth::IUserInfo* CTestBase::CreateUserInfo(
			const QString& username,
			const QString& password,
			const QString& name,
			const QString& email) const
{
	istd::TDelPtr<imtauth::CIdentifiableUserInfo> userInfoPtr;
	userInfoPtr.SetCastedOrRemove(new imtauth::CIdentifiableUserInfo);

	QByteArray uuid = QUuid::createUuid().toString(QUuid::WithoutBraces).toUtf8();
	userInfoPtr->SetObjectUuid(uuid);
	userInfoPtr->SetId(username.toUtf8());

	// A hash of the older format (MD5 of login and password), as databases from before the salted hashes hold:
	// the server verifies it and replaces it with a salted hash at the first sign-in
	QByteArray passwordHash = m_hashCalculator.GenerateHash(username.toUtf8() + password.toUtf8());
	userInfoPtr->SetPasswordHash(passwordHash);
	userInfoPtr->SetMail(email);
	userInfoPtr->SetName(name);

	return userInfoPtr.PopPtr();
}


sdl::V1_0::imtauth::CUserData* CTestBase::CreateUserDataFromUserInfo(
			const imtauth::CIdentifiableUserInfo& userInfo,
			 const QByteArray& productId) const
{
	istd::TDelPtr<sdl::V1_0::imtauth::CUserData> userDataPtr;
	userDataPtr.SetCastedOrRemove(new sdl::V1_0::imtauth::CUserData);

	userDataPtr->id = userInfo.GetObjectUuid();
	userDataPtr->name = userInfo.GetName();
	userDataPtr->username = userInfo.GetId();
	userDataPtr->password = userInfo.GetPasswordHash();
	userDataPtr->email = userInfo.GetMail();
	userDataPtr->productId = productId;

	QByteArrayList groupList = userInfo.GetGroups();
	groupList.removeAll("");

	userDataPtr->groups = imtauthgql::CAssignmentCollector::CreateDirectAssignments(groupList);

	if (!productId.isEmpty()){
		QByteArrayList roleList = userInfo.GetRoles(productId);
		roleList.removeAll("");

		userDataPtr->roles = imtauthgql::CAssignmentCollector::CreateDirectAssignments(roleList);
	}

	return userDataPtr.PopPtr();
}


imtauth::IRole* CTestBase::CreateRoleInfo(
	const QString& roleId,
	const QString& roleName,
	const QString& productId,
	QByteArrayList features) const
{
	istd::TDelPtr<imtauth::CIdentifiableRoleInfo> roleInfoPtr;
	roleInfoPtr.SetCastedOrRemove(new imtauth::CIdentifiableRoleInfo);

	roleInfoPtr->SetRoleId(roleId.toUtf8());
	roleInfoPtr->SetRoleName(roleName);
	roleInfoPtr->SetProductId(productId.toUtf8());
	roleInfoPtr->SetLocalPermissions(features);

	return roleInfoPtr.PopPtr();
}


sdl::V1_0::imtauth::CRoleData* CTestBase::CreateRoleDataFromUserInfo(const imtauth::CIdentifiableRoleInfo& roleInfo) const
{
	istd::TDelPtr<sdl::V1_0::imtauth::CRoleData> roleDataPtr;
	roleDataPtr.SetCastedOrRemove(new sdl::V1_0::imtauth::CRoleData);

	roleDataPtr->id = roleInfo.GetObjectUuid();
	roleDataPtr->roleId = roleInfo.GetRoleId();
	roleDataPtr->productId = roleInfo.GetProductId();
	roleDataPtr->name = roleInfo.GetRoleName();
	roleDataPtr->description = roleInfo.GetRoleDescription();

	QByteArrayList parentRoles = roleInfo.GetIncludedRoles();
	parentRoles.removeAll("");
	roleDataPtr->parentRoles = imtauthgql::CAssignmentCollector::CreateDirectAssignments(parentRoles);

	QByteArrayList features = roleInfo.GetPermissions();
	roleDataPtr->permissions = imtauthgql::CAssignmentCollector::CreateDirectAssignments(features);

	roleDataPtr->isDefault = false;
	roleDataPtr->isGuest = false;

	return roleDataPtr.PopPtr();
}


} // namespace pumatest
