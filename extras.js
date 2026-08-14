// browse + stats view logic — loaded after app.js via defer

const BROWSE_PAGE = 36;
const BROWSE_IMAGE_CONCURRENCY = 4;
let browseOffset = 0;
let browseFilter = "all";
let browseSearch = "";
let browseTaxonomy = "all";
let browseFamiliarity = "5";
let browseSort = "name";
let browseLayout = "grid";
let browseResults = [];
let browseObserver = null;
let browsePagingObserver = null;
let browseGeneration = 0;
let browseImageActive = 0;
let browseImageQueue = [];
let browseSearchTimer;
const browsePhotoCache = new Map();
const browseCollator = new Intl.Collator("de", { sensitivity: "base", numeric: true });
let statsSort = { key: "name", direction: 1 };

function compactBrowseSearch(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function normalizeBrowseSearch(value) {
  const raw = String(value || "").toLowerCase();
  const plain = compactBrowseSearch(raw.replace(/ß/g, "ss"));
  const german = compactBrowseSearch(raw.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss"));
  return plain === german ? plain : `${plain} ${german}`;
}

function browseSearchText(item) {
  const taxonomy = TAXONOMY_BY_ID[item.id];
  const genus = item.kind === "species" ? item.latin.split(/\s+/)[0] : "";
  const type = item.kind === "taxon"
    ? `Tiergruppe ${item.rank || ""}`
    : `${item.group === "plant" ? "Pflanze Pflanzenart" : "Tier Tierart"} Art Gattung ${genus}`;
  const classification = taxonomy
    ? `${taxonomy.latin} ${taxonomy.german} ${taxonomy.group === "plant" ? "Familie Pflanzenfamilie" : "Ordnung Tierordnung"}`
    : "";
  return normalizeBrowseSearch([
    item.german, item.latin, ...(item.germanAliases || []), ...(item.latinAliases || []),
    type, classification
  ].join(" "));
}

// precompute once, search runs on every keystroke
const BROWSE_SEARCH_INDEX = new Map(SPECIES.map(item => [item.id, browseSearchText(item)]));

function matchesBrowseSearch(item, terms) {
  const text = BROWSE_SEARCH_INDEX.get(item.id);
  return terms.every(term => text.includes(term));
}

function browseFiltered() {
  const terms = [...new Set(normalizeBrowseSearch(browseSearch).split(" ").filter(Boolean))];
  const items = SPECIES.filter(item => {
    if (!matchesFamiliarity(item, browseFamiliarity)) return false;
    if (browseFilter === "plant" && (item.group !== "plant" || item.kind !== "species")) return false;
    if (browseFilter === "bird" && !isBirdSpecies(item)) return false;
    if (browseFilter === "insect" && !isInsectSpecies(item)) return false;
    if (browseFilter === "animal" && (item.group !== "animal" || item.kind !== "species" || isBirdSpecies(item) || isInsectSpecies(item))) return false;
    if (browseFilter === "taxon" && item.kind !== "taxon") return false;
    if (browseFilter === "marked" && !getStat(item).marked) return false;
    if (browseTaxonomy !== "all" && TAXONOMY_BY_ID[item.id]?.key !== browseTaxonomy) return false;
    if (terms.length && !matchesBrowseSearch(item, terms)) return false;
    return true;
  });
  return items.sort((a, b) => {
    if (browseSort === "latin") return browseCollator.compare(a.latin, b.latin);
    if (browseSort === "level") {
      const aStat = getStat(a);
      const bStat = getStat(b);
      return Number(bStat.mistake) - Number(aStat.mistake) || aStat.level - bStat.level ||
        aStat.seen - bStat.seen || browseCollator.compare(a.german, b.german);
    }
    return browseCollator.compare(a.german, b.german);
  });
}

function browseTypeCounts() {
  const available = SPECIES.filter(item => matchesFamiliarity(item, browseFamiliarity));
  return {
    all: available.length,
    plant: available.filter(item => item.group === "plant" && item.kind === "species").length,
    bird: available.filter(isBirdSpecies).length,
    insect: available.filter(isInsectSpecies).length,
    animal: available.filter(item => item.group === "animal" && item.kind === "species" && !isBirdSpecies(item) && !isInsectSpecies(item)).length,
    taxon: available.filter(item => item.kind === "taxon").length,
    marked: available.filter(item => getStat(item).marked).length
  };
}

function updateBrowseSummary() {
  const shown = Math.min(browseOffset, browseResults.length);
  elements.browseCount.textContent = browseResults.length
    ? `${shown} von ${browseResults.length} Einträgen angezeigt`
    : "0 Einträge";
  elements.browseReset.hidden = !browseSearch && browseFilter === "all" && browseTaxonomy === "all" && browseFamiliarity === "5";
  elements.browseSearchClear.hidden = !elements.browseSearch.value;
  const counts = browseTypeCounts();
  for (const [filter, count] of Object.entries(counts)) {
    const target = document.querySelector(`[data-filter-count="${filter}"]`);
    if (target) target.textContent = count;
  }
}

function renderBrowsePage() {
  if (!browseResults.length && browseOffset === 0) {
    const empty = document.createElement("p");
    empty.className = "browse-empty";
    empty.textContent = browseSearch ? `Keine Treffer für „${browseSearch}“` : "Keine Arten in dieser Auswahl";
    elements.browseGrid.appendChild(empty);
    elements.browseMore.hidden = true;
    updateBrowseSummary();
    return;
  }
  const slice = browseResults.slice(browseOffset, browseOffset + BROWSE_PAGE);
  const frag = document.createDocumentFragment();

  for (const item of slice) {
    const stat = getStat(item);
    const card = document.createElement("div");
    card.className = "browse-card";
    card.dataset.id = item.id;
    card.dataset.generation = browseGeneration;

    const imgWrap = document.createElement("div");
    imgWrap.className = "browse-card-img";
    const placeholder = document.createElement("span");
    placeholder.className = "browse-placeholder";
    placeholder.textContent = "Foto laden …";
    imgWrap.appendChild(placeholder);
    card.appendChild(imgWrap);

    const body = document.createElement("div");
    body.className = "browse-card-body";
    body.innerHTML = `<strong>${escapeHtml(item.german)}</strong>${item.scientificOnly ? "<em>kein belastbar belegter deutscher Artname</em>" : `<em>${escapeHtml(item.latin)}</em>`}`;

    const taxonomy = TAXONOMY_BY_ID[item.id];
    if (taxonomy) {
      const classification = document.createElement("span");
      classification.className = "browse-card-taxonomy";
      classification.textContent = `${taxonomy.german} · ${taxonomy.latin}`;
      body.appendChild(classification);
    }

    const feat = FEATURES[item.id] || item.description;
    if (feat) {
      const p = document.createElement("p");
      p.textContent = feat;
      body.appendChild(p);
    }

    if (item.descriptionSource) {
      const source = document.createElement("a");
      source.className = "browse-card-source";
      source.href = item.descriptionSource;
      source.target = "_blank";
      source.rel = "noreferrer";
      const sourceType = item.metadataStatus === "basis" ? "Basisdaten" : "Kurzportrait";
      source.textContent = `${sourceType} · ${item.descriptionSourceName} · ${item.descriptionLicense}`;
      body.appendChild(source);
    }

    const level = document.createElement("span");
    level.className = `browse-card-level l${stat.level}`;
    level.textContent = stat.seen === 0 ? "neu" : `Lv ${stat.level}`;
    body.appendChild(level);

    const profile = document.createElement("button");
    profile.type = "button";
    profile.className = "browse-profile-button";
    profile.textContent = item.kind === "species" ? "Artportrait" : "Gruppenportrait";
    profile.addEventListener("click", () => openSpeciesProfile(item));
    body.appendChild(profile);

    const mark = document.createElement("label");
    mark.className = "browse-card-mark";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = stat.marked;
    cb.addEventListener("change", () => {
      stat.marked = cb.checked;
      state.stats[item.id] = stat;
      saveStats();
      updateHeader();
      updateBrowseSummary();
      if (browseFilter === "marked" && !cb.checked) resetBrowse();
    });
    mark.appendChild(cb);
    mark.appendChild(document.createTextNode("merken"));
    body.appendChild(mark);

    card.appendChild(body);
    frag.appendChild(card);
  }

  elements.browseGrid.appendChild(frag);
  browseOffset += slice.length;
  elements.browseMore.hidden = browseOffset >= browseResults.length;
  updateBrowseSummary();

  // lazy-load images for newly added cards
  lazyLoadBrowseImages();
}

function lazyLoadBrowseImages() {
  if (!("IntersectionObserver" in window)) {
    elements.browseGrid.querySelectorAll(".browse-card:not([data-img-loaded])").forEach(queueBrowseCardImage);
    return;
  }
  if (!browseObserver) {
    browseObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        browseObserver.unobserve(entry.target);
        queueBrowseCardImage(entry.target);
      }
    }, { rootMargin: "180px" });
  }
  elements.browseGrid.querySelectorAll(".browse-card:not([data-img-loaded])").forEach(card => browseObserver.observe(card));
}

function queueBrowseCardImage(card) {
  if (card.dataset.imgQueued) return;
  card.dataset.imgQueued = "1";
  browseImageQueue.push(card);
  pumpBrowseImages();
}

function pumpBrowseImages() {
  while (browseImageActive < BROWSE_IMAGE_CONCURRENCY && browseImageQueue.length) {
    const card = browseImageQueue.shift();
    const generation = Number(card.dataset.generation);
    if (!card.isConnected || generation !== browseGeneration) continue;
    browseImageActive++;
    loadBrowseCardImage(card).finally(() => {
      if (generation !== browseGeneration) return;
      browseImageActive--;
      pumpBrowseImages();
    });
  }
}

async function loadBrowseCardImage(card) {
  const item = SPECIES_BY_ID.get(card.dataset.id);
  if (!item || !card.isConnected) return;
  card.dataset.imgLoaded = "1";
  const generation = Number(card.dataset.generation);
  const imgWrap = card.querySelector(".browse-card-img");

  try {
    let photo = browsePhotoCache.get(item.id);
    if (!photo) {
      const taxon = await resolveTaxon(item);
      photo = taxon.default_photo && {
        url: browsePhotoUrl(taxon.default_photo.medium_url || taxon.default_photo.url),
        credit: taxon.default_photo.attribution || "iNaturalist-Mitwirkende",
        link: `https://www.inaturalist.org/taxa/${taxon.id}`
      };
      if (!photo) photo = await fetchCommons(item);
      browsePhotoCache.set(item.id, photo);
    }
    if (!card.isConnected || generation !== browseGeneration) return;
    card._photo = photo;
    showBrowseImg(imgWrap, photo.url, item.german, () => recoverBrowseCardImage(card, item, generation));
    addBrowsePhotoActions(card, item);
  } catch {
    if (card.isConnected && generation === browseGeneration) {
      setBrowsePlaceholder(imgWrap, "Ersatzfoto wird geladen …");
      recoverBrowseCardImage(card, item, generation);
    }
  }
}

async function recoverBrowseCardImage(card, item, generation) {
  if (card.dataset.imgRecovering || !card.isConnected || generation !== browseGeneration) return;
  card.dataset.imgRecovering = "1";
  const imgWrap = card.querySelector(".browse-card-img");
  setBrowsePlaceholder(imgWrap, "Ersatzfoto wird geladen …");
  try {
    const photo = await fetchPhoto(item, "low");
    if (!card.isConnected || generation !== browseGeneration) return;
    card._photo = photo;
    browsePhotoCache.set(item.id, photo);
    showBrowseImg(imgWrap, photo.url, item.german);
    addBrowsePhotoActions(card, item);
  } catch {
    if (card.isConnected && generation === browseGeneration) setBrowsePlaceholder(imgWrap, "Kein Foto verfügbar");
  } finally {
    delete card.dataset.imgRecovering;
  }
}

function setBrowsePlaceholder(imgWrap, text) {
  let placeholder = imgWrap.querySelector(".browse-placeholder");
  if (!placeholder) {
    placeholder = document.createElement("span");
    placeholder.className = "browse-placeholder";
    imgWrap.prepend(placeholder);
  }
  placeholder.textContent = text;
}

function showBrowseImg(imgWrap, url, name, onError = null) {
  const old = imgWrap.querySelector("img");
  if (old) old.remove();
  const img = document.createElement("img");
  img.loading = "eager";
  img.decoding = "async";
  img.fetchPriority = "high";
  img.alt = name;
  img.onload = () => {
    imgWrap.querySelector(".browse-placeholder")?.remove();
    img.classList.add("loaded");
  };
  img.onerror = () => {
    img.remove();
    setBrowsePlaceholder(imgWrap, onError ? "Ersatzfoto wird geladen …" : "Kein Foto verfügbar");
    if (onError) onError();
  };
  imgWrap.appendChild(img);
  img.src = url;
}

function setBrowseActionLabel(button, label) {
  button.setAttribute("aria-label", label);
  button.title = label;
}

function addBrowsePhotoActions(card, item) {
  if (card.querySelector(".browse-image-tools")) return;
  const tools = document.createElement("div");
  tools.className = "browse-image-tools";
  tools.setAttribute("aria-label", "Bildsteuerung");

  const change = document.createElement("button");
  change.type = "button";
  change.className = "browse-image-tool";
  change.innerHTML = '<span aria-hidden="true">↻</span>';
  setBrowseActionLabel(change, card._photo?.variants?.length > 1 ? "Nächste Ansicht" : "Anderes Foto");
  change.addEventListener("click", async event => {
    event.stopPropagation();
    if (change.disabled) return;
    change.disabled = true;
    const imgWrap = card.querySelector(".browse-card-img");
    const photo = card._photo;
    if (photo?.variants && photo.variantIndex < photo.variants.length - 1) {
      photo.variantIndex++;
      const next = photo.variants[photo.variantIndex];
      showBrowseImg(imgWrap, next.url, item.german, () => recoverBrowseCardImage(card, item, Number(card.dataset.generation)));
      setBrowseActionLabel(change, photo.variantIndex < photo.variants.length - 1 ? "Nächste Ansicht" : "Anderes Foto");
      change.disabled = false;
      return;
    }
    try {
      const fresh = await fetchPhoto(item, "high");
      if (!card.isConnected) return;
      card._photo = fresh;
      browsePhotoCache.set(item.id, fresh);
      showBrowseImg(imgWrap, fresh.url, item.german, () => recoverBrowseCardImage(card, item, Number(card.dataset.generation)));
      setBrowseActionLabel(change, fresh.variants?.length > 1 ? "Nächste Ansicht" : "Anderes Foto");
    } catch {
      if (card.isConnected) setBrowseActionLabel(change, "Noch einmal versuchen");
    } finally {
      if (card.isConnected) change.disabled = false;
    }
  });

  const expand = document.createElement("button");
  expand.type = "button";
  expand.className = "browse-image-tool";
  expand.innerHTML = '<span aria-hidden="true">⛶</span>';
  setBrowseActionLabel(expand, "Bild vergrößern");
  const open = () => {
    const photo = card._photo;
    const current = photo?.variants?.[photo.variantIndex] || photo;
    openImageViewer({ url: current?.url, alt: item.german, credit: current?.credit, link: photo?.link });
  };
  expand.addEventListener("click", event => { event.stopPropagation(); open(); });
  card.querySelector(".browse-card-img").addEventListener("click", event => {
    if (!event.target.closest("button")) open();
  });
  tools.append(change, expand);
  card.querySelector(".browse-card-img").appendChild(tools);
}

function resetBrowse() {
  browseGeneration++;
  // stale requests can finish, dont block fresh results
  browseImageActive = 0;
  browseImageQueue = [];
  browseOffset = 0;
  browseObserver?.disconnect();
  browseObserver = null;
  elements.browseGrid.replaceChildren();
  browseResults = browseFiltered();
  renderBrowsePage();
}

function setBrowseLayout(layout) {
  browseLayout = layout;
  const isList = layout === "list";
  elements.browseGrid.classList.toggle("list", isList);
  elements.browseLayout.setAttribute("aria-pressed", String(isList));
  elements.browseLayout.textContent = isList ? "Rasteransicht" : "Listenansicht";
  try { localStorage.setItem("naturquiz-browse-layout", layout); }
  catch { /* optional preference */ }
}

function fillBrowseTaxonomy() {
  for (const [group, label] of [["plant", "Pflanzenfamilien"], ["animal", "Tierordnungen"]]) {
    const section = document.createElement("optgroup");
    section.label = label;
    for (const taxon of TAXON_FILTERS[group]) {
      const option = document.createElement("option");
      option.value = taxon.key;
      option.textContent = `${taxon.german} (${taxon.latin})`;
      section.appendChild(option);
    }
    elements.browseTaxonomy.appendChild(section);
  }
}

function clearBrowseFilters() {
  browseSearch = "";
  browseFilter = "all";
  browseTaxonomy = "all";
  browseFamiliarity = "5";
  elements.browseSearch.value = "";
  elements.browseTaxonomy.value = "all";
  elements.browseFamiliarity.value = "5";
  try { localStorage.setItem("naturquiz-browse-familiarity", "5"); }
  catch { /* optional preference */ }
  for (const button of document.querySelectorAll(".browse-filter")) {
    button.classList.toggle("active", button.dataset.filter === "all");
  }
  resetBrowse();
  elements.browseSearch.focus();
}

function initBrowse() {
  fillBrowseTaxonomy();
  try {
    browseLayout = localStorage.getItem("naturquiz-browse-layout") === "list" ? "list" : "grid";
    const savedFamiliarity = localStorage.getItem("naturquiz-browse-familiarity");
    browseFamiliarity = /^[1-5]$/.test(savedFamiliarity) ? savedFamiliarity : "5";
  } catch {
    browseLayout = "grid";
    browseFamiliarity = "5";
  }
  setBrowseLayout(browseLayout);
  elements.browseFamiliarity.value = browseFamiliarity;
  elements.browseBack.addEventListener("click", () => showView("setup"));
  elements.browseSearch.addEventListener("input", () => {
    elements.browseSearchClear.hidden = !elements.browseSearch.value;
    window.clearTimeout(browseSearchTimer);
    browseSearchTimer = window.setTimeout(() => {
      browseSearch = elements.browseSearch.value.trim();
      resetBrowse();
    }, 180);
  });
  elements.browseSearchClear.addEventListener("click", () => {
    elements.browseSearch.value = "";
    browseSearch = "";
    resetBrowse();
    elements.browseSearch.focus();
  });
  elements.browseTaxonomy.addEventListener("change", () => {
    browseTaxonomy = elements.browseTaxonomy.value;
    resetBrowse();
  });
  elements.browseFamiliarity.addEventListener("change", () => {
    browseFamiliarity = elements.browseFamiliarity.value;
    try { localStorage.setItem("naturquiz-browse-familiarity", browseFamiliarity); }
    catch { /* optional preference */ }
    resetBrowse();
  });
  elements.browseSort.addEventListener("change", () => {
    browseSort = elements.browseSort.value;
    resetBrowse();
  });
  elements.browseLayout.addEventListener("click", () => setBrowseLayout(browseLayout === "grid" ? "list" : "grid"));
  elements.browseReset.addEventListener("click", clearBrowseFilters);
  elements.browseMore.addEventListener("click", renderBrowsePage);
  if ("IntersectionObserver" in window) {
    browsePagingObserver = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && !elements.browseMore.hidden) renderBrowsePage();
    }, { rootMargin: "320px" });
    browsePagingObserver.observe(elements.browseMore);
  }
  for (const btn of elements.browseGrid.parentElement.querySelectorAll(".browse-filter")) {
    btn.addEventListener("click", () => {
      for (const b of btn.parentElement.children) b.classList.remove("active");
      btn.classList.add("active");
      browseFilter = btn.dataset.filter;
      const selectedTaxonomy = Object.values(TAXON_FILTERS).flat().find(taxon => taxon.key === browseTaxonomy);
      if (selectedTaxonomy && ((browseFilter === "plant" && selectedTaxonomy.group !== "plant") ||
          (["animal", "bird", "insect"].includes(browseFilter) && selectedTaxonomy.group !== "animal") || browseFilter === "taxon")) {
        browseTaxonomy = "all";
        elements.browseTaxonomy.value = "all";
      }
      resetBrowse();
    });
  }
  // reset browse when opening via setup button
  elements.browseButton.addEventListener("click", () => {
    showView("browse");
    resetBrowse();
    window.requestAnimationFrame(() => elements.browseSearch.focus({ preventScroll: true }));
  });
  document.addEventListener("keydown", event => {
    if (event.key === "/" && !elements.browse.hidden && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) {
      event.preventDefault();
      elements.browseSearch.focus();
    }
  });
}

// ─── Stats view ───

function renderStats() {
  const values = SPECIES.map(getStat);
  const seen = values.filter(s => s.seen > 0).length;
  const mastered = values.filter(s => s.level >= 3).length;
  const due = values.filter(s => s.mistake).length;
  const totalCorrect = values.reduce((sum, s) => sum + s.correct, 0);
  const totalAnswers = values.reduce((sum, s) => sum + s.seen, 0);
  const accuracy = totalAnswers ? Math.round(totalCorrect / totalAnswers * 100) : 0;

  elements.statTotal.textContent = seen;
  elements.statMastered.textContent = mastered;
  elements.statDue.textContent = due;
  elements.statAccuracy.textContent = `${accuracy} %`;

  if (state.streak.count > 1) {
    elements.statStreak.hidden = false;
    elements.statStreak.innerHTML = `<strong>${state.streak.count} Tage</strong> in Folge gelernt — weiter so!`;
  } else {
    elements.statStreak.hidden = true;
  }

  // weakest species: seen > 0, sorted by level asc then wrong desc
  const weakest = SPECIES
    .map(item => ({ item, stat: getStat(item) }))
    .filter(({ stat }) => stat.seen > 0)
    .sort((a, b) => a.stat.level - b.stat.level || b.stat.wrong - a.stat.wrong)
    .slice(0, 10);

  elements.weakestList.replaceChildren(...weakest.map(({ item, stat }) => {
    const li = document.createElement("li");
    li.innerHTML = `<div><strong>${escapeHtml(item.german)}</strong><em>${escapeHtml(item.latin)}</em></div><span class="weak-level">Lv ${stat.level} · ${stat.wrong}f</span>`;
    return li;
  }));

  const rows = SPECIES.map(item => ({ item, stat: getStat(item) }));
  const value = row => statsSort.key === "name" ? row.item.german :
    statsSort.key === "level" ? (row.stat.seen ? row.stat.level : -1) : row.stat[statsSort.key];
  rows.sort((a, b) => {
    const av = value(a);
    const bv = value(b);
    const result = typeof av === "string" ? av.localeCompare(bv, "de") : av - bv;
    return result * statsSort.direction || a.item.german.localeCompare(b.item.german, "de");
  });
  updateStatsSortHeaders();

  elements.statsTbody.replaceChildren(...rows.map(({ item, stat }) => {
    const tr = document.createElement("tr");
    if (stat.marked) tr.classList.add("marked");
    tr.innerHTML = `<td><strong>${escapeHtml(item.german)}</strong><em>${escapeHtml(item.latin)}</em></td><td>${stat.seen === 0 ? "—" : stat.level}</td><td>${stat.seen}</td><td>${stat.correct}</td><td>${stat.wrong}</td>`;
    return tr;
  }));
}

function updateStatsSortHeaders() {
  elements.statsView.querySelectorAll("th button[data-sort]").forEach(button => {
    const active = button.dataset.sort === statsSort.key;
    button.querySelector("span").textContent = active ? (statsSort.direction === 1 ? "↑" : "↓") : "";
    const th = button.closest("th");
    if (active) th.setAttribute("aria-sort", statsSort.direction === 1 ? "ascending" : "descending");
    else th.removeAttribute("aria-sort");
  });
}

function initStats() {
  elements.statsBack.addEventListener("click", () => showView("setup"));
  elements.statsButton.addEventListener("click", () => {
    showView("stats");
    renderStats();
  });
  elements.statsView.querySelectorAll("th button[data-sort]").forEach(button => button.addEventListener("click", () => {
    const key = button.dataset.sort;
    statsSort = { key, direction: statsSort.key === key ? -statsSort.direction : key === "name" ? 1 : -1 };
    renderStats();
  }));
}

// init on load
initBrowse();
initStats();
