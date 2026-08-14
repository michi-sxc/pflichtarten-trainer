// source-backed species portraits, loaded only when opened

const PROFILE_CACHE_KEY = "pflichtarten-profiles-v4";
const PROFILE_CACHE_TTL = 14 * 24 * 60 * 60 * 1000;
const PROFILE_CACHE_MAX = 80;
const profileRequests = new Map();
const profileCache = loadProfileCache();
const profileElements = {
  dialog: $("#species-profile"), close: $("#profile-close"), kicker: $("#profile-kicker"),
  name: $("#profile-name"), latin: $("#profile-latin"), tabs: $("#profile-tabs"),
  status: $("#profile-status"), body: $("#profile-body"), current: $("#profile-current")
};
const PROFILE_TABS = {
  overview: "Überblick", taxonomy: "Systematik", biology: "Biologie & Ökologie",
  interactions: "Beziehungen", distribution: "Verbreitung", sources: "Quellen"
};
const INDICATORS = [
  ["L", "Licht", "schattig bis lichtreich"], ["T", "Temperatur", "kühl bis warm"],
  ["F", "Feuchte", "trocken bis aquatisch"], ["R", "Reaktion", "sauer bis basenreich"],
  ["N", "Nährstoffe", "arm bis reich"], ["S", "Salz", "salzmeidend bis salztolerant"]
];
const PLANT_RELATIONS = {
  flowersVisitedBy: "Blütenbesucher", pollinatedBy: "Bestäuber", eatenBy: "Pflanzenfresser",
  hasParasite: "Wird parasitiert von", hostOf: "Wirt oder Substrat für",
  livesOn: "Lebt auf", livesIn: "Lebt in"
};
const ANIMAL_RELATIONS = {
  eats: "Nahrung", preysOn: "Beute", eatenBy: "Wird gefressen von",
  preyedUponBy: "Prädatoren", hasParasite: "Parasiten", hostOf: "Wirt für",
  parasiteOf: "Wirte", hasHost: "Wirte", pollinates: "Bestäubte Pflanzen",
  visitsFlowersOf: "Besuchte Blüten", livesOn: "Lebt auf", livesIn: "Lebt in"
};

let profileItem = null;
let profileData = {};
let profileTab = "overview";
let profileToken = 0;
let profileMapRegion = "de";
let profileMapZoom = 6;

function loadProfileCache() {
  try { return new Map(JSON.parse(localStorage.getItem(PROFILE_CACHE_KEY) || "[]")); }
  catch { return new Map(); }
}

function saveProfileCache(item, data) {
  profileCache.delete(item.id);
  profileCache.set(item.id, { ...data, fetchedAt: Date.now() });
  while (profileCache.size > PROFILE_CACHE_MAX) profileCache.delete(profileCache.keys().next().value);
  try { localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify([...profileCache])); }
  catch { /* storage can be disabled or full */ }
}

function profileName(value) {
  return String(value || "").replace(/\b(?:agg|aggr|kl|f)\.?\b/gi, " ")
    .replace(/\s+/g, " ").trim();
}

function profileKey(value) {
  return String(value || "").toLowerCase().replace(/\s+agg\.?$/i, " aggr.")
    .replace(/\s+/g, " ").trim();
}

function profileNames(item) {
  return [...new Set([item.latin, ...(item.latinAliases || [])].map(profileName).filter(Boolean))];
}

function profileTaxonStem(value) {
  return profileName(value).toLowerCase().split(/\s+/).slice(0, 2).join(" ");
}

function plantIndicator(item) {
  if (item.group !== "plant" || item.kind !== "species") return null;
  for (const name of [item.latin, ...(item.latinAliases || [])]) {
    const key = profileKey(name);
    const values = PLANT_INDICATORS[key] || PLANT_INDICATORS[PLANT_INDICATOR_ALIASES[key]];
    if (values) return { name, values };
  }
  return null;
}

function sourceDate(timestamp = Date.now()) {
  return new Date(timestamp).toLocaleDateString("de-DE");
}

async function profileJson(url, timeout = 7500) {
  const response = await fetchWithTimeout(url, timeout);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function profileExcerpt(value, max = 680) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = Math.max(text.lastIndexOf(". ", max), text.lastIndexOf("; ", max));
  return `${text.slice(0, cut > max * .6 ? cut + 1 : max).trim()}…`;
}

function wikipediaExtract(extract, group) {
  const lines = String(extract || "").split(/\n+/).map(line => line.trim()).filter(Boolean);
  const isHeading = line => line.length < 110 && line.split(/\s+/).length < 13 && !/[.!?;:]$/.test(line);
  const firstHeading = lines.findIndex((line, index) => index > 0 && isHeading(line));
  const intro = lines.slice(0, firstHeading < 0 ? lines.length : firstHeading).join(" ");
  const sections = [];
  let current = null;
  for (const line of lines.slice(Math.max(0, firstHeading))) {
    if (isHeading(line)) {
      current = { title: line, text: [] };
      sections.push(current);
    } else if (current) current.text.push(line);
  }
  const patterns = group === "plant" ? {
    habitat: /(?:ökolog|standort|lebensraum|vorkommen|verbreitung|pflanzengesellschaft)/i,
    phenology: /(?:phänolog|blütezeit|blüte und frucht|lebensform)/i,
    cultivation: /(?:anbau|kultur|vermehrung|garten)/i,
    use: /(?:nutzung|verwendung|heilkunde|medizin|inhaltsstoff)/i,
    toxicity: /(?:gift|tox)/i
  } : {
    habitat: /(?:lebensraum|verbreitung|vorkommen|habitat)/i,
    food: /(?:nahrung|ernährung|beute|jagd)/i,
    behavior: /(?:verhalten|lebensweise|aktivität|wanderung|zugverhalten)/i,
    reproduction: /(?:fortpflanz|brut|paarung|nest|entwicklung)/i,
    voice: /(?:laut|stimme|gesang|ruf|spur)/i,
    conservation: /(?:gefährd|schutz|bestand|rote liste)/i
  };
  const matched = {};
  for (const [key, pattern] of Object.entries(patterns)) {
    const section = sections.find(entry => pattern.test(entry.title) && entry.text.length);
    if (section) matched[key] = profileExcerpt(section.text.join(" "));
  }
  return { summary: profileExcerpt(intro, 1900), sections: matched };
}

async function fetchWikipediaProfile(item) {
  const names = [...profileNames(item), item.german, ...(item.germanAliases || [])];
  for (const name of [...new Set(names.filter(Boolean))]) {
    const params = new URLSearchParams({
      action: "query", prop: "extracts|info|pageprops", titles: name,
      redirects: "1", explaintext: "1", exsectionformat: "plain", inprop: "url",
      format: "json", formatversion: "2", origin: "*"
    });
    try {
      const data = await profileJson(`https://de.wikipedia.org/w/api.php?${params}`);
      const page = data.query?.pages?.find(entry => !entry.missing &&
        !("disambiguation" in (entry.pageprops || {})) && entry.extract);
      if (!page) continue;
      const parsed = wikipediaExtract(page.extract, item.group);
      return { title: page.title, extract: parsed.summary, sections: parsed.sections, url: page.fullurl };
    } catch { /* try next exact title */ }
  }
  throw new Error("Kein passender Wikipedia-Artikel");
}

async function fetchGbifProfile(item) {
  for (const name of profileNames(item)) {
    const params = new URLSearchParams({ name, kingdom: item.group === "plant" ? "Plantae" : "Animalia" });
    try {
      const match = await profileJson(`https://api.gbif.org/v1/species/match?${params}`);
      const expected = profileTaxonStem(name);
      if (!match.usageKey || match.matchType !== "EXACT" || match.confidence < 90 ||
          (item.kind === "species" && profileTaxonStem(match.canonicalName) !== expected)) continue;
      const occurrenceCount = async country => {
        const occurrenceParams = new URLSearchParams({
          taxon_key: String(match.usageKey), has_coordinate: "true", limit: "0"
        });
        if (country) occurrenceParams.set("country", country);
        return (await profileJson(`https://api.gbif.org/v1/occurrence/search?${occurrenceParams}`)).count;
      };
      const [globalResult, germanyResult] = await Promise.allSettled([occurrenceCount(), occurrenceCount("DE")]);
      return {
        ...match,
        occurrenceCount: globalResult.status === "fulfilled" ? globalResult.value : null,
        occurrenceCountDE: germanyResult.status === "fulfilled" ? germanyResult.value : null
      };
    } catch { /* try alias */ }
  }
  throw new Error("Kein eindeutiger GBIF-Treffer");
}

async function fetchInteractionProfile(item) {
  if (item.kind !== "species") return [];
  const name = profileNames(item)[0];
  const params = new URLSearchParams({ sourceTaxon: name, limit: "300" });
  const response = await profileJson(`https://api.globalbioticinteractions.org/interaction.json?${params}`, 11000);
  const sourceIndex = response.columns?.indexOf("source_taxon_name");
  const typeIndex = response.columns?.indexOf("interaction_type");
  const targetIndex = response.columns?.indexOf("target_taxon_name");
  if ([sourceIndex, typeIndex, targetIndex].some(index => index < 0)) return [];
  const expected = new Set(profileNames(item).map(profileTaxonStem));
  const allowed = item.group === "plant" ? PLANT_RELATIONS : ANIMAL_RELATIONS;
  const seen = new Set();
  return response.data.reduce((rows, row) => {
    const type = row[typeIndex];
    const target = String(row[targetIndex] || "").trim();
    if (!allowed[type] || !expected.has(profileTaxonStem(row[sourceIndex])) || !target || target === "no name") return rows;
    const key = `${type}:${target.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      rows.push({ type, label: allowed[type], target });
    }
    return rows;
  }, []);
}

async function fetchINaturalistProfile(item) {
  const taxon = await resolveTaxon(item);
  const photo = taxon.default_photo;
  return {
    id: taxon.id, name: taxon.name, url: `https://www.inaturalist.org/taxa/${taxon.id}`,
    thumbnail: photo?.medium_url || photo?.url || "",
    photoCredit: photo?.attribution || "iNaturalist-Mitwirkende"
  };
}

async function loadSpeciesProfile(item, token) {
  const cached = profileCache.get(item.id);
  if (cached) {
    profileData = cached;
    profileElements.status.textContent = `Gespeicherte Quelldaten vom ${sourceDate(cached.fetchedAt)}`;
    renderSpeciesProfile();
    if (Date.now() - cached.fetchedAt < PROFILE_CACHE_TTL) return;
  }

  if (profileRequests.has(item.id)) {
    profileData = await profileRequests.get(item.id);
    if (token === profileToken) renderLoadedProfile();
    return;
  }

  const request = Promise.allSettled([
    fetchWikipediaProfile(item), fetchGbifProfile(item), fetchInteractionProfile(item), fetchINaturalistProfile(item)
  ]).then(results => {
    const data = {
      wiki: results[0].status === "fulfilled" ? results[0].value : null,
      gbif: results[1].status === "fulfilled" ? results[1].value : null,
      interactions: results[2].status === "fulfilled" ? results[2].value : [],
      inaturalist: results[3].status === "fulfilled" ? results[3].value : null,
      failures: results.filter(result => result.status === "rejected").length
    };
    if (data.wiki || data.gbif || data.interactions.length) saveProfileCache(item, data);
    return data;
  }).finally(() => profileRequests.delete(item.id));
  profileRequests.set(item.id, request);
  profileData = await request;
  if (token === profileToken) renderLoadedProfile();
}

function renderLoadedProfile() {
  const loaded = 4 - (profileData.failures || 0);
  profileElements.status.textContent = loaded
    ? `${loaded} von 4 Online-Quellen geladen · Stand ${sourceDate()}`
    : "Online-Quellen gerade nicht erreichbar · lokale Angaben bleiben verfügbar";
  renderSpeciesProfile();
}

function openSpeciesProfile(item) {
  if (!item) return;
  profileItem = item;
  profileData = {};
  profileTab = "overview";
  profileMapRegion = "de";
  profileMapZoom = 6;
  const token = ++profileToken;
  profileElements.kicker.textContent = item.kind === "species"
    ? (item.group === "plant" ? "Pflanzenportrait" : "Tierportrait")
    : "Gruppenportrait";
  profileElements.name.textContent = item.german;
  profileElements.latin.textContent = item.latin;
  profileElements.status.textContent = "Lokale Angaben bereit · Online-Quellen werden geladen…";
  renderProfileTabs();
  renderSpeciesProfile();
  if (!profileElements.dialog.open) profileElements.dialog.showModal();
  loadSpeciesProfile(item, token).catch(() => {
    if (token !== profileToken) return;
    profileElements.status.textContent = "Online-Quellen gerade nicht erreichbar · lokale Angaben bleiben verfügbar";
    renderSpeciesProfile();
  });
}

function renderProfileTabs() {
  profileElements.tabs.replaceChildren(...Object.entries(PROFILE_TABS).map(([key, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.role = "tab";
    button.dataset.tab = key;
    button.textContent = label;
    button.addEventListener("click", () => {
      profileTab = key;
      renderSpeciesProfile();
      profileElements.body.scrollTop = 0;
    });
    return button;
  }));
}

function renderSpeciesProfile() {
  if (!profileItem) return;
  profileElements.tabs.querySelectorAll("button").forEach(button => {
    const active = button.dataset.tab === profileTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  const renderers = {
    overview: renderProfileOverview, taxonomy: renderProfileTaxonomy, biology: renderProfileBiology,
    interactions: renderProfileInteractions, distribution: renderProfileDistribution, sources: renderProfileSources
  };
  profileElements.body.innerHTML = renderers[profileTab](profileItem, profileData);
}

function profileSection(title, content, note = "") {
  return `<section class="profile-section"><h3>${escapeHtml(title)}</h3>${content}${note ? `<p class="profile-note">${escapeHtml(note)}</p>` : ""}</section>`;
}

function renderProfileOverview(item, data) {
  const wiki = data.wiki;
  const embedded = item.description && item.descriptionSource
    ? `<p class="profile-summary">${escapeHtml(item.description)}</p><p class="profile-attribution">${escapeHtml(item.descriptionSourceName)} · ${escapeHtml(item.descriptionLicense)} · <a href="${escapeHtml(item.descriptionSource)}" target="_blank" rel="noreferrer">Quelle öffnen</a></p>`
    : "";
  const summary = wiki
    ? `<p class="profile-summary">${escapeHtml(wiki.extract)}</p><p class="profile-attribution">Wikipedia-Mitwirkende · CC BY-SA · <a href="${escapeHtml(wiki.url)}" target="_blank" rel="noreferrer">Artikel öffnen</a></p>`
    : embedded || `<p class="profile-empty">Noch keine Online-Kurzbeschreibung geladen. Die lokalen Bestimmungsmerkmale stehen bereits zur Verfügung.</p>`;
  const image = data.inaturalist?.thumbnail
    ? `<figure class="profile-lead-figure"><img class="profile-lead-image" src="${escapeHtml(browsePhotoUrl(data.inaturalist.thumbnail))}" alt="${escapeHtml(item.german)}" loading="lazy" decoding="async"><figcaption>${escapeHtml(data.inaturalist.photoCredit)} · <a href="${escapeHtml(data.inaturalist.url)}" target="_blank" rel="noreferrer">iNaturalist</a></figcaption></figure>`
    : "";
  const local = FEATURES[item.id]
    ? `<p>${escapeHtml(FEATURES[item.id])}</p>`
    : `<p class="profile-empty">Für dieses Gruppentaxon liegt kein eigenes Artmerkmal vor.</p>`;
  const type = item.kind === "species" ? (item.group === "plant" ? "Pflanzenart" : "Tierart") : `Tiergruppe · ${item.rank || "Taxon"}`;
  return `<div class="profile-overview">${image}<div>${summary}</div></div>` +
    profileSection("Erkennungsmerkmale", local) +
    `<div class="profile-facts"><div><span>Profiltyp</span><strong>${escapeHtml(type)}</strong></div>` +
    `<div><span>Datenprinzip</span><strong>lokal + live aus Fachquellen</strong></div></div>`;
}

function renderProfileTaxonomy(item, data) {
  const gbif = data.gbif;
  const fields = gbif ? [
    ["Reich", gbif.kingdom], ["Stamm", gbif.phylum], ["Klasse", gbif.class], ["Ordnung", gbif.order],
    ["Familie", gbif.family], ["Gattung", gbif.genus], ["Art", gbif.species || gbif.canonicalName],
    ["Rang", gbif.rank], ["Status", gbif.status]
  ].filter(([, value]) => value) : [];
  const local = TAXONOMY_BY_ID[item.id];
  const content = fields.length
    ? `<dl class="profile-taxonomy">${fields.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`
    : local
      ? `<dl class="profile-taxonomy"><div><dt>${item.group === "plant" ? "Familie" : "Ordnung"}</dt><dd>${escapeHtml(local.german)} <em>${escapeHtml(local.latin)}</em></dd></div></dl>`
      : `<p class="profile-empty">Keine eindeutige externe Klassifikation geladen.</p>`;
  const note = gbif
    ? `GBIF-Namensabgleich: ${gbif.matchType}, Konfidenz ${gbif.confidence} %. Taxonomien können sich zwischen Quellen unterscheiden.`
    : "Lokale Heftsystematik; die ausführliche GBIF-Systematik wird bei eindeutiger Namensauflösung ergänzt.";
  return profileSection("Taxonomische Einordnung", content, note);
}

function topicCard(title, text, links = []) {
  const actions = links.length
    ? `<div class="profile-topic-links">${links.map(([label, url]) => `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`).join("")}</div>`
    : "";
  return `<article class="profile-topic"><h4>${escapeHtml(title)}</h4><p>${escapeHtml(text)}</p>${actions}</article>`;
}

function renderIndicators(item) {
  const indicator = plantIndicator(item);
  if (!indicator) return `<p class="profile-empty">Für diesen Namen ist im europäischen Datensatz kein eindeutiger Zeigerwert hinterlegt.</p>`;
  return `<div class="indicator-grid">${INDICATORS.map(([code, label, scale], index) => {
    const value = indicator.values[index];
    const shown = value === null ? "—" : value === "x" ? "x" : String(value).replace(".", ",");
    return `<div class="indicator-card"><span>${escapeHtml(label)} <b>${code}</b></span><strong>${shown}</strong><small>${escapeHtml(scale)}</small></div>`;
  }).join("")}</div><p class="profile-attribution">${escapeHtml(PLANT_INDICATOR_META.authors)} · ${escapeHtml(PLANT_INDICATOR_META.license)} · <a href="${PLANT_INDICATOR_META.url}" target="_blank" rel="noreferrer">Datensatz</a></p>`;
}

function plantLinks(item, data) {
  const slug = profileNames(item)[0].toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
  return {
    wiki: data.wiki?.url || `https://de.wikipedia.org/wiki/Spezial:Suche?search=${encodeURIComponent(item.latin)}`,
    floraweb: "https://www.floraweb.de/artensteckbriefe/namenssuche.html",
    infoflora: item.kind === "species" ? `https://www.infoflora.ch/de/flora/${slug}.html` : "https://www.infoflora.ch/de/flora.html"
  };
}

function animalLinks(item, data) {
  return {
    wiki: data.wiki?.url || `https://de.wikipedia.org/wiki/Spezial:Suche?search=${encodeURIComponent(item.latin)}`,
    inat: data.inaturalist?.url || `https://www.inaturalist.org/search?q=${encodeURIComponent(item.latin)}`,
    iucn: `https://www.iucnredlist.org/search?query=${encodeURIComponent(profileNames(item)[0])}&searchType=species`,
    voice: `https://xeno-canto.org/explore?query=${encodeURIComponent(`sp:${profileNames(item)[0]}`)}`
  };
}

function renderProfileBiology(item, data) {
  if (item.group === "plant") {
    const links = plantLinks(item, data);
    const sections = data.wiki?.sections || {};
    return profileSection("Ökologische Zeigerwerte", renderIndicators(item),
      "Europaweit harmonisierte Mittelwerte; nicht 1:1 mit jeder regionalen Ellenberg- oder Landolt-Skala gleichsetzen. x = indifferent.") +
      `<div class="profile-topic-grid">${[
        topicCard("Standort & Lebensraum", sections.habitat || "Fachangaben, Pflanzengesellschaften und Standortbindung.", [["FloraWeb", links.floraweb], ["InfoFlora", links.infoflora]]),
        topicCard("Phänologie & Lebensform", sections.phenology || "Blütezeit, Wuchs- und Lebensform in den verknüpften Pflanzenportalen.", [["InfoFlora", links.infoflora], ["Wikipedia", links.wiki]]),
        topicCard("Anbauhinweise", sections.cultivation || "Nur aus geeigneten Gartenbau- oder Fachquellen übernehmen; nicht aus Vorkommensdaten ableiten.", [["Quellen prüfen", links.wiki]]),
        topicCard("Verwendung & Giftigkeit", sections.toxicity || sections.use || "Sicherheitsrelevante Angaben bleiben quellengebunden und werden nicht aus Freitext geraten.", [["FloraWeb", links.floraweb], ["Wikipedia", links.wiki]])
      ].join("")}</div>`;
  }

  const links = animalLinks(item, data);
  const sections = data.wiki?.sections || {};
  const bird = typeof isBirdSpecies === "function" && isBirdSpecies(item);
  return `<div class="profile-topic-grid">${[
    topicCard("Lebensraum", sections.habitat || "Habitatbindung, Höhenstufe und saisonale Raumnutzung.", [["Wikipedia", links.wiki], ["iNaturalist", links.inat]]),
    topicCard("Nahrung", sections.food || "Nahrungsspektrum und dokumentierte Beute stehen zusätzlich unter Beziehungen.", [["Wikipedia", links.wiki]]),
    topicCard("Aktivität & Verhalten", sections.behavior || "Tages- oder Nachtaktivität, Sozialverhalten, Zug und Überwinterung.", [["Wikipedia", links.wiki]]),
    topicCard("Fortpflanzung", sections.reproduction || "Paarung, Brut oder Larvalentwicklung sowie jahreszeitlicher Ablauf.", [["Wikipedia", links.wiki]]),
    topicCard(bird ? "Stimme & Spuren" : "Laute & Spuren", sections.voice || (bird ? "Gesänge und Rufe werden im Vogelstimmenmodus trainiert." : "Rufe, Fraß-, Trittsiegel und andere Feldspuren."), bird ? [["Aufnahmen", links.voice], ["Wikipedia", links.wiki]] : [["Wikipedia", links.wiki]]),
    topicCard("Gefährdung & Schutz", sections.conservation || "Globalen Status direkt in der Roten Liste prüfen; der API-Schlüssel gehört nicht in die App.", [["IUCN Red List", links.iucn], ["Wikipedia", links.wiki]])
  ].join("")}</div><p class="profile-note">Die kurzen Beschreibungen werden anhand passender Artikelüberschriften zugeordnet. Details und Aktualität bitte in der jeweils verlinkten Quelle prüfen.</p>`;
}

function renderProfileInteractions(item, data) {
  if (item.kind !== "species") return profileSection("Biotische Beziehungen", `<p class="profile-empty">Gruppentaxa sind für artspezifische Interaktionsdaten zu breit.</p>`);
  const groups = new Map();
  for (const row of data.interactions || []) {
    if (!groups.has(row.label)) groups.set(row.label, []);
    if (groups.get(row.label).length < 14) groups.get(row.label).push(row.target);
  }
  const content = groups.size
    ? `<div class="interaction-groups">${[...groups].map(([label, targets]) => `<section><h4>${escapeHtml(label)}</h4><ul>${targets.map(target => `<li><i>${escapeHtml(target)}</i></li>`).join("")}</ul></section>`).join("")}</div>`
    : `<p class="profile-empty">Keine passend typisierte, exakt auf den Artnamen bezogene Beziehung geladen.</p>`;
  return profileSection("Dokumentierte Beziehungen", content,
    "GloBI aggregiert publizierte und beobachtete Interaktionen. Die Liste ist weder vollständig noch automatisch ein Beleg für lokale Beziehungen.");
}

const PROFILE_MAP_REGIONS = {
  de: { label: "Deutschland", lon: 10.4, lat: 51.1, zoom: 6 },
  eu: { label: "Europa", lon: 12, lat: 53, zoom: 4 },
  world: { label: "Welt", lon: 0, lat: 10, zoom: 1 }
};

function profileMapTilePosition(lon, lat, zoom) {
  const size = 2 ** zoom;
  const latitude = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
  return {
    x: (lon + 180) / 360 * size,
    y: (1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2 * size,
    size
  };
}

function profileMapTiles(gbif, region, zoom) {
  const columns = region === "world" && zoom === 1 ? 2 : 3;
  const rows = region === "world" && zoom === 1 ? 1 : 2;
  const center = PROFILE_MAP_REGIONS[region];
  const point = profileMapTilePosition(center.lon, center.lat, zoom);
  const startX = Math.floor(point.x - columns / 2);
  const startY = Math.max(0, Math.min(point.size - rows, Math.floor(point.y - rows / 2)));
  const cells = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = ((startX + column) % point.size + point.size) % point.size;
      const y = startY + row;
      const base = `https://tile.gbif.org/3857/omt/${zoom}/${x}/${y}@1x.png?style=gbif-light`;
      const layer = `https://api.gbif.org/v2/map/occurrence/density/${zoom}/${x}/${y}@1x.png?srs=EPSG:3857&taxonKey=${gbif.usageKey}&bin=hex&hexPerTile=57&style=green-noborder.poly`;
      cells.push(`<div><img src="${base}" alt="" loading="lazy"><img src="${layer}" alt="" loading="lazy"></div>`);
    }
  }
  return { cells: cells.join(""), columns, rows };
}

function renderGbifMap(gbif, name) {
  if (!gbif?.usageKey) return `<p class="profile-empty">Keine Karte ohne eindeutigen GBIF-Taxonschlüssel.</p>`;
  const map = profileMapTiles(gbif, profileMapRegion, profileMapZoom);
  const count = Number.isFinite(gbif.occurrenceCount)
    ? `${gbif.occurrenceCount.toLocaleString("de-DE")} georeferenzierte GBIF-Nachweise`
    : "GBIF-Nachweise";
  const germany = Number.isFinite(gbif.occurrenceCountDE)
    ? ` · ${gbif.occurrenceCountDE.toLocaleString("de-DE")} aus Deutschland`
    : "";
  const regions = Object.entries(PROFILE_MAP_REGIONS).map(([key, value]) =>
    `<button type="button" data-map-region="${key}" class="${key === profileMapRegion ? "active" : ""}">${value.label}</button>`
  ).join("");
  return `<div class="profile-map-toolbar"><div>${regions}</div><div><button type="button" data-map-zoom="out" aria-label="Herauszoomen">−</button><span>Zoom ${profileMapZoom}</span><button type="button" data-map-zoom="in" aria-label="Hineinzoomen">+</button></div></div>` +
    `<div class="profile-map" style="--map-columns:${map.columns};--map-rows:${map.rows}" role="img" aria-label="GBIF-Nachweiskarte für ${escapeHtml(name)}, Ausschnitt ${PROFILE_MAP_REGIONS[profileMapRegion].label}">${map.cells}</div>` +
    `<div class="profile-map-meta"><span>${escapeHtml(count + germany)}</span><span><a href="https://www.gbif.org/occurrence/map?taxon_key=${gbif.usageKey}" target="_blank" rel="noreferrer">Interaktive GBIF-Karte</a> · <a href="https://www.gbif.org/species/${gbif.usageKey}" target="_blank" rel="noreferrer">Taxon</a></span></div>`;
}

function renderProfileDistribution(item, data) {
  return profileSection("Nachweiskarte", renderGbifMap(data.gbif, item.german),
    "Die Karte zeigt veröffentlichte GBIF-Fundnachweise, nicht das vollständige Areal. Datenlücken und Fehlbestimmungen sind möglich.");
}

function sourceCard(title, use, status, url) {
  return `<a class="profile-source-card" href="${escapeHtml(url)}" target="_blank" rel="noreferrer"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(use)}</span><small>${escapeHtml(status)}</small></a>`;
}

function renderProfileSources(item, data) {
  const name = profileNames(item)[0];
  const cards = [];
  const loadedSources = new Set();
  const nameUse = source => item.nameSource?.name === source ? "deutscher Artname, " : "";
  if (data.wiki) {
    loadedSources.add("Wikipedia");
    cards.push(sourceCard("Wikipedia", `${nameUse("Wikipedia")}Kurzbeschreibung`, "CC BY-SA · mit Artikelattribution", data.wiki.url));
  }
  if (data.gbif) {
    loadedSources.add("GBIF");
    cards.push(sourceCard("GBIF", `${nameUse("GBIF")}Taxonomie, Nachweise und Karte`, "offene API · live bzw. zwischengespeichert", `https://www.gbif.org/species/${data.gbif.usageKey}`));
  }
  if (data.interactions?.length) cards.push(sourceCard("GloBI", "typisierte biotische Beziehungen", "offener Aggregator · Datensätze dynamisch", `https://api.globalbioticinteractions.org/interaction.json?sourceTaxon=${encodeURIComponent(name)}`));
  if (data.inaturalist) {
    loadedSources.add("iNaturalist");
    cards.push(sourceCard("iNaturalist", `${nameUse("iNaturalist")}Taxonabgleich und Medien`, "Medienlizenz jeweils am Bild", data.inaturalist.url));
  }
  if (item.nameSource && !loadedSources.has(item.nameSource.name)) {
    cards.push(sourceCard(item.nameSource.name, "deutscher Artname", "im Katalog mit direkter Herkunft gespeichert", item.nameSource.url));
  }
  if (item.group === "plant") {
    const links = plantLinks(item, data);
    cards.push(sourceCard("Tichý et al. 2023", "europäische Zeigerwerte", "CC BY 4.0 · 8.908 Pflanzentaxa offline", PLANT_INDICATOR_META.url));
    cards.push(sourceCard("FloraWeb / BfN", "deutsche Pflanzensteckbriefe", "Fachlink · Profildaten nicht vollständig per API", links.floraweb));
    cards.push(sourceCard("InfoFlora", "Schweizer Flora, Ökologie und Status", "Fachlink · quellenabhängige Nutzungsrechte", links.infoflora));
  } else {
    const links = animalLinks(item, data);
    cards.push(sourceCard("IUCN Red List", "globaler Gefährdungsstatus", "Fachlink · API benötigt geschützten Token", links.iucn));
    if (typeof isBirdSpecies === "function" && isBirdSpecies(item)) cards.push(sourceCard("xeno-canto", "Vogelstimmen-Recherche", "Aufnahmelizenz jeweils am Medium", links.voice));
  }
  return profileSection("Datenquellen & Nachweise", `<div class="profile-source-grid">${cards.join("")}</div>`,
    "Keine Seite wird blind kopiert: strukturierte Fakten, kurze lizenzierte Zusammenfassungen und Fachlinks bleiben getrennt und nachvollziehbar.");
}

profileElements.close.addEventListener("click", () => profileElements.dialog.close());
profileElements.dialog.addEventListener("click", event => {
  if (event.target === profileElements.dialog) profileElements.dialog.close();
});
profileElements.body.addEventListener("click", event => {
  const regionButton = event.target.closest("[data-map-region]");
  const zoomButton = event.target.closest("[data-map-zoom]");
  if (regionButton) {
    profileMapRegion = regionButton.dataset.mapRegion;
    profileMapZoom = PROFILE_MAP_REGIONS[profileMapRegion].zoom;
    renderSpeciesProfile();
  } else if (zoomButton) {
    profileMapZoom = Math.max(1, Math.min(8, profileMapZoom + (zoomButton.dataset.mapZoom === "in" ? 1 : -1)));
    renderSpeciesProfile();
  }
});
profileElements.current.addEventListener("click", () => openSpeciesProfile(state.queue[state.index]));
window.openSpeciesProfile = openSpeciesProfile;
