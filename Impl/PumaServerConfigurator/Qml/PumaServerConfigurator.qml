import QtQuick 2.12
import imtgui 1.0

Configurator {
	id: configurator

	Component.onCompleted: {
		// The LDAP page shows the groups selected by the LDAP group filter as tree.
		configurator.settingsController.registerPageExtension("Ldap", ldapGroupTreeComp)
		// The security page shows the secret store and the recovery of its master key.
		configurator.settingsController.registerPageExtension("Security", secretStorePanelComp)
	}

	Component {
		id: ldapGroupTreeComp

		LdapGroupTreeView {}
	}

	Component {
		id: secretStorePanelComp

		SecretStorePanel {}
	}
}
