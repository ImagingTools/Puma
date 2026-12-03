import QtQuick 2.12
import Qt.labs.platform 1.1
import Acf 1.0
import com.imtcore.imtqml 1.0
import com.imtcore.imtserverapp 1.0
import imtgui 1.0
import imtcontrols 1.0

// State of the secret store of a configurator and the recovery of its master key (SecretStoreController)
Item {
	id: secretStorePanel

	height: content.height

	// Entry of the panel in the navigation of the page
	property string sectionTitle: qsTr("Secret store")
	readonly property int minPassphraseLength: 12
	property string passphrase: passphraseInput.text
	property bool isPassphraseRepeated: passphraseInput.text === repeatInput.text

	Component.onCompleted: {
		SecretStoreController.refresh()
	}

	function masterKeyText(){
		if (SecretStoreController.isKeyAvailable){
			return SecretStoreController.keyId
		}

		if (SecretStoreController.isKeyMissing){
			return qsTr("None yet")
		}

		return qsTr("Not available")
	}

	function clearPassphrases(){
		passphraseInput.text = ""
		repeatInput.text = ""
	}

	Connections {
		target: SecretStoreController

		function onBusyChanged(){
			if (SecretStoreController.busy){
				Events.sendEvent("StartLoading")
			}
			else{
				Events.sendEvent("StopLoading")
			}
		}

		function onOperationFinished(operation, succeeded, message){
			if (!succeeded){
				PopupManager.addErrorMessage(message, true)
				return
			}

			secretStorePanel.clearPassphrases()

			if (operation === "Export"){
				PopupManager.addSuccessMessage(qsTr("Recovery file written. Keep it offline and the passphrase apart from it"), true)
			}
			else if (operation === "Import"){
				PopupManager.addSuccessMessage(qsTr("Master key restored"), true)
			}
			else if (operation === "Rotate"){
				PopupManager.addSuccessMessage(qsTr("New master key %1. Export a new recovery file now, the old one is of no use").arg(message), true)
			}
		}
	}

	FileDialog {
		id: exportFileDialog
		title: qsTr("Save recovery file")
		fileMode: FileDialog.SaveFile
		defaultSuffix: "json"
		nameFilters: [qsTr("Recovery files (*.json)"), qsTr("All files (*)")]

		onAccepted: {
			SecretStoreController.exportRecovery(exportFileDialog.file, secretStorePanel.passphrase)
		}
	}

	FileDialog {
		id: importFileDialog
		title: qsTr("Select recovery file")
		fileMode: FileDialog.OpenFile
		nameFilters: [qsTr("Recovery files (*.json)"), qsTr("All files (*)")]

		onAccepted: {
			SecretStoreController.importRecovery(importFileDialog.file, secretStorePanel.passphrase)
		}
	}

	Component {
		id: rotateConfirmationDialogComp

		MessageDialog {
			onFinished: {
				if (buttonId == Enums.yes){
					SecretStoreController.rotateMasterKey()
				}
			}
		}
	}

	Column {
		id: content
		width: secretStorePanel.width
		spacing: Style.marginXL

		GroupHeaderView {
			width: content.width
			title: qsTr("Secret store")
			groupView: statusGroup
		}

		GroupElementView {
			id: statusGroup
			width: content.width

			TextElementView {
				width: statusGroup.width
				name: qsTr("State")
				text: SecretStoreController.problem === "" ? qsTr("Usable") : qsTr("Not usable")
				description: SecretStoreController.problem
				descriptionColor: Style.errorTextColor
			}

			TextElementView {
				width: statusGroup.width
				name: qsTr("Master key")
				text: secretStorePanel.masterKeyText()
				description: SecretStoreController.isKeyMissing ? qsTr("Created with the first secret") : ""
			}

			TextElementView {
				width: statusGroup.width
				name: qsTr("Key protection")
				text: SecretStoreController.keyProtection
			}

			TextElementView {
				width: statusGroup.width
				name: qsTr("Stored secrets")
				text: SecretStoreController.secretCount
			}

			TextElementView {
				width: statusGroup.width
				visible: SecretStoreController.foreignKeyIds !== ""
				name: qsTr("Other master keys")
				text: SecretStoreController.foreignKeyIds
				description: qsTr("Some secrets were encrypted with these keys and cannot be read with the current one")
			}
		}

		GroupHeaderView {
			width: content.width
			title: qsTr("Recovery of the master key")
			groupView: recoveryGroup
		}

		GroupElementView {
			id: recoveryGroup
			width: content.width

			TextInputElementView {
				id: passphraseInput
				width: recoveryGroup.width
				name: qsTr("Passphrase")
				description: qsTr("Passphrase of the recovery file, at least %1 characters. Keep it apart from the file").arg(secretStorePanel.minPassphraseLength)
				echoMode: TextInput.Password
				readOnly: SecretStoreController.busy
			}

			TextInputElementView {
				id: repeatInput
				width: recoveryGroup.width
				name: qsTr("Repeat the passphrase")
				description: secretStorePanel.isPassphraseRepeated ? qsTr("Needed for the export") : qsTr("The passphrases differ")
				descriptionColor: secretStorePanel.isPassphraseRepeated ? Style.inactiveTextColor : Style.errorTextColor
				echoMode: TextInput.Password
				readOnly: SecretStoreController.busy
			}

			ButtonElementView {
				width: recoveryGroup.width
				name: qsTr("Export recovery file")
				description: qsTr("Back up the store together with a recovery file: the key file alone cannot be restored on other hardware")
				text: qsTr("Export")
				buttonEnabled: !SecretStoreController.busy && SecretStoreController.isKeyAvailable && secretStorePanel.passphrase.length >= secretStorePanel.minPassphraseLength && secretStorePanel.isPassphraseRepeated
				onClicked: {
					exportFileDialog.open()
				}
			}

			ButtonElementView {
				width: recoveryGroup.width
				name: qsTr("Import recovery file")
				description: qsTr("Restores the master key, e.g. on a new machine; only while there is no master key")
				text: qsTr("Import")
				buttonEnabled: !SecretStoreController.busy && SecretStoreController.isKeyMissing && secretStorePanel.passphrase.length >= secretStorePanel.minPassphraseLength
				onClicked: {
					importFileDialog.open()
				}
			}

			ButtonElementView {
				width: recoveryGroup.width
				name: qsTr("Replace master key")
				description: qsTr("Creates a new master key and encrypts the keys of all secrets again; recovery files of the old key are of no use afterwards")
				text: qsTr("Replace")
				buttonEnabled: !SecretStoreController.busy && SecretStoreController.isKeyAvailable
				onClicked: {
					ModalDialogManager.openDialog(rotateConfirmationDialogComp, {"title": qsTr("Replace master key"), "message": qsTr("Replace the master key? Export a new recovery file afterwards.")})
				}
			}
		}
	}
}
