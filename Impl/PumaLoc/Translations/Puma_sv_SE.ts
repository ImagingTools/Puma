<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE TS>
<TS version="2.1" language="sv_SE">
<context>
    <name>Attribute</name>
    <message>
        <source>Scheduler</source>
        <translation>Schemaläggare</translation>
    </message>
    <message>
        <source>Backup</source>
        <translation>Säkerhetskopiering</translation>
    </message>
    <message>
        <source>Sessions</source>
        <translation>Sessioner</translation>
    </message>
    <message>
        <source>Server Tokens</source>
        <translation>Servertoken</translation>
    </message>
    <message>
        <source>Backup Folder</source>
        <translation>Mapp för säkerhetskopior</translation>
    </message>
    <message>
        <source>Database Access Settings</source>
        <translation>Databasåtkomst</translation>
    </message>
    <message>
        <source>Database</source>
        <translation>Databas</translation>
    </message>
    <message>
        <source>Log</source>
        <translation>Logg</translation>
    </message>
    <message>
        <source>Security</source>
        <translation>Säkerhet</translation>
    </message>
    <message>
        <source>Enable LDAP</source>
        <translation>Aktivera LDAP</translation>
    </message>
    <message>
        <source>Synchronize LDAP groups</source>
        <translation>Synkronisera LDAP-grupper</translation>
    </message>
    <message>
        <source>Mirror the LDAP groups into the user groups (requires ImtCore version 23950 or later)</source>
        <translation>Speglar LDAP-grupperna till användargrupperna (kräver ImtCore version 23950 eller senare)</translation>
    </message>
    <message>
        <source>LDAP group filter (base DN)</source>
        <translation>LDAP-gruppfilter (bas-DN)</translation>
    </message>
    <message>
        <source>Distinguished name of the directory subtree with the synchronized LDAP groups, e.g. DC=example,DC=com. If empty, the domain of the server is used</source>
        <translation>Distinguished name för katalogunderträdet med de synkroniserade LDAP-grupperna, t.ex. DC=example,DC=com. Om tomt används serverns domän</translation>
    </message>
    <message>
        <source>LDAP group filter (name)</source>
        <translation>LDAP-gruppfilter (namn)</translation>
    </message>
    <message>
        <source>Group name pattern, e.g. MyGroup*. The wildcard * matches any characters; empty matches all groups. Existing mirrored groups are retained if they no longer match</source>
        <translation>Mönster för gruppnamn, t.ex. MyGroup*. Jokertecknet * matchar alla tecken; tomt matchar alla grupper. Redan speglade grupper behålls om de inte längre matchar</translation>
    </message>
    <message>
        <source>Enable server tokens</source>
        <translation>Aktivera servertoken</translation>
    </message>
    <message>
        <source>The servers of products need tokens issued here; disabled, they connect without tokens</source>
        <translation>Produkternas servrar behöver token som utfärdas här; inaktiverat ansluter de utan token</translation>
    </message>
    <message>
        <source>Access token lifetime (s)</source>
        <translation>Åtkomsttokenets livslängd (s)</translation>
    </message>
    <message>
        <source>Seconds an access token is valid; the client refreshes it with its session</source>
        <translation>Sekunder som en åtkomsttoken är giltig; klienten förnyar den med sin session</translation>
    </message>
    <message>
        <source>Session lifetime (s)</source>
        <translation>Sessionens livslängd (s)</translation>
    </message>
    <message>
        <source>Seconds a session lives after its last refresh; then the user signs in again</source>
        <translation>Sekunder som en session lever efter sin senaste förnyelse; sedan loggar användaren in igen</translation>
    </message>
    <message>
        <source>Products</source>
        <translation>Produkter</translation>
    </message>
    <message>
        <source>Servers</source>
        <translation>Servrar</translation>
    </message>
    <message>
        <source>Require a special character</source>
        <translation>Kräv ett specialtecken</translation>
    </message>
    <message>
        <source>Temporary passwords from administrators</source>
        <translation>Tillfälliga lösenord från administratörer</translation>
    </message>
    <message>
        <source>Lifetime of a temporary password (days)</source>
        <translation>Giltighetstid för ett tillfälligt lösenord (dagar)</translation>
    </message>
    <message>
        <source>Security Alerts</source>
        <translation>Säkerhetsmeddelanden</translation>
    </message>
    <message>
        <source>Security officer e-mail</source>
        <translation>Säkerhetsansvarigs e-post</translation>
    </message>
    <message>
        <source>Report frequent sign-ins from</source>
        <translation>Rapportera täta inloggningar från</translation>
    </message>
    <message>
        <source>A new password must have at least one character that is neither a letter nor a digit nor a space</source>
        <translation>Ett nytt lösenord måste innehålla minst ett tecken som varken är en bokstav, en siffra eller ett mellanslag</translation>
    </message>
    <message>
        <source>A password an administrator sets for another user must be changed at the first sign-in</source>
        <translation>Ett lösenord som en administratör anger för en annan användare måste ändras vid den första inloggningen</translation>
    </message>
    <message>
        <source>Days a temporary password can be used (0-365, 0 = unlimited); then an administrator has to set a new one</source>
        <translation>Dagar ett tillfälligt lösenord kan användas (0-365, 0 = obegränsat); därefter måste en administratör ange ett nytt</translation>
    </message>
    <message>
        <source>E-mail addresses of the security officers, separated by commas; they are told about accounts locked after wrong passwords, unusually frequent sign-ins and stolen tokens. Empty: no letters. Needs the SMTP server</source>
        <translation>De säkerhetsansvarigas e-postadresser, avgränsade med kommatecken; de informeras om konton som låsts efter felaktiga lösenord, ovanligt täta inloggningar och stulna token. Tomt: inga meddelanden. Kräver SMTP-servern</translation>
    </message>
    <message>
        <source>Successful sign-ins of one account within 10 minutes that are reported (0 = off)</source>
        <translation>Antal lyckade inloggningar för ett konto inom 10 minuter som rapporteras (0 = av)</translation>
    </message>
</context>
</TS>
