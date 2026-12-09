TARGET = PumaLoc

include($(ACFDIR)/Config/QMake/StaticConfig.pri)

HEADERS =
SOURCES =
RESOURCES += $$files($$_PRO_FILE_PWD_/../*.qrc, false)

TRANSLATIONS += $$files($$_PRO_FILE_PWD_/../Translations/*.ts, false)
