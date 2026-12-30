<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE TS>
<TS version="2.1" language="ru_RU">
<context>
    <name>Attribute</name>
    <message>
        <source>Scheduler</source>
        <translation>Планировщик</translation>
    </message>
    <message>
        <source>Backup</source>
        <translation>Резервное копирование</translation>
    </message>
    <message>
        <source>Sessions</source>
        <translation>Сеансы</translation>
    </message>
    <message>
        <source>Server Tokens</source>
        <translation>Токены серверов</translation>
    </message>
    <message>
        <source>Backup Folder</source>
        <translation>Папка резервных копий</translation>
    </message>
    <message>
        <source>Database Access Settings</source>
        <translation>Доступ к базе данных</translation>
    </message>
    <message>
        <source>Database</source>
        <translation>База данных</translation>
    </message>
    <message>
        <source>Log</source>
        <translation>Журнал</translation>
    </message>
    <message>
        <source>Security</source>
        <translation>Безопасность</translation>
    </message>
    <message>
        <source>Enable LDAP</source>
        <translation>Включить LDAP</translation>
    </message>
    <message>
        <source>Synchronize LDAP groups</source>
        <translation>Синхронизировать группы LDAP</translation>
    </message>
    <message>
        <source>Mirror the LDAP groups into the user groups (requires ImtCore version 23950 or later)</source>
        <translation>Отражать группы LDAP в группы пользователей (нужна версия ImtCore 23950 или новее)</translation>
    </message>
    <message>
        <source>LDAP group filter (base DN)</source>
        <translation>Фильтр групп LDAP (базовый DN)</translation>
    </message>
    <message>
        <source>Distinguished name of the directory subtree with the synchronized LDAP groups, e.g. DC=example,DC=com. If empty, the domain of the server is used</source>
        <translation>Distinguished name поддерева каталога с синхронизируемыми группами LDAP, например DC=example,DC=com. Если пусто, используется домен сервера</translation>
    </message>
    <message>
        <source>LDAP group filter (name)</source>
        <translation>Фильтр групп LDAP (имя)</translation>
    </message>
    <message>
        <source>Group name pattern, e.g. MyGroup*. The wildcard * matches any characters; empty matches all groups. Existing mirrored groups are retained if they no longer match</source>
        <translation>Шаблон имени группы, например MyGroup*. Символ * соответствует любым символам; пустой шаблон подходит всем группам. Уже отражённые группы сохраняются, если перестали подходить</translation>
    </message>
    <message>
        <source>Enable server tokens</source>
        <translation>Включить токены серверов</translation>
    </message>
    <message>
        <source>The servers of products need tokens issued here; disabled, they connect without tokens</source>
        <translation>Серверам продуктов нужны выданные здесь токены; если выключено, они подключаются без токенов</translation>
    </message>
    <message>
        <source>Access token lifetime (s)</source>
        <translation>Время жизни токена доступа (с)</translation>
    </message>
    <message>
        <source>Seconds an access token is valid; the client refreshes it with its session</source>
        <translation>Сколько секунд действует токен доступа; клиент обновляет его по своему сеансу</translation>
    </message>
    <message>
        <source>Session lifetime (s)</source>
        <translation>Время жизни сеанса (с)</translation>
    </message>
    <message>
        <source>Seconds a session lives after its last refresh; then the user signs in again</source>
        <translation>Сколько секунд сеанс живёт после последнего обновления; затем пользователь входит заново</translation>
    </message>
    <message>
        <source>Products</source>
        <translation>Продукты</translation>
    </message>
    <message>
        <source>Servers</source>
        <translation>Серверы</translation>
    </message>
    <message>
        <source>Require a special character</source>
        <translation>Требовать специальный символ</translation>
    </message>
    <message>
        <source>Temporary passwords from administrators</source>
        <translation>Временные пароли от администраторов</translation>
    </message>
    <message>
        <source>Lifetime of a temporary password (days)</source>
        <translation>Срок действия временного пароля (дни)</translation>
    </message>
    <message>
        <source>Security Alerts</source>
        <translation>Уведомления о безопасности</translation>
    </message>
    <message>
        <source>Security officer e-mail</source>
        <translation>E-mail специалиста по безопасности</translation>
    </message>
    <message>
        <source>Report frequent sign-ins from</source>
        <translation>Сообщать о частых входах начиная с</translation>
    </message>
    <message>
        <source>A new password must have at least one character that is neither a letter nor a digit nor a space</source>
        <translation>В новом пароле должен быть хотя бы один символ, который не является буквой, цифрой или пробелом</translation>
    </message>
    <message>
        <source>A password an administrator sets for another user must be changed at the first sign-in</source>
        <translation>Пароль, заданный администратором другому пользователю, нужно сменить при первом входе</translation>
    </message>
    <message>
        <source>Days a temporary password can be used (0-365, 0 = unlimited); then an administrator has to set a new one</source>
        <translation>Сколько дней действует временный пароль (0-365, 0 = без срока); затем администратор должен задать новый</translation>
    </message>
    <message>
        <source>E-mail addresses of the security officers, separated by commas; they are told about accounts locked after wrong passwords, unusually frequent sign-ins and stolen tokens. Empty: no letters. Needs the SMTP server</source>
        <translation>Адреса специалистов по безопасности через запятую; им сообщается об учётных записях, заблокированных после неверных паролей, о необычно частых входах и об украденных токенах. Пусто: писем нет. Нужен SMTP-сервер</translation>
    </message>
    <message>
        <source>Successful sign-ins of one account within 10 minutes that are reported (0 = off)</source>
        <translation>Число успешных входов одной учётной записи за 10 минут, о котором сообщается (0 = выключено)</translation>
    </message>
</context>
</TS>
