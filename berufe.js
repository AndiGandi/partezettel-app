// Familienspuren – berufe.js – Version 520
// v515: Bereich „Beruf“ – Beruf und Arbeitgeber je Person (Tabelle person_berufe, SQL Paket 28).
// Mehrere Einträge je Person; Jahre dürfen leer sein. Anzeige: „Schlosser · Vorarlberger Illwerke 1981–2018“.
// Ein kleiner Zwischenspeicher aller Einträge dient Anzeige, Filter, Suche und den Arbeitgeber-Vorschlägen.

const BERUFE_LOCAL_KEY = "familienspuren-berufe-v1";
let berufeCache = null;          // Map personen_id → [Einträge]
let berufeLadePromise = null;
let berufeTabelleFehlt = false;
let berufeMitTaetigkeit = true;   // v516: false, solange Paket 29 (Spalte taetigkeit) fehlt
function berufeSpalten() { return `id, personen_id, beruf, arbeitgeber, von_jahr, bis_jahr, quelle, ${berufeMitTaetigkeit ? "taetigkeit, " : ""}sortierung`; }
function berufeSpalteFehlt(err) { return /taetigkeit/i.test(err?.message || "") && /column|spalte|schema/i.test(err?.message || ""); }

function berufeSortieren(liste) {
  return liste.sort((a, b) => (a.sortierung ?? 0) - (b.sortierung ?? 0) || (a.von_jahr ?? 9999) - (b.von_jahr ?? 9999) || String(a.id).localeCompare(String(b.id)));
}
function berufeAusZeilen(zeilen) {
  const m = new Map();
  for (const z of zeilen || []) {
    if (!m.has(z.personen_id)) m.set(z.personen_id, []);
    m.get(z.personen_id).push(z);
  }
  for (const l of m.values()) berufeSortieren(l);
  return m;
}
async function berufeAlleLaden(neu = false) {
  if (berufeCache && !neu) return berufeCache;
  if (berufeLadePromise && !neu) return berufeLadePromise;
  berufeLadePromise = (async () => {
    try {
      if (typeof offlineModus !== "undefined" && offlineModus) throw new Error("offline");
      let { data: zeilen, error } = await alleZeilenLaden(() => sb.from("person_berufe").select(berufeSpalten()).order("id"));
      if (error && berufeMitTaetigkeit && berufeSpalteFehlt(error)) {
        berufeMitTaetigkeit = false;
        ({ data: zeilen, error } = await alleZeilenLaden(() => sb.from("person_berufe").select(berufeSpalten()).order("id")));
      }
      if (error) throw error;
      berufeTabelleFehlt = false;
      berufeCache = berufeAusZeilen(zeilen);
      try { localStorage.setItem(BERUFE_LOCAL_KEY, JSON.stringify(zeilen)); } catch {}
    } catch (err) {
      if (typeof tabelleFehlt === "function" && tabelleFehlt(err)) berufeTabelleFehlt = true;
      let gespeichert = [];
      try { gespeichert = JSON.parse(localStorage.getItem(BERUFE_LOCAL_KEY) || "[]"); } catch {}
      berufeCache = berufeAusZeilen(berufeTabelleFehlt ? [] : gespeichert);
    } finally { berufeLadePromise = null; }
    berufeArbeitgeberVorschlaege();
    berufeFilterOptionen();
    return berufeCache;
  })();
  return berufeLadePromise;
}
function berufeCacheUngueltig() { berufeCache = null; }
function berufeVon(personId) { return (berufeCache && berufeCache.get(personId)) || []; }

// „Schlosser · Vorarlberger Illwerke 1981–2018“, „… ab 1992“, „… bis 2018“
function berufZeitText(b) {
  const v = b.von_jahr, z = b.bis_jahr;
  if (v && z) return v === z ? String(v) : `${v}–${z}`;
  if (v) return `ab ${v}`;
  if (z) return `bis ${z}`;
  return "";
}
function berufText(b) {
  const kopf = [b.beruf, b.arbeitgeber].map((x) => String(x || "").trim()).filter(Boolean).join(" · ");
  const zeit = berufZeitText(b);
  return zeit ? `${kopf} ${zeit}` : kopf;
}
function berufeTextFuer(personId) { return berufeVon(personId).map((b) => [berufText(b), b.taetigkeit].filter(Boolean).join(" – ")).join(" · "); }

// ---------- Personenansicht ----------
let berufeAnzeigeLauf = 0;
async function berufeAnzeigen(personId) {
  const section = document.getElementById("pv-berufe-section"), liste = document.getElementById("pv-berufe-list");
  if (!section || !liste) return;
  const lauf = ++berufeAnzeigeLauf;
  if (!berufeCache) { section.hidden = true; await berufeAlleLaden(); }
  if (lauf !== berufeAnzeigeLauf) return;
  const eintraege = berufeVon(personId);
  // v516: Tätigkeit erst beim Antippen
  liste.innerHTML = eintraege.map((b) => {
    const kopf = escapeHtml(berufText(b));
    if (!b.taetigkeit && !b.quelle) return `<li>${kopf}</li>`;
    return `<li><details class="beruf-details"><summary>${kopf}${b.taetigkeit ? ' <span class="beruf-mehr">Tätigkeit ›</span>' : ' <span class="beruf-mehr">Quelle ›</span>'}</summary>
      ${b.taetigkeit ? `<p class="beruf-taetigkeit">${escapeHtml(b.taetigkeit)}</p>` : ""}${b.quelle ? `<p class="beruf-quelle-text">Quelle: ${escapeHtml(b.quelle)}</p>` : ""}</details></li>`;
  }).join("");
  section.hidden = !eintraege.length;
}

// ---------- Eingabe (Ersteingabe „erst“, Bearbeiten „d“) ----------
const berufeGeladen = new Map();   // Präfix → Einträge beim Öffnen (zum Vergleichen beim Speichern)

function berufJahrOptionen(wert, leer) {
  const heute = new Date().getFullYear();
  let html = `<option value="">${leer}</option>`;
  for (let j = heute; j >= 1700; j--) html += `<option value="${j}"${Number(wert) === j ? " selected" : ""}>${j}</option>`;
  return html;
}
function berufZeileHtml(b = {}) {
  return `<div class="beruf-zeile"${b.id ? ` data-id="${escapeHtml(b.id)}"` : ""}>
    <div class="beruf-felder">
      <input type="text" class="beruf-beruf" maxlength="200" placeholder="Beruf, z. B. Schlosser" aria-label="Beruf" value="${escapeHtml(b.beruf || "")}">
      <input type="text" class="beruf-arbeitgeber" maxlength="200" list="berufe-arbeitgeber-vorschlaege" placeholder="Arbeitgeber" aria-label="Arbeitgeber" autocomplete="off" value="${escapeHtml(b.arbeitgeber || "")}">
      <div class="beruf-jahre">
        <select class="beruf-von" aria-label="Von Jahr">${berufJahrOptionen(b.von_jahr, "von …")}</select>
        <select class="beruf-bis" aria-label="Bis Jahr">${berufJahrOptionen(b.bis_jahr, "bis …")}</select>
      </div>
      <details class="beruf-quelle-box"${b.quelle || b.taetigkeit ? " open" : ""}><summary>Tätigkeit und Quelle</summary>
        <textarea class="beruf-taetigkeit" rows="3" maxlength="2000" placeholder="Tätigkeit (optional), z. B. Wartung der Maschinen im Rodundwerk" aria-label="Tätigkeit">${escapeHtml(b.taetigkeit || "")}</textarea>
        <input type="text" class="beruf-quelle" maxlength="500" placeholder="Quelle, z. B. Illwerke-Personalnachrichten" aria-label="Quelle" value="${escapeHtml(b.quelle || "")}">
      </details>
    </div>
    <button type="button" class="btn btn--ghost beruf-weg" aria-label="Beruf entfernen" title="Entfernen">✕</button>
  </div>`;
}
function berufeEditorEinrichten(prefix) {
  const box = document.getElementById(`${prefix}-berufe-liste`), plus = document.getElementById(`${prefix}-berufe-plus`);
  if (!box || !plus || plus.dataset.bereit) return;
  plus.dataset.bereit = "1";
  plus.addEventListener("click", () => {
    box.insertAdjacentHTML("beforeend", berufZeileHtml());
    box.lastElementChild.querySelector(".beruf-beruf")?.focus();
    if (prefix === "d" && typeof setzeDetailGeaendert === "function") setzeDetailGeaendert(true);
    void berufeAlleLaden();   // Arbeitgeber-Vorschläge
  });
  box.addEventListener("click", (e) => {
    const weg = e.target.closest(".beruf-weg"); if (!weg) return;
    weg.closest(".beruf-zeile").remove();
    if (prefix === "d" && typeof setzeDetailGeaendert === "function") setzeDetailGeaendert(true);
  });
  box.addEventListener("input", () => { if (prefix === "d" && typeof setzeDetailGeaendert === "function") setzeDetailGeaendert(true); });
}
function berufeEditorLeeren(prefix) {
  const box = document.getElementById(`${prefix}-berufe-liste`);
  if (box) box.innerHTML = "";
  berufeGeladen.set(prefix, []);
}
async function berufeEditorFuellen(prefix, personId) {
  berufeEditorEinrichten(prefix);
  const box = document.getElementById(`${prefix}-berufe-liste`);
  if (!box) return;
  box.innerHTML = "";
  berufeGeladen.set(prefix, []);
  let liste = [];
  try {
    let { data, error } = await sb.from("person_berufe").select(berufeSpalten()).eq("personen_id", personId);
    if (error && berufeMitTaetigkeit && berufeSpalteFehlt(error)) {
      berufeMitTaetigkeit = false;
      ({ data, error } = await sb.from("person_berufe").select(berufeSpalten()).eq("personen_id", personId));
    }
    if (error) throw error;
    liste = berufeSortieren(data || []);
  } catch (err) {
    if (typeof tabelleFehlt === "function" && tabelleFehlt(err)) berufeTabelleFehlt = true;
    liste = berufeVon(personId);
  }
  if (typeof currentDetailPersonId !== "undefined" && prefix === "d" && currentDetailPersonId !== personId) return;
  berufeGeladen.set(prefix, liste);
  box.innerHTML = liste.map(berufZeileHtml).join("");
  void berufeAlleLaden();
}
// Liest die Zeilen; leere Zeilen werden übergangen. Rückgabe { liste, fehler, feld }
function berufeEditorLesen(prefix) {
  const box = document.getElementById(`${prefix}-berufe-liste`);
  const liste = [];
  if (!box) return { liste };
  for (const [i, z] of [...box.querySelectorAll(".beruf-zeile")].entries()) {
    const wert = (k) => z.querySelector(`.beruf-${k}`)?.value.trim() || "";
    const e = { beruf: wert("beruf") || null, arbeitgeber: wert("arbeitgeber") || null,
      von_jahr: wert("von") ? Number(wert("von")) : null, bis_jahr: wert("bis") ? Number(wert("bis")) : null,
      quelle: wert("quelle") || null, taetigkeit: wert("taetigkeit") || null, sortierung: i + 1 };
    if (z.dataset.id) e.id = z.dataset.id;
    if (!e.beruf && !e.arbeitgeber) {
      if (e.von_jahr || e.bis_jahr || e.quelle || e.taetigkeit) return { liste, fehler: "Beim Beruf bitte Beruf oder Arbeitgeber eintragen.", feld: z.querySelector(".beruf-beruf") };
      continue;   // ganz leere Zeile
    }
    if (e.von_jahr && e.bis_jahr && e.von_jahr > e.bis_jahr) return { liste, fehler: "Beim Beruf liegt „von“ nach „bis“ – bitte die Jahre prüfen.", feld: z.querySelector(".beruf-von") };
    liste.push(e);
  }
  return { liste };
}
function berufeFehlerText(error) {
  if (typeof tabelleFehlt === "function" && tabelleFehlt(error)) return "Berufe sind in der Datenbank noch nicht eingerichtet (Supabase Paket 28).";
  if (berufeSpalteFehlt(error)) return "Die Tätigkeit kann erst gespeichert werden, wenn Supabase Paket 29 ausgeführt ist.";
  return error?.message || String(error);
}
// Neue Einträge einer neu angelegten Person (Ersteingabe, auch aus der Warteschlange)
async function berufeEinfuegen(personId, liste) {
  const zeilen = (liste || []).map((b, i) => ({ ...(b.id ? { id: b.id } : {}), personen_id: personId, beruf: b.beruf || null, arbeitgeber: b.arbeitgeber || null,
    von_jahr: b.von_jahr || null, bis_jahr: b.bis_jahr || null, quelle: b.quelle || null, ...(b.taetigkeit ? { taetigkeit: b.taetigkeit } : {}), sortierung: b.sortierung || i + 1 }));
  if (!zeilen.length) return;
  const { error } = await sb.from("person_berufe").upsert(zeilen, { onConflict: "id" });
  if (error) throw new Error(berufeFehlerText(error));
  berufeGeschrieben();
}
// Bearbeiten: nur Geändertes schreiben (neu / geändert / entfernt)
async function berufeSpeichern(prefix, personId, liste) {
  const vorher = berufeGeladen.get(prefix) || [];
  const vorherById = new Map(vorher.map((b) => [b.id, b]));
  const bleiben = new Set(liste.filter((b) => b.id).map((b) => b.id));
  const FELDER = ["beruf", "arbeitgeber", "von_jahr", "bis_jahr", "quelle", "taetigkeit", "sortierung"];
  let geaendert = 0;
  const weg = vorher.filter((b) => !bleiben.has(b.id)).map((b) => b.id);
  if (weg.length) {
    const { error } = await sb.from("person_berufe").delete().in("id", weg);
    if (error) throw new Error(berufeFehlerText(error));
    geaendert += weg.length;
  }
  for (const b of liste) {
    if (b.id && vorherById.has(b.id)) {
      const alt = vorherById.get(b.id);
      const diff = Object.fromEntries(FELDER.filter((k) => (berufeMitTaetigkeit || k !== "taetigkeit" || b[k]) && (alt[k] ?? null) !== (b[k] ?? null)).map((k) => [k, b[k] ?? null]));
      if (!Object.keys(diff).length) continue;
      const { error } = await sb.from("person_berufe").update(diff).eq("id", b.id);
      if (error) throw new Error(berufeFehlerText(error));
      geaendert++;
    } else {
      const { error } = await sb.from("person_berufe").insert({ personen_id: personId, ...Object.fromEntries(FELDER.filter((k) => berufeMitTaetigkeit || k !== "taetigkeit" || b[k]).map((k) => [k, b[k] ?? null])) });
      if (error) throw new Error(berufeFehlerText(error));
      geaendert++;
    }
  }
  if (geaendert) { berufeGeschrieben(); await berufeEditorFuellen(prefix, personId); }
  return geaendert;
}
function berufeGeschrieben() {
  if (typeof eigeneSchreibvorgaenge !== "undefined") eigeneSchreibvorgaenge.push("person_berufe");
  if (typeof datenGeaendert === "function") datenGeaendert("Berufe gespeichert");
  berufeCacheUngueltig();
  void berufeAlleLaden();
}

// ---------- Arbeitgeber-Vorschläge und Bestand-Filter ----------
function berufeArbeitgeberListe() {
  const zaehl = new Map();
  for (const l of (berufeCache || new Map()).values()) for (const b of l) {
    const n = String(b.arbeitgeber || "").trim(); if (!n) continue;
    const k = n.toLowerCase();
    if (!zaehl.has(k)) zaehl.set(k, { name: n, personen: new Set() });
    zaehl.get(k).personen.add(b.personen_id);
  }
  return [...zaehl.entries()].map(([k, v]) => ({ key: k, name: v.name, anzahl: v.personen.size }))
    .sort((a, b) => b.anzahl - a.anzahl || a.name.localeCompare(b.name, "de"));
}
function berufeArbeitgeberVorschlaege() {
  let dl = document.getElementById("berufe-arbeitgeber-vorschlaege");
  if (!dl) { dl = document.createElement("datalist"); dl.id = "berufe-arbeitgeber-vorschlaege"; document.body.appendChild(dl); }
  dl.innerHTML = berufeArbeitgeberListe().map((a) => `<option value="${escapeHtml(a.name)}"></option>`).join("");
}
function berufeFilterOptionen() {
  const sel = document.getElementById("personen-pruef-filter");
  if (!sel) return;
  let gruppe = sel.querySelector("optgroup[data-berufe]");
  const liste = berufeArbeitgeberListe();
  if (!liste.length) { gruppe?.remove(); return; }
  if (!gruppe) { gruppe = document.createElement("optgroup"); gruppe.label = "Nach Arbeitgeber"; gruppe.dataset.berufe = "1"; sel.appendChild(gruppe); }
  const aktuell = sel.value;
  gruppe.innerHTML = liste.map((a) => `<option value="ag:${escapeHtml(a.key)}">Arbeitgeber: ${escapeHtml(a.name)} (${a.anzahl})</option>`).join("");
  if (aktuell) sel.value = aktuell;
}
function berufeFilterPasst(personId, key) {
  return berufeVon(personId).some((b) => String(b.arbeitgeber || "").trim().toLowerCase() === key);
}

berufeEditorEinrichten("erst");
berufeEditorEinrichten("d");
