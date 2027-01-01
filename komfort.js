// Familienspuren – Komfort: Das bin ich, Vorlesen, Einführung, Tagesblatt, Zurück, Anmeldeprotokoll, Neuerungen, Papierkorb, Start
// Teil der App-Logik (früher app.js). Reihenfolge der Dateien siehe index.html. Version 519

/* =====================================================================
   v418: Komfort für weniger Geübte
   – „Das bin ich“ (je Gerät gespeichert, jederzeit änderbar)
   – Verwandtschaftszeile „Für dich: …“ in der Personenansicht
   – 🔊 Vorlesen
   – „Heute vor … Jahren“ einmal täglich beim Start
   – Einführung beim ersten Anmelden (in der Hilfe jederzeit wieder)
   – ← Zurück in der Kopfzeile, überall gleich
   – Anmeldeprotokoll (wann, welches Gerät) für den Eigentümer
   ===================================================================== */
const KOMFORT = { ich: "fs-ich", heuteTag: "fs-heute-tag", heuteAus: "fs-heute-aus", tour: "fs-einfuehrung-" };
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} }

// ---------- „Das bin ich“ ----------
function ichPerson() { try { return JSON.parse(lsGet(KOMFORT.ich) || "null"); } catch { return null; } }
function ichSetzen(id, name) {
  lsSet(KOMFORT.ich, id ? JSON.stringify({ id, name }) : null);
  ichAnzeigeAktualisieren();
  if (currentPersonViewId && !document.getElementById("person-view-overlay")?.hidden) komfortPersonAnsicht({ id: currentPersonViewId });
}
function ichAnzeigeAktualisieren() {
  const ich = ichPerson();
  const el = document.getElementById("konto-ich-name");
  if (el) el.textContent = ich ? ich.name : "noch nicht festgelegt";
  const weg = document.getElementById("konto-ich-weg");
  if (weg) weg.hidden = !ich;
}

// Personensuche für „Wer bist du?“ (nutzt die Stammbaumdaten)
async function personSucheAufbauen(container, beiWahl, platzhalter = "Namen eingeben …") {
  container.innerHTML = `<input type="search" class="komfort-suche__feld" placeholder="${escapeHtml(platzhalter)}" autocomplete="off" autocapitalize="words"><div class="komfort-suche__treffer" role="listbox"></div>`;
  const feld = container.querySelector("input"), liste = container.querySelector(".komfort-suche__treffer");
  try { await treeDatenAktualisieren(600000); } catch {}
  const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const zeigen = () => {
    const q = norm(feld.value).trim();
    liste.replaceChildren();
    if (q.length < 2) return;
    const teile = q.split(/\s+/);
    const treffer = (treeData.personen || []).filter((p) => { const t = norm(treePersonSearchText(p)); return teile.every((x) => t.includes(x)); }).slice(0, 8);
    if (!treffer.length) { liste.innerHTML = '<p class="komfort-suche__leer">Niemand gefunden.</p>'; return; }
    for (const p of treffer) {
      const b = document.createElement("button"); b.type = "button"; b.className = "komfort-suche__eintrag";
      b.textContent = treePersonSearchText(p);
      b.addEventListener("click", () => beiWahl(p));
      liste.appendChild(b);
    }
  };
  feld.addEventListener("input", zeigen);
  return feld;
}

// v419: Verwandtschaftswort für „dich“ aufbereiten (Geschlecht, ohne vage Angaben)
function beziehungZuMir(personId, ichId) {
  if (!personId || !ichId || !treePerson(personId) || !treePerson(ichId)) return null;
  if (personId === ichId) return { wort: "du", artikel: "" };
  let rel = null, erg = null;
  try { erg = treeRelationshipResult(personId, ichId); rel = erg?.relation || null; } catch {}
  if (!rel || /keine gespeicherte|nicht eindeutig|angeheiratet verwandt/i.test(rel)) return null;
  // v440: angeheiratet – „der Ehemann deiner Tante (Maria Meier)“, „die Tante deiner Ehefrau (Anna …)“
  if (erg?.angeheiratet) {
    const a = erg.angeheiratet;
    const artikel = TREE_WEIBLICH_WORT.test(String(a.art).split(" ")[0]) ? "die" : "der";
    return { wort: `${a.art} ${treeGenitiv(a.rolle, true)}`, artikel, zusatz: treePersonKurzname(a.ueber) };
  }
  const g = String(treePerson(personId)?.geschlecht || "").toLowerCase();
  const w = /^w/.test(g), m = /^m/.test(g);
  const anpassen = (r) => r.replace("Cousin/Cousine", w ? "Cousine" : m ? "Cousin" : "Cousin/Cousine");
  rel = anpassen(rel);
  // v497: mehrfach verwandt – weitere Linien kurz nennen
  const weitere = (erg?.linien || []).slice(1).map((l) => anpassen(l.relation)).filter((r, i, a) => a.indexOf(r) === i).slice(0, 2);
  return { wort: rel, artikel: w ? "deine" : m ? "dein" : "", weitere };
}

// v519: „Heute vor … Jahren“ – farbiger Punkt: grün verwandt, blau angeheiratet, grau nicht verwandt (von „Das bin ich“ aus)
function verwandtArt(personId, ichId) {
  if (personId === ichId) return { art: "ich", text: "das bist du" };
  const b = beziehungZuMir(personId, ichId);
  if (!b) return { art: "nicht", text: "nicht verwandt" };
  const wort = `${b.artikel ? b.artikel + " " : ""}${b.wort}${b.zusatz ? ` (${b.zusatz})` : ""}`;
  if (b.zusatz || /ehe|partner|schwieger|schwager|schwägerin|stief/i.test(b.wort)) return { art: "ange", text: `angeheiratet – ${wort}` };
  return { art: "blut", text: `verwandt – ${wort}` };
}
async function verwandtPunkteSetzen(liste, legendeNach = null) {
  if (!liste) return;
  const ich = ichPerson();
  if (!ich?.id || typeof treeDatenAktualisieren !== "function") return;
  try { await treeDatenAktualisieren(600000); } catch { return; }
  if (!liste.isConnected || !treePerson(ich.id)) return;
  const cache = new Map();
  liste.querySelectorAll(".chr-link[data-pid]").forEach((link) => {
    if (link.querySelector(".vw-punkt")) return;
    const pid = link.dataset.pid;
    if (!treePerson(pid)) return;
    if (!cache.has(pid)) { try { cache.set(pid, verwandtArt(pid, ich.id)); } catch { cache.set(pid, null); } }
    const v = cache.get(pid); if (!v) return;
    const punkt = document.createElement("span");
    punkt.className = `vw-punkt vw-${v.art}`; punkt.title = v.text; punkt.setAttribute("role", "img"); punkt.setAttribute("aria-label", v.text);
    link.prepend(punkt);   // im Link, damit Punkt und Name nie getrennt umbrechen
  });
  if (legendeNach && !legendeNach.nextElementSibling?.classList.contains("vw-legende") && liste.querySelector(".vw-punkt")) {
    legendeNach.insertAdjacentHTML("afterend", '<p class="vw-legende"><span class="vw-punkt vw-blut"></span>verwandt <span class="vw-punkt vw-ange"></span>angeheiratet <span class="vw-punkt vw-nicht"></span>nicht verwandt</p>');
  }
}

// ---------- Personenansicht: Für dich · Vorlesen · Das bin ich ----------
let vorlesenPersonDaten = null;
function komfortPersonAnsicht(person) {
  if (person?.vorname !== undefined) vorlesenPersonDaten = person;
  const kopf = document.querySelector("#person-view-overlay .person-view-heading");
  if (!kopf || !person?.id) return;
  let box = document.getElementById("pv-komfort");
  if (!box) { box = document.createElement("div"); box.id = "pv-komfort"; box.className = "pv-komfort"; kopf.appendChild(box); }
  else kopf.appendChild(box);   // immer ganz unten im Kopf
  const ich = ichPerson();
  const istIch = ich?.id === person.id;
  // v430: kein „Das bin ich“-Knopf mehr bei jeder Person (festlegen unter Konto); stattdessen Sprung zur Verwandtschaft im Stammbaum
  box.innerHTML = `<p class="pv-komfort__ich" id="pv-ich-zeile" hidden></p>
    <div class="pv-komfort__knoepfe">
      <button type="button" class="btn btn--secondary pv-vorlesen" id="pv-vorlesen">🔊 Vorlesen</button>
      <button type="button" class="btn btn--ghost pv-ich-weg" id="pv-ich-weg" hidden>↔ Wie sind wir verwandt?</button>
    </div>`;
  box.querySelector("#pv-vorlesen").addEventListener("click", (e) => vorlesenUmschalten(null, e.currentTarget));
  box.querySelector("#pv-ich-weg").addEventListener("click", () => { if (ich) void verwandtschaftImStammbaum(ich.id, person.id); });
  vorlesenStopp();
  const zeile = box.querySelector("#pv-ich-zeile");
  if (istIch) { zeile.textContent = "👤 Das bist du."; zeile.hidden = false; return; }
  if (!ich) return;
  (async () => {
    try {
      await treeDatenAktualisieren(600000);
      if (currentPersonViewId !== person.id) return;
      if (!treePerson(ich.id)) return;
      const b = beziehungZuMir(person.id, ich.id);
      const weg = box.querySelector("#pv-ich-weg"); if (weg && treePerson(person.id)) weg.hidden = false;
      if (!b) { zeile.textContent = `👤 Keine nähere Verwandtschaft zu dir (${ich.name}) erfasst.`; zeile.classList.add("is-leer"); }
      else {
        zeile.innerHTML = (b.artikel ? `👤 Das ist ${b.artikel} <strong>${escapeHtml(b.wort)}</strong>${b.zusatz ? ` (${escapeHtml(b.zusatz)})` : ""}` : `👤 Verwandtschaft zu dir: <strong>${escapeHtml(b.wort)}</strong>`)
          + (b.weitere?.length ? `<br><span class="pv-mehrfach">🔗 mehrfach verwandt – zusätzlich: ${b.weitere.map(escapeHtml).join(", ")}</span>` : "");
        zeile.title = `bezogen auf ${ich.name}`;
      }
      zeile.hidden = false;
    } catch (e) { debugLog(`⚠️ Verwandtschaft zu mir: ${e.message || e}`); }
  })();
}

// ---------- 🔊 Vorlesen ----------
let vorlesenAktiv = false, vorlesenHinweisGezeigt = false;
try { window.speechSynthesis?.getVoices(); window.speechSynthesis?.addEventListener?.("voiceschanged", () => {}); } catch {}   // Safari lädt die Stimmen erst nach
let vorlesenKnopf = null;   // v476: welcher Knopf gerade „Vorlesen beenden“ zeigt
// v478: Vorlesen in Abschnitten (Sätze, ~300 Zeichen) – erlaubt Pause/Weiter und verhindert, dass Safari lange Texte abbricht
const VL = { teile: [], i: 0, pausiert: false, gen: 0, stimme: null, tief: false, stopKnopf: null };
function vorlesenKnopfText() {
  if (!vorlesenKnopf) return;
  vorlesenKnopf.textContent = !vorlesenAktiv ? "🔊 Vorlesen" : VL.pausiert ? "▶︎ Weiter" : "⏸ Pause";
}
function vorlesenStopp() {
  VL.gen++;
  try { window.speechSynthesis?.cancel(); } catch {}
  vorlesenAktiv = false; VL.pausiert = false; VL.teile = []; VL.i = 0;
  const b = vorlesenKnopf || document.getElementById("pv-vorlesen"); if (b) b.textContent = "🔊 Vorlesen";
  VL.stopKnopf?.remove(); VL.stopKnopf = null;
  VL.leiste?.remove(); VL.leiste = null;
  vlWachFrei();
  vorlesenKnopf = null;
}
function vorlesenAbschnitte(text, max = 300) {
  const saetze = String(text).replace(/\s+/g, " ").trim().match(/[^.!?;:…]+(?:[.!?;:…]+[»“"')\]]*|$)\s*/g) || [String(text)];
  const teile = []; let akt = "";
  for (const s of saetze) {
    if (akt && (akt + s).length > max) { teile.push(akt.trim()); akt = ""; }
    akt += s;
  }
  if (akt.trim()) teile.push(akt.trim());
  return teile;
}
function vorlesenSprechen() {
  const synth = window.speechSynthesis;
  if (!synth || !vorlesenAktiv || VL.pausiert) return;
  if (VL.i >= VL.teile.length) { vorlesenStopp(); return; }
  const gen = VL.gen;
  VL.abschnittStart = Date.now();
  vlLeisteZeichnen();
  const u = new SpeechSynthesisUtterance(VL.teile[VL.i]);
  if (VL.stimme) u.voice = VL.stimme;
  u.lang = VL.stimme?.lang || "de-DE"; u.rate = 0.92;
  if (VL.tief) u.pitch = 0.8;   // ohne Männerstimme wenigstens tiefer
  u.onend = () => { if (gen !== VL.gen || VL.pausiert) return; VL.i++; vorlesenSprechen(); };
  u.onerror = (e) => { if (gen !== VL.gen || VL.pausiert) return; if (e?.error === "interrupted" || e?.error === "canceled") return; vorlesenStopp(); };
  synth.speak(u);
}
function vorlesenPause() {
  if (!vorlesenAktiv || VL.pausiert) return;
  VL.pausiert = true; VL.gen++;
  try { window.speechSynthesis?.cancel(); } catch {}   // Safari-sicher: abbrechen und beim Weiterlesen den Abschnitt neu beginnen
  vorlesenKnopfText();
  vlLeisteZeichnen();
  vlWachFrei();
}
function vorlesenWeiter() {
  if (!vorlesenAktiv || !VL.pausiert) return;
  VL.pausiert = false; VL.gen++;
  vorlesenKnopfText();
  try { window.speechSynthesis?.cancel(); } catch {}
  vlWachHalten();
  vorlesenSprechen();
}
function vorlesenText() {
  const t = (id) => document.getElementById(id)?.textContent?.trim() || "";
  const sichtbar = (id) => { const e = document.getElementById(id); return e && !e.hidden; };
  const teile = [];
  let name = t("pv-name"); if (name) teile.push(name + ".");
  if (sichtbar("pv-maiden")) teile.push(t("pv-maiden").replace(/^geb\.?/i, "Geboren als") + ".");
  const p = vorlesenPersonDaten && vorlesenPersonDaten.id === currentPersonViewId ? vorlesenPersonDaten : null;
  const datum = (iso, jahr) => {
    if (iso) { const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`); if (!isNaN(d)) return `am ${d.toLocaleDateString("de-AT", { day: "numeric", month: "long", year: "numeric" })}`; }
    return jahr ? `im Jahr ${jahr}` : "";
  };
  if (p) {
    const monatJahr = (w) => (datumGenau(w) === "monat" ? `im ${datumText(w)}` : "");   // v459
    const geb = monatJahr(gebWert(p)) || datum(p.geburtsdatum, p.geburtsjahr), tod = monatJahr(todWert(p)) || datum(p.sterbedatum, p.sterbejahr);
    const w = /^w/i.test(String(p.geschlecht || ""));
    if (geb) teile.push(`${w ? "Sie" : "Er"} wurde ${geb} geboren.`);
    if (tod) {
      const alter = (t("pv-lifetime").match(/(\d+)\s*Jahre/) || [])[1];
      teile.push(`${w ? "Sie" : "Er"} starb ${tod}${alter ? `, mit ${alter} Jahren` : ""}.`);
    }
  } else {
    const leben = t("pv-lifetime").replace(/\s[–-]\s/g, " bis ").replace(/·/g, ",");
    if (leben) teile.push(leben + ".");
  }
  const namen = (listId) => [...document.querySelectorAll(`#${listId} .person-view-person-link`)].map((b) => b.dataset.sprechName || b.textContent.split("·")[0].trim())
    .concat([...document.querySelectorAll(`#${listId} .person-view-relation-row--ohne`)].map((r) => (r.firstChild?.textContent || "").trim()))
    .filter(Boolean);
  const aufzaehlen = (arr) => arr.length <= 1 ? (arr[0] || "") : `${arr.slice(0, -1).join(", ")} und ${arr[arr.length - 1]}`;
  const eltern = namen("pv-parents-list"); if (eltern.length) teile.push(`Eltern: ${aufzaehlen(eltern)}.`);
  const partner = namen("pv-spouse-list");
  if (partner.length) {
    const w = /^w/i.test(String(p?.geschlecht || "")), m = /^m/i.test(String(p?.geschlecht || ""));
    const wort = w ? (partner.length > 1 ? "Ehemänner" : "Ehemann") : m ? (partner.length > 1 ? "Ehefrauen" : "Ehefrau") : "Ehepartner";
    teile.push(`${wort}: ${aufzaehlen(partner)}.`);
  }
  const kinder = namen("pv-children-list"); if (kinder.length) teile.push(`${kinder.length === 1 ? "Ein Kind" : `${kinder.length} Kinder`}: ${aufzaehlen(kinder)}.`);
  const ichZ = document.getElementById("pv-ich-zeile"); if (ichZ && !ichZ.hidden && !ichZ.classList.contains("is-leer")) teile.push(ichZ.textContent.replace("👤", "").trim() + ".");
  return jahreAlsWorte(teile.join(" "));
}
// v471: Jahreszahlen 1100–1999 so ausschreiben, wie man sie spricht („achtzehnhundertvierundfünfzig“ statt „eintausendachthundert…“)
const ZW_EINER = ["", "ein", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun"];
const ZW_TEEN = ["zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
const ZW_ZEHNER = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];
function zahlWort(n, amEnde = true) {   // 0–99
  if (n === 0) return "";
  if (n === 1) return amEnde ? "eins" : "ein";
  if (n < 10) return ZW_EINER[n];
  if (n < 20) return ZW_TEEN[n - 10];
  const e = n % 10, z = Math.floor(n / 10);
  return (e ? `${ZW_EINER[e]}und` : "") + ZW_ZEHNER[z];
}
function jahrWort(j) { return `${zahlWort(Math.floor(j / 100), false)}hundert${zahlWort(j % 100)}`; }
function jahreAlsWorte(text) {
  return String(text).replace(/(^|[^\d,])(1[1-9]\d\d)(?![\d,]\d|\d)/g, (m, vor, j) => vor + jahrWort(Number(j)));
}
// v471: immer dieselbe deutsche Männerstimme (Safari kennt kein Geschlecht – daher über bekannte Namen)
const MAENNERSTIMMEN = /\b(Martin|Markus|Yannick|Viktor|Stefan|Hans|Klaus|Thomas|Daniel|Jonas|Florian|Conrad|Killian|Bernd|Ralf|Christoph)\b|männlich|male/i;
const FRAUENSTIMMEN = /\b(Anna|Petra|Helena|Marlene|Vicki|Katja|Hedda|Amala|Gisela|Sandy|Shelley|Eddy|Flo|Grandma|Grandpa|Reed|Rocko)\b|weiblich|female/i;
// v478: Qualität auch aus der internen Kennung (voiceURI, z. B. „com.apple.voice.enhanced.de-DE.Martin“) – beide Versionen heißen nur „Martin“
function stimmenGuete(v) {
  const k = `${v.name || ""} ${v.voiceURI || ""}`;
  if (/premium/i.test(k)) return 0;
  if (/(enhanced|erweitert|neural)/i.test(k)) return 0.3;
  return 1;
}
function maennerStimme(stimmen) {
  const de = stimmen.filter((v) => /^de/i.test(v.lang));
  const rang = (v) => stimmenGuete(v) + (v.lang === "de-AT" ? 0 : 0.05) + (v.localService ? 0 : 0.2);
  const maenner = de.filter((v) => MAENNERSTIMMEN.test(v.name) && !FRAUENSTIMMEN.test(v.name)).sort((a, b) => rang(a) - rang(b));
  return maenner[0] || null;
}
function vorlesenUmschalten(text = null, knopf = null) {   // v476: auch für beliebige Texte; v478: gleicher Knopf = Pause/Weiter
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") { alert("Vorlesen wird auf diesem Gerät nicht unterstützt."); return; }
  const ziel = knopf || document.getElementById("pv-vorlesen");
  if (vorlesenAktiv && vorlesenKnopf === ziel) { if (VL.pausiert) vorlesenWeiter(); else vorlesenPause(); return; }
  if (vorlesenAktiv) vorlesenStopp();
  const stimmen = synth.getVoices();
  const mann = maennerStimme(stimmen);
  if (!vorlesenHinweisGezeigt) {   // v480: sichtbare Stimmen ins Technische Protokoll (Safari zeigt Web-Apps nicht alle geladenen Stimmen)
    vorlesenHinweisGezeigt = true;
    const de = stimmen.filter((v) => /^de/i.test(v.lang)).map((v) => `${v.name} [${v.lang}${/enhanced|premium/i.test(v.voiceURI || "") ? ", erweitert" : ""}]`);
    debugLog?.(`🔊 Stimmen für Deutsch: ${de.join(", ") || "keine sichtbar"} → ${mann ? `verwendet: ${mann.name}` : "Gerätestimme (Einstellungen › Gesprochene Inhalte)"}`);
  }
  // v480: keine Männerstimme in der Liste → KEINE Stimme vorgeben; dann spricht die am Gerät eingestellte Stimme für Deutsch
  // (am iPad: Bedienungshilfen › Gesprochene Inhalte › Stimmen › Deutsch, z. B. Martin (erweitert)). Kein Ausweichen auf Anna, kein Tieferstellen.
  VL.stimme = mann || null;
  VL.tief = false;
  VL.teile = vorlesenAbschnitte(text == null ? vorlesenText() : jahreAlsWorte(text));
  VL.i = 0; VL.pausiert = false; VL.gen++;
  vorlesenAktiv = true;
  vorlesenKnopf = ziel;
  vorlesenKnopfText();
  if (vorlesenKnopf) {   // eigener Knopf zum Beenden neben „Pause/Weiter“
    const st = document.createElement("button");
    st.type = "button"; st.className = "btn btn--secondary vorlesen-stopp"; st.textContent = "⏹ Beenden";
    st.addEventListener("click", (e) => { e.stopPropagation(); vorlesenStopp(); });
    vorlesenKnopf.insertAdjacentElement("afterend", st);
    VL.stopKnopf = st;
    VL.leiste = vlLeisteBauen();
    st.insertAdjacentElement("afterend", VL.leiste);
  }
  synth.cancel();
  vlWachHalten();
  vorlesenSprechen();
}
document.getElementById("pv-close")?.addEventListener("click", vorlesenStopp);

// v490: Fortschrittsleiste wie bei Hörbuch-Apps – Zeit gespielt / gesamt, Antippen oder Ziehen springt, ⏪ / ⏩ je 30 Sekunden.
// Die Dauer wird aus der Textlänge geschätzt (Sprachausgabe liefert keine Zeiten).
const VL_ZEICHEN_PRO_SEK = 14.5;
function vlDauer(i) { return (VL.teile[i] || "").length / VL_ZEICHEN_PRO_SEK; }
function vlGesamt() { let t = 0; for (let i = 0; i < VL.teile.length; i++) t += vlDauer(i); return t; }
function vlBis(i) { let t = 0; for (let k = 0; k < i && k < VL.teile.length; k++) t += vlDauer(k); return t; }
function vlJetzt() {
  let t = vlBis(VL.i);
  if (!VL.pausiert && VL.abschnittStart) t += Math.min(vlDauer(VL.i), (Date.now() - VL.abschnittStart) / 1000);
  return t;
}
function vlZeit(sek) { sek = Math.max(0, Math.round(sek)); const m = Math.floor(sek / 60), s = sek % 60; return `${m}:${String(s).padStart(2, "0")}`; }
function vlLeisteBauen() {
  const d = document.createElement("div");
  d.className = "vorlesen-leiste";
  d.innerHTML = `<button type="button" class="vl-sprung" data-vl-sprung="-30" aria-label="30 Sekunden zurück">⏪ 30</button>
    <div class="vl-balken" role="slider" tabindex="0" aria-label="Position"><div class="vl-gefuellt"></div><div class="vl-punkt"></div></div>
    <button type="button" class="vl-sprung" data-vl-sprung="30" aria-label="30 Sekunden vor">30 ⏩</button>
    <div class="vl-zeiten"><span class="vl-ist">0:00</span><span class="vl-rest">-0:00</span></div>`;
  d.addEventListener("click", (e) => e.stopPropagation());
  d.querySelectorAll("[data-vl-sprung]").forEach((b) => b.addEventListener("click", () => vlSpringeZu(vlJetzt() + Number(b.dataset.vlSprung))));
  const balken = d.querySelector(".vl-balken");
  const ausPunkt = (x) => { const r = balken.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / (r.width || 1))); };
  let ziehen = false;
  balken.addEventListener("pointerdown", (e) => { ziehen = true; try { balken.setPointerCapture(e.pointerId); } catch {} vlLeisteZeichnen(ausPunkt(e.clientX)); });
  balken.addEventListener("pointermove", (e) => { if (ziehen) vlLeisteZeichnen(ausPunkt(e.clientX)); });
  balken.addEventListener("pointerup", (e) => { if (!ziehen) return; ziehen = false; vlSpringeZu(ausPunkt(e.clientX) * vlGesamt()); });
  balken.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); vlSpringeZu(vlJetzt() + (e.key === "ArrowLeft" ? -30 : 30)); } });
  clearInterval(VL.uhr); VL.uhr = setInterval(() => { if (!vorlesenAktiv) { clearInterval(VL.uhr); return; } if (!VL.pausiert) vlLeisteZeichnen(); }, 500);
  return d;
}
function vlLeisteZeichnen(anteilVorschau = null) {
  const d = VL.leiste;
  if (!d) return;
  const ges = vlGesamt() || 1, ist = anteilVorschau == null ? vlJetzt() : anteilVorschau * ges;
  const anteil = Math.min(1, ist / ges);
  d.querySelector(".vl-gefuellt").style.width = `${(anteil * 100).toFixed(1)}%`;
  d.querySelector(".vl-punkt").style.left = `${(anteil * 100).toFixed(1)}%`;
  d.querySelector(".vl-ist").textContent = vlZeit(ist);
  d.querySelector(".vl-rest").textContent = `-${vlZeit(ges - ist)}`;
  d.querySelector(".vl-balken").setAttribute("aria-valuenow", String(Math.round(anteil * 100)));
}
function vlSpringeZu(sek) {
  if (!vorlesenAktiv || !VL.teile.length) return;
  let t = 0, i = 0;
  sek = Math.max(0, sek);
  while (i < VL.teile.length - 1 && t + vlDauer(i) <= sek) { t += vlDauer(i); i++; }
  VL.i = i; VL.gen++;
  try { window.speechSynthesis?.cancel(); } catch {}
  VL.abschnittStart = Date.now();
  if (VL.pausiert) { VL.abschnittStart = 0; vlLeisteZeichnen(); return; }   // pausiert: nur Position setzen
  vorlesenSprechen();
}
// v490: Bildschirm wach halten, solange vorgelesen wird (Screen Wake Lock; iPhone/iPad ab iOS 18.4 auch als Home-Bildschirm-App).
// Sperrt man das Gerät trotzdem, hält Safari die Sprachausgabe an – dann pausieren wir sauber und es geht später an derselben Stelle weiter.
async function vlWachHalten() {
  try { if (navigator.wakeLock && !VL.wach) { VL.wach = await navigator.wakeLock.request("screen"); VL.wach.addEventListener?.("release", () => { VL.wach = null; }); } } catch { VL.wach = null; }
}
function vlWachFrei() { try { VL.wach?.release(); } catch {} VL.wach = null; }
document.addEventListener("visibilitychange", () => {
  if (!vorlesenAktiv) return;
  if (document.hidden) { if (!VL.pausiert) { vorlesenPause(); VL.autoPause = true; } }
  else if (VL.autoPause) { VL.autoPause = false; vorlesenKnopfText(); if (typeof zeigeToast === "function") zeigeToast("Vorlesen angehalten – mit ▶︎ Weiter geht's an derselben Stelle weiter."); }
});

// ---------- Allgemeines Fenster (Einführung, Heute vor …) ----------
function komfortFenster(inhaltHtml, { klasse = "" } = {}) {
  let ov = document.getElementById("komfort-overlay");
  if (!ov) {
    ov = document.createElement("div"); ov.id = "komfort-overlay"; ov.className = "komfort-overlay";
    ov.innerHTML = '<div class="komfort-fenster" role="dialog" aria-modal="true"></div>';
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => { if (e.target === ov) komfortFensterZu(); });
  }
  const f = ov.querySelector(".komfort-fenster");
  f.className = `komfort-fenster ${klasse}`; f.innerHTML = inhaltHtml;
  f.ontouchstart = null; f.ontouchend = null;   // v468: Wischen gehört nur zum Tagesblatt
  ov.hidden = false; document.body.classList.add("komfort-offen");
  return f;
}
function komfortFensterZu() {
  const ov = document.getElementById("komfort-overlay");
  if (ov) ov.hidden = true;
  document.body.classList.remove("komfort-offen");
}
function komfortFensterOffen() { const ov = document.getElementById("komfort-overlay"); return !!ov && !ov.hidden; }

// ---------- Einführung ----------
const EINFUEHRUNG = [
  { icon: "🌳", titel: "Willkommen bei Familienspuren", text: "Hier findest du die Familien vom Innerberg und Bartholomäberg: Menschen, Lebensdaten, Häuser, Fotos und Geschichten. Diese kurze Einführung zeigt dir in wenigen Schritten das Wichtigste." },
  { icon: "🔍", titel: "Eine Person finden", text: "Im Bereich <strong>Bestand</strong> tippst du oben einen Namen ins Suchfeld, zum Beispiel „Ganahl“ oder „Maria“. Dann tippst du die gewünschte Person an." },
  { icon: "👤", titel: "Die Personenansicht", text: "Dort siehst du Lebensdaten, Eltern, Ehepartner und Kinder. Tippst du einen Namen an, kommst du zu dieser Person. Mit <strong>🔊 Vorlesen</strong> liest das Gerät die Angaben vor, mit <strong>🌳 Im Stammbaum anzeigen</strong> siehst du die Familie als Baum." },
  { icon: "🌳", titel: "Der Stammbaum", text: "<strong>Familie</strong> zeigt Eltern, Geschwister und Kinder, <strong>Generationen</strong> mehrere Ebenen, <strong>Ahnentafel</strong> alle Vorfahren. Einmal tippen setzt eine Person in die Mitte, zweimal tippen öffnet sie. Mit <strong>←</strong> und <strong>→</strong> gehst du zur vorigen und nächsten Ansicht." },
  { icon: "←", titel: "Zurück geht immer", text: "Oben links steht immer <strong>← Zurück</strong>. Damit kommst du einen Schritt zurück, egal wo du gerade bist. Verlaufen kannst du dich also nicht." },
  { icon: "👋", titel: "Wer bist du?", text: "Wenn du dich selbst auswählst, zeigt die App bei jeder Person, wie sie mit dir verwandt ist, zum Beispiel „Urgroßmutter“ – und mit <strong>↔ Wie sind wir verwandt?</strong> den Weg dorthin im Stammbaum. Ändern kannst du es jederzeit unter ⚙ Konto, auch wenn du die App jemand anderem zeigst. Du kannst den Schritt auch überspringen.", ich: true },
];
function einfuehrungZeigen(schritt = 0) {
  const s = EINFUEHRUNG[schritt];
  const letzter = schritt === EINFUEHRUNG.length - 1;
  const ich = ichPerson();
  const f = komfortFenster(`
    <div class="tour-punkte">${EINFUEHRUNG.map((_, i) => `<span class="${i === schritt ? "is-aktiv" : ""}"></span>`).join("")}</div>
    <div class="tour-icon" aria-hidden="true">${s.icon}</div>
    <h2 class="tour-titel">${s.titel}</h2>
    <p class="tour-text">${s.text}</p>
    ${s.ich ? `<p class="tour-ich">${ich ? `Derzeit gewählt: <strong>${escapeHtml(ich.name)}</strong>` : ""}</p><div class="komfort-suche" id="tour-ich-suche"></div>` : ""}
    <div class="tour-knoepfe">
      ${schritt > 0 ? '<button type="button" class="btn btn--ghost" data-tour="zurueck">← Zurück</button>' : '<button type="button" class="btn btn--ghost" data-tour="ende">Überspringen</button>'}
      <button type="button" class="btn btn--primary" data-tour="${letzter ? "ende" : "weiter"}">${letzter ? "Fertig" : "Weiter →"}</button>
    </div>`, { klasse: "komfort-fenster--tour" });
  f.querySelector('[data-tour="weiter"]')?.addEventListener("click", () => einfuehrungZeigen(schritt + 1));
  f.querySelector('[data-tour="zurueck"]')?.addEventListener("click", () => einfuehrungZeigen(schritt - 1));
  f.querySelectorAll('[data-tour="ende"]').forEach((b) => b.addEventListener("click", () => { einfuehrungGesehen(); komfortFensterZu(); }));
  if (s.ich) {
    personSucheAufbauen(f.querySelector("#tour-ich-suche"), (p) => {
      ichSetzen(p.id, treePersonLabel(p.id));
      const z = f.querySelector(".tour-ich"); if (z) z.innerHTML = `✓ Gewählt: <strong>${escapeHtml(treePersonLabel(p.id))}</strong>`;
      f.querySelector("#tour-ich-suche").innerHTML = "";
    }, "Deinen Namen eingeben …");
  }
}
let komfortUserId = null;
function einfuehrungGesehen() { if (komfortUserId) lsSet(KOMFORT.tour + komfortUserId, "1"); }

// ---------- Heute vor … Jahren (einmal am Tag) ----------
async function heuteVorJahrenZeigen({ auchLeer = true, scroll = 0, versatz = 0 } = {}) {
  // v419: Tagesblatt – Mondkalender, Namenstag, Bauernregel, Jahrestage (runde hervorgehoben, Verwandte zuerst)
  if (typeof chronikDatenLaden !== "function" || typeof tagesblattAuswerten !== "function") return false;
  const d = await chronikDatenLaden(false);
  // v468: Blättern – versatz in Tagen ab heute (Mittag, damit Sommerzeit-Wechsel nicht stört)
  const h = typeof tagesMonatTag === "function" ? tagesMonatTag() : null;
  const tag = h ? new Date(Date.UTC(h.jahr, h.monat - 1, h.tag + versatz, 11)) : new Date(Date.now() + versatz * 86400000);
  const r = tagesblattAuswerten(d, { leser: zugang?.rolle === "leser", datum: tag });   // v420: ohne Personalisierung
  try { if (typeof geschichtenLaden === "function") { await geschichtenLaden(); r.geschichte = geschichteFuerTag(tag.toISOString().slice(0, 10)); } } catch {}   // v476
  if (!r.ereignisse.length && !auchLeer && !r.geschichte) return false;
  const f = komfortFenster(`
    <div class="tb-kalenderblatt" aria-hidden="true"><span>${tag.toLocaleDateString("de-AT", { month: "short", timeZone: "Europe/Vienna" }).replace(".", "").toUpperCase()}</span><b>${tag.toLocaleDateString("de-AT", { day: "numeric", timeZone: "Europe/Vienna" }).replace(".", "")}</b></div>
    <h2 class="tour-titel">Tagesblatt</h2>
    <div class="tb-blaettern">
      <button type="button" class="btn btn--secondary" data-tb-schritt="-1" aria-label="Vortag">‹ Vortag</button>
      <button type="button" class="btn btn--secondary" data-tb-schritt="0" ${versatz === 0 ? "disabled" : ""}>Heute</button>
      <button type="button" class="btn btn--secondary" data-tb-schritt="1" aria-label="Folgetag">Folgetag ›</button>
    </div>
    <div class="tagesblatt">${tagesblattHtml(r)}</div>
    <label class="heute-aus"><input type="checkbox" id="heute-aus-cb" ${lsGet(KOMFORT.heuteAus) ? "checked" : ""}> Nicht mehr automatisch zeigen (beim Start und um Mitternacht)</label>
    <div class="tour-knoepfe"><span></span><button type="button" class="btn btn--primary" data-heute="ok">Schließen</button></div>`, { klasse: "komfort-fenster--heute" });
  if (r.geschichte && typeof geschichteIstNeu === "function" && geschichteIstNeu(r.geschichte)) geschichteAlsGelesen(r.geschichte.id);   // v479: einmal groß gezeigt
  void verwandtPunkteSetzen(f.querySelector(".tagesblatt .heute-liste"), f.querySelector(".tagesblatt .tb-titel"));   // v519
  f.querySelector("#heute-aus-cb").addEventListener("change", (e) => lsSet(KOMFORT.heuteAus, e.target.checked ? "1" : null));
  f.querySelector('[data-heute="ok"]').addEventListener("click", komfortFensterZu);
  f.querySelectorAll(".chr-link").forEach((b) => b.addEventListener("click", () => {
    // v465: Rücksprung merken – „Zurück“ bzw. Schließen der Person führt wieder ins Tagesblatt (an dieselbe Stelle)
    tagesblattRueck = { warten: true, scroll: f.scrollTop, versatz };
    komfortFensterZu();
  }));
  // v468: vor- und zurückblättern – Knöpfe und Wischen nach links/rechts
  const blaettern = (schritt) => { void heuteVorJahrenZeigen({ versatz: schritt === 0 ? 0 : versatz + schritt }).catch(() => {}); };
  f.querySelectorAll("[data-tb-schritt]").forEach((b) => b.addEventListener("click", () => blaettern(Number(b.dataset.tbSchritt))));
  let wisch = null;
  // Das Fenster-Element wird wiederverwendet → Handler als Eigenschaft setzen (ersetzt den alten, häuft sich nicht an)
  f.ontouchstart = (e) => { const t = e.touches[0]; wisch = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null; };
  f.ontouchend = (e) => {
    if (!wisch) return;
    const t = e.changedTouches[0], dx = t.clientX - wisch.x, dy = t.clientY - wisch.y;
    wisch = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) blaettern(dx < 0 ? 1 : -1);
  };
  if (scroll) requestAnimationFrame(() => { f.scrollTop = scroll; });
  return true;
}
// v465: Rückkehr ins Tagesblatt nach dem Öffnen einer Person daraus
let tagesblattRueck = null;
function tagesblattWiederZeigen(scroll = 0, versatz = 0) {
  tagesblattRueck = null;
  void heuteVorJahrenZeigen({ scroll, versatz }).catch(() => {});
}
function tagesblattNachPersonPruefen() {
  setTimeout(() => {
    if (!tagesblattRueck?.warten) return;
    if (!document.getElementById("person-view-overlay")?.hidden || komfortFensterOffen()) return;
    tagesblattWiederZeigen(tagesblattRueck.scroll, tagesblattRueck.versatz || 0);
  }, 0);
}
document.getElementById("pv-close")?.addEventListener("click", tagesblattNachPersonPruefen);
document.getElementById("person-view-overlay")?.addEventListener("click", (e) => { if (e.target.id === "person-view-overlay") tagesblattNachPersonPruefen(); });

// ---------- Ablauf nach dem Start ----------
async function komfortNachStart(session) {
  komfortUserId = session?.user?.id || null;
  ichAnzeigeAktualisieren();
  void papierkorbPruefen();   // v436
  void flushQueueSicher();   // v436: offline gespeicherte Einträge nachsenden
  if (zugang?.vorschau) return;
  if (typeof meldungenStartPruefen === "function") void meldungenStartPruefen();   // v482
  try { const u = new URL(location.href); const z = u.searchParams.get("ziel"); if (z === "chronik" || z === "tagesblatt" || z === "aufgabe") { u.searchParams.delete("ziel"); history.replaceState(null, "", u.pathname + u.search + u.hash); setTimeout(() => pushZielOeffnen(z), 400); } } catch {}   // v493
  const zugangOffen = !document.getElementById("zugang-overlay")?.hidden;
  if (zugangOffen) return;
  if (komfortUserId && !lsGet(KOMFORT.tour + komfortUserId)) { try { localStorage.setItem(VERSION_GESEHEN_KEY, String(APP_VERSION)); } catch {} einfuehrungZeigen(0); return; }
  komfortTagGestartet = true; komfortTagZuletzt = wienerTag();
  const neu = neuerungenZeigen();   // v435: nach einem Update zuerst kurz zeigen, was neu ist
  if (neu) await neu;
  if (!rolleIstEigentuemer() && typeof aufgabenStartPruefen === "function" && await aufgabenStartPruefen()) return;   // v506: offene Aufgabe zuerst
  const heute = wienerTag();
  if (lsGet(KOMFORT.heuteTag) === heute) return;
  if (lsGet(KOMFORT.heuteAus) && !(await neueGeschichteWartet())) return;   // v479: neue Geschichte der Woche kommt trotzdem
  lsSet(KOMFORT.heuteTag, heute);
  try { await heuteVorJahrenZeigen(); } catch (e) { debugLog(`⚠️ Tagesblatt: ${e.message || e}`); }
}
async function neueGeschichteWartet() {
  try {
    if (typeof geschichtenLaden !== "function" || (typeof offlineModus !== "undefined" && offlineModus)) return false;
    await geschichtenLaden();
    return geschichteIstNeu(geschichteFuerTag());
  } catch { return false; }
}

// ---------- v422: Tageswechsel um Mitternacht, auch ohne Neustart ----------
// Datum nach österreichischer Zeit (vorher UTC – zwischen 0 und 1 Uhr galt noch der Vortag)
function wienerTag(d = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
let komfortTagGestartet = false;
let komfortTagZuletzt = null;
async function tageswechselPruefen() {
  if (!komfortTagGestartet || zugang?.vorschau) return;
  const heute = wienerTag();
  if (komfortTagZuletzt === heute) return;
  komfortTagZuletzt = heute;
  // Chronik-Karte „Heute vor … Jahren“ mitziehen, falls sie gerade offen ist
  try { if (document.getElementById("tab-chronik")?.classList.contains("is-active") && typeof zeigeChronik === "function") zeigeChronik(false); } catch {}
  if (lsGet(KOMFORT.heuteTag) === heute) return;
  if (lsGet(KOMFORT.heuteAus) && !(await neueGeschichteWartet())) return;   // v479
  if (!document.getElementById("zugang-overlay")?.hidden) return;              // nicht über der Anmeldung
  const ov = document.getElementById("komfort-overlay");
  const fensterOffen = ov && !ov.hidden;
  if (fensterOffen && !ov.querySelector(".komfort-fenster--heute")) return;    // Einführung o. Ä. nicht unterbrechen
  lsSet(KOMFORT.heuteTag, heute);
  try { await heuteVorJahrenZeigen(); } catch (e) { debugLog(`⚠️ Tagesblatt: ${e.message || e}`); }
}
setInterval(tageswechselPruefen, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tageswechselPruefen(); });
window.addEventListener("focus", tageswechselPruefen);
window.addEventListener("pageshow", tageswechselPruefen);

// ---------- ← Zurück in der Kopfzeile ----------
let tabVerlauf = [];
let tabWechselDurchZurueck = false;
document.addEventListener("click", (e) => {
  const b = e.target.closest?.(".tab-btn");
  if (!b) return;
  const vorher = document.querySelector(".tab-btn.is-active")?.dataset.tab;
  if (!tabWechselDurchZurueck && vorher && vorher !== b.dataset.tab) {
    // v465: kam der Wechsel aus einer Person, die im Tagesblatt angetippt wurde, führt „Zurück“ wieder ins Tagesblatt
    if (tagesblattRueck?.warten) { tabVerlauf.push({ tab: vorher, tagesblatt: tagesblattRueck.scroll || 0, versatz: tagesblattRueck.versatz || 0 }); tagesblattRueck = null; }
    else tabVerlauf.push(vorher);
    if (tabVerlauf.length > 30) tabVerlauf.shift();
  }
}, true);
function appZurueck() {
  if (komfortFensterOffen()) { komfortFensterZu(); return; }
  const sichtbar = (id) => { const e = document.getElementById(id); return e && !e.hidden; };
  if (sichtbar("konto-overlay")) { document.getElementById("konto-schliessen")?.click(); return; }
  if (sichtbar("detail-overlay")) { document.getElementById("detail-close-btn")?.click(); return; }
  if (sichtbar("person-view-overlay")) { document.getElementById("pv-close")?.click(); return; }
  const aktiv = document.querySelector(".tab-btn.is-active")?.dataset.tab;
  if (aktiv === "haeuser" && HAEUSER.zurueck()) return;   // v506: vom Haus zuerst zur Übersicht
  const oben = tabVerlauf[tabVerlauf.length - 1];
  if (aktiv === "stammbaum" && treeVerlaufPos > 0 && !(oben && typeof oben === "object" && oben.tagesblatt !== undefined)) { treeZurueck(); return; }   // v465: aus dem Tagesblatt direkt zurück
  const eintrag = tabVerlauf.pop() || (aktiv !== "liste" ? "liste" : null);
  if (!eintrag) return;
  const ziel = typeof eintrag === "string" ? eintrag : eintrag.tab;
  tabWechselDurchZurueck = true;
  try { document.querySelector(`.tab-btn[data-tab="${ziel}"]`)?.click(); } finally { tabWechselDurchZurueck = false; }
  if (typeof eintrag === "object" && eintrag.tagesblatt !== undefined) tagesblattWiederZeigen(eintrag.tagesblatt, eintrag.versatz || 0);
}
document.getElementById("app-zurueck")?.addEventListener("click", appZurueck);

// ---------- Anmeldeprotokoll ----------
function geraetBeschreibung() {
  const ua = navigator.userAgent || "";
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const geraet = /iPad/.test(ua) || touchMac ? "iPad" : /iPhone/.test(ua) ? "iPhone" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android-Handy" : "Android-Tablet")
    : /Windows/.test(ua) ? "Windows-PC" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "unbekannt";
  const browser = /EdgA?\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "anderer Browser";
  const app = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
  return { geraet, browser, app };
}
async function anmeldungProtokollieren(art, sofort = false) {
  try {
    if (zugang?.vorschau) return;
    if (!sofort) {   // App-Starts höchstens alle 30 Minuten je Gerät
      const letzt = Number(lsGet("fs-protokoll-zeit") || 0);
      if (Date.now() - letzt < 30 * 60 * 1000) return;
    }
    lsSet("fs-protokoll-zeit", String(Date.now()));
    const g = geraetBeschreibung();
    const version = (document.getElementById("app-version")?.textContent || "").replace(/\D/g, "");
    const { error } = await sb.from("anmeldeprotokoll").insert({ art, geraet: g.geraet, browser: g.browser, als_app: g.app, app_version: version });
    if (error) debugLog(`ℹ️ Anmeldeprotokoll: ${error.message}`);
  } catch (e) { debugLog(`ℹ️ Anmeldeprotokoll: ${e.message || e}`); }
}
async function anmeldeprotokollZeigen() {
  const ziel = document.getElementById("konto-protokoll");
  if (!ziel) return;
  ziel.hidden = false; ziel.textContent = "Wird geladen …";
  const [pr, bp] = await Promise.all([
    sb.from("anmeldeprotokoll").select("zeit, art, geraet, browser, als_app, app_version, user_id").order("zeit", { ascending: false }).limit(150),
    sb.from("benutzerprofil").select("user_id, anzeigename"),
  ]);
  if (pr.error) { ziel.textContent = /does not exist|relation|schema cache/i.test(pr.error.message) ? "Das Anmeldeprotokoll ist noch nicht eingerichtet (SQL Paket 10 ausführen)." : `Fehler: ${pr.error.message}`; return; }
  const namen = new Map((bp.data || []).map((x) => [x.user_id, x.anzeigename || "?"]));
  if (!pr.data?.length) { ziel.textContent = "Noch keine Einträge."; return; }
  const zahl = new Map(); for (const x of pr.data) zahl.set(x.user_id, (zahl.get(x.user_id) || 0) + 1);
  ziel.innerHTML = `<p class="capture-status">Letzte ${pr.data.length} Einträge · ${[...zahl].map(([u, n]) => `${escapeHtml(namen.get(u) || "?")}: ${n}`).join(" · ")}</p>
    <table class="protokoll-tabelle"><thead><tr><th>Wann</th><th>Wer</th><th>Was</th><th>Gerät</th><th>Version</th></tr></thead><tbody>
    ${pr.data.map((x) => `<tr><td>${new Date(x.zeit).toLocaleString("de-AT", { dateStyle: "short", timeStyle: "short" })}</td><td>${escapeHtml(namen.get(x.user_id) || "?")}</td><td>${x.art === "anmeldung" ? "🔑 Anmeldung" : "▶︎ geöffnet"}</td><td>${escapeHtml(`${x.geraet || ""} · ${x.browser || ""}${x.als_app ? " (App)" : ""}`)}</td><td>${escapeHtml(x.app_version || "")}</td></tr>`).join("")}
    </tbody></table>`;
}
document.getElementById("konto-protokoll-btn")?.addEventListener("click", anmeldeprotokollZeigen);
document.getElementById("konto-ich-weg")?.addEventListener("click", () => ichSetzen(null));
document.getElementById("konto-ich-aendern")?.addEventListener("click", () => {
  const box = document.getElementById("konto-ich-suche"); if (!box) return;
  box.hidden = false;
  personSucheAufbauen(box, (p) => { ichSetzen(p.id, treePersonLabel(p.id)); box.hidden = true; box.innerHTML = ""; }, "Deinen Namen eingeben …").then((f) => f?.focus());
});
document.getElementById("hilfe-einfuehrung")?.addEventListener("click", () => einfuehrungZeigen(0));
document.getElementById("chronik-tagesblatt")?.addEventListener("click", () => heuteVorJahrenZeigen());   // v435: Tagesblatt in der Chronik
ichAnzeigeAktualisieren();

// v423: Zwei-Finger-Zoom im Stammbaum vergrößert den Stammbaum, nicht die ganze Seite (iPad/Safari)
(function treeGestenZoom() {
  let start = 1, mtnRahmen = null;
  const imBaum = (e) => e.target?.closest?.("#tree-viewport, .tree-zoom-controls, .tree-viewport-bar");
  // v424: auch im Fenster „Verwandtschaft ermitteln“ (Gebirge) – dort zoomt die Geste die Grafik
  const imGebirge = (e) => e.target?.closest?.(".tree-mtn-rahmen");
  document.addEventListener("gesturestart", (e) => { const r = imGebirge(e); if (!r) return; e.preventDefault(); e.stopImmediatePropagation(); mtnRahmen = r; start = mtnZoomLesen(); }, { passive: false, capture: true });
  document.addEventListener("gesturechange", (e) => { if (!mtnRahmen || !imGebirge(e)) return; e.preventDefault(); e.stopImmediatePropagation(); mtnZoomSetzen(mtnRahmen, start * e.scale, { merken: false }); }, { passive: false, capture: true });
  document.addEventListener("gestureend", (e) => { if (!mtnRahmen) return; e.preventDefault(); e.stopImmediatePropagation(); mtnZoomSetzen(mtnRahmen, start * (e.scale || 1)); mtnRahmen = null; }, { passive: false, capture: true });
  const ist3d = () => document.getElementById("tree-viewport")?.closest(".tab-panel")?.querySelector(".tree-3d-stage:not([hidden])");
  document.addEventListener("gesturestart", (e) => { if (!imBaum(e)) return; e.preventDefault(); start = treeZoom; }, { passive: false });
  document.addEventListener("gesturechange", (e) => {
    if (!imBaum(e)) return;
    e.preventDefault();
    if (ist3d()) return;
    const z = Math.max(0.6, Math.min(1.5, +(start * e.scale).toFixed(2)));
    if (z !== treeZoom) { treeZoom = z; updateTreeZoom(); }
  }, { passive: false });
  document.addEventListener("gestureend", (e) => { if (imBaum(e)) e.preventDefault(); }, { passive: false });
})();

// v426: ✕ in allen Suchfeldern – löscht den ganzen Suchtext mit einem Tipp (wie bei der Personenauswahl)
function sucheXAnbringen(input) {
  if (!input || input.dataset.sucheX || input.closest(".person-picker")) return;
  input.dataset.sucheX = "1";
  const wrap = document.createElement("span");
  wrap.className = "suche-x";
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const x = document.createElement("button");
  x.type = "button"; x.className = "suche-x__knopf"; x.textContent = "✕";
  x.setAttribute("aria-label", "Suchtext löschen"); x.title = "Suchtext löschen";
  wrap.appendChild(x);
  const sync = () => { x.hidden = !input.value; };
  input.addEventListener("input", sync);
  input.addEventListener("change", sync);
  // auch wenn das Programm den Wert setzt (z. B. Stammbaum-Suche übernimmt die Person)
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  Object.defineProperty(input, "value", { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); } });
  x.addEventListener("pointerdown", (e) => e.preventDefault());   // Tastatur bleibt offen
  x.addEventListener("click", () => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("search", { bubbles: true }));
    input.focus();
  });
  sync();
}
function sucheXAlle(wurzel = document) { wurzel.querySelectorAll?.('input[type="search"]').forEach(sucheXAnbringen); }
sucheXAlle();
new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.tagName !== "LI") { if (n.tagName === "INPUT") { if (n.type === "search") sucheXAnbringen(n); } else if (n.getElementsByTagName("input").length) sucheXAlle(n); } })   // v443: schnelle Vorprüfung
  .observe(document.body, { childList: true, subtree: true });


// ---------- v430: Verwandtschaft zu „Das bin ich“ im Stammbaum zeigen ----------
async function verwandtschaftImStammbaum(aId, bId) {
  rueckkehrNachPerson = null;
  personViewVerlauf = [];
  const ov = document.getElementById("person-view-overlay");
  if (ov) ov.hidden = true;
  document.body.classList.remove("person-view-open");
  document.querySelector('.tab-btn[data-tab="stammbaum"]')?.click();
  await loadStammbaum();
  // v432: Person setzen, ohne dass der Stammbaum die Seite zu sich scrollt
  // v463: unten steht die Familie der angetippten Person (nicht mehr die eigene) – der Weg zwischen beiden steht im Gebirge
  const unten = treePerson(bId) ? bId : aId;
  if (treeSelect && treePerson(unten)) { treeSelect.value = unten; treePresetZuruecksetzen(); renderStammbaum(unten); treeLinieMittigZeigen(unten, { seite: false }); }
  document.getElementById("tree-relationship-open")?.click();
  treeRelationSetPerson("a", aId);
  treeRelationSetPerson("b", bId);
  document.getElementById("tree-relationship-calc")?.click();
  setTimeout(() => treeFamilieUnten(unten, { scrollen: false }), 60);
  // nach dem Neuzeichnen des Stammbaums zum Fenster mit Ergebnis und Gebirge scrollen
  // v433: direkt zum Ergebnis mit „So ergibt sich die Beziehung“ und dem Gebirge
  const zumFenster = () => {
    const ziel = document.querySelector("#tree-relationship-result .tree-relationship-path")
      || document.querySelector("#tree-relationship-result .tree-mtn-rahmen")
      || document.getElementById("tree-relationship-result")
      || document.getElementById("tree-relationship-panel");
    ziel?.scrollIntoView({ block: "start", behavior: "auto" });
  };
  const timer = [150, 500, 1000].map((ms) => setTimeout(zumFenster, ms));   // auch auf langsameren iPads
  zumFenster();
  // wischt man selbst, nicht mehr nachziehen
  window.addEventListener("touchstart", () => timer.forEach(clearTimeout), { once: true, passive: true });
}

// „👤 Ich“ neben Person 1 und Person 2: setzt die unter „Das bin ich“ gewählte Person ein
function verwandtschaftIchKnoepfe() {
  const ich = ichPerson();
  document.querySelectorAll(".tree-relation-ich").forEach((k) => {
    const da = !!(ich && treePerson(ich.id));
    k.hidden = !da;
    if (da) k.title = `${ich.name} einsetzen`;
  });
}
document.querySelectorAll(".tree-relation-ich").forEach((k) => k.addEventListener("click", () => {
  const ich = ichPerson();
  if (!ich || !treePerson(ich.id)) return;
  treeRelationSetPerson(k.dataset.seite, ich.id);
}));
document.getElementById("tree-relationship-open")?.addEventListener("click", verwandtschaftIchKnoepfe);


// ---------- v435: Neue Version erkennen und Neuerungen zeigen ----------
const APP_VERSION = 519;   // bei jeder Version mit hochzählen
// Kurz und verständlich für alle Nutzer; neueste zuerst. Nur Dinge, die man bemerkt.
const APP_NEUERUNGEN = [
  [519, ["Tagesblatt „Heute vor … Jahren“: Ein farbiger Punkt vor dem Namen zeigt gleich, ob jemand mit dir verwandt (grün), angeheiratet (blau) oder nicht verwandt (weiß) ist. Antippen bzw. darauf zeigen nennt den Grad."]],
  [518, ["📜 Zeitgeschehen ausführlich: Bei jedem Ereignis in der Chronik und in der Personenansicht gibt es jetzt „mehr ›“ – mit Hintergrund, was es für uns im Montafon bedeutete, wer aus dem Bestand es erlebt hat, und Quellen zum Weiterlesen."]],
  [517, ["📷 Fotos lassen sich jetzt beschriften: Mit ✏️ beim Foto eine Bezeichnung und das Aufnahmedatum eintragen – beides freiwillig, Tag oder Monat dürfen fehlen."]],
  [516, ["💼 Beim Beruf gibt es jetzt auch die Tätigkeit – in der Personenansicht auf den Beruf tippen, dann klappt sie auf."]],
  [515, ["💼 Neu: Beruf. In der Personenansicht stehen jetzt Beruf und Arbeitgeber, z. B. „Schlosser · Vorarlberger Illwerke 1981–2018“. Beim Erfassen und Bearbeiten mit „＋ Beruf“ eintragen."]],
  [510, ["🏠 Neuer Reiter „Häuser“: Fotos der Innerberger Häuser mit allen Besitzern durch die Jahrhunderte – unterstrichene Namen führen zur Person", "In der Personenansicht sind die Wohnorte antippbar und öffnen das Haus"]],
  [506, ["Neu: Aufgaben. Wenn du eine persönliche Aufgabe bekommst (z. B. „Kinder und Enkel eintragen“), erscheint sie beim Öffnen der App und unter ⚙ Konto › Meine Aufgaben. Einfach ausfüllen und absenden – es wird geprüft, bevor es in den Stammbaum kommt."]],
  [505, ["Ohne Internet erscheint der Bestand jetzt zuverlässig aus dem Speicher des Geräts – auch wenn die Verbindung mitten im Laden abreißt."]],
  [501, ["Bestand ist jetzt standardmäßig nach Sterbedatum sortiert – die zuletzt Verstorbenen zuerst; Personen ohne Sterbedatum stehen am Ende. Andere Sortierung wie bisher über „Sortieren nach“."]],
  [500, ["Verwaltung › 📖 Kirchenbücher (nur Eigentümer): wie viele Personen und Ehen schon Tauf-, Trauungs- und Sterbebuch-Links haben, Verlauf als Kurve und je Woche mit „eingetragen von“ – Zahl antippen öffnet die Liste im Bestand"]],
  [499, ["Lücken & Inseln: Nennt eine Notiz einen Namen, steht nur noch ein Hinweis da – mit Anzahl, den vom Alter passenden Personen (mit Lebensjahren, „schon verheiratet“) und einem 💡 Vorschlag, was zu tun ist"]],
  [498, ["Chronik: eine Geschichte, die du schon gelesen hast, steht zugeklappt da – antippen klappt sie auf", "Namenstag in Chronik und Tagesblatt: antippen zeigt, wer im Bestand heute Namenstag hat"]],
  [497, ["Mehrfach verwandt: „Verwandtschaft ermitteln“ zeigt alle Linien (z. B. Cousin 2. und 3. Grades) – antippen wechselt das Gebirge; in der Personenansicht steht „🔗 mehrfach verwandt“"]],
  [496, ["Geschichten mit neuen, packenden Überschriften – der Original-Zeitungstitel steht klein unter der Quelle"]],
  [495, ["Gruppenfoto: alle Gruppenbilder als Galerie – antippen öffnet das Foto mit Nummern und Namen, auch für Leser; ✏️ zum Bearbeiten", "Neues Gruppenfoto Schritt für Schritt: Foto auswählen, zuschneiden, dann erst Bezeichnung, Datum und Personen", "Chronik: Tagesblatt-Knopf mit dem grünen Kalenderblatt; „Neu berechnen“ entfällt – die Chronik holt Neues von selbst", "Geschichten mit vielen Geldbeträgen: nur noch die wichtigsten (höchsten) sind antippbar"]],
  [494, ["Geschichten: Die „Einordnung“ am Ende ist jetzt als heutige Erläuterung abgesetzt (grüner Kasten, andere Schrift) – so sieht man sofort, was aus der Zeitung stammt und was nicht; beim Vorlesen wird der Übergang angesagt"]],
  [493, ["🔔 Mitteilungen: Unter ⚙ Konto einschalten – jeden Montag früh kommt eine Nachricht, wenn die neue Geschichte der Woche da ist; antippen öffnet die Chronik"]],
  [492, ["💰 Geldbeträge in den Geschichten (z. B. „400 fl.“, „50 Kreuzer“) sind jetzt antippbar und zeigen gleich, was das heute ungefähr wäre", "📖 Viele neue Mundart- und Kirchenwörter im Glossar (z. B. Klosabüachli, Dararuata, Pfründe, Expositur)"]],
  [491, ["📰 Unter der Geschichte der Woche: die Geschichte der letzten Woche zum Nachlesen und – noch verschlossen 🔒 – der Titel der nächsten Woche"]],
  [490, ["🔊 Vorlesen mit Fortschrittsleiste wie bei Hörbüchern: Zeit gespielt und Restzeit, antippen oder ziehen zum Springen, ⏪ 30 / 30 ⏩", "Während des Vorlesens bleibt der Bildschirm an; beim Sperren hält es an und geht danach an derselben Stelle weiter", "Verwaltung › Geschichten: Liste zugeklappt – nur Woche und Titel, antippen zeigt alles"]],
  [489, ["💰 „Was war das Geld wert?“: Beträge sind jetzt auch bei dunkler Geräte-Einstellung lesbar – je Zeile der Wert damals ≈ heute in Euro, darunter das Beispiel"]],
  [488, ["📚 Chronik: „Alle bisherigen Geschichten“ – jede schon erzählte Geschichte jederzeit nachlesen und vorlesen lassen, mit Suche; noch nicht Gesehenes ist markiert", "Was du auf einem Gerät gesehen hast, ist auf deinen anderen Geräten nicht mehr NEU"]],
  [487, ["👥 Verwaltung › Konten: alle Konten mit letzter Aktivität, Rolle Leser/Bearbeiter umstellen, sperren, neues Passwort vergeben und neue Konten direkt in der App anlegen – mit fertigem Text zum Weiterschicken"]],
  [486, ["💰 Geschichte der Woche: Kasten „Was war das Geld wert?“ unter der Geschichte – was ein Gulden, Kreuzer, eine Krone oder ein Franken damals ungefähr in heutigen Euro wert war, mit einem Beispiel aus der Geschichte"]],
  [485, ["📰 Verwaltung › Geschichten: jede Geschichte mit 🔊 Probehören und 👁 Vorschau (so wie alle sie sehen), erkannte Mundart-Wörter mit Bedeutung, und verknüpfte Personen mit Ledigenname und Lebensdaten – samt Hinweis, ob der Name wörtlich im Text steht"]],
  [484, ["📖 Mundart-Glossar: In den Geschichten der Woche sind Mundart-Wörter und alte Begriffe gepunktet unterstrichen – antippen zeigt, was sie bedeuten (z. B. Leui = Lawine, Marend = Jause, Gulden)"]],
  [483, ["🛠 Verwaltung: Jeder Bereich lässt sich über seine Überschrift auf- und zuklappen, dazu „Alle auf“ / „Alle zu“. Die App merkt sich, was offen war; offene Meldungen und der Papierkorb zeigen ihre Anzahl gleich in der Überschrift"]],
  [482, ["✉️ Fehler oder Ergänzung melden: In jeder Personenansicht kannst du dem Eigentümer schreiben, was dir aufgefallen ist. Seine Antwort siehst du unter ⚙ Konto › Meine Meldungen"]],
  [481, ["❓ Die Hilfe ist neu geordnet und zeigt dir genau das, was du mit deinem Konto tun kannst – auch Tagesblatt, Geschichte der Woche und Vorlesen", "Das Technische Protokoll steht jetzt in der Hilfe ganz unten"]],
  [480, ["🔊 Vorlesen verwendet jetzt die am iPad eingestellte Stimme (Einstellungen › Bedienungshilfen › Gesprochene Inhalte › Stimmen › Deutsch, z. B. Martin erweitert), wenn Safari sie der App nicht direkt anbietet"]],
  [479, ["📰 Eine neue Geschichte der Woche erscheint jetzt ganz oben im Tagesblatt, gleich aufgeklappt und groß – auch wenn das Tagesblatt sonst ausgeschaltet ist", "🔊 Der Vorlese-Knopf steht jetzt über der Geschichte, nicht erst am Ende"]],
  [478, ["🔊 Vorlesen: Mit „⏸ Pause“ anhalten, mit „▶︎ Weiter“ fortsetzen, mit „⏹ Beenden“ aufhören – auch lange Geschichten werden jetzt ohne Abbruch vorgelesen", "🔊 Ist am iPad die bessere Stimme „Martin (Erweitert)“ geladen, wird sie jetzt sicher verwendet", "📰 Geschichte der Woche: eine neue Geschichte ist mit „NEU“ markiert; beim ersten Lesen steht, bis wann sie in der Chronik nachzulesen ist"]],
  [477, ["Verwaltung › 📊 Nutzung: jede Sitzung einzeln – wer, wann (Datum und Uhrzeit), mit welchem Gerät, wie lange und was angeschaut wurde; Person antippen zeigt nur ihre Sitzungen"]],
  [476, ["📰 Geschichte der Woche: jeden Montag eine neue Geschichte aus alten Zeitungen im Tagesblatt und in der Chronik – zum Vorlesen, mit antippbaren Personen aus dem Bestand", "Verwaltung › 📰 Geschichten (nur Eigentümer): Vorrat, Planung je Woche, schon erzählte, Bearbeiten, Geschichten-Paket laden – braucht SQL Paket 16"]],
  [475, ["Verwaltung › 📊 Nutzung (nur Eigentümer): Sitzungen, Zeit je Bereich, verwendete und nie verwendete Funktionen, je Person – braucht SQL Paket 15"]],
  [474, ["Ehedauer: Heiratet ein Ehepartner später noch einmal (z. B. nach einer Scheidung), endet die frühere Ehe jetzt bei beiden Partnern gleich – mit Hinweis „bis zur späteren Ehe …“"]],
  [473, ["Zeitgeschehen: deutlicher Aufklapp-Knopf mit Anzahl der Ereignisse („38 Ereignisse zu Lebzeiten – antippen zum Aufklappen“)"]],
  [472, ["Tagesblatt: Brauchtum (Bauernregel, alte Regeln, Hundertjähriger) steht jetzt vor dem Namenstag", "Chronik: Symbole 🎂 🕯️ 💍 vor den Jahrestagen", "Bestand: Sortierung „Mit weiterführenden Links zuerst“ funktioniert", "Personenansicht: Zeitgeschehen zum Aufklappen", "Wohnort hinzufügen: kein vorgegebener Ort mehr"]],
  [471, ["Vorlesen: immer eine deutsche Männerstimme; Jahreszahlen werden richtig gesprochen („achtzehnhundertvierundfünfzig“)", "Kirchenbücher: Ohne Link öffnet ein Tipp auf „📖 Kein …-Link“ gleich das Eingabefeld – auch beim Trauungsbuch der Ehe"]],
  [470, ["Tagesblatt: „Nach alter Regel heute“ – überlieferte Holz- und Mondregeln aus dem Silbertal (Holz schlagen, aufschichten, Schwendtage, Christbäume) sowie Haus- und Gartenarbeiten, passend zu Mond, Zeichen und Datum"]],
  [469, ["Stammbaum: Bei verheirateten Frauen steht jetzt immer auch der Familienname, z. B. „Emilie Mangeng geb. Ganahl“"]],
  [468, ["Tagesblatt: mit „‹ Vortag“ und „Folgetag ›“ blättern – oder einfach nach links/rechts wischen; „Heute“ springt zurück"]],
  [467, ["Hausblätter-Import: Fehler „null value in column partner_ohne_datenblatt“ behoben – Nachtrag Geschwister lässt sich jetzt einspielen"]],
  [466, ["Hausblätter-Import übernimmt jetzt auch Ehepartner und Kinder als Namen ohne Datenblatt – für den Nachtrag der Geschwister aus den Hausblättern"]],
  [465, ["Tagesblatt: Wer daraus eine Person öffnet (auch weiter zu „Wie sind wir verwandt?“), kommt mit „Zurück“ wieder ins Tagesblatt – an dieselbe Stelle"]],
  [464, ["Tagesblatt nach dem Bauernkalender: Namenstage, Feiertage und der Sonntag im Kirchenjahr (z. B. „2. Adventsonntag“)", "Mond mit Uhrzeit: Neumond, Viertel, Vollmond, über sich / unter sich, Knoten, Erdnähe/Erdferne und Eintritt der Sonne in ein Zeichen", "Ab Jänner 2027 steht im Tagesblatt auch das Monatswetter nach dem Hundertjährigen Kalender"]],
  [463, ["„Wie sind wir verwandt?“: Unter dem Gebirge steht jetzt die Familie der angetippten Person (früher deine eigene)", "Tippe im Gebirge auf eine Person – unten erscheint deren Familie mit Eltern, Geschwistern, Ehe und Kindern"]],
  [462, ["Ohne Internet: Die App startet jetzt im Lesemodus – Bestand, Personen, Stammbaum und „Wie sind wir verwandt?“ funktionieren aus dem Speicher des Geräts", "Voraussetzung: auf dem Gerät einmal mit Internet angemeldet; ändern geht erst wieder mit Verbindung (gelbe Leiste oben, „Neu verbinden“)", "Neue Personen in der Ersteingabe werden offline gemerkt und später übertragen"]],
  [461, ["Stammbaum zeigt jetzt auch Kinder und Ehepartner ohne Datenblatt – als gestrichelte graue Kästchen (Familie, Generationen, Nachkommen)", "Mit dem Knopf 👤 im Stammbaum lassen sie sich ein- und ausblenden", "Antippen zeigt, bei wem der Name eingetragen ist – mit „Datenblatt anlegen“ wird daraus eine eigene Person, verbunden mit den Eltern bzw. dem Ehepartner"]],
  [460, ["Spürbar schneller: Reiterwechsel, Sortieren, Bearbeiten, Speichern und das Öffnen einer Person", "Stammbaum und Chronik werden nur noch neu geladen, wenn sich wirklich etwas geändert hat", "Weniger Datenverkehr: beim Öffnen einer Person wird nicht mehr die ganze Familienliste übertragen", "Die Chronik zeigt Änderungen jetzt sofort (früher erst nach „neu berechnen“)"]],
  [459, ["Geburt und Tod gehen jetzt auch mit Monat und Jahr ohne Tag (z. B. „Oktober 1918“) – unbekannten Tag oder Monat einfach leer lassen", "Das eigene Feld „nur Jahr bekannt“ ist weggefallen: nur das Jahr wählen genügt", "Kinder mit nur Geburtsjahr stehen jetzt in der richtigen zeitlichen Reihenfolge", "Ehejahre werden auch bei Hochzeiten mit nur Jahr angezeigt (ungefähr)", "Partezettel-Paket: fehlende Ehepartner werden wie Kinder als Namen ohne Datenblatt vorgeschlagen"]],
  [458, ["„Verlauf“ und „Prüfen“ sind jetzt ein Reiter „Verwaltung“: Datenprüfung, Lücken & Inseln, Papierkorb und Änderungsprotokoll", "Die Plausibilitätsprüfung ist in der Datenprüfung aufgegangen – alles mit „✓ Stimmt so“", "Bestand: „🔎 Alles durchsuchen“ direkt unter dem Suchfeld", "Stammbaum: „Cousins & Cousinen“ entfernt"]],
  [457, ["Neuer Bereich „Prüfen“ (nur Eigentümer): Datenprüfung, Plausibilität sowie Lücken & Inseln an einem Ort", "„Export / Sicherung“ heißt jetzt „Import / Export“ – dort auch Hausblätter-Import und 🕊️ Partezettel auswerten", "Bestand: neue Sortierung „Mit weiterführenden Links zuerst“, Links als 🔗-Abzeichen; Kirchenbuch-Abzeichen T/Tr/S deutlicher"]],
  [456, ["Gruppenfotos zeigen oben die Bezeichnung und das Aufnahmedatum (sofern eingetragen)"]],
  [455, ["Person bearbeiten → „👥 Mit anderer Person zusammenführen …“: doppelte Einträge auch von Hand zusammenführen (nur Eigentümer)"]],
  [454, ["Datenprüfung findet mehr Dubletten: ähnliche Schreibweisen (Mathies/Mathis, Reiner/Rainer), andere Vornamen-Reihenfolge, Abkürzungen (M. Rosina) und Einträge nur mit Jahrgang"]],
  [453, ["Gelöschte Personen verschwinden sofort aus der Liste; ist eine Person schon gelöscht, aber noch sichtbar, wird sie beim Antippen entfernt", "Partezettel: fehlende Kinder einer bestehenden Person werden vorgeschlagen (aus Version 452)"]],
  [451, ["Partezettel-Paket: neue Personen bekommen Ehepartner und Kinder als Namen ohne Datenblatt, dazu Herkunft und eine Notiz aus der Anzeige"]],
  [450, ["📦 Partezettel-Paket einspielen (nur Eigentümer, unter Fotos): von Claude im Chat vorbereitete Anzeigen nacheinander prüfen und übernehmen – ohne KI-Schlüssel"]],
  [449, ["🕊️ Partezettel auswerten (nur Eigentümer, unter Fotos): Todesanzeige fotografieren – Person wird im Bestand gesucht, Daten, Schlüsselfoto und Partezettel werden nach Bestätigung eingetragen"]],
  [448, ["Suche nach Datum: „24.10.1875“, „24. Oktober 1875“, „24.10.“ (alle mit diesem Tag), „10.1875“ – auch mit Namen kombiniert, z. B. „Ganahl 3.1.1900“"]],
  [447, ["Bestand: neue Reihung „Mit Schlüsselfoto zuerst“", "Zurück aus dem Bearbeiten deutlich schneller, Speichern etwa doppelt so schnell"]],
  [446, ["Jahr wieder wie gewohnt aus der Liste wählen", "Bearbeiten öffnet deutlich schneller: Tag, Monat und Jahr lassen sich sofort antippen (vorher wurde im Hintergrund der ganze Bestand neu aufgebaut)"]],
  [445, ["Datum eingeben: Das Jahr wird jetzt direkt eingetippt (Zahlentastatur) statt aus einer langen Liste gewählt – viel schneller", "Etwas flüssiger: Stammbaum-Listen und das technische Protokoll arbeiten nur noch, wenn nötig"]],
  [444, ["Bestand: Liste lädt in Portionen – Wischen und Datumsauswahl deutlich flüssiger; weitere Personen kommen beim Hinunterwischen von selbst"]],
  [443, ["Schneller: Stammbaum, Chronik, Sortieren und der Wechsel zurück in den Bestand brauchen nur noch etwa die Hälfte der Zeit"]],
  [441, ["Bestand (Eigentümer): Anzeigen „Geburt bekannt, ohne Sterbedatum“ und „nur Sterbejahr“ – nach Alter sortiert"]],
  [440, ["Angeheiratete Verwandte in Worten: „Das ist der Ehemann deiner Tante“, „die Tante deiner Ehefrau“, Schwager, Schwiegermutter, Stiefvater …"]],
  [439, ["🔍 Datenprüfung (nur Eigentümer): mögliche Dubletten und unwahrscheinliche Angaben, „Stimmt so“ blendet Geprüftes dauerhaft aus, Dubletten zusammenführen"]],
  [436, ["🗑️ Papierkorb: Gelöschtes kann der Eigentümer 30 Tage lang wiederherstellen (Verlauf → Papierkorb)"]],
  [435, ["📅 Tagesblatt und eine Kurzanleitung („ⓘ So funktioniert die Chronik“) jetzt in der Chronik", "Wer vor 1920 geboren ist und kein Sterbedatum hat, gilt als verstorben", "Hinweis, wenn eine neue Version bereitsteht"]],
  [434, ["Chronik „Längste Ehen“: nur noch Ehen mit bekannten Sterbedaten beider Partner"]],
  [431, ["Neue oder geänderte Personen sind sofort nach dem Speichern überall auffindbar"]],
  [430, ["↔ Wie sind wir verwandt? – in der Personenansicht, führt direkt zum Gebirge im Stammbaum", "👤 Ich – bei „Verwandtschaft ermitteln“ setzt dich mit einem Tipp ein"]],
  [429, ["🔎 Alles durchsuchen in der Chronik (z. B. „gefallen“, „Lawine“, „1910“)"]],
  [428, ["Gruppenfoto: Personen öffnen schneller und springen nicht mehr zurück"]],
  [427, ["Suche im Bestand deutlich schneller"]],
  [426, ["✕ in allen Suchfeldern löscht den Suchtext mit einem Tipp"]]
];
const VERSION_GESEHEN_KEY = "fs-version-gesehen";

function neueVersionHinweis() {
  if (document.getElementById("version-hinweis")) return;
  const el = document.createElement("div");
  el.id = "version-hinweis"; el.className = "version-hinweis"; el.setAttribute("role", "status");
  el.innerHTML = `<span>✨ Neue Version verfügbar</span><button type="button" class="btn btn--primary" id="version-laden">Jetzt laden</button><button type="button" class="btn btn--ghost" id="version-spaeter" aria-label="Später">Später</button>`;
  document.body.appendChild(el);
  el.querySelector("#version-laden").addEventListener("click", () => location.reload());
  el.querySelector("#version-spaeter").addEventListener("click", () => el.remove());
}

function versionsPruefungStarten(reg) {
  if (!reg || !navigator.serviceWorker) return;
  const hatteSteuerung = !!navigator.serviceWorker.controller;   // beim allerersten Start kein Hinweis
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hatteSteuerung) neueVersionHinweis(); });
  const pruefen = () => { try { reg.update(); } catch {} };
  setInterval(pruefen, 30 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) pruefen(); });
}

function neuerungenZeigen() {
  // liefert ein Promise, das sich beim Schließen erfüllt (danach darf das Tagesblatt kommen)
  let gesehen = 0;
  try { gesehen = Number(localStorage.getItem(VERSION_GESEHEN_KEY)) || 0; } catch {}
  try { localStorage.setItem(VERSION_GESEHEN_KEY, String(APP_VERSION)); } catch {}
  if (!gesehen || gesehen >= APP_VERSION) return null;   // Erststart oder nichts Neues
  const punkte = APP_NEUERUNGEN.filter(([v]) => v > gesehen && v <= APP_VERSION).flatMap(([, p]) => p).slice(0, 8);
  if (!punkte.length) return null;
  return new Promise((fertig) => {
    const f = komfortFenster(`
      <h2 class="tour-titel">✨ Neu in Version ${APP_VERSION}</h2>
      <ul class="neuerungen-liste">${punkte.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
      <p class="neuerungen-klein">Mehr dazu unter <strong>Hilfe / Kurzanleitung</strong>.</p>
      <div class="tour-knoepfe"><span></span><button type="button" class="btn btn--primary" data-neu="ok">Verstanden</button></div>`, { klasse: "komfort-fenster--neu" });
    f.querySelector('[data-neu="ok"]').addEventListener("click", () => { komfortFensterZu(); fertig(); });
    const ov = document.getElementById("komfort-overlay");
    const beobachter = new MutationObserver(() => { if (ov.hidden) { beobachter.disconnect(); fertig(); } });
    beobachter.observe(ov, { attributes: true, attributeFilter: ["hidden"] });
  });
}


// ---------- v436: Papierkorb (Supabase Paket 11) ----------
// Die Datenbank legt vor jedem Löschen eine Kopie in „papierkorb“ ab. Der Eigentümer sieht sie im Reiter „Verlauf“,
// kann ganze Aktionen wiederherstellen oder endgültig löschen. Nach 30 Tagen räumt die App beim Start des Eigentümers auf;
// erst dann werden Foto- und Audiodateien aus dem Speicher entfernt.
let papierkorbAktiv = false;
const PAPIERKORB_TAGE = 30;
const PK_AUFRAEUMEN_KEY = "fs-papierkorb-aufgeraeumt";

async function papierkorbPruefen() {
  papierkorbAktiv = false;
  if (!rolleIstEigentuemer()) return false;
  try {
    const { error } = await sb.from("papierkorb").select("id", { count: "exact", head: true });
    papierkorbAktiv = !error;
  } catch { papierkorbAktiv = false; }
  const box = document.getElementById("papierkorb-box");
  if (box) box.hidden = !papierkorbAktiv;
  if (papierkorbAktiv) void papierkorbAufraeumen();
  return papierkorbAktiv;
}

// Dateien endgültig aus dem Speicher entfernen – aber nur, wenn kein vorhandenes Foto/keine Sprachnotiz sie noch nutzt
async function papierkorbDateienEntfernen(zeilen) {
  const fotos = zeilen.filter((z) => z.tabelle === "fotos" && z.daten?.dateipfad).map((z) => z.daten.dateipfad);
  const audio = zeilen.filter((z) => z.tabelle === "sprachnotizen" && z.daten?.dateipfad).map((z) => z.daten.dateipfad);
  if (fotos.length) {
    const { data: noch } = await sb.from("fotos").select("dateipfad").in("dateipfad", fotos);
    const genutzt = new Set((noch || []).map((x) => x.dateipfad));
    const weg = fotos.filter((x) => !genutzt.has(x));
    if (weg.length) { await sb.storage.from(BUCKET_FOTOS).remove(weg); for (const x of weg) { try { await loescheFotoAusBrowserCache(x); } catch {} } }
  }
  if (audio.length) {
    const { data: noch } = await sb.from("sprachnotizen").select("dateipfad").in("dateipfad", audio);
    const genutzt = new Set((noch || []).map((x) => x.dateipfad));
    const weg = audio.filter((x) => !genutzt.has(x));
    if (weg.length) await sb.storage.from(BUCKET_AUDIO).remove(weg);
  }
}

async function papierkorbEndgueltig(ids) {
  const { data: zeilen, error } = await sb.from("papierkorb").select("id, tabelle, daten").in("id", ids);
  if (error) throw error;
  await papierkorbDateienEntfernen(zeilen || []);
  const { error: e2 } = await sb.from("papierkorb").delete().in("id", ids);
  if (e2) throw e2;
}

async function papierkorbAufraeumen() {
  // höchstens einmal am Tag
  const heute = new Date().toISOString().slice(0, 10);
  try { if (localStorage.getItem(PK_AUFRAEUMEN_KEY) === heute) return; } catch {}
  try {
    const grenze = new Date(Date.now() - PAPIERKORB_TAGE * 86400000).toISOString();
    const { data, error } = await sb.from("papierkorb").select("id").lt("geloescht_am", grenze).limit(1000);
    if (error) return;
    if ((data || []).length) { await papierkorbEndgueltig(data.map((x) => x.id)); debugLog(`🗑️ Papierkorb: ${data.length} Einträge älter als ${PAPIERKORB_TAGE} Tage endgültig gelöscht`); }
    try { localStorage.setItem(PK_AUFRAEUMEN_KEY, heute); } catch {}
  } catch (e) { debugLog(`⚠️ Papierkorb aufräumen: ${e.message || e}`); }
}

// Einträge zu „Aktionen“ bündeln: gleicher Benutzer, höchstens 20 Sekunden Abstand
function papierkorbGruppieren(zeilen) {
  const gruppen = [];
  for (const z of zeilen) {   // neueste zuerst
    const t = new Date(z.geloescht_am).getTime();
    const g = gruppen[gruppen.length - 1];
    if (g && g.von === z.geloescht_von && g.letzte - t <= 20000) { g.zeilen.push(z); g.letzte = t; }
    else gruppen.push({ von: z.geloescht_von, zeit: t, letzte: t, zeilen: [z] });
  }
  return gruppen;
}

const PK_ART = {
  personen: ["👤", "Person", "Personen"], familien: ["💍", "Ehe/Familie", "Ehen/Familien"], familien_kinder: ["👶", "Kind-Zuordnung", "Kind-Zuordnungen"],
  fotos: ["🖼️", "Foto", "Fotos"], foto_personen: ["🏷️", "Foto-Markierung", "Foto-Markierungen"], sprachnotizen: ["🎙️", "Sprachnotiz", "Sprachnotizen"],
  beziehung: ["🔗", "Beziehung", "Beziehungen"], haeuser: ["🏠", "Haus", "Häuser"], person_stationen: ["📍", "Wohnstation", "Wohnstationen"], person_berufe: ["💼", "Beruf", "Berufe"],
  familien_trauungsbuch_quellen: ["📖", "Trauungsbuch-Quelle", "Trauungsbuch-Quellen"]
};
function pkPersonName(id, zeilen) {
  const ausKorb = zeilen.find((z) => z.tabelle === "personen" && String(z.daten?.id) === String(id))?.daten;
  const p = ausKorb || (personenCache || []).find((x) => x.id === id) || (typeof treePerson === "function" ? treePerson(id) : null);
  if (!p) return "unbekannte Person";
  return [p.vorname, p.nachname].filter(Boolean).join(" ") || "ohne Namen";
}
function papierkorbTitel(g) {
  const z = g.zeilen;
  const nach = (t) => z.filter((x) => x.tabelle === t);
  const jahre = (d) => { const a = String(d.geburtsdatum || d.geburtsjahr || "").slice(0, 4), b = String(d.sterbedatum || d.sterbejahr || "").slice(0, 4); return a || b ? ` (${a}${b ? `–${b}` : ""})` : ""; };
  let titel;
  if (nach("personen").length) {
    const ps = nach("personen");
    titel = ps.length === 1 ? `👤 ${escapeHtml(pkPersonName(ps[0].daten.id, z))}${jahre(ps[0].daten)}` : `👤 ${ps.length} Personen: ${ps.slice(0, 3).map((x) => escapeHtml(pkPersonName(x.daten.id, z))).join(", ")}${ps.length > 3 ? " …" : ""}`;
  } else if (nach("fotos").length) titel = `🖼️ ${nach("fotos").length === 1 ? `Foto${nach("fotos")[0].daten.titel ? ` „${escapeHtml(nach("fotos")[0].daten.titel)}“` : ""}` : `${nach("fotos").length} Fotos`}`;
  else if (nach("sprachnotizen").length) titel = `🎙️ ${nach("sprachnotizen").length === 1 ? "Sprachnotiz" : `${nach("sprachnotizen").length} Sprachnotizen`}`;
  else if (nach("familien").length) { const f = nach("familien")[0].daten; titel = `💍 ${escapeHtml(f.familientyp || "Familie")}: ${escapeHtml(pkPersonName(f.partner_a_id, z))}${f.partner_b_id ? ` & ${escapeHtml(pkPersonName(f.partner_b_id, z))}` : ""}`; }
  else if (nach("familien_kinder").length) titel = `👶 Kind-Zuordnung: ${nach("familien_kinder").map((x) => escapeHtml(pkPersonName(x.daten.kind_id, z))).slice(0, 3).join(", ")}`;
  else if (nach("haeuser").length) titel = `🏠 Haus ${escapeHtml([nach("haeuser")[0].daten.ort, nach("haeuser")[0].daten.nummer].filter(Boolean).join(" "))}`;
  else { const [sym, eins] = PK_ART[z[0].tabelle] || ["🗑️", z[0].tabelle]; titel = `${sym} ${eins}`; }
  // Rest zusammenfassen
  const zaehl = {};
  for (const x of z) zaehl[x.tabelle] = (zaehl[x.tabelle] || 0) + 1;
  const haupt = nach("personen").length ? "personen" : nach("fotos").length ? "fotos" : nach("sprachnotizen").length ? "sprachnotizen" : nach("familien").length ? "familien" : nach("familien_kinder").length ? "familien_kinder" : nach("haeuser").length ? "haeuser" : z[0].tabelle;
  const rest = Object.entries(zaehl).filter(([t]) => t !== haupt).map(([t, n]) => `${n} ${n === 1 ? (PK_ART[t]?.[1] || t) : (PK_ART[t]?.[2] || t)}`);
  return { titel, rest };
}

let papierkorbNamen = null;
async function papierkorbLaden() {
  const box = document.getElementById("papierkorb-box");
  const liste = document.getElementById("papierkorb-liste");
  const meldung = document.getElementById("papierkorb-meldung");
  if (!box || !liste) return;
  if (!rolleIstEigentuemer()) { box.hidden = true; return; }
  if (!papierkorbAktiv && !(await papierkorbPruefen())) {
    box.hidden = false;
    liste.innerHTML = "";
    meldung.textContent = "Der Papierkorb ist in der Datenbank noch nicht eingerichtet (Supabase Paket 11). Bis dahin wird Gelöschtes sofort endgültig entfernt.";
    return;
  }
  box.hidden = false;
  meldung.textContent = "Lade …";
  if (!papierkorbNamen) {
    try { const { data } = await sb.from("benutzerprofil").select("user_id, anzeigename"); papierkorbNamen = new Map((data || []).map((x) => [x.user_id, x.anzeigename || "?"])); }
    catch { papierkorbNamen = new Map(); }
  }
  const { data, error } = await sb.from("papierkorb").select("id, tabelle, datensatz_id, daten, geloescht_am, geloescht_von").order("geloescht_am", { ascending: false }).limit(2000);
  if (error) { meldung.textContent = `Papierkorb konnte nicht geladen werden: ${error.message}`; return; }
  const gruppen = papierkorbGruppieren(data || []);
  meldung.textContent = gruppen.length ? `${gruppen.length} ${gruppen.length === 1 ? "gelöschte Aktion" : "gelöschte Aktionen"} · wird nach ${PAPIERKORB_TAGE} Tagen endgültig entfernt` : "Der Papierkorb ist leer.";
  if (typeof vwZahlSetzen === "function") vwZahlSetzen("papierkorb-box", gruppen.length);   // v483: Anzahl in der Überschrift
  liste.replaceChildren(...gruppen.map((g) => {
    const { titel, rest } = papierkorbTitel(g);
    const tage = Math.max(0, PAPIERKORB_TAGE - Math.floor((Date.now() - g.zeit) / 86400000));
    const li = document.createElement("li");
    li.className = "pk-eintrag";
    const wann = new Date(g.zeit).toLocaleString("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    li.innerHTML = `<div class="pk-text"><div class="pk-titel">${titel}</div>
        ${rest.length ? `<div class="pk-rest">mit ${escapeHtml(rest.join(", "))}</div>` : ""}
        <div class="pk-meta">gelöscht ${escapeHtml(wann)}${papierkorbNamen.get(g.von) ? ` von ${escapeHtml(papierkorbNamen.get(g.von))}` : ""} · noch ${tage} ${tage === 1 ? "Tag" : "Tage"}</div></div>
      <div class="pk-knoepfe"><button type="button" class="btn btn--primary" data-pk="zurueck">↩ Wiederherstellen</button><button type="button" class="btn btn--ghost" data-pk="weg">Endgültig löschen</button></div>`;
    const ids = g.zeilen.map((x) => x.id);
    li.querySelector('[data-pk="zurueck"]').addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      try {
        const { data: erg, error: err } = await sb.rpc("fs_papierkorb_wiederherstellen", { eintraege: ids });
        if (err) throw err;
        const text = erg?.offen ? `Wiederhergestellt: ${erg.wiederhergestellt}. ${erg.offen} Teil(e) passten nicht mehr (z. B. Person fehlt) und bleiben im Papierkorb.` : `Wiederhergestellt ✓ (${erg?.wiederhergestellt ?? ids.length} Einträge)`;
        void personenNachSpeichern();
        await papierkorbLaden();
        meldung.textContent = text;
      } catch (err) { meldung.textContent = `Wiederherstellen fehlgeschlagen: ${err.message || err}`; e.currentTarget.disabled = false; }
    });
    li.querySelector('[data-pk="weg"]').addEventListener("click", async (e) => {
      if (!confirm("Endgültig löschen? Das lässt sich nicht mehr rückgängig machen.")) return;
      e.currentTarget.disabled = true;
      try { await papierkorbEndgueltig(ids); await papierkorbLaden(); }
      catch (err) { meldung.textContent = `Löschen fehlgeschlagen: ${err.message || err}`; e.currentTarget.disabled = false; }
    });
    return li;
  }));
}


// ---------- Start der App (muss als Letztes laufen, wenn alle Teile geladen sind) ----------
(async function init() {
  try {
    await ensureSession();
    // v178: Alte lokale Fehlversuche robust und mit Endkontrolle bereinigen.
    await bereinigeBekannteFehlerQueueV177();
    // Keine automatische Übermittlung der Warteschlange: so entstehen keine
    // wiederkehrenden 400er-POSTs aus den alten Fehlversuchen.
    await zeigeQueueDiagnose();
    // Auch bei einer bereits bestehenden Anmeldung die Personenliste sofort
    // laden. So ist der lokale Such-Cache schon beim ersten Öffnen vorhanden.
    await loadPersonen();
  } catch (err) {
    const msg = (err && (err.message || err.error_description || err.msg)) || "Unbekannter Fehler";
    debugLog(`⚠️ ${msg}`);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").then((reg) => versionsPruefungStarten(reg)).catch((e) => console.error("SW-Fehler:", e));
  }
})();


// ===== v493: 🔔 Mitteilungen (Web Push) – „Neue Geschichte der Woche“ am Montag früh (Paket 22 + Edge Function) =====
const PUSH_VAPID = "BIRmm0KpSFXfhRFKlzn0gHfpmcHf_3nupkQOmnqIq9CV-XZ-Lp-LXCn8lIxgnaANZ6j--jy4IiSobvMs5FD-GzM";
const PUSH_FUNKTION = "geschichte-mitteilung";
const PUSH_HINWEIS_WEG = "fs-push-hinweis-weg";
function pushB64(s) { const p = "=".repeat((4 - (s.length % 4)) % 4); const b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); }
function pushIstApp() { return window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true; }
function pushIstApple() { const ua = navigator.userAgent || ""; return /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); }
function pushMoeglich() { return "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined"; }
async function pushAbo() { try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch { return null; } }
async function pushZustand() {
  if (pushIstApple() && !pushIstApp()) return { art: "homescreen", text: "Auf iPhone und iPad gehen Mitteilungen nur, wenn Familienspuren als App auf dem Home-Bildschirm liegt: in Safari Teilen › „Zum Home-Bildschirm“, dann von dort öffnen." };
  if (!pushMoeglich()) return { art: "nein", text: "Dieses Gerät oder dieser Browser kann leider keine Mitteilungen empfangen." };
  if (Notification.permission === "denied") return { art: "verboten", text: "Mitteilungen sind für Familienspuren in den Einstellungen des Geräts ausgeschaltet. Dort unter Mitteilungen › Familienspuren erlauben." };
  const abo = Notification.permission === "granted" ? await pushAbo() : null;
  return abo ? { art: "ein", text: "✓ Auf diesem Gerät eingeschaltet – am Montag früh kommt die neue Geschichte.", abo } : { art: "aus", text: "Am Montag früh eine Nachricht, wenn die neue Geschichte der Woche da ist." };
}
async function pushStatusZeigen() {
  const st = document.getElementById("push-status");
  if (!st) return;
  const z = await pushZustand();
  st.textContent = z.text;
  const ein = document.getElementById("push-ein"), aus = document.getElementById("push-aus"), test = document.getElementById("push-test");
  if (ein) ein.hidden = z.art !== "aus";
  if (aus) aus.hidden = z.art !== "ein";
  if (test) test.hidden = z.art !== "ein";
}
async function pushEinschalten() {
  const z = await pushZustand();
  if (z.art !== "aus" && z.art !== "ein") { pushMeldung(z.text, true); await pushStatusZeigen(); return false; }
  try {
    const erlaubnis = await Notification.requestPermission();
    if (erlaubnis !== "granted") { pushMeldung("Ohne Erlaubnis kann die App keine Mitteilungen schicken.", true); await pushStatusZeigen(); return false; }
    const reg = await navigator.serviceWorker.ready;
    const abo = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushB64(PUSH_VAPID) });
    const j = abo.toJSON();
    const g = typeof geraetBeschreibung === "function" ? geraetBeschreibung() : { geraet: "", browser: "" };
    const { error } = await sb.rpc("fs_push_anmelden", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_geraet: [g.geraet, g.browser].filter(Boolean).join(" · ") });
    if (error) throw error;
    try { localStorage.setItem(PUSH_HINWEIS_WEG, "1"); } catch {}
    pushMeldung("🔔 Mitteilungen sind eingeschaltet.");
    await pushStatusZeigen();
    document.querySelectorAll(".push-hinweis").forEach((x) => x.remove());
    if (typeof nutzungMerken === "function") nutzungMerken("Mitteilungen eingeschaltet");
    return true;
  } catch (e) {
    const t = /fs_push_anmelden|function|schema cache/i.test(e?.message || "") ? "Mitteilungen sind noch nicht eingerichtet (SQL Paket 22)." : `Einschalten ging nicht: ${e?.message || e}`;
    pushMeldung(t, true); debugLog?.(`🔔 ${t}`); await pushStatusZeigen(); return false;
  }
}
async function pushAusschalten() {
  const abo = await pushAbo();
  try { if (abo) { await sb.rpc("fs_push_abmelden", { p_endpoint: abo.endpoint }); await abo.unsubscribe(); } } catch {}
  pushMeldung("Mitteilungen auf diesem Gerät ausgeschaltet.");
  await pushStatusZeigen();
}
async function pushSenden(art) {
  const { data, error } = await sb.functions.invoke(PUSH_FUNKTION, { body: { art } });
  if (error) throw error;
  return data || {};
}
function pushMeldung(t, fehler = false) {
  const m = document.getElementById("konto-meldung");
  if (m && !document.getElementById("konto-overlay")?.hidden) { m.textContent = t; m.classList.toggle("is-error", fehler); }
  else if (typeof zeigeToast === "function") zeigeToast(t);
}
document.getElementById("push-aus")?.addEventListener("click", pushAusschalten);
document.getElementById("push-test")?.addEventListener("click", async (e) => {
  e.target.disabled = true;
  try { const r = await pushSenden("test"); pushMeldung(r.gesendet ? "Testmitteilung ist unterwegs – sie sollte gleich erscheinen." : "Es wurde nichts verschickt – ist die Funktion eingerichtet?", !r.gesendet); }
  catch (err) { pushMeldung(`Test ging nicht: ${err?.message || err} (Edge Function „${PUSH_FUNKTION}“ eingerichtet?)`, true); }
  e.target.disabled = false;
});
document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-push-einschalten]")) { e.preventDefault(); void pushEinschalten(); }
  if (e.target.closest?.("[data-push-hinweis-weg]")) { try { localStorage.setItem(PUSH_HINWEIS_WEG, "1"); } catch {} e.target.closest(".push-hinweis")?.remove(); }
});
["app-user", "konto-oeffnen"].forEach((id) => document.getElementById(id)?.addEventListener("click", () => setTimeout(() => void pushStatusZeigen(), 50)));
// Kleiner Hinweis unter der Geschichte der Woche, solange noch nicht eingeschaltet (wegklickbar)
async function pushHinweisEinfuegen(ziel) {
  if (!ziel || ziel.querySelector(".push-hinweis") || zugang?.vorschau) return;
  try { if (localStorage.getItem(PUSH_HINWEIS_WEG)) return; } catch {}
  const z = await pushZustand();
  if (z.art !== "aus" && z.art !== "homescreen") return;
  const p = document.createElement("p");
  p.className = "push-hinweis";
  p.innerHTML = z.art === "aus"
    ? '🔔 Am Montag Bescheid bekommen, wenn die neue Geschichte da ist? <button type="button" class="btn btn--secondary" data-push-einschalten>Einschalten</button> <button type="button" class="btn btn--ghost" data-push-hinweis-weg>Nein danke</button>'
    : '🔔 Tipp: Als App auf dem Home-Bildschirm kann dir Familienspuren am Montag Bescheid geben, wenn die neue Geschichte da ist (Safari › Teilen › „Zum Home-Bildschirm“). <button type="button" class="btn btn--ghost" data-push-hinweis-weg>Verstanden</button>';
  ziel.appendChild(p);
}
new MutationObserver(() => { const k = document.querySelector("#chronik-inhalt .chr-geschichte"); if (k && !k.querySelector(".push-hinweis")) void pushHinweisEinfuegen(k); })
  .observe(document.getElementById("chronik-inhalt") || document.body, { childList: true, subtree: true });
// Tippen auf die Mitteilung: App öffnet die Chronik
function pushZielOeffnen(ziel = "chronik") {
  if (ziel === "aufgabe") { if (typeof aufgabeEigeneOeffnen === "function") void aufgabeEigeneOeffnen(); return; }   // v506
  document.querySelector('.tab-btn[data-tab="chronik"]')?.click();
  if (ziel === "tagesblatt" && typeof heuteVorJahrenZeigen === "function") setTimeout(() => heuteVorJahrenZeigen(), 300);   // v503
}
navigator.serviceWorker?.addEventListener?.("message", (e) => { if (e.data?.typ === "fs-ziel") { if (typeof komfortFensterZu === "function") komfortFensterZu(); pushZielOeffnen(e.data.ziel); } });
// Verwaltung (Eigentümer): wer hat eingeschaltet, sofort an alle senden
async function pushVerwaltungZeigen() {
  const info = document.getElementById("gv-push-info");
  if (!info || typeof sb === "undefined" || !sb) return;
  const { data, error } = await sb.from("push_abos").select("user_id, geraet, zuletzt_ok");
  if (error) { info.textContent = "🔔 Mitteilungen: noch nicht eingerichtet (SQL Paket 22)"; return; }
  let namen = new Map();
  try { const k = await sb.rpc("fs_konten_liste"); namen = new Map((k.data || []).map((x) => [x.user_id, x.anzeigename])); } catch {}
  const pro = new Map();
  (data || []).forEach((a) => pro.set(a.user_id, (pro.get(a.user_id) || 0) + 1));
  info.textContent = data?.length
    ? `🔔 Mitteilungen: ${data.length} ${data.length === 1 ? "Gerät" : "Geräte"} – ${[...pro].map(([u, n]) => `${namen.get(u) || "?"}${n > 1 ? ` (${n})` : ""}`).join(", ")}`
    : "🔔 Mitteilungen: noch niemand eingeschaltet";
}
document.getElementById("gv-push-alle")?.addEventListener("click", async (e) => {
  if (!window.confirm("Die Mitteilung zur Geschichte dieser Woche jetzt an alle angemeldeten Geräte senden?")) return;
  e.target.disabled = true;
  try { const r = await pushSenden("alle"); zeigeToast?.(r.geschichte ? `📣 „${r.geschichte}“ an ${r.gesendet} von ${r.geraete} Geräten gesendet` : (r.grund || "Nichts gesendet")); }
  catch (err) { zeigeToast?.(`Senden ging nicht: ${err?.message || err}`); }
  e.target.disabled = false;
});
