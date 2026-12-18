// SPDX-License-Identifier: LicenseRef-Puma-Commercial


// Qt includes
#include <QtQml/QQmlEngine>

// ImtCore includes
#include <imtcore/CApplicationRunner.h>
#include <imtcore/CImtCoreAuthInitializer.h>
#include <imtcore/CImtCoreBaseInitializer.h>
#include <imtcore/CImtCoreLocalizationInitializer.h>
#include <imtcore/CImtCoreStyleInitializer.h>
#include <imtauthgui/CLdapGroupTreeController.h>

// Puma includes
#include <GeneratedFiles/PumaServerConfigurator/CPumaServerConfigurator.h>


static void InitializePumaServerConfiguratorResources()
{
	ImtCoreInitLocalizationResources();
	ImtCoreInitBaseResources();

	ImtCoreInitStyleResources();
	ImtCoreInitAuthStyleResources();

	ImtCoreInitQmlApplicationCoreResources();
	ImtCoreInitQmlDocumentManagementResources();
	ImtCoreInitAuthQmlResources();

	InitializeImtCoreStyle();
}


int main(int argc, char* argv[])
{
	Q_INIT_RESOURCE(PumaServerConfigurator);
	Q_INIT_RESOURCE(pumaqml);
	Q_INIT_RESOURCE(PumaLoc);
	Q_INIT_RESOURCE(PumaServerConfiguratorGenerated);

	InitializePumaServerConfiguratorResources();

	// The generated SettingsConfigurator.qml reads and writes the server settings file over XMLHttpRequest on a file URL.
	qputenv("QML_XHR_ALLOW_FILE_READ", "1");
	qputenv("QML_XHR_ALLOW_FILE_WRITE", "1");

	// Preview of the LDAP groups selected by the LDAP group filter (see PumaServerConfigurator.qml).
	qmlRegisterType<imtauthgui::CLdapGroupTreeController>("com.imtcore.imtauth", 1, 0, "LdapGroupTreeController");

	CPumaServerConfigurator instance;
	return imtcore::CApplicationRunner::Run(argc, argv, instance);
}
