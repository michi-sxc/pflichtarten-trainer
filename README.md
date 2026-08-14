# Naturquiz

Interaktives Naturquiz für Pflanzen, Tiere, Tiergruppen und Vogelstimmen. Ausgangsbasis ist das Freiberger Pflichtartenheft (12. Auflage 2020); die Artenliste wurde darüber hinaus erweitert.

## Starten

- Am Computer: `index.html` öffnen.
- Mit Online-Fotos und für die Handynutzung: `quiz-starten.cmd` doppelklicken.

Der Starthelfer zeigt eine Adresse für das Handy an. Handy und Computer müssen im selben WLAN sein. Beim ersten Start kann Windows nach einer Firewall-Freigabe fragen; nur private Netzwerke freigeben.

## Als Handy-App installieren

Die Website ist als Progressive Web App (PWA) vorbereitet. Nach dem Hochladen auf einen statischen HTTPS-Webspace lässt sie sich direkt aus dem Browser installieren und anschließend ohne laufenden Computer starten.

- Android/Chrome: `Auf diesem Gerät installieren` unten in der App oder Browsermenü `App installieren`
- iPhone/Safari: Teilen-Menü, dann `Zum Home-Bildschirm`

Die Oberfläche, Artliste, Merkmale und bereits verwendete Fotos funktionieren offline. Für neue zufällige Fundfotos und Vogelstimmen ist eine Internetverbindung nötig.

## Enthalten

- Single Choice mit ausschließlich ähnlichen Arten bzw. gleichrangigen Tiergruppen
- direkte Eingabe: deutscher oder wissenschaftlicher Name genügt
- Pflanzen, Tierarten, Tiergruppen oder gemischte Runden
- Vogelstimmen-Modus mit zufälligen Gesängen, Rufen und Jungvogelrufen sowie Fotoauflösung
- lokale Notizen und Markierungen pro Art bzw. Tiergruppe mit eigenem Quizfilter
- frei wählbare Pflanzenfamilien und Tierordnungen
- fünf abgestufte Artenumfänge von der Kernliste bis zum Gesamtkatalog, im Quiz standardmäßig auf geläufige Arten begrenzt
- wechselnde Fundfotos über exakt aufgelöste iNaturalist-Taxon-IDs
- validierter Taxon-Cache mit passenden Bildtaxa für veraltete Heftnamen
- automatische Ersatzfotos in Quiz und Artenliste bei defekten oder kurzzeitig unerreichbaren Bilddateien
- mehrere Ansichten derselben Beobachtung bei Gräsern, Binsen, Seggen und Farnen
- schnelle Suche nach Arten, Aliasen, Gattungen, Familien und Ordnungen
- skalierbare Artenübersicht mit Taxonomiefilter, Sortierung, Trefferzahlen, Raster- und Listenansicht
- unbeschnittene Bild-Großansicht in Quiz und Artenliste
- Wikimedia Commons als Bild-Fallback
- mobil optimierter Audioplayer mit mehreren Format- und Quellen-Fallbacks
- taxonomisch geprüfte Vogelstimmen von Wikimedia Commons und iNaturalist mit Attribution
- lokal erzeugte Spektrogramme für offen lizenzierte iNaturalist-Aufnahmen, deren Audiodaten wegen CORS nicht im Browser analysiert werden können
- Hinweise, Fehlerwiederholung und lokal gespeicherter Lernstand
- Rücknavigation zur vorherigen Frage mit unverändertem Foto
- Erkennungsmerkmale, Merkmalsfokus und Vergleichshinweise erst nach jeder Antwort
- gewichtete Wiederholung unsicherer Arten und entzerrte Reihenfolge sehr ähnlicher Arten derselben Gattung
- Endloslauf mit seltenen, zufälligen Wiederholungen und garantierter Artenabdeckung
- Sitzungsstatistik mit Trefferquote, Fragenzahl, Wiederholungen und Abdeckung
- responsive Feldheft-Gestaltung mit Baskerville Old Face und JetBrains Mono Light
- automatisierter Großkatalog mit insgesamt 8.232 Einträgen, darunter 3.261 zusätzlich importierte Pflanzen, 414 zusätzliche Vögel und 3.967 zusätzliche Insekten
- jede importierte Art mit deutscher Beobachtungszahl, Taxonomie, Fotoquelle und nachvollziehbarer Quellenkennzeichnung; Artikeltexte und reine Basisdaten sind sichtbar getrennt
- quellenbasierte Artportraits mit eigener Pflanzen- und Tierstruktur, ausführlicher GBIF-Taxonomie und regional zoombarer Nachweiskarte für Deutschland, Europa und Welt
- automatisch geladene Wikipedia-Kurzportraits sowie typisierte Beziehungen aus GloBI, jeweils mit Attribution und Fachlink
- 8.908 offline verfügbare europäische Pflanzentaxa mit harmonisierten Licht-, Temperatur-, Feuchte-, Reaktions-, Nährstoff- und Salzzeigerwerten
- Pflanzen-Fachlinks zu FloraWeb und InfoFlora sowie Tier-Fachlinks zur IUCN Red List und bei Vögeln zu xeno-canto

Die ergänzten Pflanzenmerkmale wurden gegen die Artsteckbriefe von [FloraWeb/BfN](https://www.floraweb.de/) geprüft. Für Vogel-Lebensräume und Lautcharaktere dienten die [LBV-Artenporträts](https://www.lbv.de/ratgeber/naturwissen/artenportraits/) und der [LBV-Leitfaden zur Stimmerkennung](https://www.lbv.de/ratgeber/voegel-an-ihrer-stimme-erkennen/) als fachliche Referenz. Die Aufnahmen selbst werden weiterhin dynamisch von Wikimedia Commons und iNaturalist geladen.

Die Artportraits trennen lokale Lernmerkmale von externen Daten. Taxonomie und Fundnachweise kommen über die offene [GBIF-API](https://techdocs.gbif.org/en/openapi/), Kurzbeschreibungen aus der deutschsprachigen Wikipedia unter CC BY-SA und dokumentierte biotische Beziehungen aus [GloBI](https://www.globalbioticinteractions.org/). Die europäischen Zeigerwerte stammen aus [Tichý et al. (2023), Version 2.0](https://doi.org/10.5281/zenodo.7427088) unter CC BY 4.0. Fundkarten zeigen publizierte Nachweise und sind nicht mit vollständigen Verbreitungsarealen gleichzusetzen.

## Artenkatalog aktualisieren

Der große Katalog wird nicht von Hand gepflegt, sondern mit `tools/build-species-catalog.py` aus paginierten iNaturalist-Artenzählungen für Deutschland erzeugt. Der Standardlauf verarbeitet bis zu 3.500 Pflanzen-, 600 Vogel- und 4.000 Insektenkandidaten und nutzt einen lokalen API-Cache:

```powershell
python tools/build-species-catalog.py
python tools/build-species-catalog.py --plants 4500 --birds 600 --insects 6000
```

Der komplette Neuaufbau einschließlich Vogelstimmen-Spektrogrammen und harter Datenprüfung läuft mit einem Befehl:

```powershell
python tools/rebuild-all-data.py
```

Berücksichtigt werden aktive Art-Taxa mit Forschungsqualitäts-Fotobeobachtungen aus Deutschland, ohne als gefangen oder kultiviert markierte Beobachtungen. Deutsche Namen werden in der Reihenfolge iNaturalist-Ortspräferenz, exakt validierter Wikipedia-Artikel und deutsche GBIF-Checkliste übernommen. Passende Einleitungstexte der deutschsprachigen Wikipedia werden unter CC BY-SA mit Artikelattribution eingebettet. Bei fehlendem Artikel erzeugt das Skript ausdrücklich als Basisdaten bezeichnete Taxonomie- und Beobachtungsangaben; diese werden nicht als vollwertiges Artportrait ausgegeben.

Die Zuordnung akzeptiert nur exakte wissenschaftliche Namen. Treffer, in denen der gesuchte Name lediglich als ähnliche Art erwähnt wird, werden verworfen. So wird beispielsweise `Acilius canaliculatus` nicht fälschlich mit dem deutschen Namen des ähnlichen `Acilius sulcatus` versehen.

Der Import ist eine beobachtungsbasierte, nach Häufigkeit sortierte Lernliste und keine amtliche oder vollständige Deutschland-Checkliste. Seltene Arten, Irrgäste, eingeschleppte Arten und trotz Forschungsqualität fehlerhafte Bestimmungen können enthalten sein. Für eine kuratierte regionale Flora oder Fauna sollte die generierte Liste deshalb zusätzlich gegen Fachchecklisten geprüft werden.

Der Filter `Artenumfang` kombiniert die manuell kuratierte Kernliste mit Mindestzahlen bestätigter iNaturalist-Fotobeobachtungen aus Deutschland. Die Stufen `Geläufig`, `Häufig beobachtet` und `Erweitert` vergrößern den Lernpool schrittweise; `Alle Arten` zeigt den Gesamtkatalog. Die Beobachtungszahl dient nur als praktikables Maß für Sichtbarkeit und Dokumentationsdichte. Sie ist weder eine Populationsschätzung noch eine Aussage zu Gefährdung oder Schutzstatus.

FloraWeb stellt die umfangreichen Steckbrieffelder derzeit nicht vollständig über eine offene Profil-API bereit. Die IUCN-API benötigt einen geschützten Zugangsschlüssel, der nicht in einer statischen PWA veröffentlicht werden darf. Auch viele Spezialseiten erlauben kein pauschales Kopieren ihrer Texte. Deshalb werden nur offen lizenzierte oder strukturierte Daten automatisiert eingebettet; weitere Portale bleiben nachvollziehbare Fachlinks.

Tiergruppen werden auf der im Heft verlangten Ebene abgefragt. Die Frage nennt deshalb ausdrücklich den Rang, zum Beispiel Ordnung oder Familie.
