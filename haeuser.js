// Familienspuren – Häuser: Häuserbuch mit Foto, Besitzern und Bewohnern (ab v506)
// Teil der App-Logik. Reihenfolge der Dateien siehe index.html. Version 517
//
// Die Häuser selbst gibt es schon seit dem Hausblätter-Import (Tabelle „haeuser“, Bewohner über „person_stationen“).
// Paket 24 ergänzt je Haus: adresse, foto_pfad, hausgeschichte (Abschrift, eine Zeile je Eintrag), haus_quelle, verknuepfungen.
// Fotos liegen im geschützten Speicher (Bucket partezettel-fotos, Ordner haeuser/), nie im öffentlichen Repository.
// Schreibweise der Vorlage: „*1833“ hinter einem Besitzer ist das Sterbejahr – gespeichert wie im Original, angezeigt als „† 1833“.

const HAEUSER = (() => {
  const SPALTEN = "id, ort, nummer, name, notiz, adresse, foto_pfad, hausgeschichte, haus_quelle, verknuepfungen";
  const esc = (t) => escapeHtml(t);
  const $ = (id) => document.getElementById(id);
  let liste = [], stationen = [], geladenStand = 0, geladenUm = 0, spaltenFehlen = false;
  let offenId = null, bearbeiten = false, verknuepfen = false, listenScroll = 0, neuesFoto = null;
  let filter = "geschichte", sortierung = "nummer", suchtext = "", ladeLauf = 0;

  const norm = (t) => PersonSuche.normalisiere(t);
  const nr = (h) => { const m = String(h.nummer || "").match(/\d+/); return m ? Number(m[0]) : 99999; };
  const titelVon = (h) => h.name || h.adresse || (h.nummer ? `Haus Nr. ${h.nummer}` : h.ort || "Haus");
  const nrText = (h) => [h.ort, h.nummer ? `Nr. ${h.nummer}` : ""].filter(Boolean).join(" ");
  const hatGeschichte = (h) => !!(h.foto_pfad || h.hausgeschichte);
  const hausNach = (id) => liste.find((h) => h.id === id);
  const personNach = (id) => personenCache.find((p) => p.id === id);
  const jahrAus = (p, art) => { const m = String((art === "tod" ? todWert(p) : gebWert(p)) || "").match(/\d{4}/); return m ? Number(m[0]) : null; };
  const schluessel = (ort, nummer) => `${String(ort || "").trim().toLowerCase()}|${String(nummer || "").trim().toLowerCase()}`;

  // ---------- Abschrift zerlegen ----------
  // „1833 Florinus Amann“, „ca. 1910 Michael Ganahl *1963“, „2016 „“ (= unverändert), Zeile ohne Jahr = Fortsetzung
  function zeilen(text) {
    const erg = [];
    String(text || "").split(/\r?\n/).forEach((roh) => {
      const z = roh.trim(); if (!z) return;
      const m = z.match(/^(ca\.?\s*)?(\d{4})\s*(.*)$/i);
      if (!m) { if (erg.length) erg[erg.length - 1].zusatz.push(z); else erg.push({ jahr: null, ca: false, text: z, tod: null, zusatz: [], roh: z }); return; }
      let t = m[3].trim(), tod = null;
      const s = t.match(/\s*[*†]\s*(\d{4})$/);
      if (s) { tod = Number(s[1]); t = t.slice(0, s.index).trim(); }
      erg.push({ jahr: Number(m[2]), ca: !!m[1], text: t, tod, gleich: /^[„“”"″,'’]*$/.test(t), zusatz: [], roh: z });
    });
    return erg;
  }

  // ---------- Besitzer im Bestand erkennen ----------
  const KURZ = { jos: "josef", joh: "johann", kath: "katharina", michl: "michael", michel: "michael", bartle: "bartholoma", barthloma: "bartholoma", anto: "anton", fr: "franz", ant: "anton", chr: "christian", florinas: "florinus" };
  const ROLLE = new Set(["sohn", "tochter", "gatte", "gattin", "neubau", "verkauft", "verkft", "an", "geschw", "witwe", "bruder", "schwester"]);
  const laut = (t) => norm(t).replace(/ph/g, "f").replace(/th/g, "t").replace(/c(?!h)/g, "k").replace(/([a-z])\1+/g, "$1");
  const woerter = (t) => norm(t).split(/[^a-z]+/).filter(Boolean);
  function passt(eintrag, p) {
    const w = woerter(eintrag.text).filter((x) => !ROLLE.has(x)).map((x) => laut(KURZ[x] || x));
    const namen = [p.nachname, p.Ledigenname, p.ledigenname].filter(Boolean).map(laut);
    const i = w.findIndex((x, k) => k > 0 && namen.includes(x));
    if (i < 1) return false;
    const vor = woerter(p.vorname).map((x) => laut(KURZ[x] || x));
    return w.slice(0, i).every((x) => vor.includes(x));
  }
  // Nur sichere Treffer: genau eine Person, und entweder gleiches Sterbejahr oder im selben Haus erfasst – ohne Widerspruch bei den Jahren
  function sichererTreffer(eintrag, hausId) {
    if (!eintrag.jahr || eintrag.gleich) return null;
    const imHaus = new Set(stationen.filter((s) => s.haus_id === hausId).map((s) => s.personen_id));
    const kandidaten = personenCache.filter((p) => {
      if (!passt(eintrag, p)) return false;
      const g = jahrAus(p, "geburt"), t = jahrAus(p, "tod");
      if (g && g > eintrag.jahr) return false;
      if (t && t < eintrag.jahr) return false;
      if (eintrag.tod && t && t !== eintrag.tod) return false;
      return (eintrag.tod && t === eintrag.tod) || imHaus.has(p.id);
    });
    return kandidaten.length === 1 ? kandidaten[0] : null;
  }
  function personZu(eintrag, h) {
    const fest = h.verknuepfungen?.[eintrag.roh];
    if (fest === "keine") return { p: null, art: "keine" };
    if (fest) { const p = personNach(fest); if (p) return { p, art: "hand" }; }
    const p = sichererTreffer(eintrag, h.id);
    return p ? { p, art: "auto" } : { p: null, art: "" };
  }

  // ---------- Laden ----------
  async function laden(neu = false) {
    if (!neu && liste.length && geladenStand === datenStand && Date.now() - geladenUm < 10 * 60 * 1000) return;
    if (!personenCacheGeladen) { try { await loadPersonen(); } catch {} }
    let [h, s] = await Promise.all([
      alleZeilenLaden(() => sb.from("haeuser").select(SPALTEN).order("id")),
      alleZeilenLaden(() => sb.from("person_stationen").select("id, personen_id, haus_id, art, jahr, datum").order("id"))
    ]);
    spaltenFehlen = false;
    if (h.error && /column|schema cache|42703/i.test(`${h.error.code || ""} ${h.error.message || ""}`)) {
      spaltenFehlen = true;   // Paket 24 noch nicht ausgeführt: Häuser trotzdem zeigen
      h = await alleZeilenLaden(() => sb.from("haeuser").select("id, ort, nummer, name, notiz").order("id"));
    }
    if (h.error) throw new Error(h.error.message);
    liste = h.data || []; stationen = s.error ? [] : (s.data || []);
    geladenStand = datenStand; geladenUm = Date.now();
  }
  async function zeigen(neu = false) {
    const lauf = ++ladeLauf, status = $("haeuser-status");
    if (!liste.length || neu) status.textContent = "Häuser werden geladen …";
    try { await laden(neu); } catch (e) { status.textContent = `Häuser konnten nicht geladen werden: ${e.message || e}`; return; }
    if (lauf !== ladeLauf) return;
    if (filter === "geschichte" && !liste.some(hatGeschichte)) filter = "alle";
    if (offenId && hausNach(offenId)) { if (!bearbeiten) detailZeichnen(); } else { offenId = null; listeZeichnen(); }
  }

  // ---------- Übersicht ----------
  function gefiltert() {
    const teile = norm(suchtext).split(" ").filter(Boolean);
    const namenJeHaus = new Map();
    if (teile.length) {
      const P = new Map(personenCache.map((p) => [p.id, p]));
      for (const s of stationen) { const p = P.get(s.personen_id); if (p) namenJeHaus.set(s.haus_id, `${namenJeHaus.get(s.haus_id) || ""} ${p.vorname || ""} ${p.nachname || ""} ${p.Ledigenname || p.ledigenname || ""}`); }
    }
    const nurZahl = /^\d{1,3}$/.test(suchtext.trim()) ? suchtext.trim() : null;   // „52“ meint die Hausnummer
    const erg = liste.filter((h) => {
      if (filter === "geschichte" && !hatGeschichte(h)) return false;
      if (nurZahl) return String(h.nummer || "").trim() === nurZahl;
      if (!teile.length) return true;
      const t = norm(`${h.ort || ""} nr ${h.nummer || ""} ${h.name || ""} ${h.adresse || ""} ${h.hausgeschichte || ""} ${namenJeHaus.get(h.id) || ""}`);
      return teile.every((x) => t.includes(x));
    });
    const nachNummer = (a, b) => (a.ort === "Innerberg" ? 0 : 1) - (b.ort === "Innerberg" ? 0 : 1) || String(a.ort || "").localeCompare(String(b.ort || ""), "de") || nr(a) - nr(b);
    const erstes = new Map(erg.map((h) => [h.id, zeilen(h.hausgeschichte).find((z) => z.jahr)?.jahr || 9999]));
    return erg.sort(sortierung === "name" ? (a, b) => titelVon(a).localeCompare(titelVon(b), "de") || nachNummer(a, b)
      : sortierung === "alter" ? (a, b) => erstes.get(a.id) - erstes.get(b.id) || nachNummer(a, b) : nachNummer);
  }
  const bewohnerAnzahl = (id) => new Set(stationen.filter((s) => s.haus_id === id).map((s) => s.personen_id)).size;
  function listeZeichnen() {
    $("haeuser-uebersicht").hidden = false; $("haus-detail").hidden = true;
    document.querySelectorAll("[data-haeuser-filter]").forEach((b) => { const an = b.dataset.haeuserFilter === filter; b.classList.toggle("is-aktiv", an); b.setAttribute("aria-pressed", String(an)); });
    const treffer = gefiltert();
    const mit = liste.filter(hatGeschichte).length;
    $("haeuser-status").textContent = spaltenFehlen ? (rolleIstEigentuemer() ? "Fotos und Hausgeschichte sind noch nicht eingerichtet: bitte in Supabase das SQL „Paket 24“ ausführen." : "Fotos und Hausgeschichte folgen in Kürze.")
      : `${treffer.length} von ${filter === "geschichte" ? mit : liste.length} ${liste.length === 1 ? "Haus" : "Häusern"}`;
    const ziel = $("haeuser-liste");
    ziel.innerHTML = treffer.map((h) => {
      const z = zeilen(h.hausgeschichte), j = z.filter((x) => x.jahr).map((x) => x.jahr), n = bewohnerAnzahl(h.id);
      const info = [j.length ? (Math.min(...j) === Math.max(...j) ? String(j[0]) : `${Math.min(...j)}–${Math.max(...j)}`) : "", n ? `${n} ${n === 1 ? "Person" : "Personen"} im Bestand` : ""].filter(Boolean).join(" · ");
      return `<button type="button" class="haus-karte" data-haus="${esc(h.id)}"><span class="haus-bild${h.foto_pfad ? "" : " haus-bild--leer"}"${h.foto_pfad ? ` data-pfad="${esc(h.foto_pfad)}"` : ""}>${h.foto_pfad ? "" : "🏠"}</span>
        <span class="haus-nr">${esc(h.nummer ? `Nr. ${h.nummer}` : "–")}</span>
        <span class="haus-text"><strong>${esc(titelVon(h))}</strong><small>${esc([h.adresse && h.name ? h.adresse : "", h.ort].filter(Boolean).join(", "))}</small>${info ? `<small class="haus-info">${esc(info)}</small>` : ""}</span></button>`;
    }).join("") || `<p class="list-empty">${suchtext.trim() ? "Kein Haus gefunden." : "Noch keine Häuser."}</p>`;
    bilderBeobachten(ziel);
  }
  // Bilder erst laden, wenn sie in Sicht kommen – danach kommen sie aus dem Gerätespeicher (kein erneuter Abruf)
  let beobachter = null;
  async function bildSetzen(el) {
    const pfad = el.dataset.pfad; if (!pfad) return; delete el.dataset.pfad;
    let url = null; try { url = await ladeFotoBild(pfad); } catch {}
    if (!url) { el.classList.add("haus-bild--leer"); el.textContent = "🏠"; return; }
    const img = document.createElement("img"); img.alt = ""; img.src = url; el.replaceChildren(img);
  }
  function bilderBeobachten(wurzel) {
    beobachter?.disconnect();
    const alle = wurzel.querySelectorAll("[data-pfad]");
    if (typeof IntersectionObserver !== "function") { alle.forEach((e) => void bildSetzen(e)); return; }
    beobachter = new IntersectionObserver((ein) => ein.forEach((x) => { if (x.isIntersecting) { beobachter.unobserve(x.target); void bildSetzen(x.target); } }), { rootMargin: "300px" });
    alle.forEach((e) => beobachter.observe(e));
  }

  // ---------- Ein Haus ----------
  function eintragHtml(z, i, alle, h) {
    let innen;
    if (z.gleich) {
      let k = i - 1; while (k >= 0 && alle[k].gleich) k--;
      innen = `<span class="haus-gleich">unverändert${k >= 0 ? `: ${esc(alle[k].text.replace(/^(Sohn|Tochter|Gattin|Gatte|verkft\.|Verkauft an)\s+/i, ""))}` : ""}</span>`;
    } else {
      const { p, art } = personZu(z, h);
      innen = p ? `<button type="button" class="chr-link" data-pid="${esc(p.id)}">${esc(z.text)}</button>` : esc(z.text);
      if (z.tod) innen += ` <span class="haus-tod">† ${z.tod}</span>`;
      if (verknuepfen && z.jahr) innen += `<span class="haus-verkn"><small>${p ? `${art === "auto" ? "automatisch erkannt" : "von Hand"}: ${esc(PersonSuche.label(p))}` : art === "keine" ? "bewusst ohne Person" : "keine Person"}</small>
        <button type="button" class="btn btn--ghost" data-hv-waehlen="${i}">🔗 Person wählen</button>${p ? `<button type="button" class="btn btn--ghost" data-hv-keine="${i}">Lösen</button>` : ""}${art === "keine" || art === "hand" ? `<button type="button" class="btn btn--ghost" data-hv-auto="${i}">Zurücksetzen</button>` : ""}<span class="haus-verkn-suche" id="hv-suche-${i}"></span></span>`;
    }
    return `<li><span class="haus-jahr">${z.jahr ? `${z.ca ? "um " : ""}${z.jahr}` : ""}</span><span class="haus-wer">${innen}${z.zusatz.map((t) => `<small class="haus-zusatz">${esc(t)}</small>`).join("")}</span></li>`;
  }
  function bewohnerHtml(h) {
    const P = new Map(personenCache.map((p) => [p.id, p]));
    const je = new Map();
    for (const s of stationen) {
      if (s.haus_id !== h.id || !P.has(s.personen_id)) continue;
      const e = je.get(s.personen_id) || { p: P.get(s.personen_id), arten: [] };
      const jahr = s.jahr || (s.datum ? Number(String(s.datum).slice(0, 4)) : null);
      e.arten.push(`${STATION_ART[s.art] || s.art}${jahr && s.art !== "geboren" ? ` ${jahr}` : ""}`); je.set(s.personen_id, e);
    }
    const alle = [...je.values()].sort((a, b) => (jahrAus(a.p, "geburt") || 9999) - (jahrAus(b.p, "geburt") || 9999));
    if (!alle.length) return "";
    return `<section class="haus-block"><details${alle.length <= 12 ? " open" : ""}><summary>👥 Im Bestand mit diesem Haus verbunden (${alle.length})</summary>
      <ul class="haus-bewohner">${alle.map((e) => `<li><button type="button" class="chr-link" data-pid="${esc(e.p.id)}">${esc(PersonSuche.label(e.p))}</button> <small>${esc([...new Set(e.arten)].join(", "))}</small></li>`).join("")}</ul></details></section>`;
  }
  function detailZeichnen() {
    const h = hausNach(offenId); if (!h) return;
    $("haeuser-uebersicht").hidden = true;
    const d = $("haus-detail"); d.hidden = false;
    const reihe = gefiltert(), pos = reihe.findIndex((x) => x.id === h.id);
    const vor = pos > 0 ? reihe[pos - 1] : null, nach = pos >= 0 ? reihe[pos + 1] : null;
    const kurz = (x) => x.nummer ? `Nr. ${x.nummer}` : titelVon(x);
    const z = zeilen(h.hausgeschichte), darf = rolleDarfSchreiben() && !spaltenFehlen;
    const fliess = z.length > 0 && !z.some((x) => x.gleich) && z.some((x) => x.text.length > 50);   // z. B. Schulhaus: Text statt Besitzerliste
    d.innerHTML = `
      <div class="haus-leiste"><button type="button" class="btn btn--secondary" data-haus-liste>☰ Alle Häuser</button>
        <span>${vor ? `<button type="button" class="btn btn--ghost" data-haus="${esc(vor.id)}" aria-label="Voriges Haus">‹ ${esc(kurz(vor))}</button>` : ""}${nach ? `<button type="button" class="btn btn--ghost" data-haus="${esc(nach.id)}" aria-label="Nächstes Haus">${esc(kurz(nach))} ›</button>` : ""}</span></div>
      <article class="field-group haus-blatt">
        <header><p class="haus-ueber">${esc(nrText(h))}</p><h2>${esc(titelVon(h))}</h2>${h.adresse && h.name ? `<p class="haus-adresse">📍 ${esc(h.adresse)}</p>` : ""}</header>
        <div class="haus-spalten${h.foto_pfad && z.length ? "" : " haus-spalten--eine"}">
          ${h.foto_pfad ? `<button type="button" class="haus-foto" data-haus-foto aria-label="Foto groß ansehen"><span class="haus-bild" data-pfad="${esc(h.foto_pfad)}"></span></button>` : ""}
          ${z.length ? `<section><h3>${fliess ? "Hausgeschichte" : "Besitzer"}</h3><ol class="haus-zeit">${z.map((x, i) => eintragHtml(x, i, z, h)).join("")}</ol></section>` : ""}
        </div>
        ${h.notiz ? `<p class="haus-notiz">${esc(h.notiz)}</p>` : ""}
        ${!hatGeschichte(h) ? `<p class="capture-status">Zu diesem Haus gibt es noch kein Foto und keine Hausgeschichte.</p>` : ""}
        ${h.haus_quelle ? `<p class="haus-quelle">Quelle: ${esc(h.haus_quelle)}</p>` : ""}
        ${bewohnerHtml(h)}
        ${darf ? `<p class="hilfe-knoepfe" data-nur-online><button type="button" class="btn btn--secondary" data-haus-bearbeiten>✏️ Bearbeiten</button>${z.length ? ` <button type="button" class="btn btn--ghost" data-haus-verknuepfen>${verknuepfen ? "✓ Fertig" : "🔗 Personen verknüpfen"}</button>` : ""}</p>` : ""}
        <p id="haus-meldung" class="form-message" role="status"></p>
      </article>`;
    d.querySelectorAll("[data-pfad]").forEach((e) => void bildSetzen(e));
  }
  function oeffnen(id, { oben = true } = {}) {
    if (!$("haeuser-uebersicht").hidden) listenScroll = window.scrollY;
    offenId = id; bearbeiten = false; verknuepfen = false; neuesFoto = null;
    detailZeichnen(); if (oben) window.scrollTo(0, 0);
  }
  function zurListe() {
    offenId = null; bearbeiten = false; verknuepfen = false; neuesFoto = null;
    listeZeichnen(); window.scrollTo(0, listenScroll);
  }
  // aus Personenansicht (Wohnort) oder Suche
  async function springeZu(id) {
    if (offlineModus) return;
    if (komfortFensterOffen()) komfortFensterZu();
    const pv = $("person-view-overlay"); if (pv && !pv.hidden) $("pv-close")?.click();
    offenId = id; bearbeiten = false; verknuepfen = false;
    const tab = document.querySelector('.tab-btn[data-tab="haeuser"]');
    if (!tab.classList.contains("is-active")) tab.click();
    await zeigen(); if (offenId === id) { detailZeichnen(); window.scrollTo(0, 0); }
  }
  // „← Zurück“ oben: zuerst vom Haus zur Übersicht
  function zurueck() {
    if (!offenId && !bearbeiten) return false;
    if (bearbeiten && !confirm("Bearbeiten beenden, ohne zu speichern?")) return true;
    zurListe(); return true;
  }

  // ---------- Bearbeiten ----------
  const melden = (t, fehler = false) => { const m = $("haus-meldung") || $("haeuser-status"); if (m) { m.textContent = t; m.style.color = fehler ? "var(--danger)" : ""; } };
  async function speichern(id, aenderung) {
    const { data, error } = await sb.from("haeuser").update(aenderung).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("Die Datenbank hat die Änderung nicht angenommen (keine Berechtigung).");
    const h = hausNach(id); if (h) Object.assign(h, aenderung);
    geladenStand = datenStand;
  }
  async function fotoHochladen(blob, nummer) {
    const pfad = `haeuser/${String(nummer || "ohne").replace(/[^0-9A-Za-z]/g, "")}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await sb.storage.from(BUCKET_FOTOS).upload(pfad, blob, { contentType: "image/jpeg", upsert: false });
    if (error) throw new Error(`Foto: ${error.message}`);
    return pfad;
  }
  function formular(h) {
    bearbeiten = true; neuesFoto = null;
    $("haeuser-uebersicht").hidden = true;
    const d = $("haus-detail"); d.hidden = false;
    d.innerHTML = `<form id="haus-form" class="field-group haus-blatt"><h2>${h ? `${esc(nrText(h))} bearbeiten` : "Neues Haus"}</h2>
      ${h ? "" : `<label class="field"><span>Ort *</span><input type="text" name="ort" value="Innerberg" required></label><label class="field"><span>Hausnummer *</span><input type="text" name="nummer" inputmode="numeric" required></label>`}
      <label class="field"><span>Hausname / Flurname</span><input type="text" name="name" value="${esc(h?.name || "")}" placeholder="z. B. Hermat"></label>
      <label class="field"><span>Heutige Adresse</span><input type="text" name="adresse" value="${esc(h?.adresse || "")}" placeholder="z. B. Fallweg 10"></label>
      <label class="field"><span>Besitzer / Hausgeschichte – eine Zeile je Eintrag, mit Jahr am Anfang</span><textarea name="hausgeschichte" rows="12" placeholder="1833 Florinus Amann&#10;1850 Sohn Josef Amann †1863">${esc(h?.hausgeschichte || "")}</textarea></label>
      <p class="capture-status">„*1863“ oder „†1863“ am Zeilenende = gestorben 1863. Eine Zeile ohne Jahr gehört zum Eintrag darüber.</p>
      <label class="field"><span>Quelle</span><input type="text" name="haus_quelle" value="${esc(h?.haus_quelle || "")}"></label>
      <div class="haus-foto-wahl"><label class="btn btn--secondary capture-btn">📷 Foto ${h?.foto_pfad ? "austauschen" : "auswählen"}<input type="file" id="haus-foto-datei" accept="image/*" hidden></label><img id="haus-foto-vorschau" class="preview-img gf-vorschau" alt="Neues Foto" hidden></div>
      <p class="hilfe-knoepfe"><button type="submit" class="btn btn--primary">Speichern</button> <button type="button" class="btn btn--ghost" data-haus-abbrechen>Abbrechen</button></p>
      <p id="haus-meldung" class="form-message" role="status"></p></form>`;
    window.scrollTo(0, 0);
  }
  async function formularSpeichern(form) {
    const knopf = form.querySelector('[type="submit"]'); knopf.disabled = true; melden("Wird gespeichert …");
    let pfad = null;
    try {
      const wert = (n) => String(form.elements[n]?.value || "").trim() || null;
      const a = { name: wert("name"), adresse: wert("adresse"), hausgeschichte: wert("hausgeschichte"), haus_quelle: wert("haus_quelle") };
      let h = offenId ? hausNach(offenId) : null;
      const ort = wert("ort"), nummer = wert("nummer");
      if (!h) {
        const da = liste.find((x) => schluessel(x.ort, x.nummer) === schluessel(ort, nummer));
        if (da) { melden(`${nrText(da)} gibt es schon – bitte dort bearbeiten.`, true); return; }
      }
      if (neuesFoto) { pfad = await fotoHochladen(neuesFoto, h?.nummer || nummer); a.foto_pfad = pfad; }
      const altesFoto = h?.foto_pfad;
      if (h) await speichern(h.id, a);
      else {
        h = { id: crypto.randomUUID(), ort, nummer, ...a };
        const { error } = await sb.from("haeuser").insert(h);
        if (error) throw new Error(error.message);
        liste.push(h); geladenStand = datenStand;
      }
      if (pfad && altesFoto) { try { await sb.storage.from(BUCKET_FOTOS).remove([altesFoto]); await loescheFotoAusBrowserCache(altesFoto); } catch {} }
      pfad = null; oeffnen(h.id); melden("Gespeichert ✓");
    } catch (e) {
      if (pfad) { try { await sb.storage.from(BUCKET_FOTOS).remove([pfad]); } catch {} }
      melden(`Konnte nicht gespeichert werden: ${e.message || e}`, true);
    } finally { knopf.disabled = false; }
  }
  async function verknuepfungSetzen(i, wert) {
    const h = hausNach(offenId), z = zeilen(h.hausgeschichte)[i]; if (!z) return;
    const v = { ...(h.verknuepfungen || {}) };
    if (wert) v[z.roh] = wert; else delete v[z.roh];
    try { await speichern(h.id, { verknuepfungen: v }); detailZeichnen(); melden("Gespeichert ✓"); } catch (e) { melden(`Konnte nicht gespeichert werden: ${e.message || e}`, true); }
  }

  // ---------- Häuser-Paket (nur Eigentümer): JSON mit Texten und zugeschnittenen Fotos ----------
  let paket = null;
  async function paketLesen(datei) {
    const ziel = $("haeuser-paket-vorschau"); ziel.innerHTML = "";
    try {
      await laden(true);
      if (spaltenFehlen) throw new Error("Bitte zuerst in Supabase das SQL „Paket 24“ ausführen.");
      const p = JSON.parse(await datei.text());
      if (p?.format !== "familienspuren-haeuser" || !Array.isArray(p.haeuser)) throw new Error("Das ist kein Häuser-Paket.");
      paket = { quelle: p.quelle || null, zeilen: p.haeuser.filter((x) => x?.ort && x?.nummer).map((x) => ({ x, da: liste.find((h) => schluessel(h.ort, h.nummer) === schluessel(x.ort, x.nummer)) || null })) };
      ziel.innerHTML = `<p class="capture-status">Bitte vergleichen: Passt der Hausname aus der Vorlage zum vorhandenen Haus? Häkchen weg = wird nicht übernommen. Personen werden dabei nie geändert.</p>
        <ul class="haus-paket">${paket.zeilen.map(({ x, da }, i) => {
          const belegt = da && hatGeschichte(da), anders = da?.name && x.name && norm(da.name) !== norm(x.name);
          return `<li><label><input type="checkbox" data-paket="${i}"${belegt ? "" : " checked"}> ${x.foto ? `<img alt="" src="data:image/jpeg;base64,${esc(x.foto)}">` : `<span class="haus-bild--leer">🏠</span>`}<span><strong>${esc(x.ort)} Nr. ${esc(x.nummer)} – ${esc(x.name || "")}</strong><small>${esc(x.adresse || "ohne heutige Adresse")}</small>
            <small>${!da ? "➕ neues Haus" : `im Bestand: ${esc(da.name || "ohne Namen")}, ${bewohnerAnzahl(da.id)} Personen`}${anders ? " · ⚠️ anderer Hausname – der vorhandene bleibt" : ""}${belegt ? " · ⚠️ hat schon Foto/Hausgeschichte – Häkchen setzen = ersetzen" : ""}</small></span></label></li>`;
        }).join("")}</ul><button type="button" class="btn btn--primary btn--full" id="haeuser-paket-uebernehmen">Ausgewählte Häuser übernehmen</button><p id="haeuser-paket-meldung" class="form-message" role="status"></p>`;
    } catch (e) { paket = null; ziel.innerHTML = `<p class="form-message" style="color:var(--danger)">Paket konnte nicht gelesen werden: ${esc(e.message || e)}</p>`; }
  }
  async function paketUebernehmen(knopf) {
    if (!paket) return;
    const wahl = [...document.querySelectorAll("[data-paket]:checked")].map((c) => paket.zeilen[Number(c.dataset.paket)]);
    const m = $("haeuser-paket-meldung");
    if (!wahl.length) { m.textContent = "Kein Haus ausgewählt."; return; }
    knopf.disabled = true; let fertig = 0; const fehler = [];
    for (const { x, da } of wahl) {
      m.textContent = `Haus ${fertig + fehler.length + 1} von ${wahl.length} …`;
      let pfad = null;
      try {
        const a = { adresse: x.adresse || null, hausgeschichte: x.hausgeschichte || null, haus_quelle: x.quelle || paket.quelle };
        if (x.foto) { const roh = atob(x.foto), b = new Uint8Array(roh.length); for (let i = 0; i < roh.length; i++) b[i] = roh.charCodeAt(i); pfad = await fotoHochladen(new Blob([b], { type: "image/jpeg" }), x.nummer); a.foto_pfad = pfad; }
        if (da) {
          if (!da.name && x.name) a.name = x.name;
          const alt = da.foto_pfad; await speichern(da.id, a);
          if (pfad && alt) { try { await sb.storage.from(BUCKET_FOTOS).remove([alt]); await loescheFotoAusBrowserCache(alt); } catch {} }
        } else {
          const { error } = await sb.from("haeuser").insert({ id: crypto.randomUUID(), ort: x.ort, nummer: String(x.nummer), name: x.name || null, ...a });
          if (error) throw new Error(error.message);
        }
        fertig++;
      } catch (e) {
        if (pfad) { try { await sb.storage.from(BUCKET_FOTOS).remove([pfad]); } catch {} }
        fehler.push(`Nr. ${x.nummer}: ${e.message || e}`);
      }
    }
    paket = null; filter = "geschichte";
    $("haeuser-paket-vorschau").innerHTML = `<p class="form-message">${fertig} ${fertig === 1 ? "Haus" : "Häuser"} übernommen ✓${fehler.length ? `<br><span style="color:var(--danger)">Nicht übernommen – ${esc(fehler.join("; "))}</span>` : ""}</p>`;
    await zeigen(true);
  }

  // ---------- Bedienung ----------
  document.querySelector('.tab-btn[data-tab="haeuser"]')?.addEventListener("click", () => void zeigen());
  $("haeuser-suche")?.addEventListener("input", (e) => { suchtext = e.target.value; listeZeichnen(); });
  $("haeuser-sort")?.addEventListener("change", (e) => { sortierung = e.target.value; listeZeichnen(); });
  $("haeuser-paket-datei")?.addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) void paketLesen(f); e.target.value = ""; });
  $("tab-haeuser")?.addEventListener("submit", (e) => { if (e.target.id === "haus-form") { e.preventDefault(); void formularSpeichern(e.target); } });
  $("tab-haeuser")?.addEventListener("change", async (e) => {
    if (e.target.id !== "haus-foto-datei") return;
    const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
    try {
      const zu = await openPhotoEditor(f, { titel: "Hausfoto zuschneiden" }); if (!zu) return;
      neuesFoto = await blobZuJPEGUnter200KB(zu, 300);
      const v = $("haus-foto-vorschau"); if (v && neuesFoto) { v.src = URL.createObjectURL(neuesFoto); v.hidden = false; }
    } catch (err) { melden(`Foto konnte nicht gelesen werden: ${err.message || err}`, true); }
  });
  $("tab-haeuser")?.addEventListener("click", (e) => {
    const t = (s) => e.target.closest(s); let b;
    if ((b = t("[data-haeuser-filter]"))) { filter = b.dataset.haeuserFilter; listeZeichnen(); }
    else if ((b = t("[data-haus]"))) oeffnen(b.dataset.haus);
    else if (t("[data-haus-liste]")) zurListe();
    else if (t("[data-haus-foto]")) { const h = hausNach(offenId), url = fotoBildMemoryCache.get(h.foto_pfad); if (url) openGruppenfotoViewer(url, [], { titel: `${nrText(h)} – ${titelVon(h)}` }); }
    else if (t("[data-haus-bearbeiten]")) formular(hausNach(offenId));
    else if (t("[data-haus-abbrechen]")) { if (offenId) oeffnen(offenId); else zurListe(); }
    else if (t("[data-haus-verknuepfen]")) { verknuepfen = !verknuepfen; detailZeichnen(); }
    else if ((b = t("[data-hv-waehlen]"))) { const i = Number(b.dataset.hvWaehlen); void personSucheAufbauen($(`hv-suche-${i}`), (p) => void verknuepfungSetzen(i, p.id)).then((f) => f?.focus()); }
    else if ((b = t("[data-hv-keine]"))) void verknuepfungSetzen(Number(b.dataset.hvKeine), "keine");
    else if ((b = t("[data-hv-auto]"))) void verknuepfungSetzen(Number(b.dataset.hvAuto), null);
    else if (t("#haus-neu")) { listenScroll = window.scrollY; offenId = null; formular(null); }
    else if ((b = t("#haeuser-paket-uebernehmen"))) void paketUebernehmen(b);
  });
  document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-haus-oeffnen]"); if (b) void springeZu(b.dataset.hausOeffnen); });
  return { zeigen, springeZu, zurueck, zeilen };
})();
