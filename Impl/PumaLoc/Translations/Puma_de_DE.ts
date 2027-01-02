<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE TS>
<TS version="2.1" language="de_DE">
<context>
    <name>Attribute</name>
    <message>
        <source>Scheduler</source>
        <translation>Planer</translation>
    </message>
    <message>
        <source>Backup</source>
        <translation>Sicherung</translation>
    </message>
    <message>
        <source>Sessions</source>
        <translation>Sitzungen</translation>
    </message>
    <message>
        <source>Server Tokens</source>
        <translation>Server-Token</translation>
    </message>
    <message>
        <source>Backup Folder</source>
        <translation>Sicherungsordner</translation>
    </message>
    <message>
        <source>Database Access Settings</source>
        <translation>Datenbankzugriff</translation>
    </message>
    <message>
        <source>Database</source>
        <translation>Datenbank</translation>
    </message>
    <message>
        <source>Log</source>
        <translation>Protokoll</translation>
    </message>
    <message>
        <source>Security</source>
        <translation>Sicherheit</translation>
    </message>
    <message>
        <source>Enable LDAP</source>
        <translation>LDAP aktivieren</translation>
    </message>
    <message>
        <source>Synchronize LDAP groups</source>
        <translation>LDAP-Gruppen synchronisieren</translation>
    </message>
    <message>
        <source>Mirror the LDAP groups into the user groups (requires ImtCore version 23950 or later)</source>
        <translation>Spiegelt die LDAP-Gruppen in die Benutzergruppen (erfordert ImtCore-Version 23950 oder neuer)</translation>
    </message>
    <message>
        <source>LDAP group filter (base DN)</source>
        <translation>LDAP-Gruppenfilter (Basis-DN)</translation>
    </message>
    <message>
        <source>Distinguished name of the directory subtree with the synchronized LDAP groups, e.g. DC=example,DC=com. If empty, the domain of the server is used</source>
        <translation>Distinguished Name des Verzeichnisteilbaums mit den synchronisierten LDAP-Gruppen, z. B. DC=example,DC=com. Leer: die Domäne des Servers wird verwendet</translation>
    </message>
    <message>
        <source>LDAP group filter (name)</source>
        <translation>LDAP-Gruppenfilter (Name)</translation>
    </message>
    <message>
        <source>Group name pattern, e.g. MyGroup*. The wildcard * matches any characters; empty matches all groups. Existing mirrored groups are retained if they no longer match</source>
        <translation>Muster des Gruppennamens, z. B. MyGroup*. Der Platzhalter * steht für beliebige Zeichen; leer passt auf alle Gruppen. Bereits gespiegelte Gruppen bleiben erhalten, wenn sie nicht mehr passen</translation>
    </message>
    <message>
        <source>Enable server tokens</source>
        <translation>Server-Token aktivieren</translation>
    </message>
    <message>
        <source>The servers of products need tokens issued here; disabled, they connect without tokens</source>
        <translation>Die Server der Produkte benötigen hier ausgestellte Token; deaktiviert verbinden sie sich ohne Token</translation>
    </message>
    <message>
        <source>Access token lifetime (s)</source>
        <translation>Gültigkeit des Zugriffstokens (s)</translation>
    </message>
    <message>
        <source>Seconds an access token is valid; the client refreshes it with its session</source>
        <translation>Sekunden, die ein Zugriffstoken gültig ist; der Client erneuert es mit seiner Sitzung</translation>
    </message>
    <message>
        <source>Session lifetime (s)</source>
        <translation>Sitzungsdauer (s)</translation>
    </message>
    <message>
        <source>Seconds a session lives after its last refresh; then the user signs in again</source>
        <translation>Sekunden, die eine Sitzung nach ihrer letzten Erneuerung besteht; danach meldet sich der Benutzer erneut an</translation>
    </message>
    <message>
        <source>Products</source>
        <translation>Produkte</translation>
    </message>
    <message>
        <source>Servers</source>
        <translation>Server</translation>
    </message>
    <message>
        <source>Require a special character</source>
        <translation>Sonderzeichen verlangen</translation>
    </message>
    <message>
        <source>Temporary passwords from administrators</source>
        <translation>Vorläufige Passwörter von Administratoren</translation>
    </message>
    <message>
        <source>Lifetime of a temporary password (days)</source>
        <translation>Gültigkeit eines vorläufigen Passworts (Tage)</translation>
    </message>
    <message>
        <source>Security Alerts</source>
        <translation>Sicherheitsmeldungen</translation>
    </message>
    <message>
        <source>Security officer e-mail</source>
        <translation>E-Mail des Sicherheitsbeauftragten</translation>
    </message>
    <message>
        <source>Report frequent sign-ins from</source>
        <translation>Häufige Anmeldungen melden ab</translation>
    </message>
    <message>
        <source>A new password must have at least one character that is neither a letter nor a digit nor a space</source>
        <translation>Ein neues Passwort muss mindestens ein Zeichen enthalten, das weder Buchstabe noch Ziffer noch Leerzeichen ist</translation>
    </message>
    <message>
        <source>A password an administrator sets for another user must be changed at the first sign-in</source>
        <translation>Ein Passwort, das ein Administrator für einen anderen Benutzer festlegt, muss bei der ersten Anmeldung geändert werden</translation>
    </message>
    <message>
        <source>Days a temporary password can be used (0-365, 0 = unlimited); then an administrator has to set a new one</source>
        <translation>Tage, die ein vorläufiges Passwort gültig ist (0-365, 0 = unbegrenzt); danach muss ein Administrator ein neues festlegen</translation>
    </message>
    <message>
        <source>E-mail addresses of the security officers, separated by commas; they are told about accounts locked after wrong passwords, unusually frequent sign-ins and stolen tokens. Empty: no letters. Needs the SMTP server</source>
        <translation>E-Mail-Adressen der Sicherheitsbeauftragten, durch Kommas getrennt; sie werden über Konten, die nach falschen Passwörtern gesperrt wurden, ungewöhnlich häufige Anmeldungen und gestohlene Token informiert. Leer: keine E-Mails. Benötigt den SMTP-Server</translation>
    </message>
    <message>
        <source>Successful sign-ins of one account within 10 minutes that are reported (0 = off)</source>
        <translation>Erfolgreiche Anmeldungen eines Kontos innerhalb von 10 Minuten, ab denen gemeldet wird (0 = aus)</translation>
    </message>
</context>
</TS>
