import QtQuick 2.12
import imtgui 1.0

Configurator {
	id: configurator

	Component.onCompleted: {
		// The LDAP page shows the groups selected by the LDAP group filter as tree.
		configurator.registerPageExtension("Ldap", "LdapGroupTreeView.qml")
		// The security page shows the secret store and the recovery of its master key.
		configurator.registerPageExtension("Security", "SecretStorePanel.qml")
	}

	// The extensions are files next to this one and need C++ controllers of the configurator binary.
	// Agentino shows this QML on the settings page of the service (embedded configurator): there the files
	// are not found and the pages are shown without the extensions.
	function registerPageExtension(pageId, fileName){
		let extensionComp = null
		let errorText = ""
		try {
			extensionComp = Qt.createComponent(fileName)
			if (extensionComp && extensionComp.status !== Component.Ready){
				errorText = extensionComp.errorString()
				extensionComp = null
			}
		}
		catch (error){
			errorText = "" + error
			extensionComp = null
		}

		if (!extensionComp){
			if (!configurator.embedded){
				console.warn("Unable to load " + fileName + ": " + errorText)
			}

			return
		}

		configurator.settingsController.registerPageExtension(pageId, extensionComp)
	}
}
