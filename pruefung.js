// Familienspuren – Datenprüfung (nur Eigentümer), ab Version 519
// Sucht mögliche Dubletten und unwahrscheinliche Angaben. Was als „stimmt so“ oder „verschiedene Personen“
// markiert ist (Tabelle pruef_ausnahmen, Supabase Paket 12), erscheint bei späteren Prüfungen nicht mehr.
// Dubletten lassen sich zusammenführen (Funktion fs_personen_zusammenfuehren, Paket 12). Version 519

const PRUEF_REGELN = {
  dublette:             { sym: "👥", titel: "Mögliche Dubletten", text: "Gleiche oder ähnlich geschriebene Namen (Mathies/Mathis, Leo/Leopold, Ernst Emil/Emil Ernst) und passende Geburts- oder Sterbedaten.", ok: "✓ Verschiedene Personen" },
  tod_vor_geburt:       { sym: "⛔", titel: "Tod vor der Geburt", text: "Das Sterbedatum liegt vor dem Geburtsdatum." },
  kind_nach_tod_mutter: { sym: "🕯️", titel: "Kind nach dem Tod der Mutter geboren", text: "Ein Kind ist nach dem Sterbedatum der Mutter geboren." },
  kind_nach_tod_vater:  { sym: "🕯️", titel: "Kind lange nach dem Tod des Vaters geboren", text: "Ein Kind ist mehr als 10 Monate nach dem Tod des Vaters geboren." },
  vater_alter:          { sym: "👴", titel: "Ungewöhnliches Alter des Vaters", text: "Vater bei der Geburt jünger als 16 oder älter als 65." },
  mutter_alter:         { sym: "👵", titel: "Ungewöhnliches Alter der Mutter", text: "Mutter bei der Geburt jünger als 15 oder älter als 48." },
  ehe_jung:             { sym: "💍", titel: "Sehr junge Heirat", text: "Ein Partner war bei der Heirat jünger als 15." },
  ueber_105:            { sym: "🎂", titel: "Über 105 Jahre alt geworden", text: "Lebensdauer über 105 Jahre." },
  plaus_fehler:         { sym: "⛔", titel: "Widersprüche in den Daten", text: "Aus der Plausibilitätsprüfung: Angaben, die nicht gleichzeitig stimmen können (z. B. Kind vor den Eltern geboren, Ehe nach dem Tod)." },
  plaus_warnung:        { sym: "⚠️", titel: "Ungewöhnliche Abstände", text: "Aus der Plausibilitätsprüfung: z. B. großer Altersabstand in einer Ehe. Kann stimmen – bitte prüfen." },
  ohne_sterbedatum:     { sym: "❔", titel: "Vor 1900 geboren, ohne Sterbedatum", text: "Gilt als verstorben; das Sterbedatum fehlt noch.", hinweis: true },
  verstorben_ohne_datum: { sym: "✝", titel: "Nicht mehr am Leben, Datum fehlt", text: "Als „nicht mehr am Leben“ markiert – das Sterbedatum ist noch nachzuforschen.", hinweis: true }
};
// v458: Plausibilität (Stammbaum-Prüfung) in die Datenprüfung übernehmen – nur was hier nicht schon geprüft wird
async function plausAlsFunde(d) {
  if (typeof plausBerichtAnalyse !== "function") return [];
  try { if (!treeData?.personen?.length) await loadStammbaumData(); } catch { return []; }
  const P = new Map(d.personen.map((p) => [p.id, p]));
  const doppelt = /Vater wäre|Mutter wäre|ohne Sterbedatum|liegt nach dem Tod|nach dem Tod der Mutter geboren|Monate nach dem Tod/i;   // schon eigene Regeln
  const funde = [];
  for (const b of plausBerichtAnalyse().befunde) {
    if (b.stufe === "hinweis" || doppelt.test(b.text)) continue;
    const ids = (b.personen || []).filter((id) => P.has(id));
    if (!ids.length) continue;
    const art = b.text.replace(/^[^:]*:\s*/, "").replace(/\d+/g, "#").replace(/\s+/g, " ").slice(0, 60);
    funde.push({ regel: `plaus_${b.stufe}`, schluessel: `${[...ids].sort().join(",")}|${art}`, personen: ids.map((id) => P.get(id)), details: b.text });
  }
  return funde;
}
const PRUEF_LOKAL_KEY = "fs-pruef-ausnahmen";
let pruefAusnahmen = new Map();   // "regel|schluessel" -> {notiz, geprueft_am}
let pruefAusnahmenInDb = false;
let pruefLetzte = null;

async function pruefAusnahmenLaden() {
  pruefAusnahmen = new Map();
  const { data, error } = await sb.from("pruef_ausnahmen").select("regel, schluessel, notiz, geprueft_am");
  pruefAusnahmenInDb = !error;
  if (!error) for (const a of data || []) pruefAusnahmen.set(`${a.regel}|${a.schluessel}`, a);
  else {
    try { for (const a of JSON.parse(localStorage.getItem(PRUEF_LOKAL_KEY) || "[]")) pruefAusnahmen.set(`${a.regel}|${a.schluessel}`, a); } catch {}
  }
}
async function pruefAusnahmeSetzen(regel, schluessel, notiz = null) {
  const eintrag = { regel, schluessel, notiz, geprueft_am: new Date().toISOString() };
  if (pruefAusnahmenInDb) {
    const { error } = await sb.from("pruef_ausnahmen").upsert({ regel, schluessel, notiz }, { onConflict: "regel,schluessel" });
    if (error) throw error;
  } else {
    pruefAusnahmen.set(`${regel}|${schluessel}`, eintrag);
    try { localStorage.setItem(PRUEF_LOKAL_KEY, JSON.stringify([...pruefAusnahmen.values()])); } catch {}
    return;
  }
  pruefAusnahmen.set(`${regel}|${schluessel}`, eintrag);
}
async function pruefAusnahmeAufheben(regel, schluessel) {
  if (pruefAusnahmenInDb) {
    const { error } = await sb.from("pruef_ausnahmen").delete().eq("regel", regel).eq("schluessel", schluessel);
    if (error) throw error;
  }
  pruefAusnahmen.delete(`${regel}|${schluessel}`);
  if (!pruefAusnahmenInDb) { try { localStorage.setItem(PRUEF_LOKAL_KEY, JSON.stringify([...pruefAusnahmen.values()])); } catch {} }
}

// ---------- Regeln ----------
function datenPruefen(d) {
  const P = new Map(d.personen.map((p) => [p.id, p]));
  const funde = [];
  const neu = (regel, schluessel, personen, details) => funde.push({ regel, schluessel: String(schluessel), personen: personen.filter(Boolean), details });
  const n = (x) => PersonSuche.normalisiere(x || "");
  const vollDatum = (v) => (v && String(v).length >= 10 ? String(v).slice(0, 10) : null);
  const alterBei = (geb, ereignis) => {   // in Jahren, aus vollem Datum oder Jahr
    const g = chrDatum(geb?.geburtsdatum), e = chrDatum(ereignis);
    if (g && e) return chrJahre(g, e);
    const gj = chrGebJahr(geb), ej = typeof ereignis === "number" ? ereignis : chrJahr(ereignis);
    return gj && ej ? ej - gj : null;
  };
  const aktuell = new Date().getFullYear();

  // Dubletten
  const nachnamen = (p) => new Set([n(p.nachname), n(p.Ledigenname)].filter(Boolean));
  // v453: Schreibvarianten zählen als gleich (Mathies/Mathis, Reiner/Rainer, Leo/Leopold, Theres/Theresia)
  const lev = (x, y) => { let v = Array.from({ length: y.length + 1 }, (_, i) => i); for (let i = 1; i <= x.length; i++) { const w = [i]; for (let j = 1; j <= y.length; j++) w[j] = Math.min(v[j] + 1, w[j - 1] + 1, v[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)); v = w; } return v[y.length]; };
  const aehnlich = (x, y) => { if (x === y) return true; const k = Math.min(x.length, y.length);
    if (k === 1) return x[0] === y[0]; /* Abkürzung „M. Rosina“ = „Maria Rosina“ */ if (k >= 3 && (x.startsWith(y) || y.startsWith(x))) return true; const dd = Math.abs(x.length - y.length) <= 2 ? lev(x, y) : 9; return (dd <= 1 && k >= 4) || (dd <= 2 && k >= 6); };
  const passt = (a, b) => { const A = nachnamen(a), B = nachnamen(b); if (!A.size || !B.size) return true; for (const x of A) for (const y of B) if (aehnlich(x, y)) return true; return false; };
  // „Anna“ und „Anna Maria“ passen zusammen, „Maria Franziska“ und „Maria Berta“ nicht (oft Zwillinge);
  // die Reihenfolge ist egal („Ernst Emil“ = „Emil Ernst“)
  const vornamePasst = (a, b) => { const A = n(a.vorname).split(/[\s.\-]+/).filter(Boolean), B = n(b.vorname).split(/[\s.\-]+/).filter(Boolean); const [k, g] = A.length <= B.length ? [A, B] : [B, A]; return k.length > 0 && k.every((t) => g.some((u) => aehnlich(t, u))); };
  const gruppen = new Map();
  const merke = (k, p) => { if (!gruppen.has(k)) gruppen.set(k, []); if (!gruppen.get(k).includes(p)) gruppen.get(k).push(p); };
  for (const p of d.personen) {
    if (!n(p.vorname)) continue;
    const gd = vollDatum(p.geburtsdatum), td = vollDatum(p.sterbedatum);
    // nach Datum gruppieren (Vornamen werden danach verglichen) – so fallen auch andere Reihenfolgen und Schreibweisen auf
    if (td) merke(`t|${td}`, p);
    if (gd) merke(`g|${gd}`, p);
    const gj = chrGebJahr(p), tj = chrTodJahr(p);
    if (gj && tj) merke(`j|${gj}|${tj}`, p);
  }
  const partnerVon = new Map();
  for (const f of d.familien) { for (const [x, y] of [[f.partner_a_id, f.partner_b_id], [f.partner_b_id, f.partner_a_id]]) if (x && y) { if (!partnerVon.has(x)) partnerVon.set(x, new Set()); partnerVon.get(x).add(y); } }
  const wurzel = new Map(); const finde = (x) => { while (wurzel.get(x) !== x) { wurzel.set(x, wurzel.get(wurzel.get(x))); x = wurzel.get(x); } return x; };
  for (const liste of gruppen.values()) {
    if (liste.length < 2) continue;
    for (let i = 0; i < liste.length; i++) for (let j = i + 1; j < liste.length; j++) {
      const a = liste[i], b = liste[j];
      if (a.id === b.id || !passt(a, b) || !vornamePasst(a, b) || partnerVon.get(a.id)?.has(b.id)) continue;
      // v453: widersprüchliche Daten = verschiedene Personen
      const gA = vollDatum(a.geburtsdatum), gB = vollDatum(b.geburtsdatum), tA = vollDatum(a.sterbedatum), tB = vollDatum(b.sterbedatum);
      // Ausnahme: ein Datum stimmt auf den Tag genau und der Vorname ist identisch (ein Datum vermutlich verlesen)
      const genauGleich = ((gA && gA === gB) || (tA && tA === tB)) && n(a.vorname) === n(b.vorname);
      if (!genauGleich) {
        if ((gA && gB && gA !== gB) || (tA && tB && tA !== tB)) continue;
        const gjA = chrGebJahr(a), gjB = chrGebJahr(b), tjA = chrTodJahr(a), tjB = chrTodJahr(b);
        if ((gjA && gjB && Math.abs(gjA - gjB) > 1) || (tjA && tjB && Math.abs(tjA - tjB) > 1)) continue;
      }
      if (a.geschlecht && b.geschlecht && a.geschlecht !== b.geschlecht) continue;
      for (const x of [a.id, b.id]) if (!wurzel.has(x)) wurzel.set(x, x);
      wurzel.set(finde(a.id), finde(b.id));
    }
  }
  const dGruppen = new Map();
  for (const id of wurzel.keys()) { const r = finde(id); if (!dGruppen.has(r)) dGruppen.set(r, []); dGruppen.get(r).push(P.get(id)); }
  for (const g of dGruppen.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    neu("dublette", g.map((p) => p.id).join(","), g, `${g.length} Einträge`);
  }

  // Eltern–Kind
  const kinderVon = new Map();
  for (const k of d.kinder) { if (!kinderVon.has(k.familie_id)) kinderVon.set(k.familie_id, []); kinderVon.get(k.familie_id).push(P.get(k.kind_id)); }
  const vaterFund = new Map(), mutterFund = new Map(), nachMutter = new Map(), nachVater = new Map();
  const sammle = (map, eltern, kind, text) => { if (!map.has(eltern.id)) map.set(eltern.id, { eltern, kinder: [] }); map.get(eltern.id).kinder.push({ kind, text }); };
  for (const f of d.familien) {
    const kinder = (kinderVon.get(f.id) || []).filter(Boolean);
    if (!kinder.length) continue;
    for (const e of [P.get(f.partner_a_id), P.get(f.partner_b_id)].filter(Boolean)) {
      const mann = chrMann(e), frau = chrFrau(e);
      for (const k of kinder) {
        const kgeb = k.geburtsdatum || chrGebJahr(k);
        if (!kgeb) continue;
        const alter = alterBei(e, k.geburtsdatum || chrGebJahr(k));
        if (alter !== null) {
          if (mann && (alter < 16 || alter > 65)) sammle(vaterFund, e, k, `${Math.floor(alter)} Jahre bei Geburt`);
          if (frau && (alter < 15 || alter > 48)) sammle(mutterFund, e, k, `${Math.floor(alter)} Jahre bei Geburt`);
        }
        const tod = chrDatum(e.sterbedatum), kd = chrDatum(k.geburtsdatum);
        const tj = chrTodJahr(e), kj = chrGebJahr(k);
        if (frau && ((tod && kd && kd > tod) || (!(tod && kd) && tj && kj && kj > tj))) sammle(nachMutter, e, k, `Mutter gestorben ${e.sterbedatum || tj}`);
        if (mann && ((tod && kd && (kd - tod) > 300 * 86400000) || (!(tod && kd) && tj && kj && kj > tj + 1))) sammle(nachVater, e, k, `Vater gestorben ${e.sterbedatum || tj}`);
      }
    }
  }
  for (const [map, regel] of [[vaterFund, "vater_alter"], [mutterFund, "mutter_alter"], [nachMutter, "kind_nach_tod_mutter"], [nachVater, "kind_nach_tod_vater"]]) {
    for (const { eltern, kinder } of map.values()) neu(regel, eltern.id, [eltern, ...kinder.map((x) => x.kind)], kinder.map((x) => `${chrName(x.kind)}: ${x.text}`).join(" · "));
  }

  // Einzelpersonen
  for (const p of d.personen) {
    const g = chrDatum(p.geburtsdatum), t = chrDatum(p.sterbedatum), gj = chrGebJahr(p), tj = chrTodJahr(p);
    if ((g && t && t < g) || (!(g && t) && gj && tj && tj < gj)) neu("tod_vor_geburt", p.id, [p], `geboren ${p.geburtsdatum || gj}, gestorben ${p.sterbedatum || tj}`);
    if (gj && tj && tj - gj > 105) neu("ueber_105", p.id, [p], `${tj - gj} Jahre`);
    if (gj && gj < 1900 && !tj && !(typeof todesumstandText === "function" && todesumstandText(p))) neu("ohne_sterbedatum", p.id, [p], `geboren ${p.geburtsdatum || gj}`);
    if (p.todesumstand === "verstorben" && !tj) neu("verstorben_ohne_datum", p.id, [p], [gj ? `geboren ${p.geburtsdatum || gj}` : "", String(p.todesumstand_text || "").trim()].filter(Boolean).join(" · ") || "ohne weitere Angaben");   // v504
  }
  // Heirat
  for (const f of d.familien) {
    if (!f.beginn) continue;
    for (const e of [P.get(f.partner_a_id), P.get(f.partner_b_id)].filter(Boolean)) {
      const a = alterBei(e, f.beginn);
      if (a !== null && a < 15) { neu("ehe_jung", f.id, [P.get(f.partner_a_id), P.get(f.partner_b_id)], `${chrName(e)}: ${Math.floor(a)} Jahre bei der Heirat (${f.beginn})`); break; }
    }
  }
  return funde;
}

// ---------- Anzeige ----------
async function datenpruefungZeigen(neuLaden = false) {
  const box = document.getElementById("pruef-box"), ziel = document.getElementById("pruef-ergebnis"), meldung = document.getElementById("pruef-meldung");
  if (!box || !ziel) return;
  if (!rolleIstEigentuemer()) { box.hidden = true; return; }
  box.hidden = false;
  meldung.textContent = "Prüfe …";
  try {
    const [d] = await Promise.all([chronikDatenLaden(neuLaden), pruefAusnahmenLaden()]);
    pruefLetzte = { d, funde: [...datenPruefen(d), ...(await plausAlsFunde(d))] };
  } catch (e) { meldung.textContent = `Prüfung nicht möglich: ${e.message || e}`; return; }
  pruefRendern();
}

function pruefRendern() {
  const ziel = document.getElementById("pruef-ergebnis"), meldung = document.getElementById("pruef-meldung");
  const alle = document.getElementById("pruef-alle")?.checked;
  const { funde } = pruefLetzte;
  const offen = funde.filter((f) => !pruefAusnahmen.has(`${f.regel}|${f.schluessel}`));
  const gezeigt = alle ? funde : offen;
  const echte = offen.filter((f) => !PRUEF_REGELN[f.regel].hinweis).length;
  meldung.textContent = `${echte} offene ${echte === 1 ? "Auffälligkeit" : "Auffälligkeiten"} · ${funde.length - offen.length} als geprüft markiert${pruefAusnahmenInDb ? "" : " · Markierungen nur auf diesem Gerät (Supabase Paket 12 fehlt)"}`;
  const nachRegel = Object.keys(PRUEF_REGELN).map((r) => [r, gezeigt.filter((f) => f.regel === r)]).filter(([, l]) => l.length);
  ziel.innerHTML = nachRegel.length ? nachRegel.map(([r, liste]) => {
    const R = PRUEF_REGELN[r];
    return `<details class="pruef-gruppe"${!R.hinweis && liste.length <= 15 ? " open" : ""}>
      <summary>${R.sym} ${chrEsc(R.titel)} <span class="pruef-zahl">${liste.length}</span></summary>
      <p class="pruef-erklaerung">${chrEsc(R.text)}</p>
      <ul class="pruef-liste">${liste.slice(0, 300).map((f) => {
        const markiert = pruefAusnahmen.get(`${f.regel}|${f.schluessel}`);
        return `<li class="pruef-fund${markiert ? " is-geprueft" : ""}" data-regel="${chrEsc(f.regel)}" data-schluessel="${chrEsc(f.schluessel)}">
          <div class="pruef-personen">${f.personen.slice(0, f.regel === "dublette" || f.regel.startsWith("plaus_") ? 10 : 1).map((p) => chrLink(p)).join(f.regel === "dublette" || f.regel.startsWith("plaus_") ? "<br>" : "")}</div>
          <div class="pruef-details">${chrEsc(f.details || "")}${markiert ? `<br><small>✓ geprüft ${chrEsc(new Date(markiert.geprueft_am).toLocaleDateString("de-AT"))}${markiert.notiz ? ` – ${chrEsc(markiert.notiz)}` : ""}</small>` : ""}</div>
          <div class="pruef-knoepfe">${markiert
            ? `<button type="button" class="btn btn--ghost" data-pruef="aufheben">↩ Markierung aufheben</button>`
            : `${f.regel === "dublette" ? `<button type="button" class="btn btn--primary" data-pruef="zusammen">Zusammenführen …</button>` : ""}<button type="button" class="btn btn--secondary" data-pruef="ok">${chrEsc(R.ok || "✓ Stimmt so")}</button>`}</div>
        </li>`;
      }).join("")}</ul>${liste.length > 300 ? `<p class="pruef-erklaerung">… und ${liste.length - 300} weitere</p>` : ""}
    </details>`;
  }).join("") : `<p class="pruef-erklaerung">Keine offenen Auffälligkeiten. 👍</p>`;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-pruef]");
  if (!b) return;
  const li = b.closest(".pruef-fund"); if (!li) return;
  const regel = li.dataset.regel, schluessel = li.dataset.schluessel;
  const meldung = document.getElementById("pruef-meldung");
  try {
    if (b.dataset.pruef === "ok") {
      const notiz = prompt("Geprüft – kurze Notiz (freiwillig), z. B. „lt. Taufbuch richtig“:", "");
      if (notiz === null) return;
      b.disabled = true;
      await pruefAusnahmeSetzen(regel, schluessel, notiz.trim() || null);
      pruefRendern();
    } else if (b.dataset.pruef === "aufheben") {
      b.disabled = true;
      await pruefAusnahmeAufheben(regel, schluessel);
      pruefRendern();
    } else if (b.dataset.pruef === "zusammen") {
      zusammenfuehrenDialog(schluessel.split(","));
    }
  } catch (err) { meldung.textContent = `Fehler: ${err.message || err}`; b.disabled = false; }
});
document.getElementById("pruef-alle")?.addEventListener("change", () => { if (pruefLetzte) pruefRendern(); });
document.getElementById("pruef-neu")?.addEventListener("click", () => datenpruefungZeigen(true));
document.querySelector('.tab-btn[data-tab="verlauf"]')?.addEventListener("click", () => { if (rolleIstEigentuemer()) void datenpruefungZeigen(false); });   // v458: Bereich „Verwaltung“

// ---------- Zusammenführen ----------
// v455: Zusammenführen auch von Hand – aus „Person bearbeiten“ eine zweite Person suchen
function manuellZusammenfuehren(personId) {
  const ich = (personenCache || []).find((p) => p.id === personId);
  if (!ich) return;
  const f = komfortFenster(`
    <h2 class="tour-titel">👥 Zusammenführen mit …</h2>
    <p class="neuerungen-klein">Welche Person ist dieselbe wie <strong>${chrEsc(PersonSuche.label(ich))}</strong>? Name oder Datum eingeben.</p>
    <input type="search" id="zf-suche" class="search-input" placeholder="z. B. Hanni Panholzer" autocomplete="off" style="width:100%;font-size:16px;">
    <div id="zf-treffer" class="zf-treffer"></div>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-zf="abbrechen">Abbrechen</button></div>`, { klasse: "komfort-fenster--zf" });
  const eingabe = f.querySelector("#zf-suche"), liste = f.querySelector("#zf-treffer");
  const zeigen = () => {
    const q = eingabe.value.trim();
    if (q.length < 2) { liste.innerHTML = `<p class="neuerungen-klein">Mindestens zwei Zeichen eingeben.</p>`; return; }
    const treffer = personenCache.filter((p) => p.id !== personId && PersonSuche.trifft(p, q)).sort(PersonSuche.sort).slice(0, 15);
    liste.innerHTML = treffer.length
      ? treffer.map((p) => `<button type="button" class="btn btn--secondary btn--full zf-wahl" data-id="${chrEsc(p.id)}" style="justify-content:flex-start;margin:4px 0;text-align:left;">${chrEsc(PersonSuche.label(p))}</button>`).join("")
      : `<p class="neuerungen-klein">Keine Person gefunden.</p>`;
  };
  eingabe.addEventListener("input", zeigen);
  eingabe.value = [ich.vorname, ich.nachname].filter(Boolean).join(" ");
  zeigen();
  setTimeout(() => eingabe.focus(), 50);
  f.querySelector('[data-zf="abbrechen"]').addEventListener("click", () => komfortFensterZu());
  liste.addEventListener("click", async (e) => {
    const b = e.target.closest(".zf-wahl"); if (!b) return;
    liste.innerHTML = `<p class="neuerungen-klein">Daten werden geladen …</p>`;
    try {
      const d = await chronikDatenLaden(true);
      pruefLetzte = { d, funde: pruefLetzte?.funde || [] };
      komfortFensterZu();
      zusammenfuehrenDialog([personId, b.dataset.id], {
        nachher: (bleibt) => { const ov = document.getElementById("detail-overlay"); if (ov) ov.hidden = true; if (typeof openPersonDetail === "function") openPersonDetail(bleibt); }
      });
    } catch (err) { liste.innerHTML = `<p class="neuerungen-klein">Fehler: ${chrEsc(err.message || String(err))}</p>`; }
  });
}
document.getElementById("d-merge-person-btn")?.addEventListener("click", () => {
  if (!rolleIstEigentuemer()) return;
  if (typeof currentDetailPersonId !== "undefined" && currentDetailPersonId) manuellZusammenfuehren(currentDetailPersonId);
});

function zusammenfuehrenDialog(ids, { nachher = null } = {}) {
  const d = pruefLetzte?.d; if (!d) return;
  const ps = ids.map((id) => d.personen.find((p) => p.id === id)).filter(Boolean);
  if (ps.length < 2) return;
  const anzahl = (p) => ({
    ehen: d.familien.filter((f) => f.partner_a_id === p.id || f.partner_b_id === p.id).length,
    kindVon: d.kinder.filter((k) => k.kind_id === p.id).length,
    stationen: d.stationen.filter((s) => s.personen_id === p.id).length
  });
  const fuelle = (p) => Object.entries(p).filter(([k, v]) => v !== null && v !== "" && !["id", "created_at", "erstellt_am", "import_id"].includes(k)).length;
  const punkte = (p) => { const a = anzahl(p); return fuelle(p) + 2 * (a.ehen + a.kindVon + a.stationen); };
  const vorschlag = [...ps].sort((a, b) => punkte(b) - punkte(a))[0].id;
  const FELDER = [["vorname", "Vorname"], ["nachname", "Nachname"], ["Ledigenname", "Ledigenname"], ["geschlecht", "Geschlecht"], ["geburtsdatum", "Geburt"], ["geburtsjahr", "Geburtsjahr"], ["geburtsmonat", "Geburtsmonat"], ["sterbedatum", "Tod"], ["sterbejahr", "Sterbejahr"], ["sterbemonat", "Sterbemonat"], ["herkunft_quelle", "Quelle"], ["taufbuch_link", "Taufbuch"], ["sterbebuch_link", "Sterbebuch"], ["Notiz", "Notiz"]];
  const zelle = (p, k) => { const v = p[k]; if (v === null || v === undefined || v === "") return "<td class='zf-leer'>–</td>"; const s = String(v); const anders = ps.some((q) => q[k] && String(q[k]) !== s); return `<td${anders ? " class='zf-anders'" : ""}>${chrEsc(/link/.test(k) ? "✓ vorhanden" : s.length > 80 ? s.slice(0, 77) + " …" : s)}</td>`; };
  const f = komfortFenster(`
    <h2 class="tour-titel">👥 Personen zusammenführen</h2>
    <p class="neuerungen-klein">Wähle, welcher Eintrag <strong>bleibt</strong>. Alle Verknüpfungen (Ehen, Kinder, Eltern, Fotos, Wohnstationen, Berufe …) wandern dorthin, leere Felder werden ergänzt, <span class="zf-anders-muster">abweichende Angaben</span> kommen in die Notiz. Der andere Eintrag landet im Papierkorb.</p>
    <div class="zf-tabelle-rahmen"><table class="zf-tabelle">
      <tr><th></th>${ps.map((p) => `<th><label><input type="radio" name="zf-bleibt" value="${chrEsc(p.id)}"${p.id === vorschlag ? " checked" : ""}> bleibt</label></th>`).join("")}</tr>
      ${FELDER.filter(([k]) => ps.some((p) => p[k])).map(([k, l]) => `<tr><th>${l}</th>${ps.map((p) => zelle(p, k)).join("")}</tr>`).join("")}
      <tr><th>Ehen</th>${ps.map((p) => `<td>${anzahl(p).ehen}</td>`).join("")}</tr>
      <tr><th>Eltern bekannt</th>${ps.map((p) => `<td>${anzahl(p).kindVon ? "ja" : "–"}</td>`).join("")}</tr>
      <tr><th>Wohnstationen</th>${ps.map((p) => `<td>${anzahl(p).stationen}</td>`).join("")}</tr>
    </table></div>
    <p class="neuerungen-klein" id="zf-meldung">${papierkorbAktiv ? "" : "⚠️ Der Papierkorb (Paket 11) ist nicht eingerichtet – der zweite Eintrag wäre endgültig weg."}</p>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-zf="abbrechen">Abbrechen</button><button type="button" class="btn btn--primary" data-zf="los">Zusammenführen</button></div>`, { klasse: "komfort-fenster--zf" });
  f.querySelector('[data-zf="abbrechen"]').addEventListener("click", () => komfortFensterZu());
  f.querySelector('[data-zf="los"]').addEventListener("click", async (e) => {
    const bleibt = f.querySelector('input[name="zf-bleibt"]:checked')?.value;
    const weg = ps.map((p) => p.id).filter((id) => id !== bleibt);
    const m = f.querySelector("#zf-meldung");
    e.currentTarget.disabled = true; m.textContent = "Führe zusammen …";
    try {
      for (const w of weg) {
        // v515: Berufe zuerst zur bleibenden Person (die Datenbank-Funktion kennt die neue Tabelle nicht)
        { const { error: be } = await sb.from("person_berufe").update({ personen_id: bleibt }).eq("personen_id", w);
          if (be && !tabelleFehlt(be)) throw be; }
        const { error } = await sb.rpc("fs_personen_zusammenfuehren", { behalten: bleibt, weg: w });
        if (error) throw error;
      }
      await zusammenfuehrenMonatErgaenzen(bleibt, ps.filter((p) => p.id !== bleibt));   // v459
      komfortFensterZu();
      await personenNachSpeichern();
      if (nachher) { nachher(bleibt); return; }
      await datenpruefungZeigen(true);
      document.getElementById("pruef-meldung").textContent = `Zusammengeführt ✓ – ${weg.length + 1} Einträge sind jetzt einer. ` + document.getElementById("pruef-meldung").textContent;
    } catch (err) {
      m.textContent = /fs_personen_zusammenfuehren|function|schema cache/i.test(err.message || "") ? "Das Zusammenführen ist in der Datenbank noch nicht eingerichtet (Supabase Paket 12)." : `Fehler: ${err.message || err}`;
      e.currentTarget.disabled = false;
    }
  });
}

// v457/v458: Sprungleiste im Bereich „Verwaltung“ – Lücken & Inseln starten beim Anspringen gleich
document.querySelector(".pruefen-nav")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-pruefen-zu]"); if (!b) return;
  const ziel = document.getElementById(b.dataset.pruefenZu);
  if (b.dataset.pruefenZu === "pruefen-plaus" && document.getElementById("tree-plaus-panel")?.hidden) document.getElementById("tree-plaus-open")?.click();
  if (b.dataset.pruefenZu === "pruefen-luecken" && document.getElementById("tree-luecken-panel")?.hidden) document.getElementById("tree-luecken-open")?.click();
  if (ziel && typeof vwBereichSetzen === "function") vwBereichSetzen(ziel, true);   // v483: Sprung klappt den Bereich auf
  ziel?.scrollIntoView({ behavior: "smooth", block: "start" });
});

// v458: „Alles durchsuchen“ direkt aus dem Bestand (gleiche Suche wie in der Chronik)
function allesDurchsuchenFenster(start = "") {
  const f = komfortFenster(`
    <h2 class="tour-titel">🔎 Alles durchsuchen</h2>
    <input type="search" id="alles-feld" class="search-input" placeholder="z. B. gefallen, Lawine, 1910, Innerberg 21, Amerika …" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search" style="width:100%;font-size:16px;">
    <p class="neuerungen-klein">Namen, Todesumstand, Notizen, Häuser, Lebensjahre und Zeitgeschehen. „gefallen“ findet auch „vermisst“; Jahre, Zeiträume („1914-1918“), „geboren 1900“, „Frauen“ grenzen ein.</p>
    <div id="alles-ergebnis" class="chr-suche-ergebnis"></div>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-alles="zu">Schließen</button></div>`, { klasse: "komfort-fenster--alles" });
  const feld = f.querySelector("#alles-feld"), ziel = f.querySelector("#alles-ergebnis");
  let timer = null, lauf = 0;
  const suchen = async () => {
    const q = feld.value, nr = ++lauf;
    if (!q.trim()) { ziel.innerHTML = ""; return; }
    try {
      const d = await chronikDatenLaden(false);
      if (typeof berufeAlleLaden === "function") await berufeAlleLaden();   // v515: Berufe mit durchsuchen
      if (nr !== lauf) return;
      allgSucheRendern(allgemeineSuche(d, q, { leser: typeof zugang !== "undefined" && zugang?.rolle === "leser" }), ziel, q);
    } catch (err) { ziel.innerHTML = `<p class="chr-suche-summe">Suche nicht möglich: ${chrEsc(err.message || err)}</p>`; }
  };
  feld.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(suchen, feld.value ? 220 : 0); });
  f.querySelector('[data-alles="zu"]').addEventListener("click", () => komfortFensterZu());
  // Person antippen: Fenster schließen, Person öffnen (das Öffnen übernimmt der allgemeine .chr-link-Klick)
  ziel.addEventListener("click", (e) => { if (e.target.closest(".chr-link")) komfortFensterZu(); });
  feld.value = start;
  if (start.trim()) suchen();
  setTimeout(() => feld.focus(), 50);
}
document.getElementById("alles-suchen-btn")?.addEventListener("click", () => allesDurchsuchenFenster(document.getElementById("search-input")?.value || ""));

// v459: Monat bei Geburt/Tod (Paket 14) beim Zusammenführen mitnehmen – nur ein leerer Monat wird ergänzt,
// und nur wenn das Jahr des bleibenden Eintrags gleich ist und kein genaues Datum vorliegt (wie „leere Felder ergänzen“).
async function zusammenfuehrenMonatErgaenzen(bleibtId, wegPersonen) {
  if (!monatSpaltenVorhanden || !wegPersonen.length) return;
  try {
    const { data: jetzt, error } = await sb.from("personen").select("id, geburtsdatum, geburtsjahr, geburtsmonat, sterbedatum, sterbejahr, sterbemonat").eq("id", bleibtId).maybeSingle();
    if (error || !jetzt) return;
    const aenderung = {};
    for (const [d, j, m] of [["geburtsdatum", "geburtsjahr", "geburtsmonat"], ["sterbedatum", "sterbejahr", "sterbemonat"]]) {
      if (jetzt[d] || jetzt[m] || !jetzt[j]) continue;
      const quelle = wegPersonen.find((p) => !p[d] && p[m] && Number(p[j]) === Number(jetzt[j]));
      if (quelle) aenderung[m] = quelle[m];
    }
    if (Object.keys(aenderung).length) {
      const { error: ue } = await sb.from("personen").update(aenderung).eq("id", bleibtId);
      if (ue) debugLog(`⚠️ Monat beim Zusammenführen: ${ue.message}`);
    }
  } catch (err) { debugLog(`⚠️ Monat beim Zusammenführen: ${err.message || err}`); }
}

/* ===================== v475: Nutzung erfassen (Paket 15) – nur der Eigentümer sieht die Auswertung ===================== */
// Je Sitzung EINE Zeile: Dauer, Sekunden je Bereich, Zähler je Funktion. Keine Personen, keine Suchbegriffe, keine IP.
// Geschrieben wird beim Wegschalten/Verlassen und spätestens alle 5 Minuten (Aktualisieren derselben Zeile).
const NUTZUNG = (() => {
  const AUS_KEY = "fs-nutzung-aus-bis";       // Tabelle fehlt → einen Tag lang nicht mehr versuchen
  const TAKT = 5;                              // Sekunden
  const RUHE = 120;                            // ohne Bedienung länger als 2 Minuten → nicht mitzählen
  const sitzung = (crypto?.randomUUID?.() || `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`).replace(/-/g, "").slice(0, 32);
  const beginn = new Date().toISOString();
  const bereiche = {}, funktionen = {};
  let dauer = 0, letzteBedienung = Date.now(), angelegt = false, schreibtGerade = false, geaendertSeitSchreiben = false, letztesSchreiben = Date.now();
  const aus = () => { try { return Number(localStorage.getItem(AUS_KEY) || 0) > Date.now(); } catch { return false; } };
  function bereichJetzt() {
    if (document.getElementById("person-view-overlay") && !document.getElementById("person-view-overlay").hidden) return "Personenansicht";
    if (document.querySelector("#komfort-overlay:not([hidden]) .komfort-fenster--heute")) return "Tagesblatt";
    const t = document.querySelector(".tab-btn.is-active");
    return (t?.textContent || "Start").trim().slice(0, 30);
  }
  function zaehle(name) { if (!name) return; funktionen[name] = Math.min(9999, (funktionen[name] || 0) + 1); geaendertSeitSchreiben = true; }
  ["pointerdown", "keydown", "wheel", "touchstart"].forEach((ev) => document.addEventListener(ev, () => { letzteBedienung = Date.now(); }, { passive: true, capture: true }));
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - letzteBedienung > RUHE * 1000) return;
    const b = bereichJetzt();
    bereiche[b] = (bereiche[b] || 0) + TAKT; dauer += TAKT; geaendertSeitSchreiben = true;
    if (Date.now() - letztesSchreiben > 5 * 60 * 1000) void schreiben();
  }, TAKT * 1000);
  // Funktionen über Klicks erkennen (nur Art der Funktion, nie Inhalte)
  const KLICKS = [
    ["#pv-vorlesen", "Vorlesen"], ["#pv-melden", "Meldung geöffnet"], ["#pv-ich-weg", "Wie sind wir verwandt?"], ["#pv-edit", "Bearbeiten geöffnet"],
    ["[data-tb-schritt]", "Tagesblatt geblättert"], ["#pv-zeit-details > summary", "Zeitgeschehen aufgeklappt"], [".tb-holz > summary", "Alte Regeln aufgeklappt"],
    [".chr-link", "Person aus Chronik/Tagesblatt"], ["#chronik-tagesblatt", "Tagesblatt geöffnet"], ["#tree-ohne-toggle", "Stammbaum: ohne Datenblatt"],
    ["#tree-view-classic", "Stammbaum: Familie"], ["#tree-view-cards", "Stammbaum: Generationen"], ["#tree-view-pedigree", "Stammbaum: Ahnentafel"], ["#tree-view-descendants", "Stammbaum: Nachkommen"],
    ["#tree-luecken-open", "Lücken & Inseln"], ["#app-zurueck", "Zurück-Knopf"], ["#alles-suchen-btn", "Allgemeine Suche"],
    ["[data-rel-person]", "Stammbaum: Karte angetippt"], [".tab-btn", null],
  ];
  document.addEventListener("click", (e) => {
    for (const [sel, name] of KLICKS) {
      const el = e.target.closest?.(sel);
      if (!el) continue;
      zaehle(name || `Reiter: ${(el.textContent || "").trim().slice(0, 20)}`);
      break;
    }
  }, { capture: true });
  const einmal = new Set();
  document.addEventListener("input", (e) => {
    const id = e.target?.id || "";
    const name = id === "search-input" ? "Suche im Bestand" : id === "chr-suche-feld" ? "Suche in der Chronik" : id === "tree-person-search" ? "Suche im Stammbaum" : "";
    if (name && !einmal.has(name)) { einmal.add(name); zaehle(name); }   // je Sitzung einmal – Suchbegriffe werden nie gespeichert
  }, { capture: true });
  document.addEventListener("change", (e) => { if (e.target?.id === "personen-sortierung") zaehle(`Sortierung: ${e.target.selectedOptions?.[0]?.textContent?.trim().slice(0, 30) || e.target.value}`); }, { capture: true });
  // Wichtige Aufrufe direkt mitzählen (auch wenn sie nicht über einen Klick kommen)
  function umhuellen(fnName, name) {
    const alt = window[fnName];
    if (typeof alt !== "function" || alt.__nutzung) return;
    const neu = function (...args) { zaehle(name); return alt.apply(this, args); };
    neu.__nutzung = true;
    window[fnName] = neu;
  }
  setTimeout(() => { umhuellen("openPersonDetail", "Person angesehen"); umhuellen("heuteVorJahrenZeigen", "Tagesblatt angezeigt"); }, 0);

  async function schreiben() {
    if (schreibtGerade || !geaendertSeitSchreiben || dauer < TAKT) return;
    if (aus() || typeof sb === "undefined" || !sb) return;
    if ((typeof zugang !== "undefined" && zugang?.vorschau) || (typeof offlineModus !== "undefined" && offlineModus)) return;
    schreibtGerade = true; geaendertSeitSchreiben = false; letztesSchreiben = Date.now();
    try {
      const g = typeof geraetBeschreibung === "function" ? geraetBeschreibung() : { geraet: "" };
      const zeile = {
        sitzung, beginn, dauer_s: Math.min(86400, dauer),
        rolle: (typeof zugang !== "undefined" && (zugang?.echteRolle || zugang?.rolle)) || null,
        geraet: `${g.geraet || ""}${g.app ? " (App)" : ""}`.slice(0, 40),
        app_version: String(typeof APP_VERSION !== "undefined" ? APP_VERSION : "").slice(0, 10),
        bereiche, funktionen, aktualisiert: new Date().toISOString(),
      };
      const { error } = await sb.from("nutzung").upsert(zeile, { onConflict: "user_id,sitzung", ignoreDuplicates: false });
      if (error) {
        if (/does not exist|relation|schema cache|nutzung/i.test(error.message || "")) { try { localStorage.setItem(AUS_KEY, String(Date.now() + 86400000)); } catch {} }
        debugLog?.(`ℹ️ Nutzung: ${error.message}`);
        geaendertSeitSchreiben = true;
      } else angelegt = true;
    } catch (err) { debugLog?.(`ℹ️ Nutzung: ${err.message || err}`); geaendertSeitSchreiben = true; }
    finally { schreibtGerade = false; }
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void schreiben(); });
  window.addEventListener("pagehide", () => { void schreiben(); });
  return { zaehle, schreiben, stand: () => ({ sitzung, dauer, bereiche: { ...bereiche }, funktionen: { ...funktionen }, angelegt }) };
})();

// ---- Auswertung in der Verwaltung (nur Eigentümer) ----
async function nutzungAuswertungZeigen() {
  const ziel = document.getElementById("nutzung-auswertung");
  if (!ziel) return;
  const tage = Number(document.getElementById("nutzung-zeitraum")?.value || 30);
  ziel.innerHTML = '<p class="capture-status">Wird geladen …</p>';
  const seit = new Date(Date.now() - tage * 86400000).toISOString();
  const [nr, bp] = await Promise.all([
    sb.from("nutzung").select("user_id, beginn, dauer_s, rolle, geraet, bereiche, funktionen").gte("beginn", seit).order("beginn", { ascending: false }).limit(5000),
    sb.from("benutzerprofil").select("user_id, anzeigename"),
  ]);
  if (nr.error) {
    ziel.innerHTML = `<p class="capture-status">${/does not exist|relation|schema cache/i.test(nr.error.message) ? "Die Nutzungserfassung ist noch nicht eingerichtet (SQL Paket 15 ausführen)." : `Fehler: ${escapeHtml(nr.error.message)}`}</p>`;
    return;
  }
  const z = nr.data || [];
  if (!z.length) { ziel.innerHTML = '<p class="capture-status">Im gewählten Zeitraum noch keine Einträge.</p>'; return; }
  const namen = new Map((bp.data || []).map((x) => [x.user_id, x.anzeigename || "?"]));
  const min = (s) => (s >= 3600 ? `${(s / 3600).toLocaleString("de-AT", { maximumFractionDigits: 1 })} h` : `${Math.max(1, Math.round(s / 60))} min`);
  const summe = (feld) => { const m = new Map(); for (const r of z) for (const [k, v] of Object.entries(r[feld] || {})) m.set(k, (m.get(k) || 0) + Number(v || 0)); return [...m].sort((a, b) => b[1] - a[1]); };
  const gesamt = z.reduce((s, r) => s + (r.dauer_s || 0), 0);
  const bereiche = summe("bereiche"), funktionen = summe("funktionen");
  const maxB = bereiche[0]?.[1] || 1;
  // je Person
  const jePerson = new Map();
  for (const r of z) {
    const p = jePerson.get(r.user_id) || { n: 0, s: 0, rolle: r.rolle, letzt: r.beginn, geraete: new Set(), b: new Map() };
    p.n++; p.s += r.dauer_s || 0; if (r.geraet) p.geraete.add(r.geraet); if (r.beginn > p.letzt) p.letzt = r.beginn;
    for (const [k, v] of Object.entries(r.bereiche || {})) p.b.set(k, (p.b.get(k) || 0) + Number(v || 0));
    jePerson.set(r.user_id, p);
  }
  const personen = [...jePerson].sort((a, b) => b[1].s - a[1].s);
  // bekannte Funktionen, die nie verwendet wurden
  const alleFunktionen = ["Vorlesen", "Wie sind wir verwandt?", "Tagesblatt angezeigt", "Tagesblatt geblättert", "Zeitgeschehen aufgeklappt", "Alte Regeln aufgeklappt", "Lücken & Inseln", "Allgemeine Suche", "Stammbaum: Ahnentafel", "Stammbaum: Nachkommen", "Stammbaum: Generationen", "Stammbaum: ohne Datenblatt", "Suche in der Chronik"];
  const nie = alleFunktionen.filter((f) => !funktionen.some(([k]) => k === f));
  ziel.innerHTML = `
    <div class="nutzung-kacheln">
      <div><b>${z.length}</b><span>Sitzungen</span></div>
      <div><b>${jePerson.size}</b><span>Personen</span></div>
      <div><b>${min(gesamt)}</b><span>Nutzungszeit</span></div>
      <div><b>${min(gesamt / z.length)}</b><span>je Sitzung</span></div>
    </div>
    <h4>Wo die Zeit verbracht wird</h4>
    <ul class="nutzung-balken">${bereiche.map(([k, v]) => `<li><span class="nb-name">${escapeHtml(k)}</span><span class="nb-balken"><i style="width:${Math.max(2, Math.round(v / maxB * 100))}%"></i></span><span class="nb-wert">${min(v)} · ${Math.round(v / Math.max(1, gesamt) * 100)} %</span></li>`).join("")}</ul>
    <h4>Verwendete Funktionen</h4>
    <ul class="nutzung-liste">${funktionen.slice(0, 30).map(([k, v]) => `<li><span>${escapeHtml(k)}</span><b>${v}×</b></li>`).join("")}</ul>
    ${nie.length ? `<p class="capture-status">Im Zeitraum <strong>nie</strong> verwendet: ${nie.map(escapeHtml).join(", ")}</p>` : ""}
    <h4>Je Person</h4>
    <p class="capture-status">Person antippen, um nur ihre Sitzungen zu sehen.</p>
    <table class="protokoll-tabelle nutzung-personen"><thead><tr><th>Wer</th><th>Rolle</th><th>Sitzungen</th><th>Zeit</th><th>Am liebsten</th><th>Zuletzt</th></tr></thead><tbody>
    ${personen.map(([u, p]) => { const lieb = [...p.b].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k).join(", ");
      return `<tr data-nutzung-user="${escapeHtml(u)}" tabindex="0"><td><span class="nutzung-name">${escapeHtml(namen.get(u) || "?")}</span></td><td>${escapeHtml(p.rolle || "")}</td><td>${p.n}</td><td>${min(p.s)}</td><td>${escapeHtml(lieb)}</td><td>${nutzungZeitpunkt(p.letzt)}</td></tr>`; }).join("")}
    </tbody></table>
    <h4 id="nutzung-sitzungen-titel">Sitzungen</h4>
    <div id="nutzung-sitzungen"></div>`;
  NUTZUNG_ANSICHT = { z, namen, min, filter: null, alle: false };
  nutzungSitzungenZeigen();
}

// v477: Einzelne Sitzungen – wer, wann, mit welchem Gerät, wie lange, was angeschaut
let NUTZUNG_ANSICHT = null;
const NUTZUNG_ZEIT_FMT = new Intl.DateTimeFormat("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const NUTZUNG_TAG_FMT = new Intl.DateTimeFormat("de-AT", { timeZone: "Europe/Vienna", weekday: "short" });
function nutzungZeitpunkt(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return `${NUTZUNG_TAG_FMT.format(d)} ${NUTZUNG_ZEIT_FMT.format(d).replace(",", "")}`;
}
function nutzungSitzungenZeigen() {
  const ziel = document.getElementById("nutzung-sitzungen");
  const a = NUTZUNG_ANSICHT;
  if (!ziel || !a) return;
  const liste = a.z.filter((r) => !a.filter || r.user_id === a.filter);
  const GRENZE = 40;
  const zeigen = a.alle ? liste : liste.slice(0, GRENZE);
  const titel = document.getElementById("nutzung-sitzungen-titel");
  if (titel) titel.textContent = a.filter ? `Sitzungen von ${a.namen.get(a.filter) || "?"} (${liste.length})` : `Alle Sitzungen (${liste.length}), neueste zuerst`;
  document.querySelectorAll("#nutzung-auswertung tr[data-nutzung-user]").forEach((tr) => tr.classList.toggle("is-gewaehlt", tr.dataset.nutzungUser === a.filter));
  const angeschaut = (r) => Object.entries(r.bereiche || {}).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${escapeHtml(k)} <small>${a.min(Number(v || 0))}</small>`).join(", ");
  const funktionen = (r) => Object.entries(r.funktionen || {}).filter(([k]) => !/^Reiter: /.test(k)).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${escapeHtml(k)}${v > 1 ? ` ${v}×` : ""}`).join(" · ");
  ziel.innerHTML = `
    ${a.filter ? '<p><button type="button" class="btn btn--secondary" data-nutzung-alle-personen>Alle Personen zeigen</button></p>' : ""}
    <div class="nutzung-sitzungen">${zeigen.map((r) => { const f = funktionen(r); return `
      <div class="nutzung-sitzung">
        <div class="ns-kopf"><b>${escapeHtml(a.namen.get(r.user_id) || "?")}</b><span>${nutzungZeitpunkt(r.beginn)}</span><span>${escapeHtml(r.geraet || "Gerät unbekannt")}</span><span class="ns-dauer">${a.min(r.dauer_s || 0)}</span></div>
        <div class="ns-zeile"><span class="ns-lbl">Angeschaut:</span> ${angeschaut(r) || "–"}</div>
        ${f ? `<div class="ns-zeile"><span class="ns-lbl">Funktionen:</span> ${f}</div>` : ""}
      </div>`; }).join("")}</div>
    ${!a.alle && liste.length > GRENZE ? `<p><button type="button" class="btn btn--secondary" data-nutzung-mehr>Alle ${liste.length} Sitzungen zeigen</button></p>` : ""}`;
}
document.getElementById("nutzung-auswertung")?.addEventListener("click", (e) => {
  const a = NUTZUNG_ANSICHT;
  if (!a) return;
  const tr = e.target.closest("tr[data-nutzung-user]");
  if (tr) { a.filter = a.filter === tr.dataset.nutzungUser ? null : tr.dataset.nutzungUser; a.alle = false; nutzungSitzungenZeigen(); document.getElementById("nutzung-sitzungen-titel")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (e.target.closest("[data-nutzung-alle-personen]")) { a.filter = null; a.alle = false; nutzungSitzungenZeigen(); return; }
  if (e.target.closest("[data-nutzung-mehr]")) { a.alle = true; nutzungSitzungenZeigen(); }
});
document.getElementById("nutzung-auswertung")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches?.("tr[data-nutzung-user]")) e.target.click();
});
document.getElementById("nutzung-laden")?.addEventListener("click", nutzungAuswertungZeigen);
document.getElementById("nutzung-zeitraum")?.addEventListener("change", nutzungAuswertungZeigen);


/* ===================== v476: Geschichten der Woche – Verwaltung (nur Eigentümer) ===================== */
let gvListe = [], gvQuellen = new Map();
function gvMeldung(t, fehler = false) { const m = document.getElementById("geschichten-meldung"); if (m) { m.textContent = t || ""; m.classList.toggle("is-error", !!fehler); } }
function gvStatus(g, heute) {
  if (!g.woche_ab) return { art: "vorrat", text: "Vorrat – noch nicht eingeplant", rang: 2 };
  const bis = isoPlusTage(g.woche_ab, 6);
  const f = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-AT", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
  if (g.woche_ab <= heute && heute <= bis) return { art: "jetzt", text: `▶︎ läuft diese Woche (${f(g.woche_ab)}–${f(bis)})`, rang: 0 };
  if (g.woche_ab > heute) return { art: "geplant", text: `📅 geplant ab ${f(g.woche_ab)}`, rang: 1 };
  return { art: "erzaehlt", text: `✓ erzählt ${f(g.woche_ab)}–${f(bis)}`, rang: 3 };
}
function gvFrueherText(g) {   // v488: frühere Wochen (Paket 20, gezeigt_wochen)
  const w = (Array.isArray(g.gezeigt_wochen) ? g.gezeigt_wochen : []).filter((x) => x && x !== g.woche_ab);
  if (!w.length) return "";
  const f = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-AT", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
  return `schon erzählt ab ${w.map(f).join(", ")}`;
}
async function geschichtenVerwaltungLaden() {
  if (typeof pushVerwaltungZeigen === "function") void pushVerwaltungZeigen();   // v493
  const ziel = document.getElementById("geschichten-liste");
  if (!ziel) return;
  ziel.innerHTML = '<p class="capture-status">Wird geladen …</p>';
  const [g, q] = await Promise.all([
    sb.from("geschichten").select("*").order("woche_ab", { ascending: true }),
    sb.from("geschichten_quelle").select("geschichte_id, link, notiz"),
  ]);
  if (g.error) {
    ziel.innerHTML = `<p class="capture-status">${/does not exist|relation|schema cache/i.test(g.error.message) ? "Die Geschichten sind noch nicht eingerichtet (SQL Paket 16 ausführen)." : `Fehler: ${escapeHtml(g.error.message)}`}</p>`;
    return;
  }
  gvListe = g.data || [];
  gvQuellen = new Map((q.data || []).map((x) => [x.geschichte_id, x]));
  geschichtenCache = null;   // Anzeige im Tagesblatt/Chronik beim nächsten Mal neu laden
  gvRendern();
}
// v490: Liste zugeklappt – nur Woche und Titel; aufgeklappte bleiben nach dem Speichern offen
const gvOffen = new Set();
document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (!d?.classList?.contains("gv-auf")) return;
  const id = d.closest("[data-gid]")?.dataset.gid;
  if (!id) return;
  if (d.open) gvOffen.add(id); else { gvOffen.delete(id); if (typeof vorlesenKnopf !== "undefined" && vorlesenKnopf && d.contains(vorlesenKnopf)) vorlesenStopp(); }
}, true);
function gvRendern() {
  const ziel = document.getElementById("geschichten-liste");
  if (!ziel) return;
  const heute = wienIso();
  if (!gvListe.length) { ziel.innerHTML = '<p class="capture-status">Noch keine Geschichten. Lege eine an oder lade ein Geschichten-Paket.</p>'; return; }
  const sortiert = gvListe.map((g) => ({ g, s: gvStatus(g, heute) })).sort((a, b) => a.s.rang - b.s.rang
    || (a.s.art === "erzaehlt" ? String(b.g.woche_ab).localeCompare(String(a.g.woche_ab)) : a.s.art === "vorrat" ? a.g.reihenfolge - b.g.reihenfolge : String(a.g.woche_ab).localeCompare(String(b.g.woche_ab))));
  const gruppen = [["jetzt", "Diese Woche"], ["geplant", "Geplant"], ["vorrat", "Vorrat"], ["erzaehlt", "Schon erzählt"]];
  ziel.innerHTML = gruppen.map(([art, titel]) => {
    const l = sortiert.filter((x) => x.s.art === art);
    if (!l.length) return "";
    return `<h4>${titel} (${l.length})</h4><ul class="gv-liste">${l.map(({ g, s }) => {
      const link = gvQuellen.get(g.id)?.link;
      const pers = Array.isArray(g.personen) ? g.personen.length : 0;
      const datum = g.woche_ab ? `ab ${new Date(`${g.woche_ab}T12:00:00Z`).toLocaleDateString("de-AT", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })}` : "Vorrat";
      return `<li class="gv-eintrag gv--${art}" data-gid="${escapeHtml(g.id)}"><details class="gv-auf"${gvOffen.has(g.id) ? " open" : ""}>
        <summary class="gv-zeile-kurz"><span class="gv-sum-datum">${datum}</span><span class="gv-sum-titel">${escapeHtml(g.titel)}</span></summary>
        <div class="gv-kopf"><strong>${escapeHtml(g.titel)}</strong><span class="gv-status">${escapeHtml(s.text)}${gvFrueherText(g) ? ` · ${escapeHtml(gvFrueherText(g))}` : ""}</span></div>
        <div class="gv-info">${escapeHtml(geschichteHerkunft(g) || "ohne Herkunft")} · ${(g.text || "").length.toLocaleString("de-AT")} Zeichen${pers ? ` · 👤 ${pers}` : ""}${link ? ` · <a href="${escapeHtml(link)}" target="_blank" rel="noopener">🔗 ANNO</a>` : ""}</div>
        ${gvPruefHtml(g)}
        <div class="gv-knoepfe">
          <button type="button" class="btn btn--secondary" data-gv-vorlesen>🔊 Probehören</button>
          <button type="button" class="btn btn--secondary" data-gv-vorschau>👁 Vorschau</button>
          <button type="button" class="btn btn--secondary" data-gv-info>ℹ️ Info</button>
          <label class="gv-woche">Woche ab <select data-gv-woche>${gvWochenOptionen(g.woche_ab)}</select></label>
          ${art === "vorrat" ? `<button type="button" class="btn btn--secondary" data-gv-hoch title="im Vorrat nach vorne">↑</button><button type="button" class="btn btn--secondary" data-gv-runter title="im Vorrat nach hinten">↓</button>` : ""}
          <button type="button" class="btn btn--secondary" data-gv-bearbeiten>✏️ Bearbeiten</button>
          <button type="button" class="btn btn--secondary" data-gv-loeschen>🗑️</button>
        </div></details></li>`; }).join("")}</ul>`;
  }).join("");
}
// v485: Personen mit Lebensdaten und Ledigenname, damit Gleichnamige unterscheidbar sind
function gvPersonText(id) {
  const p = (typeof personenCache !== "undefined" ? personenCache : []).find((x) => x.id === id);
  if (!p) return "";
  const a = PersonSuche.anzeige(p);
  return [a.name, a.ledig ? `(geb. ${a.ledig})` : "", a.daten ? `· ${a.daten}` : ""].filter(Boolean).join(" ");
}
// v485: Kontrolle je Geschichte – verknüpfte Personen (steht die Nennung im Text?) und erkannte Mundart-Wörter
function gvPruefHtml(g) {
  const personen = Array.isArray(g.personen) ? g.personen : [];
  const text = g.text || "";
  const pz = personen.map((x) => {
    const lab = gvPersonText(x.id);
    if (!lab) return `<li class="gv-p--fehlt">❌ nicht (mehr) im Bestand${x.nennung ? ` – „${escapeHtml(x.nennung)}“` : ""}</li>`;
    const imText = x.nennung && text.includes(x.nennung);
    return `<li class="${imText ? "gv-p--ok" : "gv-p--warn"}"><button type="button" class="gv-p-name" data-gv-person="${escapeHtml(x.id)}">👤 ${escapeHtml(lab)}</button>
      <span class="gv-p-nennung">${imText ? `✓ im Text als „${escapeHtml(x.nennung)}“` : x.nennung ? `⚠️ „${escapeHtml(x.nennung)}“ steht nicht wörtlich im Text – erscheint nur unter der Geschichte` : "⚠️ ohne Nennung – erscheint nur unter der Geschichte"}</span></li>`;
  }).join("");
  const woerter = typeof glossarWoerter === "function" ? glossarWoerter(g) : [];
  const geld = typeof geldwertListe === "function" ? geldwertListe(g) : [];
  const hatBetraege = /\b\d[\d.,]*\s*(Gulden|fl\.|Kreuzer|kr\.|Kronen|Franken|Schilling|S\b)/.test(text);
  return `<div class="gv-pruef">
    ${geld.length ? `<p class="gv-leer">💰 Geldwert erklärt (${geld.length} ${geld.length === 1 ? "Zeile" : "Zeilen"})</p>` : hatBetraege ? '<p class="gv-leer gv-p--warn">💰 Beträge im Text, aber noch nicht eingeordnet</p>' : ""}
    ${personen.length ? `<ul class="gv-p-liste">${pz}</ul>` : '<p class="gv-leer">👤 keine Personen verknüpft</p>'}
    ${woerter.length ? `<details class="gv-mundart"><summary>📖 Mundart: ${woerter.length} ${woerter.length === 1 ? "Wort" : "Wörter"} erkannt</summary><ul>${woerter.map((w) => `<li><strong>${escapeHtml(w.wort)}</strong> – ${escapeHtml(w.bedeutung)}</li>`).join("")}</ul></details>` : '<p class="gv-leer">📖 keine Mundart-Wörter aus dem Glossar</p>'}
  </div>`;
}
function gvVorschau(g) {
  const f = komfortFenster(`
    <p class="gv-vorschau-hinweis">👁 Vorschau – so sehen alle die Geschichte in der Chronik und im Tagesblatt. Personen und gepunktete Wörter lassen sich antippen.</p>
    <div class="gv-vorschau">${geschichteHtml(g, { offen: true })}</div>
    <div class="tour-knoepfe"><button type="button" class="btn btn--primary" data-gv-vorschau-zu>Schließen</button></div>`, { klasse: "komfort-fenster--heute" });
  f.querySelector("[data-gv-vorschau-zu]").addEventListener("click", () => { if (typeof vorlesenStopp === "function") vorlesenStopp(); komfortFensterZu(); });
}
// v488: ℹ️ Infoblatt – Quelle, Daten, Wochen und wer die Geschichte gesehen hat (nur Eigentümer)
function gvZeit(iso, mitZeit = false) {
  if (!iso) return "";
  const d = new Date(String(iso).length <= 10 ? `${iso}T12:00:00Z` : iso);
  if (isNaN(d)) return "";
  return mitZeit && String(iso).length > 10 ? nutzungZeitpunkt(iso) : d.toLocaleDateString("de-AT", { day: "numeric", month: "numeric", year: "numeric", timeZone: String(iso).length <= 10 ? "UTC" : "Europe/Vienna" });
}
async function gvGesehenHtml(g) {
  const [z, k] = await Promise.all([
    sb.from("geschichte_gelesen").select("user_id, erstmals, zuletzt, anzahl, vorgelesen").eq("geschichte_id", g.id),
    typeof sb.rpc === "function" ? sb.rpc("fs_konten_liste") : Promise.resolve({ data: [], error: null }),
  ]).catch((e) => [{ error: e }, { data: [] }]);
  if (z.error) return '<p class="capture-status">Wer die Geschichte gesehen hat, wird ab SQL Paket 20 erfasst.</p>';
  const namen = new Map((k.error ? [] : k.data || []).map((x) => [x.user_id, x]));
  const zeilen = (z.data || []).sort((a, b) => String(a.erstmals).localeCompare(String(b.erstmals)));
  const gesehen = new Set(zeilen.map((x) => x.user_id));
  const offenKonten = [...namen.values()].filter((x) => x.rolle && x.rolle !== "eigentuemer" && x.aktiv !== false && !/^sicherung$/i.test(x.anzeigename || "") && !gesehen.has(x.user_id));
  const offen = offenKonten.map((x) => x.anzeigename);
  const anstossen = await gvAnstossenHtml(g, offenKonten);   // v502
  if (!zeilen.length) return `<p class="capture-status">Noch von niemandem gesehen.${offen.length && !anstossen ? ` (${offen.map(escapeHtml).join(", ")})` : ""}</p>${anstossen}`;
  return `<table class="gv-gesehen"><tbody>${zeilen.map((x) => `<tr><td>${escapeHtml(namen.get(x.user_id)?.anzeigename || "unbekannt")}</td><td>${gvZeit(x.erstmals, true)}</td><td>${x.anzahl > 1 ? `${x.anzahl}× geöffnet` : ""}${x.vorgelesen ? `${x.anzahl > 1 ? " · " : ""}🔊 vorgelesen` : ""}</td></tr>`).join("")}</tbody></table>
    ${anstossen || (offen.length ? `<p class="capture-status">Noch nicht gesehen: ${offen.map(escapeHtml).join(", ")}</p>` : "")}`;
}
// v502: einzelne Personen anstoßen („Schon gelesen?“) – nur Eigentümer, nur wer die Geschichte noch nicht geöffnet hat
async function gvAnstossenHtml(g, offenKonten) {
  if (!offenKonten.length || typeof PUSH_FUNKTION === "undefined") return "";
  let geraete = new Map();
  try {
    const { data, error } = await sb.from("push_abos").select("user_id");
    if (!error) (data || []).forEach((a) => geraete.set(a.user_id, (geraete.get(a.user_id) || 0) + 1));
  } catch {}
  return `<p class="capture-status">Noch nicht gesehen:</p><ul class="gv-anstossen">${offenKonten.map((x) => {
    const n = geraete.get(x.user_id) || 0;
    return `<li><span>${escapeHtml(x.anzeigename || "?")}</span>${n
      ? `<button type="button" class="btn btn--ghost" data-gv-anstossen="${escapeHtml(x.user_id)}" data-gv-geschichte="${escapeHtml(String(g.id))}">🔔 Anstoßen</button>`
      : '<span class="gv-anstossen-ohne">keine Mitteilungen eingeschaltet</span>'}</li>`;
  }).join("")}</ul>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-gv-anstossen]");
  if (!b || b.disabled) return;
  const name = b.closest("li")?.querySelector("span")?.textContent || "";
  b.disabled = true; b.textContent = "… wird gesendet";
  try {
    const { data, error } = await sb.functions.invoke(PUSH_FUNKTION, { body: { art: "erinnern", user_id: b.dataset.gvAnstossen, geschichte_id: b.dataset.gvGeschichte } });
    if (error) throw error;
    if (data?.gesendet) { b.textContent = "✓ angestoßen"; zeigeToast?.(`🔔 ${name} wurde erinnert`); }
    else { b.textContent = "🔔 Anstoßen"; b.disabled = false; zeigeToast?.(data?.grund === "hat sie schon gelesen" ? `${name} hat sie inzwischen gelesen` : `Nichts gesendet${data?.grund ? ` – ${data.grund}` : ""}`); }
  } catch (err) {
    b.textContent = "🔔 Anstoßen"; b.disabled = false;
    zeigeToast?.(/unbekannte Anfrage|400/.test(err?.message || "") ? "Die Funktion in Supabase ist noch die alte Fassung – bitte geschichte-mitteilung v503 einspielen." : `Senden ging nicht: ${err?.message || err}`);
  }
});
async function gvInfo(g) {
  const link = gvQuellen.get(g.id)?.link;
  const s = gvStatus(g, wienIso());
  const woerter = typeof glossarWoerter === "function" ? glossarWoerter(g).length : 0;
  const geld = typeof geldwertListe === "function" ? geldwertListe(g).length : 0;
  const pers = Array.isArray(g.personen) ? g.personen.length : 0;
  const auf = g.erstellt_am || g.created_at, geaendert = g.geaendert_am || g.updated_at || g.aktualisiert_am;
  const zeile = (k, v) => v ? `<tr><th>${k}</th><td>${v}</td></tr>` : "";
  const f = komfortFenster(`<h3>ℹ️ ${escapeHtml(g.titel)}</h3>
    <table class="gv-infoblatt"><tbody>
      ${zeile("Quelle", `${escapeHtml([g.zeitung, g.erscheinungsort].filter(Boolean).join(", ") || "–")}${g.erscheinungsdatum ? `, ${gvZeit(g.erscheinungsdatum)}` : ""}${link ? ` · <a href="${escapeHtml(link)}" target="_blank" rel="noopener">ANNO ↗</a>` : ""}`)}
      ${zeile("Originaltitel", g.originaltitel && g.originaltitel !== g.titel ? `„${escapeHtml(g.originaltitel)}“` : "")}
      ${zeile("Aufgenommen", gvZeit(auf))}
      ${zeile("Geändert", geaendert && geaendert !== auf ? gvZeit(geaendert) : "")}
      ${zeile("Gezeigt", [escapeHtml(s.text), escapeHtml(gvFrueherText(g))].filter(Boolean).join("<br>"))}
      ${zeile("Inhalt", `${(g.text || "").length.toLocaleString("de-AT")} Zeichen · 👤 ${pers} ${pers === 1 ? "Person" : "Personen"} · 📖 ${woerter} Glossar · 💰 ${geld ? `${geld} Zeilen` : "–"}`)}
    </tbody></table>
    <h4>👀 Gesehen</h4><div class="gv-gesehen-box"><p class="capture-status">Wird geladen …</p></div>
    <div class="tour-knoepfe"><button type="button" class="btn btn--primary" data-gv-info-zu>Schließen</button></div>`, { klasse: "komfort-fenster--heute" });
  f.querySelector("[data-gv-info-zu]").addEventListener("click", () => komfortFensterZu());
  const box = f.querySelector(".gv-gesehen-box");
  try { box.innerHTML = await gvGesehenHtml(g); } catch (e) { box.innerHTML = `<p class="capture-status">${escapeHtml(e.message || String(e))}</p>`; }
}
// v502: Abkürzung zur Geschichte dieser Woche (Infoblatt mit „Anstoßen“)
document.getElementById("gv-push-wer")?.addEventListener("click", () => {
  const mo = montagVon(wienIso());
  const g = (typeof gvListe !== "undefined" ? gvListe : []).find((x) => x.woche_ab === mo);
  if (g) void gvInfo(g); else gvMeldung("Für diese Woche ist keine Geschichte eingeplant.");
});
// v503: Tagesblatt heute – wer hatte es offen (laut Nutzung), die anderen anstoßen
async function tbHeuteStatus() {
  const heute = wienIso();
  const seit = new Date(Date.now() - 36 * 3600 * 1000).toISOString();
  const [n, k, a] = await Promise.all([
    sb.from("nutzung").select("user_id, beginn, bereiche").gte("beginn", seit),
    typeof sb.rpc === "function" ? sb.rpc("fs_konten_liste") : Promise.resolve({ data: [], error: null }),
    sb.from("push_abos").select("user_id"),
  ]);
  if (n.error) throw new Error("Die Nutzung wird noch nicht erfasst (SQL Paket 15).");
  const gesehen = new Map();
  (n.data || []).forEach((x) => {
    if (wienIso(new Date(x.beginn)) !== heute || !(Number(x.bereiche?.Tagesblatt || 0) > 0)) return;
    const alt = gesehen.get(x.user_id); if (!alt || x.beginn < alt) gesehen.set(x.user_id, x.beginn);
  });
  const geraete = new Map(); (a.error ? [] : a.data || []).forEach((x) => geraete.set(x.user_id, (geraete.get(x.user_id) || 0) + 1));
  const konten = (k.error ? [] : k.data || []).filter((x) => x.rolle && x.rolle !== "eigentuemer" && x.aktiv !== false && !/^sicherung$/i.test(x.anzeigename || ""));
  return konten.map((x) => ({ ...x, gesehen: gesehen.get(x.user_id) || null, geraete: geraete.get(x.user_id) || 0 }))
    .sort((p, q) => (!!p.gesehen - !!q.gesehen) || String(p.anzeigename).localeCompare(String(q.anzeigename), "de"));
}
async function tbHeuteZeigen() {
  const f = komfortFenster(`<h3>📅 Tagesblatt heute</h3>
    <p class="capture-status">Wer das Tagesblatt heute schon offen hatte. Die Nutzung wird etwa alle 5 Minuten gespeichert – wer es gerade eben angeschaut hat, erscheint vielleicht erst etwas später.</p>
    <div class="tb-heute-box"><p class="capture-status">Wird geladen …</p></div>
    <div class="tour-knoepfe"><button type="button" class="btn btn--primary" data-tb-heute-zu>Schließen</button></div>`, { klasse: "komfort-fenster--heute" });
  f.querySelector("[data-tb-heute-zu]").addEventListener("click", () => komfortFensterZu());
  const box = f.querySelector(".tb-heute-box");
  try {
    const liste = await tbHeuteStatus();
    if (!liste.length) { box.innerHTML = '<p class="capture-status">Keine weiteren Konten.</p>'; return; }
    const uhr = (iso) => new Date(iso).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Vienna" });
    box.innerHTML = `<ul class="gv-anstossen">${liste.map((x) => `<li><span>${escapeHtml(x.anzeigename || "?")}</span>${x.gesehen
      ? `<span class="gv-anstossen-ok">✓ gesehen (ab ${uhr(x.gesehen)})</span>`
      : x.geraete ? `<button type="button" class="btn btn--ghost" data-tb-anstossen="${escapeHtml(x.user_id)}">🔔 Anstoßen</button>`
      : '<span class="gv-anstossen-ohne">noch nicht · keine Mitteilungen eingeschaltet</span>'}</li>`).join("")}</ul>`;
  } catch (e) { box.innerHTML = `<p class="capture-status">${escapeHtml(e.message || String(e))}</p>`; }
}
document.getElementById("gv-tb-heute")?.addEventListener("click", () => void tbHeuteZeigen());
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-tb-anstossen]");
  if (!b || b.disabled) return;
  const name = b.closest("li")?.querySelector("span")?.textContent || "";
  b.disabled = true; b.textContent = "… wird gesendet";
  try {
    const { data, error } = await sb.functions.invoke(PUSH_FUNKTION, { body: { art: "erinnern_tag", user_id: b.dataset.tbAnstossen } });
    if (error) throw error;
    if (data?.gesendet) { b.textContent = "✓ angestoßen"; zeigeToast?.(`📅 ${name} wurde erinnert`); }
    else { b.textContent = "🔔 Anstoßen"; b.disabled = false; zeigeToast?.(data?.grund === "hat es heute schon angesehen" ? `${name} hat es heute schon angesehen` : `Nichts gesendet${data?.grund ? ` – ${data.grund}` : ""}`); }
  } catch (err) {
    b.textContent = "🔔 Anstoßen"; b.disabled = false;
    zeigeToast?.(/unbekannte Anfrage|400/.test(err?.message || "") ? "Die Funktion in Supabase ist noch eine ältere Fassung – bitte geschichte-mitteilung v503 einspielen." : `Senden ging nicht: ${err?.message || err}`);
  }
});
function gvWochenOptionen(aktuell) {
  const heute = wienIso(), mo = montagVon(heute);
  const belegt = new Set(gvListe.map((g) => g.woche_ab).filter(Boolean));
  const f = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-AT", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const opts = [`<option value="">Vorrat</option>`];
  if (aktuell && aktuell < mo) opts.push(`<option value="${aktuell}" selected>${f(aktuell)} (vorbei)</option>`);
  for (let i = 0; i < 52; i++) {
    const w = isoPlusTage(mo, 7 * i);
    if (belegt.has(w) && w !== aktuell) continue;
    opts.push(`<option value="${w}"${w === aktuell ? " selected" : ""}>${f(w)}${i === 0 ? " (diese Woche)" : ""}</option>`);
  }
  return opts.join("");
}
function gvFehlerText(error) { return /geldwert/i.test(error?.message || "") ? "Für „Was war das Geld wert?“ fehlt noch SQL Paket 18 in Supabase." : error?.message; }
async function gvSpeichern(id, aenderung) {
  const { error } = await sb.from("geschichten").update(aenderung).eq("id", id);
  if (error) { gvMeldung(`Speichern fehlgeschlagen: ${gvFehlerText(error)}`, true); return false; }
  return true;
}
async function gvEinplanen() {
  const heute = wienIso();
  let w = montagVon(heute);
  const belegt = new Set(gvListe.map((g) => g.woche_ab).filter(Boolean));
  const vorrat = gvListe.filter((g) => !g.woche_ab).sort((a, b) => a.reihenfolge - b.reihenfolge);
  if (!vorrat.length) { gvMeldung("Kein Vorrat zum Einplanen."); return; }
  let n = 0;
  for (const g of vorrat) {
    while (belegt.has(w)) w = isoPlusTage(w, 7);
    if (await gvSpeichern(g.id, { woche_ab: w })) { belegt.add(w); n++; }
  }
  gvMeldung(`${n} Geschichte${n === 1 ? "" : "n"} eingeplant.`);
  await geschichtenVerwaltungLaden();
}
function gvEditor(g = null) {
  const box = document.getElementById("geschichten-editor");
  if (!box) return;
  const q = g ? gvQuellen.get(g.id) || {} : {};
  let personen = Array.isArray(g?.personen) ? g.personen.map((x) => ({ ...x })) : [];
  box.hidden = false;
  box.innerHTML = `<div class="gv-editor">
    <h4>${g ? "Geschichte bearbeiten" : "Neue Geschichte"}</h4>
    <label class="field"><span>Titel</span><input type="text" id="gv-titel" maxlength="200" value="${escapeHtml(g?.titel || "")}"></label>
    <div class="gv-zeile">
      <label class="field"><span>Zeitung</span><input type="text" id="gv-zeitung" maxlength="120" placeholder="z. B. Vorarlberger Volksblatt" value="${escapeHtml(g?.zeitung || "")}"></label>
      <label class="field"><span>Erscheinungsdatum</span><input type="date" id="gv-datum" value="${escapeHtml(g?.erscheinungsdatum || "")}"></label>
      <label class="field"><span>Erscheinungsort (optional)</span><input type="text" id="gv-ort" maxlength="80" value="${escapeHtml(g?.erscheinungsort || "")}"></label>
    </div>
    <label class="field"><span>Text (Leerzeile = neuer Absatz)</span><textarea id="gv-text" rows="12">${escapeHtml(g?.text || "")}</textarea></label>
    <label class="field"><span>Link zu ANNO (nur für dich sichtbar)</span><input type="url" id="gv-link" maxlength="1000" placeholder="https://anno.onb.ac.at/…" value="${escapeHtml(q.link || "")}"></label>
    <label class="field"><span>💰 Was war das Geld wert? (optional, höchstens 4 Zeilen: <code>Währung oder Betrag | ≈ heute | Erklärung</code>)</span><textarea id="gv-geldwert" rows="3" placeholder="1 Gulden (1892) | 14 € | 1 Gulden = 100 Kreuzer, 1 Kreuzer ≈ 14 Cent">${escapeHtml(g ? geldwertAlsText(g) : "")}</textarea></label>
    <div class="field"><span>Personen aus dem Bestand</span><ul id="gv-personen" class="gv-personen"></ul><div id="gv-person-suche"></div></div>
    <div class="gv-knoepfe"><button type="button" class="btn btn--primary" id="gv-speichern">Speichern</button><button type="button" class="btn btn--secondary" id="gv-abbrechen">Abbrechen</button></div>
  </div>`;
  const zeigePersonen = () => {
    const ul = box.querySelector("#gv-personen");
    ul.innerHTML = personen.map((x, i) => `<li><span>${escapeHtml(gvPersonText(x.id) || "❌ nicht im Bestand")}</span>
      <label>im Text als <input type="text" data-gv-nennung="${i}" value="${escapeHtml(x.nennung || "")}" placeholder="so wie im Text geschrieben"></label>
      <button type="button" class="btn btn--secondary" data-gv-person-weg="${i}">×</button></li>`).join("") || '<li class="capture-status">Noch keine – unten suchen und hinzufügen.</li>';
  };
  zeigePersonen();
  box.querySelector("#gv-personen").addEventListener("input", (e) => { const i = e.target.dataset.gvNennung; if (i != null) personen[Number(i)].nennung = e.target.value; });
  box.querySelector("#gv-personen").addEventListener("click", (e) => { const i = e.target.closest("[data-gv-person-weg]")?.dataset.gvPersonWeg; if (i != null) { personen.splice(Number(i), 1); zeigePersonen(); } });
  if (typeof personSucheAufbauen === "function") personSucheAufbauen(box.querySelector("#gv-person-suche"), (p) => {
    if (!personen.some((x) => x.id === p.id)) personen.push({ id: p.id, nennung: `${p.vorname || ""} ${p.nachname || ""}`.trim() });
    zeigePersonen();
  }, "Person suchen und hinzufügen …");
  box.querySelector("#gv-abbrechen").addEventListener("click", () => { box.hidden = true; box.innerHTML = ""; });
  box.querySelector("#gv-speichern").addEventListener("click", async () => {
    const wert = (id) => box.querySelector(id).value.trim();
    const zeile = { titel: wert("#gv-titel"), text: box.querySelector("#gv-text").value.replace(/\r\n/g, "\n").trim(), zeitung: wert("#gv-zeitung") || null,
      erscheinungsdatum: wert("#gv-datum") || null, erscheinungsort: wert("#gv-ort") || null, personen: personen.filter((x) => x.id) };
    if (!zeile.titel || !zeile.text) { gvMeldung("Titel und Text sind nötig.", true); return; }
    const geldwert = geldwertAusText(box.querySelector("#gv-geldwert").value);
    if (geldwert.length || (g && "geldwert" in g)) zeile.geldwert = geldwert.length ? geldwert : null;   // v486: Spalte erst ab Paket 18
    let id = g?.id;
    if (id) { if (!(await gvSpeichern(id, zeile))) return; }
    else {
      zeile.reihenfolge = Math.max(0, ...gvListe.map((x) => x.reihenfolge || 0)) + 1;
      const { data, error } = await sb.from("geschichten").insert(zeile).select("id").single();
      if (error) { gvMeldung(`Anlegen fehlgeschlagen: ${gvFehlerText(error)}`, true); return; }
      id = data.id;
    }
    const link = wert("#gv-link");
    const { error: qe } = await sb.from("geschichten_quelle").upsert({ geschichte_id: id, link: link || null }, { onConflict: "geschichte_id" });
    if (qe) debugLog?.(`ℹ️ Geschichten-Quelle: ${qe.message}`);
    box.hidden = true; box.innerHTML = "";
    gvMeldung("Gespeichert.");
    await geschichtenVerwaltungLaden();
  });
  box.querySelector("#gv-titel").focus();
}
async function gvPaketLaden(datei) {
  try {
    const paket = JSON.parse(await datei.text());
    const liste = paket?.format === "familienspuren-geschichten" && Array.isArray(paket.geschichten) ? paket.geschichten : null;
    if (!liste) { gvMeldung("Das ist kein Geschichten-Paket (format „familienspuren-geschichten“).", true); return; }
    const schon = new Set(gvListe.map((g) => `${g.titel}|${g.erscheinungsdatum || ""}`));
    const bekannt = new Set((typeof personenCache !== "undefined" ? personenCache : []).map((p) => p.id));
    let reihe = Math.max(0, ...gvListe.map((x) => x.reihenfolge || 0));
    let neu = 0, doppelt = 0, ohnePerson = 0, ohneGeldwert = false;
    for (const x of liste) {
      if (!x?.titel || !x?.text) continue;
      if (schon.has(`${x.titel}|${x.erscheinungsdatum || ""}`)) { doppelt++; continue; }
      const personen = (Array.isArray(x.personen) ? x.personen : []).filter((p) => { const ok = p?.id && bekannt.has(p.id); if (!ok) ohnePerson++; return ok; }).map((p) => ({ id: p.id, nennung: String(p.nennung || "").slice(0, 200) }));
      const zeile = { titel: String(x.titel).slice(0, 200), text: String(x.text), zeitung: x.zeitung || null, erscheinungsdatum: x.erscheinungsdatum || null, erscheinungsort: x.erscheinungsort || null, personen, reihenfolge: ++reihe };
      const gw = geldwertListe(x);
      if (gw.length && !ohneGeldwert) zeile.geldwert = gw;   // v486
      let { data, error } = await sb.from("geschichten").insert(zeile).select("id").single();
      if (error && zeile.geldwert && /geldwert/i.test(error.message)) { ohneGeldwert = true; delete zeile.geldwert; ({ data, error } = await sb.from("geschichten").insert(zeile).select("id").single()); }
      if (error) { gvMeldung(`Fehler bei „${x.titel}“: ${error.message}`, true); break; }
      if (x.quelle_link) await sb.from("geschichten_quelle").upsert({ geschichte_id: data.id, link: String(x.quelle_link).slice(0, 1000) }, { onConflict: "geschichte_id" });
      neu++;
    }
    gvMeldung(`${neu} Geschichte${neu === 1 ? "" : "n"} in den Vorrat übernommen${doppelt ? ` · ${doppelt} schon vorhanden` : ""}${ohnePerson ? ` · ${ohnePerson} Personenverweis(e) nicht im Bestand` : ""}${ohneGeldwert ? " · „Was war das Geld wert?“ nicht übernommen – zuerst SQL Paket 18 ausführen" : ""}.`, ohneGeldwert);
    await geschichtenVerwaltungLaden();
  } catch (e) { gvMeldung(`Paket konnte nicht gelesen werden: ${e.message || e}`, true); }
}
document.getElementById("geschichten-laden")?.addEventListener("click", geschichtenVerwaltungLaden);
document.getElementById("geschichten-neu")?.addEventListener("click", () => gvEditor(null));
document.getElementById("geschichten-einplanen")?.addEventListener("click", gvEinplanen);
document.getElementById("geschichten-datei")?.addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) void gvPaketLaden(f); e.target.value = ""; });
document.querySelector('[data-pruefen-zu="geschichten-box"]')?.addEventListener("click", () => { if (!gvListe.length) void geschichtenVerwaltungLaden(); });
document.getElementById("geschichten-liste")?.addEventListener("change", async (e) => {
  const sel = e.target.closest("[data-gv-woche]"); if (!sel) return;
  const id = e.target.closest("[data-gid]")?.dataset.gid;
  if (id && await gvSpeichern(id, { woche_ab: sel.value || null })) { gvMeldung(sel.value ? "Woche festgelegt." : "Zurück in den Vorrat."); await geschichtenVerwaltungLaden(); }
});
document.getElementById("geschichten-liste")?.addEventListener("click", async (e) => {
  const li = e.target.closest("[data-gid]"); if (!li) return;
  const g = gvListe.find((x) => x.id === li.dataset.gid); if (!g) return;
  const vl = e.target.closest("[data-gv-vorlesen]");
  if (vl) { if (typeof vorlesenUmschalten === "function") vorlesenUmschalten(geschichteVorlesetext(g), vl); return; }
  if (e.target.closest("[data-gv-vorschau]")) { gvVorschau(g); return; }
  if (e.target.closest("[data-gv-info]")) { void gvInfo(g); return; }   // v488
  const pb = e.target.closest("[data-gv-person]");
  if (pb) { if (typeof openPersonDetail === "function") openPersonDetail(pb.dataset.gvPerson); return; }
  if (e.target.closest("[data-gv-bearbeiten]")) { gvEditor(g); document.getElementById("geschichten-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (e.target.closest("[data-gv-loeschen]")) {
    if (!confirm(`„${g.titel}“ endgültig löschen?`)) return;
    const { error } = await sb.from("geschichten").delete().eq("id", g.id);
    gvMeldung(error ? `Löschen fehlgeschlagen: ${error.message}` : "Gelöscht.", !!error);
    await geschichtenVerwaltungLaden(); return;
  }
  const hoch = e.target.closest("[data-gv-hoch]"), runter = e.target.closest("[data-gv-runter]");
  if (hoch || runter) {
    const vorrat = gvListe.filter((x) => !x.woche_ab).sort((a, b) => a.reihenfolge - b.reihenfolge);
    const i = vorrat.findIndex((x) => x.id === g.id), j = hoch ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= vorrat.length) return;
    const a = vorrat[i], b = vorrat[j], ra = a.reihenfolge, rb = b.reihenfolge === ra ? ra + (hoch ? -1 : 1) : b.reihenfolge;
    await gvSpeichern(a.id, { reihenfolge: rb }); await gvSpeichern(b.id, { reihenfolge: ra });
    await geschichtenVerwaltungLaden();
  }
});


// ===================== v482: Meldungen – Fehler und Ergänzungen von Lesern und Bearbeitern =====================
// Tabelle meldungen (SQL Paket 17). Nur der Eigentümer sieht alle, die anderen nur ihre eigenen.
const MELDUNG_ARTEN = { fehler: "❗ Fehler", ergaenzung: "➕ Ergänzung", foto: "🖼️ Foto oder Dokument vorhanden", sonstiges: "💬 Sonstiges", app: "📱 Hinweis zur App" };
const MELDUNG_STATUS = { offen: "⏳ offen", erledigt: "✓ erledigt", abgelehnt: "– nicht übernommen" };
const MELDUNG_GESEHEN_KEY = "fs-meldung-antwort-gesehen";
let meldungenListe = [];
let meldungenNamen = new Map();
const meldungZeit = (iso) => { try { return nutzungZeitpunkt(iso); } catch { return new Date(iso).toLocaleString("de-AT"); } };
function meldungFehlerText(error) {
  if (tabelleFehlt(error)) return "Diese Funktion ist noch nicht eingerichtet. Bitte dem Eigentümer Bescheid geben.";
  if (/Zu viele Meldungen/i.test(error?.message || "")) return "Heute wurden schon sehr viele Meldungen geschickt. Bitte morgen weiter.";
  return `Senden fehlgeschlagen: ${error?.message || error}`;
}
function meldungFormular({ personId = null, personName = "" } = {}) {
  const arten = personId ? ["fehler", "ergaenzung", "foto", "sonstiges"] : ["app"];
  const f = komfortFenster(`
    <h2>✉️ ${personId ? "Fehler oder Ergänzung melden" : "Hinweis zur App"}</h2>
    ${personId ? `<p class="meldung-person">zu <strong>${escapeHtml(personName)}</strong></p>` : '<p class="capture-status">Was funktioniert nicht, was ist unklar, was wünschst du dir?</p>'}
    ${personId ? `<div class="meldung-arten">${arten.map((a, i) => `<label><input type="radio" name="meldung-art" value="${a}"${i === 0 ? " checked" : ""}> ${MELDUNG_ARTEN[a]}</label>`).join("")}</div>` : ""}
    <label class="field"><span>${personId ? "Was ist dir aufgefallen?" : "Dein Hinweis"}</span><textarea id="meldung-text" rows="5" maxlength="4000" placeholder="${personId ? "z. B. Das Sterbedatum ist der 20.9., nicht der 25.9. – oder: Sie hatte noch eine Schwester Maria." : ""}"></textarea></label>
    ${personId ? '<label class="field"><span>Woher weißt du das? (freiwillig)</span><input type="text" id="meldung-quelle" maxlength="500" placeholder="z. B. von meiner Mutter, Grabstein, Partezettel, Sterbebuch"></label>' : ""}
    <p id="meldung-status" class="form-message" role="status"></p>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-meldung-abbrechen>Abbrechen</button><button type="button" class="btn btn--primary" data-meldung-senden>Senden</button></div>`, { klasse: "komfort-fenster--meldung" });
  f.querySelector("#meldung-text")?.focus();
  f.querySelector("[data-meldung-abbrechen]").addEventListener("click", komfortFensterZu);
  const senden = f.querySelector("[data-meldung-senden]");
  senden.addEventListener("click", async () => {
    const status = f.querySelector("#meldung-status");
    const text = f.querySelector("#meldung-text").value.trim();
    if (!text) { status.textContent = "Bitte kurz beschreiben, worum es geht."; status.className = "form-message is-error"; return; }
    if (typeof offlineModus !== "undefined" && offlineModus) { status.textContent = "Keine Verbindung – bitte später senden."; status.className = "form-message is-error"; return; }
    const zeile = {
      person_id: personId, person_name: personId ? personName : null,
      art: personId ? (f.querySelector('input[name="meldung-art"]:checked')?.value || "fehler") : "app",
      text, quelle: f.querySelector("#meldung-quelle")?.value.trim() || null,
    };
    senden.disabled = true; status.textContent = "Wird gesendet …"; status.className = "form-message";
    const { error } = await sb.from("meldungen").insert(zeile);
    senden.disabled = false;
    if (error) { status.textContent = meldungFehlerText(error); status.className = "form-message is-error"; return; }
    f.innerHTML = `<h2>✉️ Danke!</h2><p>Deine Meldung ist beim Eigentümer angekommen. Ob sie erledigt ist und seine Antwort siehst du unter <strong>⚙ Konto → Meine Meldungen</strong>.</p>
      <div class="tour-knoepfe"><button type="button" class="btn btn--primary" data-meldung-ok>OK</button></div>`;
    f.querySelector("[data-meldung-ok]").addEventListener("click", komfortFensterZu);
  });
}
document.getElementById("pv-melden")?.addEventListener("click", () => {
  if (!currentPersonViewId) return;
  // Name so, wie er in der Personenansicht steht (der Stammbaum ist evtl. noch nicht geladen)
  const txt = (id) => { const el = document.getElementById(id); return el && !el.hidden ? el.textContent.trim() : ""; };
  let name = [txt("pv-name"), txt("pv-maiden")].filter(Boolean).join(" ");
  const leben = txt("pv-lifetime");
  if (leben) name += ` · ${leben}`;
  if (!name) { try { name = treePersonLabel(currentPersonViewId); } catch {} }
  meldungFormular({ personId: currentPersonViewId, personName: name });
});
document.addEventListener("click", (e) => { if (e.target.closest?.("[data-meldung-app]")) meldungFormular({}); });

// Absender: eigene Meldungen im Konto
async function meldungenEigeneZeigen() {
  const ziel = document.getElementById("konto-meldungen");
  if (!ziel || rolleIstEigentuemer()) return;
  const { data, error } = await sb.from("meldungen").select("id, person_id, person_name, art, text, status, antwort, erstellt_am, bearbeitet_am").order("erstellt_am", { ascending: false }).limit(50);
  if (error) { ziel.innerHTML = `<p class="capture-status">${tabelleFehlt(error) ? "Meldungen sind noch nicht eingerichtet." : escapeHtml(error.message)}</p>`; return; }
  if (!data?.length) { ziel.innerHTML = '<p class="capture-status">Noch keine Meldungen. In jeder Personenansicht kannst du mit ✉️ Fehler oder Ergänzungen melden.</p>'; return; }
  const gesehen = localStorage.getItem(MELDUNG_GESEHEN_KEY) || "";
  ziel.innerHTML = data.map((m) => {
    const neu = m.bearbeitet_am && m.bearbeitet_am > gesehen;
    return `<div class="meldung-karte meldung--${escapeHtml(m.status)}">
      <div class="mk-kopf"><span>${MELDUNG_ARTEN[m.art] || escapeHtml(m.art)}</span>${m.person_name ? ` · <strong>${escapeHtml(m.person_name)}</strong>` : ""}<span class="mk-zeit">${meldungZeit(m.erstellt_am)}</span></div>
      <p class="mk-text">${escapeHtml(m.text)}</p>
      <p class="mk-status">${MELDUNG_STATUS[m.status] || escapeHtml(m.status)}${neu ? ' <span class="geschichte-neu">NEU</span>' : ""}</p>
      ${m.antwort ? `<p class="mk-antwort">💬 ${escapeHtml(m.antwort)}</p>` : ""}
    </div>`;
  }).join("");
  try { localStorage.setItem(MELDUNG_GESEHEN_KEY, new Date().toISOString()); } catch {}
}

// Beim Start: Eigentümer → offene Meldungen; andere → neue Antworten
async function meldungenStartPruefen() {
  try {
    if (typeof offlineModus !== "undefined" && offlineModus) return;
    if (rolleIstEigentuemer()) {
      const { count, error } = await sb.from("meldungen").select("id", { count: "exact", head: true }).eq("status", "offen");
      if (error) return;
      const nav = document.getElementById("meldungen-nav");
      if (nav) nav.textContent = count ? `📬 Meldungen (${count})` : "📬 Meldungen";
      vwZahlSetzen("meldungen-box", count || 0, "offen");
      if (count) zeigeToast(`📬 ${count} ${count === 1 ? "offene Meldung" : "offene Meldungen"} – unter Verwaltung › Meldungen`);
      return;
    }
    const gesehen = localStorage.getItem(MELDUNG_GESEHEN_KEY) || "1970-01-01T00:00:00Z";
    const { count, error } = await sb.from("meldungen").select("id", { count: "exact", head: true }).gt("bearbeitet_am", gesehen);
    if (!error && count) zeigeToast(`✉️ ${count === 1 ? "Deine Meldung wurde" : `${count} Meldungen wurden`} beantwortet – unter ⚙ Konto › Meine Meldungen`);
  } catch {}
}

// Eigentümer: Verwaltung › Meldungen
function meldungenMeldung(t, fehler = false) { const el = document.getElementById("meldungen-meldung"); if (el) { el.textContent = t; el.className = `form-message${fehler ? " is-error" : ""}`; } }
async function meldungenVerwaltungLaden() {
  const ziel = document.getElementById("meldungen-liste");
  if (!ziel) return;
  meldungenMeldung("Lade …");
  const { data, error } = await sb.from("meldungen").select("*").order("erstellt_am", { ascending: false }).limit(500);
  if (error) { ziel.innerHTML = ""; meldungenMeldung(tabelleFehlt(error) ? "Die Meldungen sind noch nicht eingerichtet (SQL Paket 17 ausführen)." : error.message, !tabelleFehlt(error)); return; }
  meldungenListe = data || [];
  const ids = [...new Set(meldungenListe.map((m) => m.user_id))];
  if (ids.length) {
    const { data: prof } = await sb.from("benutzerprofil").select("user_id, anzeigename").in("user_id", ids);
    meldungenNamen = new Map((prof || []).map((p) => [p.user_id, p.anzeigename]));
  }
  const offen = meldungenListe.filter((m) => m.status === "offen").length;
  const nav = document.getElementById("meldungen-nav");
  if (nav) nav.textContent = offen ? `📬 Meldungen (${offen})` : "📬 Meldungen";
  vwZahlSetzen("meldungen-box", offen, "offen");
  meldungenMeldung(`${offen} offen · ${meldungenListe.length} insgesamt`);
  meldungenRendern();
}
function meldungenRendern() {
  const ziel = document.getElementById("meldungen-liste");
  if (!ziel) return;
  const filter = document.getElementById("meldungen-filter")?.value || "offen";
  const liste = meldungenListe.filter((m) => filter === "alle" || (filter === "offen" ? m.status === "offen" : m.status !== "offen"));
  if (!liste.length) { ziel.innerHTML = `<p class="capture-status">${filter === "offen" ? "Keine offenen Meldungen. 👍" : "Keine Einträge."}</p>`; return; }
  ziel.innerHTML = liste.map((m) => {
    const wer = meldungenNamen.get(m.user_id) || "?";
    const person = m.person_id
      ? `<button type="button" class="mk-person" data-meldung-person="${escapeHtml(m.person_id)}">👤 ${escapeHtml(m.person_name || "Person öffnen")}</button>`
      : (m.person_name ? `<span class="mk-person">👤 ${escapeHtml(m.person_name)} (nicht mehr im Bestand)</span>` : "");
    return `<div class="meldung-karte meldung--${escapeHtml(m.status)}" data-meldung="${escapeHtml(m.id)}">
      <div class="mk-kopf"><span>${MELDUNG_ARTEN[m.art] || escapeHtml(m.art)}</span><span>von <strong>${escapeHtml(wer)}</strong></span><span class="mk-zeit">${meldungZeit(m.erstellt_am)}</span></div>
      ${person}
      <p class="mk-text">${escapeHtml(m.text)}</p>
      ${m.quelle ? `<p class="mk-quelle">Quelle: ${escapeHtml(m.quelle)}</p>` : ""}
      ${m.status === "offen" ? `
        <label class="field mk-antwort-feld"><span>Antwort an ${escapeHtml(wer)} (freiwillig)</span><textarea rows="2" maxlength="2000" data-meldung-antwort placeholder="z. B. Danke, ist eingetragen!"></textarea></label>
        <div class="mk-knoepfe"><button type="button" class="btn btn--primary" data-meldung-status="erledigt">✓ Erledigt</button><button type="button" class="btn btn--secondary" data-meldung-status="abgelehnt">Nicht übernommen</button></div>`
      : `<p class="mk-status">${MELDUNG_STATUS[m.status] || escapeHtml(m.status)}${m.bearbeitet_am ? ` · ${meldungZeit(m.bearbeitet_am)}` : ""}</p>
        ${m.antwort ? `<p class="mk-antwort">💬 ${escapeHtml(m.antwort)}</p>` : ""}
        <div class="mk-knoepfe"><button type="button" class="btn btn--ghost" data-meldung-status="offen">↺ Wieder öffnen</button></div>`}
    </div>`;
  }).join("");
}
document.getElementById("meldungen-laden")?.addEventListener("click", meldungenVerwaltungLaden);
document.getElementById("meldungen-filter")?.addEventListener("change", meldungenRendern);
document.getElementById("meldungen-nav")?.addEventListener("click", () => { void meldungenVerwaltungLaden(); });
document.getElementById("meldungen-liste")?.addEventListener("click", async (e) => {
  const p = e.target.closest("[data-meldung-person]");
  if (p) { openPersonDetail(p.dataset.meldungPerson); return; }
  const b = e.target.closest("[data-meldung-status]");
  if (!b) return;
  const karte = b.closest("[data-meldung]");
  const neu = b.dataset.meldungStatus;
  const aenderung = { status: neu };
  if (neu !== "offen") { const a = karte.querySelector("[data-meldung-antwort]")?.value.trim(); aenderung.antwort = a || null; }
  b.disabled = true;
  const { error } = await sb.from("meldungen").update(aenderung).eq("id", karte.dataset.meldung);
  if (error) { b.disabled = false; meldungenMeldung(`Speichern fehlgeschlagen: ${error.message}`, true); return; }
  await meldungenVerwaltungLaden();
});


// ===================== v483: Verwaltung – jeder Bereich auf- und zuklappbar =====================
const VW_OFFEN_KEY = "fs-verwaltung-offen";
function vwOffenListe() { try { return JSON.parse(localStorage.getItem(VW_OFFEN_KEY) || "[]"); } catch { return []; } }
function vwBereiche() { return [...document.querySelectorAll("#tab-verlauf > fieldset.field-group[id]")]; }
function vwBereichSetzen(fs, offen, merken = true) {
  if (!fs) return;
  const warZu = fs.classList.contains("vw-zu");
  fs.classList.toggle("vw-zu", !offen);
  fs.querySelector(":scope > legend")?.setAttribute("aria-expanded", String(offen));
  if (merken) {
    const l = new Set(vwOffenListe());
    if (offen) l.add(fs.id); else l.delete(fs.id);
    try { localStorage.setItem(VW_OFFEN_KEY, JSON.stringify([...l])); } catch {}
  }
  if (offen && warZu && fs.id === "meldungen-box" && typeof meldungenVerwaltungLaden === "function" && !meldungenListe.length) void meldungenVerwaltungLaden();
  if (offen && warZu && fs.id === "konten-box" && typeof kontenLaden === "function" && !kontenListe.length) void kontenLaden();   // v487
}
function vwZahlSetzen(id, n, wort = "") {
  const z = document.querySelector(`#${id} > legend .vw-zahl`);
  if (z) z.textContent = n ? ` (${n}${wort ? ` ${wort}` : ""})` : "";
}
(function vwEinrichten() {
  const offen = new Set(vwOffenListe());
  vwBereiche().forEach((fs) => {
    const lg = fs.querySelector(":scope > legend");
    if (!lg || lg.classList.contains("vw-kopf")) return;
    lg.classList.add("vw-kopf");
    lg.setAttribute("role", "button");
    lg.setAttribute("tabindex", "0");
    lg.insertAdjacentHTML("beforeend", '<span class="vw-zahl"></span><span class="vw-pfeil" aria-hidden="true">▾</span>');
    const umschalten = () => vwBereichSetzen(fs, fs.classList.contains("vw-zu"));
    lg.addEventListener("click", umschalten);
    lg.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); umschalten(); } });
    vwBereichSetzen(fs, offen.has(fs.id), false);
  });
})();
document.querySelector(".pruefen-nav")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-vw-alle]"); if (!b) return;
  vwBereiche().filter((fs) => !fs.hidden).forEach((fs) => vwBereichSetzen(fs, b.dataset.vwAlle === "auf"));
});

// ===== v487: Verwaltung › 👥 Konten (Paket 19) – Liste, Rolle, Sperren, Passwort, neues Konto =====
let kontenListe = [];
let kontenZuletzt = new Map();
const KONTO_WOERTER = ["Zimba", "Tobel", "Maisaess", "Alpe", "Gargellen", "Silbertal", "Kristberg", "Hochjoch", "Vandans", "Raetikon", "Heustadel", "Schruns", "Valisera", "Gauertal", "Bartholomae", "Innerberg"];
function kontoPasswortVorschlag() {
  const r = new Uint32Array(3); crypto.getRandomValues(r);
  return `${KONTO_WOERTER[r[0] % KONTO_WOERTER.length]}-${KONTO_WOERTER[r[1] % KONTO_WOERTER.length]}-${1000 + (r[2] % 9000)}`;
}
function kontoMailVorschlag(name) {
  const eigen = (typeof sb !== "undefined" && kontoEigeneMail) || "";
  const [lokal, domain] = eigen.split("@");
  const kurz = String(name || "").trim().toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");
  if (!lokal || !domain || !kurz) return "";
  return `${lokal.split("+")[0]}+${kurz}@${domain}`;
}
let kontoEigeneMail = "";
async function kontoIchLaden() {
  try { const { data } = await sb.auth.getSession(); kontoEigeneMail = data?.session?.user?.email || ""; kontenEigeneId = data?.session?.user?.id || ""; } catch {}
}
function kontenMeldung(t, fehler = false) { const m = document.getElementById("konten-meldung"); if (m) { m.textContent = t || ""; m.classList.toggle("is-error", !!fehler); } }
function kontenFehlerText(e) {
  const t = e?.message || String(e || "");
  return /fs_kont|function|schema cache|does not exist/i.test(t) ? "Die Konten-Verwaltung ist noch nicht eingerichtet (SQL Paket 19 in Supabase ausführen)." : t;
}
async function kontenLaden() {
  const ziel = document.getElementById("konten-liste");
  if (!ziel || typeof sb === "undefined" || !sb) return;
  ziel.innerHTML = '<p class="capture-status">Wird geladen …</p>';
  await kontoIchLaden();
  let k, n;
  try {
    [k, n] = await Promise.all([
      sb.rpc("fs_konten_liste"),
      sb.from("nutzung").select("user_id, beginn").order("beginn", { ascending: false }).limit(1000),
    ]);
  } catch (e) { k = { error: e }; n = { error: e }; }
  if (k.error) { ziel.innerHTML = ""; kontenMeldung(kontenFehlerText(k.error), true); return; }
  kontenMeldung("");
  kontenListe = k.data || [];
  kontenZuletzt = new Map();
  for (const z of (n.error ? [] : n.data || [])) if (!kontenZuletzt.has(z.user_id)) kontenZuletzt.set(z.user_id, z.beginn);
  kontenRendern();
}
let kontenEigeneId = "";
const KONTO_ROLLE_TEXT = { eigentuemer: "Eigentümer", bearbeiter: "Bearbeiter", leser: "Leser" };
function kontoZuletztText(k) {
  const a = kontenZuletzt.get(k.user_id), b = k.zuletzt_angemeldet;
  const z = [a, b].filter(Boolean).sort().pop();
  return z ? `zuletzt aktiv ${nutzungZeitpunkt(z)}` : "noch nie angemeldet";
}
function kontenRendern() {
  const ziel = document.getElementById("konten-liste");
  if (!ziel) return;
  const anonym = kontenListe.filter((k) => k.anonym);
  const echte = kontenListe.filter((k) => !k.anonym);
  vwZahlSetzen("konten-box", echte.filter((k) => k.rolle).length);
  ziel.innerHTML = echte.map((k) => {
    const eigen = k.user_id === kontenEigeneId || k.rolle === "eigentuemer";
    const nie = !kontenZuletzt.has(k.user_id) && !k.zuletzt_angemeldet;
    const kopf = `<div class="konto-kopf"><strong>${escapeHtml(k.anzeigename || "– ohne Profil –")}</strong>
        <span class="konto-rolle konto-rolle--${escapeHtml(k.rolle || "keine")}">${k.rolle ? KONTO_ROLLE_TEXT[k.rolle] || escapeHtml(k.rolle) : "kein Zugriff"}</span>${k.aktiv === false ? '<span class="konto-rolle konto-rolle--gesperrt">gesperrt</span>' : ""}</div>
      <div class="konto-info">${escapeHtml(k.email || "")} · <span class="${nie ? "konto-nie" : ""}">${kontoZuletztText(k)}</span></div>`;
    if (eigen) return `<div class="konto-karte konto-karte--eigen" data-konto="${escapeHtml(k.user_id)}">${kopf}<div class="konto-info">${k.user_id === kontenEigeneId ? "Das bist du – Passwort unter ⚙ Konto." : "Eigentümer – nur per SQL änderbar."}</div></div>`;
    if (!k.rolle) return `<div class="konto-karte" data-konto="${escapeHtml(k.user_id)}">${kopf}
      <div class="konto-knoepfe"><input type="text" data-konto-name placeholder="Vorname" maxlength="60" value="${escapeHtml(((k.email || "").split("@")[0].split("+")[1] || "").replace(/^./, (c) => c.toUpperCase()))}">
        <select data-konto-neurolle><option value="leser">Leser</option><option value="bearbeiter">Bearbeiter</option></select>
        <button type="button" class="btn btn--secondary" data-konto-freischalten>✓ Freischalten</button></div></div>`;
    return `<div class="konto-karte${k.aktiv === false ? " konto-karte--gesperrt" : ""}" data-konto="${escapeHtml(k.user_id)}">${kopf}
      <div class="konto-knoepfe">
        <label>Rolle <select data-konto-rolle><option value="leser"${k.rolle === "leser" ? " selected" : ""}>Leser – nur lesen</option><option value="bearbeiter"${k.rolle === "bearbeiter" ? " selected" : ""}>Bearbeiter – erfassen und ändern</option></select></label>
        <button type="button" class="btn btn--secondary" data-konto-passwort>🔑 Neues Passwort</button>
        <button type="button" class="btn btn--secondary" data-konto-sperren>${k.aktiv === false ? "🔓 Freigeben" : "⛔ Sperren"}</button>
      </div><div class="konto-extra"></div></div>`;
  }).join("") + (anonym.length ? `<p class="capture-status konto-anonym">${anonym.length} anonyme ${anonym.length === 1 ? "Altkonto" : "Altkonten"} aus der Anfangszeit ohne Zugriff – im Supabase-Dashboard unter Authentication › Users löschbar.</p>` : "");
}
function kontoZugangsText(name, mail, pw) {
  const adresse = `${location.origin}${location.pathname.replace(/index\.html$/, "")}`;
  return `Familienspuren – dein Zugang\n\nAdresse: ${adresse}\nAnmeldename: ${mail}\nPasswort: ${pw}\n\nTipp: Die Seite im Browser öffnen und über „Teilen › Zum Home-Bildschirm“ als App ablegen. Nach der ersten Anmeldung kannst du unter ⚙ Konto ein eigenes Passwort wählen.`;
}
function kontoZugangsHtml(name, mail, pw) {
  return `<div class="konto-zugang"><p><strong>Zugangsdaten für ${escapeHtml(name)}</strong> – jetzt kopieren und weitergeben, das Passwort wird nirgends gespeichert:</p>
    <pre>${escapeHtml(kontoZugangsText(name, mail, pw))}</pre>
    <div class="konto-knoepfe"><button type="button" class="btn btn--primary" data-konto-kopieren>📋 Kopieren</button>${navigator.share ? '<button type="button" class="btn btn--secondary" data-konto-teilen>📤 Teilen</button>' : ""}</div></div>`;
}
async function kontoSetzen(k, aenderung, okText) {
  const { error } = await sb.rpc("fs_konto_setzen", { p_user: k.user_id, p_rolle: aenderung.rolle ?? k.rolle, p_name: aenderung.name ?? k.anzeigename, p_aktiv: aenderung.aktiv ?? (k.aktiv !== false) });
  if (error) { kontenMeldung(kontenFehlerText(error), true); kontenRendern(); return false; }
  kontenMeldung(okText);
  await kontenLaden();
  kontenMeldung(okText);
  return true;
}
async function kontoNeuFormular() {
  const box = document.getElementById("konten-neu");
  if (!box) return;
  if (!kontoEigeneMail) await kontoIchLaden();
  box.hidden = false;
  box.innerHTML = `<div class="gv-editor"><h4>➕ Neues Konto</h4>
    <div class="gv-zeile">
      <label class="field"><span>Vorname (so erscheint er in der App)</span><input type="text" id="kn-name" maxlength="60"></label>
      <label class="field"><span>Rolle</span><select id="kn-rolle"><option value="leser">Leser – nur lesen</option><option value="bearbeiter">Bearbeiter – erfassen und ändern</option></select></label>
    </div>
    <label class="field"><span>Anmeldename (eine E-Mail-Adresse, muss kein echtes Postfach sein)</span><input type="email" id="kn-mail" maxlength="120" autocomplete="off"></label>
    <label class="field"><span>Startpasswort (mindestens 10 Zeichen)</span><span class="konto-pw-zeile"><input type="text" id="kn-pw" maxlength="72" autocomplete="off" value="${kontoPasswortVorschlag()}"><button type="button" class="btn btn--secondary" id="kn-pw-neu" title="Anderen Vorschlag">🎲</button></span></label>
    <div class="gv-knoepfe"><button type="button" class="btn btn--primary" id="kn-anlegen">Konto anlegen</button><button type="button" class="btn btn--secondary" id="kn-abbrechen">Abbrechen</button></div>
    <div id="kn-ergebnis"></div></div>`;
  const name = box.querySelector("#kn-name"), mail = box.querySelector("#kn-mail");
  let mailSelbst = false;
  mail.addEventListener("input", () => { mailSelbst = true; });
  name.addEventListener("input", () => { if (!mailSelbst) mail.value = kontoMailVorschlag(name.value); });
  box.querySelector("#kn-pw-neu").addEventListener("click", () => { box.querySelector("#kn-pw").value = kontoPasswortVorschlag(); });
  box.querySelector("#kn-abbrechen").addEventListener("click", () => { box.hidden = true; box.innerHTML = ""; });
  box.querySelector("#kn-anlegen").addEventListener("click", async (e) => {
    const n = name.value.trim(), m = mail.value.trim().toLowerCase(), pw = box.querySelector("#kn-pw").value, rolle = box.querySelector("#kn-rolle").value;
    if (!n) { kontenMeldung("Bitte einen Vornamen eingeben.", true); name.focus(); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) { kontenMeldung("Der Anmeldename muss wie eine E-Mail-Adresse aussehen.", true); mail.focus(); return; }
    if (pw.length < 10) { kontenMeldung("Das Passwort braucht mindestens 10 Zeichen.", true); return; }
    e.target.disabled = true;
    const { error } = await sb.rpc("fs_konto_anlegen", { p_email: m, p_passwort: pw, p_name: n, p_rolle: rolle });
    e.target.disabled = false;
    if (error) { kontenMeldung(kontenFehlerText(error), true); return; }
    kontenMeldung(`${n} ist angelegt (${KONTO_ROLLE_TEXT[rolle]}).`);
    box.querySelector(".gv-editor").innerHTML = `<h4>✓ ${escapeHtml(n)} angelegt</h4>${kontoZugangsHtml(n, m, pw)}<div class="gv-knoepfe"><button type="button" class="btn btn--secondary" id="kn-fertig">Fertig</button></div>`;
    box.querySelector("#kn-fertig").addEventListener("click", () => { box.hidden = true; box.innerHTML = ""; });
    await kontenLaden();
    kontenMeldung(`${n} ist angelegt (${KONTO_ROLLE_TEXT[rolle]}).`);
  });
  name.focus();
}
document.getElementById("konten-laden")?.addEventListener("click", kontenLaden);
document.getElementById("konten-neu-knopf")?.addEventListener("click", kontoNeuFormular);
document.getElementById("konten-nav")?.addEventListener("click", () => { if (!kontenListe.length) void kontenLaden(); });
document.getElementById("tab-verlauf")?.addEventListener("click", async (e) => {
  const kopieren = e.target.closest("[data-konto-kopieren], [data-konto-teilen]");
  if (kopieren) {
    const text = kopieren.closest(".konto-zugang")?.querySelector("pre")?.textContent || "";
    if (kopieren.hasAttribute("data-konto-teilen")) { try { await navigator.share({ text }); } catch {} return; }
    try { await navigator.clipboard.writeText(text); kopieren.textContent = "✓ Kopiert"; } catch { kontenMeldung("Kopieren ging nicht – bitte den Text markieren und kopieren.", true); }
    return;
  }
  const karte = e.target.closest(".konto-karte");
  if (!karte) return;
  const k = kontenListe.find((x) => x.user_id === karte.dataset.konto);
  if (!k) return;
  if (e.target.closest("[data-konto-freischalten]")) {
    const name = karte.querySelector("[data-konto-name]").value.trim();
    if (!name) { kontenMeldung("Bitte einen Vornamen eingeben.", true); return; }
    const rolle = karte.querySelector("[data-konto-neurolle]").value;
    await kontoSetzen(k, { rolle, name, aktiv: true }, `${name} ist freigeschaltet (${KONTO_ROLLE_TEXT[rolle]}).`);
  } else if (e.target.closest("[data-konto-sperren]")) {
    const sperren = k.aktiv !== false;
    if (sperren && !window.confirm(`${k.anzeigename} sperren? Beim nächsten Öffnen kommt nur noch „kein Zugriff“. Daten bleiben erhalten, Freigeben geht jederzeit.`)) return;
    await kontoSetzen(k, { aktiv: !sperren }, sperren ? `${k.anzeigename} ist gesperrt.` : `${k.anzeigename} ist wieder freigegeben.`);
  } else if (e.target.closest("[data-konto-passwort]")) {
    const extra = karte.querySelector(".konto-extra");
    extra.innerHTML = `<span class="konto-pw-zeile"><input type="text" data-konto-pw value="${kontoPasswortVorschlag()}" maxlength="72" autocomplete="off"><button type="button" class="btn btn--primary" data-konto-pw-setzen>Passwort setzen</button></span>`;
  } else if (e.target.closest("[data-konto-pw-setzen]")) {
    const pw = karte.querySelector("[data-konto-pw]").value;
    if (pw.length < 10) { kontenMeldung("Das Passwort braucht mindestens 10 Zeichen.", true); return; }
    const { error } = await sb.rpc("fs_konto_passwort", { p_user: k.user_id, p_passwort: pw });
    if (error) { kontenMeldung(kontenFehlerText(error), true); return; }
    kontenMeldung(`Neues Passwort für ${k.anzeigename} gesetzt.`);
    karte.querySelector(".konto-extra").innerHTML = kontoZugangsHtml(k.anzeigename, k.email, pw);
  }
});
document.getElementById("tab-verlauf")?.addEventListener("change", async (e) => {
  const sel = e.target.closest("[data-konto-rolle]");
  if (!sel) return;
  const k = kontenListe.find((x) => x.user_id === sel.closest(".konto-karte")?.dataset.konto);
  if (!k || sel.value === k.rolle) return;
  await kontoSetzen(k, { rolle: sel.value }, `${k.anzeigename} ist jetzt ${KONTO_ROLLE_TEXT[sel.value]} – gilt beim nächsten Öffnen der App.`);
});

/* ===================== v500: Kirchenbuch-Statistik (Verwaltung, nur Eigentümer) ===================== */
// Stand heute aus personen/familien/Trauungsbuch-Quellen, Verlauf rückwärts aus dem Änderungsprotokoll.
const KB_STAT_ARTEN = [
  { key: "T", feld: "taufbuch_link", name: "Taufbuch", farbe: "#174f3b" },
  { key: "Tr", feld: "trauungsbuch_link", name: "Trauungsbuch", farbe: "#b7791f" },
  { key: "S", feld: "sterbebuch_link", name: "Sterbebuch", farbe: "#6b4f8a" }
];
const kbGesetzt = (v) => v !== null && v !== undefined && String(v).trim() !== "";
async function kbStatistikLaden() {
  const box = document.getElementById("kb-stat"), meld = document.getElementById("kb-stat-meldung");
  if (!box || typeof rolleIstEigentuemer === "function" && !rolleIstEigentuemer()) return;
  meld.textContent = "Wird berechnet …"; box.innerHTML = "";
  try {
    const [pe, fa, tq, pr] = await Promise.all([
      alleZeilenLaden(() => sb.from("personen").select("id, taufbuch_link, sterbebuch_link, trauungsbuch_link, sterbedatum, sterbejahr").order("id")),
      alleZeilenLaden(() => sb.from("familien").select("id, partner_a_id, partner_b_id, familientyp").order("id")),
      alleZeilenLaden(() => sb.from("familien_trauungsbuch_quellen").select("familie_id, trauungsbuch_link").order("familie_id")),
      alleZeilenLaden(() => sb.from("aenderungsprotokoll").select("id, zeitpunkt, benutzer, tabelle, aktion, aenderungen")
        .in("tabelle", ["personen", "familien_trauungsbuch_quellen"])
        .or("aenderungen->>taufbuch_link.not.is.null,aenderungen->>sterbebuch_link.not.is.null,aenderungen->>trauungsbuch_link.not.is.null")
        .order("id"))
    ]);
    if (pe.error || fa.error) throw pe.error || fa.error;
    const stand = kbStandBerechnen(pe.data || [], fa.data || [], tq.error ? [] : tq.data || []);
    const verlauf = pr.error ? null : kbVerlaufBerechnen(pr.data || [], stand.zaehler);
    box.innerHTML = kbStatistikHtml(stand, verlauf);
    meld.textContent = pr.error ? "Der Verlauf ist nicht verfügbar (Änderungsprotokoll nicht lesbar)." : "";
  } catch (e) { meld.textContent = `Fehler: ${e.message || e}`; }
}
function kbStandBerechnen(personen, familien, quellen) {
  const P = new Map(personen.map((p) => [p.id, p]));
  const mitQuelle = new Set(quellen.filter((q) => kbGesetzt(q.trauungsbuch_link)).map((q) => q.familie_id));
  const ehen = familien.filter((f) => f.partner_a_id && f.partner_b_id && String(f.familientyp || "") !== "Eltern");
  const eheMitTr = ehen.filter((f) => mitQuelle.has(f.id) || kbGesetzt(P.get(f.partner_a_id)?.trauungsbuch_link) || kbGesetzt(P.get(f.partner_b_id)?.trauungsbuch_link));
  const tot = personen.filter((p) => p.sterbedatum || p.sterbejahr);
  const ehenVon = new Map(), trVon = new Map();
  for (const f of ehen) for (const id of [f.partner_a_id, f.partner_b_id]) {
    ehenVon.set(id, (ehenVon.get(id) || 0) + 1);
    if (mitQuelle.has(f.id)) trVon.set(id, true);
  }
  const vollstaendig = personen.filter((p) => {
    const T = kbGesetzt(p.taufbuch_link), S = kbGesetzt(p.sterbebuch_link), istTot = !!(p.sterbedatum || p.sterbejahr);
    const Tr = trVon.get(p.id) || kbGesetzt(p.trauungsbuch_link);
    return T && (!ehenVon.get(p.id) || Tr) && (!istTot || S);
  }).length;
  return {
    personen: personen.length, T: personen.filter((p) => kbGesetzt(p.taufbuch_link)).length,
    ehen: ehen.length, Tr: eheMitTr.length, tot: tot.length, S: tot.filter((p) => kbGesetzt(p.sterbebuch_link)).length, vollstaendig,
    // Zähler in derselben Einheit wie das Protokoll (Einträge): für den Verlauf
    zaehler: { T: personen.filter((p) => kbGesetzt(p.taufbuch_link)).length, S: personen.filter((p) => kbGesetzt(p.sterbebuch_link)).length,
      Tr: quellen.filter((q) => kbGesetzt(q.trauungsbuch_link)).length + personen.filter((p) => kbGesetzt(p.trauungsbuch_link)).length }
  };
}
// Jede Protokollzeile → Änderung je Art (+1 Link dazu, −1 Link weg)
function kbProtokollDelta(e) {
  const d = e.aenderungen || {}, out = { T: 0, Tr: 0, S: 0 };
  for (const a of KB_STAT_ARTEN) {
    if (!(a.feld in d)) continue;
    if (e.aktion === "aendern") { const w = d[a.feld] || {}; out[a.key] += (kbGesetzt(w.neu) ? 1 : 0) - (kbGesetzt(w.alt) ? 1 : 0); }
    else if (e.aktion === "einfuegen") out[a.key] += kbGesetzt(d[a.feld]) ? 1 : 0;
    else if (e.aktion === "loeschen") out[a.key] -= kbGesetzt(d[a.feld]) ? 1 : 0;
  }
  return out;
}
function kbTag(iso) { const t = new Date(iso); return new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function kbVerlaufBerechnen(protokoll, zaehler) {
  if (!protokoll.length) return { tage: [], wochen: [], start: null };
  const proTag = new Map(), proWoche = new Map();
  const wocheVon = (tag) => { const d = new Date(`${tag}T12:00:00Z`); const wt = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wt); return d.toISOString().slice(0, 10); };
  for (const e of protokoll) {
    const dl = kbProtokollDelta(e); if (!dl.T && !dl.Tr && !dl.S) continue;
    const tag = kbTag(e.zeitpunkt);
    const t = proTag.get(tag) || { T: 0, Tr: 0, S: 0 }; for (const k of ["T", "Tr", "S"]) t[k] += dl[k]; proTag.set(tag, t);
    const w = wocheVon(tag), wo = proWoche.get(w) || { woche: w, T: 0, Tr: 0, S: 0, wer: new Map() };
    for (const k of ["T", "Tr", "S"]) wo[k] += dl[k];
    const sum = dl.T + dl.Tr + dl.S; if (sum > 0) wo.wer.set(e.benutzer || "?", (wo.wer.get(e.benutzer || "?") || 0) + sum);
    proWoche.set(w, wo);
  }
  const start = kbTag(protokoll[0].zeitpunkt), heute = kbTag(new Date().toISOString());
  // rückwärts vom heutigen Stand: Wert am Ende eines Tages = heute − alle Änderungen danach
  const tage = [];
  for (let d = new Date(`${start}T12:00:00Z`); d.toISOString().slice(0, 10) <= heute; d.setUTCDate(d.getUTCDate() + 1)) tage.push(d.toISOString().slice(0, 10));
  const werte = new Map(); const lauf = { ...zaehler };
  for (let i = tage.length - 1; i >= 0; i--) {
    werte.set(tage[i], { ...lauf });
    const dl = proTag.get(tage[i]); if (dl) for (const k of ["T", "Tr", "S"]) lauf[k] -= dl[k];
  }
  return { start, tage: tage.map((t) => ({ tag: t, ...werte.get(t) })), wochen: [...proWoche.values()].sort((a, b) => b.woche.localeCompare(a.woche)) };
}
function kbStatistikHtml(s, v) {
  const pz = (a, b) => b ? ` <small>(${Math.round(100 * a / b)} %)</small>` : "";
  const kachel = (zahl, von, text, filter, farbe) => `<button type="button" class="kb-kachel" data-kb-filter="${filter}" style="--kb-farbe:${farbe}" title="Im Bestand zeigen, wem er noch fehlt"><b>${chrZahlP(zahl)}</b><span>von ${chrZahlP(von)}${pz(zahl, von)}</span><em>${text}</em></button>`;
  let h = `<div class="kb-kacheln">
    ${kachel(s.T, s.personen, "Personen mit Taufbuch", "kb:T", KB_STAT_ARTEN[0].farbe)}
    ${kachel(s.Tr, s.ehen, "Ehen mit Trauungsbuch", "kb:Tr", KB_STAT_ARTEN[1].farbe)}
    ${kachel(s.S, s.tot, "Verstorbene mit Sterbebuch", "kb:S", KB_STAT_ARTEN[2].farbe)}
    ${kachel(s.vollstaendig, s.personen, "Personen vollständig belegt", "kb:alle", "#2b2a28")}
  </div><p class="capture-status">Antippen öffnet den Bestand mit allen, bei denen dieser Link noch fehlt (bzw. bei „vollständig“ alle vollständigen).</p>`;
  if (!v) return h;
  if (!v.tage.length) return h + `<p class="capture-status">Im Änderungsprotokoll gibt es noch keine Kirchenbuch-Änderungen.</p>`;
  h += `<h4 class="kb-titel">Verlauf seit ${new Date(`${v.start}T12:00:00`).toLocaleDateString("de-AT")}</h4>${kbKurveSvg(v.tage)}
    <p class="kb-legende">${KB_STAT_ARTEN.map((a) => `<span><i style="background:${a.farbe}"></i>${a.name}</span>`).join("")}<span class="tb-klein">Anzahl eingetragener Links am Ende jedes Tages</span></p>`;
  const wer = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([n, z]) => `${chrEscP(n)} ${z}`).join(", ");
  const sig = (n) => n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "–";
  h += `<h4 class="kb-titel">Je Woche</h4><table class="kb-tabelle"><thead><tr><th>Woche ab</th><th>Taufbuch</th><th>Trauung</th><th>Sterbebuch</th><th>Eingetragen von</th></tr></thead><tbody>${v.wochen.slice(0, 12).map((w) =>
    `<tr><td>${new Date(`${w.woche}T12:00:00`).toLocaleDateString("de-AT", { day: "numeric", month: "short", year: "numeric" })}</td><td>${sig(w.T)}</td><td>${sig(w.Tr)}</td><td>${sig(w.S)}</td><td>${wer(w.wer)}</td></tr>`).join("")}</tbody></table>`;
  return h;
}
function chrZahlP(n) { return typeof chrZahl === "function" ? chrZahl(n) : String(n); }
function chrEscP(t) { return typeof escapeHtml === "function" ? escapeHtml(t) : String(t); }
function kbKurveSvg(tage) {
  const W = 640, H = 200, L = 44, R = 8, O = 10, U = 24;
  const max = Math.max(1, ...tage.flatMap((t) => [t.T, t.Tr, t.S]));
  const x = (i) => L + (tage.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (tage.length - 1));
  const y = (v) => O + (H - O - U) * (1 - v / max);
  const linie = (k, farbe) => `<polyline fill="none" stroke="${farbe}" stroke-width="2" stroke-linejoin="round" points="${tage.map((t, i) => `${x(i).toFixed(1)},${y(Math.max(0, t[k])).toFixed(1)}`).join(" ")}"/>`;
  const raster = [0, 0.5, 1].map((f) => { const v = Math.round(max * f); return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e4ddd0"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`; }).join("");
  const datum = (t) => new Date(`${t}T12:00:00`).toLocaleDateString("de-AT", { day: "numeric", month: "short" });
  const achse = `<text x="${L}" y="${H - 6}">${datum(tage[0].tag)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${datum(tage[tage.length - 1].tag)}</text>`;
  const ende = tage[tage.length - 1];
  const punkte = KB_STAT_ARTEN.map((a) => `<circle cx="${x(tage.length - 1)}" cy="${y(ende[a.key])}" r="3.5" fill="${a.farbe}"><title>${a.name}: ${ende[a.key]}</title></circle>`).join("");
  return `<svg class="kb-kurve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf der Kirchenbuch-Links">${raster}${KB_STAT_ARTEN.map((a) => linie(a.key, a.farbe)).join("")}${punkte}${achse}</svg>`;
}
document.getElementById("kb-stat-laden")?.addEventListener("click", () => void kbStatistikLaden());
document.getElementById("kb-stat")?.addEventListener("click", (e) => {
  const k = e.target.closest("[data-kb-filter]"); if (!k) return;
  const sel = document.getElementById("personen-pruef-filter"); if (!sel) return;
  document.querySelector('.tab-btn[data-tab="liste"]')?.click();
  sel.value = k.dataset.kbFilter; sel.dispatchEvent(new Event("change", { bubbles: true }));
});

// =====================================================================
// v506: Aufgaben – persönliche Aufgaben vom Eigentümer an einzelne Nutzer (Tabelle aufgaben, SQL Paket 25)
// Vorlage „kinder_enkel“: Kinder und Enkel der Bezugsperson eintragen. Die Antwort wird als Einreichung
// gespeichert; erst der Eigentümer übernimmt sie (Zeile für Zeile) in den Bestand.
// =====================================================================
const AUF_VORLAGEN = { kinder_enkel: "Kinder und Enkel eintragen", person_angaben: "Angaben zur Person", frage: "Freie Frage" };   // v507: zwei Vorlagen mehr
const AUF_STATUS = { offen: "📋 offen", eingereicht: "📨 eingereicht", erledigt: "✓ übernommen", zurueckgezogen: "zurückgezogen" };
const AUF_STANDARD_TEXT = "Kannst du bitte deine Kinder und Enkel mit Geburtsdatum eintragen? Was schon bekannt ist, steht bereits drin – bitte nur ergänzen oder korrigieren. Danke!";
let aufListe = [], aufKonten = new Map(), aufBezug = null;

function aufName(p) { return p ? [p.vorname, p.nachname].filter(Boolean).join(" ") + (p.Ledigenname && p.Ledigenname !== p.nachname ? `, geb. ${p.Ledigenname}` : "") : "?"; }
function aufJahre(p) {
  const g = String(p?.geburtsdatum || p?.geburtsjahr || "").slice(0, 4), t = String(p?.sterbedatum || p?.sterbejahr || "").slice(0, 4);
  return g || t ? ` (${g || "?"}${t ? `–${t}` : ""})` : "";
}
function aufDatumText(p) {
  if (p?.geburtsdatum) { const [y, m, d] = String(p.geburtsdatum).slice(0, 10).split("-"); return `${d}.${m}.${y}`; }
  return p?.geburtsjahr ? String(p.geburtsjahr) : "";
}
// „12.3.1965“, „1965“, „3.1965“ → { datum: "1965-03-12" | null, jahr: 1965 | null, ok }
function aufDatumLesen(text) {
  const t = String(text || "").trim();
  if (!t) return { datum: null, jahr: null, ok: true };
  let m = t.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/);
  if (m) {
    const d = +m[1], mo = +m[2], y = +m[3];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d && y > 1500 && y <= new Date().getFullYear())
      return { datum: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`, jahr: y, ok: true };
    return { datum: null, jahr: null, ok: false };
  }
  m = t.match(/^(?:\d{1,2}\.\s*)?(\d{4})$/);
  if (m && +m[1] > 1500 && +m[1] <= new Date().getFullYear()) return { datum: null, jahr: +m[1], ok: true };
  return { datum: null, jahr: null, ok: false };
}
// v508: Datum wie überall in der App als Auswahl Tag / Monat / Jahr (keine Tippfehler)
function aufDatumHtml(feld, wert, label = "") {
  const t = String(wert || "").trim();
  let d = "", m = "", y = "";
  let r = t.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/);
  if (r) { d = r[1].padStart(2, "0"); m = r[2].padStart(2, "0"); y = r[3]; }
  else if ((r = t.match(/(\d{4})$/))) y = r[1];
  const opt = (v, txt, sel) => `<option value="${v}" ${sel ? "selected" : ""}>${txt}</option>`;
  const tage = Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0"));
  const jahre = []; for (let j = new Date().getFullYear(); j >= 1600; j--) jahre.push(String(j));
  return `<div class="date-parts date-parts--with-year auf-datum" data-f="${feld}" role="group" ${label ? `aria-label="${escapeHtml(label)}"` : ""}>
    <select data-teil="tag" aria-label="Tag">${opt("", "Tag", !d)}${tage.map((v) => opt(v, String(+v), v === d)).join("")}</select>
    <select data-teil="monat" aria-label="Monat">${opt("", "Monat", !m)}${MONATE.map((n, i) => { const v = String(i + 1).padStart(2, "0"); return opt(v, n, v === m); }).join("")}</select>
    <select data-teil="jahr" aria-label="Jahr">${opt("", "Jahr", !y)}${jahre.map((v) => opt(v, v, v === y)).join("")}</select>
  </div>`;
}
// liefert „TT.MM.JJJJ“, „JJJJ“, „“ – oder „?“ wenn unvollständig (Tag/Monat ohne Jahr, Tag ohne Monat)
function aufDatumWert(el) {
  if (!el) return "";
  if (el.tagName === "INPUT") return el.value.trim();
  const g = (t) => el.querySelector(`[data-teil="${t}"]`)?.value || "";
  const d = g("tag"), m = g("monat"), y = g("jahr");
  if (!y) return d || m ? "?" : "";
  if (d && !m) return "?";
  return d && m ? `${d}.${m}.${y}` : y;
}
function aufDatumFehler(wert) {
  if (wert === "?") return "Bitte beim Datum auch Monat und Jahr wählen – unbekannten Tag oder Monat einfach leer lassen.";
  return aufDatumLesen(wert).ok ? "" : "Diesen Tag gibt es in dem Monat nicht – bitte das Datum prüfen.";
}
function aufPerson(id) { return (personenCache || []).find((p) => p.id === id) || null; }
function aufFamilienVon(id) { return (familienAuswahlCache || []).filter((f) => f.partner_a_id === id || f.partner_b_id === id); }
function aufKinderVon(id) {
  const fams = new Set(aufFamilienVon(id).map((f) => f.id)), ids = [];
  (familienKinderAuswahlCache || []).forEach((k) => { if (fams.has(k.familie_id) && !ids.includes(k.kind_id)) ids.push(k.kind_id); });
  return ids.map(aufPerson).filter(Boolean).sort((a, b) => String(a.geburtsdatum || a.geburtsjahr || "9999").localeCompare(String(b.geburtsdatum || b.geburtsjahr || "9999")));
}
function aufFamilieText(f, ich) {
  const partnerId = f.partner_a_id === ich ? f.partner_b_id : f.partner_a_id;
  const partner = partnerId ? aufPerson(partnerId) : null;
  return partner ? `mit ${aufName(partner)}` : "ohne zweiten Elternteil";
}

// ---------- Empfänger: Karte beim Start, Formular, eigene Aufgaben im Konto ----------
async function aufgabenEigeneLaden() {
  if (typeof offlineModus !== "undefined" && offlineModus) return [];
  const uid = (await sb.auth.getSession())?.data?.session?.user?.id;
  if (!uid) return [];
  const { data, error } = await sb.from("aufgaben").select("*").eq("empfaenger", uid).in("status", ["offen", "eingereicht"]).order("erstellt_am", { ascending: true });
  if (error) return [];
  return data || [];
}
// Beim Start: offene Aufgabe einmal am Tag zeigen. true = es wurde etwas gezeigt (Tagesblatt nicht darüberlegen)
async function aufgabenStartPruefen() {
  try {
    const liste = (await aufgabenEigeneLaden()).filter((a) => a.status === "offen");
    if (!liste.length) return false;
    const a = liste[0], key = `fs-aufgabe-gezeigt-${a.id}`, heute = wienIso();
    try { if (localStorage.getItem(key) === heute) return false; localStorage.setItem(key, heute); } catch {}
    aufgabeKarteZeigen(a);
    return true;
  } catch { return false; }
}
function aufgabeKarteZeigen(a) {
  const f = komfortFenster(`<h3>📋 Eine Aufgabe für dich</h3>
    ${a.nachricht ? `<p class="auf-nachricht">${escapeHtml(a.nachricht)}</p>` : ""}
    <p class="capture-status">${escapeHtml(AUF_VORLAGEN[a.vorlage] || "Aufgabe")}${a.person_name ? ` · für ${escapeHtml(a.person_name)}` : ""}. Dauert nur ein paar Minuten – was schon bekannt ist, steht bereits drin.</p>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-auf-spaeter>Später</button><button type="button" class="btn btn--primary" data-auf-los>Jetzt ausfüllen</button></div>`, { klasse: "komfort-fenster--aufgabe" });
  f.querySelector("[data-auf-spaeter]").addEventListener("click", () => komfortFensterZu());
  f.querySelector("[data-auf-los]").addEventListener("click", () => aufgabeFormularZeigen(a));
}
async function aufgabeEigeneOeffnen() {
  const liste = await aufgabenEigeneLaden();
  if (liste.length) aufgabeFormularZeigen(liste[0]);
  else zeigeToast?.("Im Moment hast du keine offene Aufgabe – danke!");
}
function aufZeileHtml(z, art) {   // art: kind | enkel
  const w = z.geschlecht === "weiblich";
  return `<div class="auf-zeile" data-art="${art}" ${z.id ? `data-id="${escapeHtml(z.id)}"` : ""}>
    <div class="auf-felder">
      <input type="text" data-f="vorname" placeholder="Vorname" value="${escapeHtml(z.vorname || "")}" autocomplete="off">
      <input type="text" data-f="nachname" placeholder="Nachname" value="${escapeHtml(z.nachname || "")}" autocomplete="off">
      <input type="text" data-f="ledigenname" placeholder="geb. (bei Frauen)" value="${escapeHtml(z.ledigenname || "")}" autocomplete="off" ${w ? "" : 'class="auf-nur-w"'}>
      ${aufDatumHtml("geburt", z.geburt, "Geburtsdatum")}
      <select data-f="geschlecht"><option value="">Geschlecht …</option><option value="weiblich" ${w ? "selected" : ""}>weiblich</option><option value="männlich" ${z.geschlecht === "männlich" ? "selected" : ""}>männlich</option></select>
      ${z.id ? "" : `<input type="text" data-f="anderer" placeholder="${art === "kind" ? "anderer Elternteil (Mutter/Vater)" : "anderer Elternteil"}" value="${escapeHtml(z.anderer || "")}" autocomplete="off">`}
    </div>
    ${z.id ? '<span class="auf-bekannt">schon bekannt</span>' : '<button type="button" class="btn btn--ghost auf-weg" data-auf-weg aria-label="Zeile entfernen">✕</button>'}
  </div>`;
}
function aufAusPerson(p) { return { id: p.id, vorname: p.vorname || "", nachname: p.nachname || "", ledigenname: p.Ledigenname || "", geburt: aufDatumText(p), geschlecht: p.geschlecht || "" }; }
function aufKindBlockHtml(k) {
  return `<fieldset class="auf-kind">${aufZeileHtml(k, "kind")}
    <div class="auf-enkel"><p class="auf-enkel-titel">Kinder davon (Enkel)</p>
      ${(k.enkel || []).map((e) => aufZeileHtml(e, "enkel")).join("")}
      <button type="button" class="btn btn--ghost" data-auf-neu="enkel">＋ Enkel hinzufügen</button>
    </div></fieldset>`;
}
async function aufgabeFormularZeigen(a) {
  if (typeof personenCacheGeladen !== "undefined" && !personenCacheGeladen && typeof loadPersonen === "function") { try { await loadPersonen(); } catch {} }
  if (a.vorlage === "person_angaben") return aufFormularPerson(a);   // v507
  if (a.vorlage === "frage") return aufFormularFrage(a);
  const bezug = aufPerson(a.person_id);
  // Vorbelegen: frühere Antwort, sonst der Bestand
  let kinder = a.antwort?.kinder;
  if (!Array.isArray(kinder)) kinder = bezug ? aufKinderVon(bezug.id).map((k) => ({ ...aufAusPerson(k), enkel: aufKinderVon(k.id).map(aufAusPerson) })) : [];
  const f = komfortFenster(`<h3>📋 ${escapeHtml(AUF_VORLAGEN[a.vorlage] || "Aufgabe")}</h3>
    ${a.nachricht ? `<p class="auf-nachricht">${escapeHtml(a.nachricht)}</p>` : ""}
    <p class="capture-status">Kinder von <strong>${escapeHtml(bezug ? aufName(bezug) : a.person_name || "?")}</strong>. Bitte Namen und Geburtsdatum ergänzen oder korrigieren (unbekannten Tag oder Monat leer lassen); fehlende Kinder und Enkel mit ＋ hinzufügen. Alles wird geprüft, bevor es in den Stammbaum kommt.</p>
    <form class="auf-form" novalidate>
      <div class="auf-kinder">${kinder.map(aufKindBlockHtml).join("")}</div>
      <button type="button" class="btn btn--secondary" data-auf-neu="kind">＋ Kind hinzufügen</button>
      <label class="auf-bemerkung">Noch etwas dazu? (freiwillig)<textarea data-f="bemerkung" rows="2" maxlength="1500">${escapeHtml(a.antwort?.bemerkung || "")}</textarea></label>
      <p class="form-message auf-meldung"></p>
      <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-auf-zu>Abbrechen</button><button type="submit" class="btn btn--primary">📨 Speichern und absenden</button></div>
    </form>`, { klasse: "komfort-fenster--aufgabe auf-fenster" });
  const form = f.querySelector("form"), meldung = f.querySelector(".auf-meldung");
  f.querySelector("[data-auf-zu]").addEventListener("click", () => komfortFensterZu());
  form.addEventListener("click", (e) => {
    const neu = e.target.closest("[data-auf-neu]");
    if (neu?.dataset.aufNeu === "kind") {
      f.querySelector(".auf-kinder").insertAdjacentHTML("beforeend", aufKindBlockHtml({ enkel: [] }));
      f.querySelector(".auf-kinder > .auf-kind:last-child input[data-f=vorname]")?.focus();
    } else if (neu?.dataset.aufNeu === "enkel") {
      neu.insertAdjacentHTML("beforebegin", aufZeileHtml({}, "enkel"));
      neu.previousElementSibling.querySelector("input[data-f=vorname]")?.focus();
    }
    const weg = e.target.closest("[data-auf-weg]");
    if (weg) { const z = weg.closest(".auf-zeile"); (z.dataset.art === "kind" ? z.closest(".auf-kind") : z).remove(); }
  });
  form.addEventListener("change", (e) => {
    if (e.target.matches("select[data-f=geschlecht]")) e.target.closest(".auf-zeile").querySelector("input[data-f=ledigenname]")?.classList.toggle("auf-nur-w", e.target.value !== "weiblich");
  });
  const lies = (z) => {
    const v = (n) => z.querySelector(`[data-f=${n}]`)?.value?.trim() || "";
    return { ...(z.dataset.id ? { id: z.dataset.id } : {}), vorname: v("vorname"), nachname: v("nachname"), ledigenname: v("ledigenname"), geburt: aufDatumWert(z.querySelector("[data-f=geburt]")), geschlecht: v("geschlecht"), ...(z.dataset.id ? {} : { anderer: v("anderer") }) };
  };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    meldung.textContent = ""; f.querySelectorAll(".auf-fehler").forEach((x) => x.classList.remove("auf-fehler"));
    const kinderNeu = [];
    let fehler = null;
    for (const block of f.querySelectorAll(".auf-kind")) {
      const kz = block.querySelector(':scope > .auf-zeile'), k = lies(kz);
      const enkel = [...block.querySelectorAll(".auf-enkel .auf-zeile")].map((z) => [z, lies(z)]).filter(([, x]) => x.id || x.vorname || x.nachname || x.geburt);
      if (!k.id && !k.vorname && !k.nachname && !k.geburt && !enkel.length) continue;   // leere neue Zeile
      for (const [z, x] of [[kz, k], ...enkel]) {
        if (!x.vorname) { fehler = fehler || [z.querySelector("[data-f=vorname]"), "Bitte einen Vornamen eintragen."]; }
        else if (aufDatumFehler(x.geburt)) { fehler = fehler || [z.querySelector("[data-f=geburt]"), aufDatumFehler(x.geburt)]; }
        else if (!x.geschlecht) { fehler = fehler || [z.querySelector("[data-f=geschlecht]"), "Bitte weiblich oder männlich auswählen."]; }
      }
      kinderNeu.push({ ...k, enkel: enkel.map(([, x]) => x) });
    }
    if (fehler) { fehler[0].classList.add("auf-fehler"); (fehler[0].querySelector?.("select") || fehler[0]).focus(); meldung.textContent = fehler[1]; return; }
    const antwort = { version: 1, kinder: kinderNeu, bemerkung: form.querySelector("[data-f=bemerkung]").value.trim() };
    const knopf = form.querySelector("[type=submit]"); knopf.disabled = true; knopf.textContent = "… wird gesendet";
    const { error } = await sb.from("aufgaben").update({ antwort, status: "eingereicht" }).eq("id", a.id);
    knopf.disabled = false; knopf.textContent = "📨 Speichern und absenden";
    if (error) { meldung.textContent = istNetzFehler?.(error) ? "Ohne Internet geht das Absenden nicht – bitte später nochmals." : `Speichern ging nicht: ${error.message}`; return; }
    komfortFenster(`<h3>Danke! 🙏</h3><p>Deine Angaben sind angekommen. Sie werden durchgesehen und dann in den Stammbaum eingetragen.</p><p class="capture-status">Bis dahin kannst du sie unter ⚙ Konto › Meine Aufgaben noch ändern.</p><div class="tour-knoepfe"><button type="button" class="btn btn--primary" data-auf-ok>Schließen</button></div>`, { klasse: "komfort-fenster--aufgabe" })
      .querySelector("[data-auf-ok]").addEventListener("click", () => komfortFensterZu());
    void aufgabenKontoZeigen();
  });
}
async function aufgabenKontoZeigen() {
  const ziel = document.getElementById("konto-aufgaben");
  if (!ziel) return;
  const liste = await aufgabenEigeneLaden();
  ziel.closest(".konto-aufgaben-bereich")?.toggleAttribute("hidden", !liste.length);
  ziel.innerHTML = liste.map((a) => `<p><button type="button" class="btn btn--secondary" data-auf-eigene="${escapeHtml(a.id)}">📋 ${escapeHtml(AUF_VORLAGEN[a.vorlage] || "Aufgabe")}</button> <span class="capture-status">${a.status === "eingereicht" ? "abgeschickt – du kannst sie noch ändern" : "noch offen"}</span></p>`).join("");
  ziel.querySelectorAll("[data-auf-eigene]").forEach((b) => b.addEventListener("click", () => {
    document.getElementById("konto-overlay").hidden = true;
    const a = liste.find((x) => x.id === b.dataset.aufEigene); if (a) aufgabeFormularZeigen(a);
  }));
}

// ---------- Eigentümer: Verwaltung › Aufgaben ----------
function aufVwMeldung(t, fehler = false) { const el = document.getElementById("auf-vw-meldung"); if (el) { el.textContent = t; el.classList.toggle("is-error", !!fehler); } }
async function aufgabenVerwaltungLaden() {
  if (!rolleIstEigentuemer()) return;
  const ziel = document.getElementById("auf-vw-liste");
  if (!ziel) return;
  aufVwMeldung("Lade …");
  const [a, k] = await Promise.all([
    sb.from("aufgaben").select("*").order("erstellt_am", { ascending: false }).limit(300),
    typeof sb.rpc === "function" ? sb.rpc("fs_konten_liste") : Promise.resolve({ data: [], error: null }),
  ]);
  if (a.error) { aufVwMeldung(/aufgaben/.test(a.error.message || "") ? "Die Tabelle „aufgaben“ fehlt noch – bitte SQL Paket 25 ausführen." : `Laden ging nicht: ${a.error.message}`, true); return; }
  aufListe = a.data || [];
  aufKonten = new Map((k.error ? [] : k.data || []).map((x) => [x.user_id, x]));
  const sel = document.getElementById("auf-vw-empfaenger");
  if (sel && sel.options.length <= 1) sel.insertAdjacentHTML("beforeend", [...aufKonten.values()].filter((x) => x.aktiv !== false && !/^sicherung$/i.test(x.anzeigename || "")).sort((p, q) => String(p.anzeigename).localeCompare(String(q.anzeigename), "de")).map((x) => `<option value="${escapeHtml(x.user_id)}">${escapeHtml(x.anzeigename || "?")} (${escapeHtml(x.rolle || "")})</option>`).join(""));
  const offen = aufListe.filter((x) => x.status === "eingereicht").length;
  vwZahlSetzen("aufgaben-box", offen, "zu prüfen");
  aufVwMeldung(aufListe.length ? "" : "Noch keine Aufgaben verschickt.");
  ziel.innerHTML = aufListe.map((x) => {
    const wer = aufKonten.get(x.empfaenger)?.anzeigename || "?";
    const n = (x.antwort?.kinder || []).reduce((s, k) => s + 1 + (k.enkel || []).length, 0);
    return `<div class="auf-vw-eintrag auf-vw--${x.status}">
      <div><strong>${escapeHtml(wer)}</strong> · ${escapeHtml(AUF_VORLAGEN[x.vorlage] || x.vorlage)}${x.person_name ? ` · ${escapeHtml(x.person_name)}` : ""}
      <br><span class="capture-status">${AUF_STATUS[x.status] || x.status} · ${gvZeit(x.eingereicht_am || x.erstellt_am, true)}${x.status === "eingereicht" && x.vorlage === "kinder_enkel" ? ` · ${n} Zeilen` : ""}${x.pruef_notiz ? ` · ${escapeHtml(x.pruef_notiz)}` : ""}</span></div>
      <div class="auf-vw-knoepfe">
        ${x.status === "eingereicht" ? `<button type="button" class="btn btn--primary" data-auf-pruefen="${x.id}">Prüfen &amp; übernehmen</button>` : ""}
        ${x.status === "offen" ? `<button type="button" class="btn btn--ghost" data-auf-push="${x.id}">🔔 Mitteilen</button><button type="button" class="btn btn--ghost" data-auf-zurueck="${x.id}">Zurückziehen</button>` : ""}
        <button type="button" class="btn btn--ghost" data-auf-loeschen="${x.id}" title="Aufgabe löschen">🗑 Löschen</button>
      </div></div>`;
  }).join("");
}
async function aufMitteilen(id, still = false) {
  try {
    const { data, error } = await sb.functions.invoke(PUSH_FUNKTION, { body: { art: "aufgabe", aufgabe_id: id } });
    if (error) throw error;
    if (!still || !data?.gesendet) zeigeToast?.(data?.gesendet ? "🔔 Mitteilung verschickt" : `Keine Mitteilung verschickt${data?.grund ? ` – ${data.grund}` : ""}`);
  } catch (err) {
    zeigeToast?.(/unbekannte Anfrage|400/.test(err?.message || "") ? "Mitteilung: bitte geschichte-mitteilung v506 in Supabase einspielen." : `Mitteilung ging nicht: ${err?.message || err}`);
  }
}
function aufAbstand(a, b) {   // Levenshtein, früh abbrechen
  if (Math.abs(a.length - b.length) > 2) return 9;
  let v = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const w = [i];
    for (let j = 1; j <= b.length; j++) w[j] = Math.min(v[j] + 1, w[j - 1] + 1, v[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    v = w;
  }
  return v[b.length];
}
function aufAehnlich(p, tokens) {
  const woerter = PersonSuche.eintrag(p).names.split(/\s+/).filter(Boolean);
  return tokens.every((t) => {
    if (/^\d+$/.test(t)) return PersonSuche.eintrag(p).search.includes(t);
    return woerter.some((w) => w.startsWith(t) || (t.length >= 4 && aufAbstand(t, w.slice(0, t.length + 1)) <= (t.length >= 7 ? 2 : 1)) || (t.length >= 4 && aufAbstand(t, w) <= (t.length >= 7 ? 2 : 1)));
  });
}
function aufBezugSucheEinrichten() {
  const inp = document.getElementById("auf-vw-person"), box = document.getElementById("auf-vw-person-treffer");
  if (!inp || inp.dataset.bereit) return; inp.dataset.bereit = "1";
  inp.addEventListener("input", () => {
    aufBezug = null; inp.classList.remove("auf-gewaehlt");
    const t = String(inp.value || "").trim();
    if (t.length < 2) { box.innerHTML = ""; return; }
    const q = PersonSuche.zerlege(t.replace(/\s*\([^)]*\)?\s*$/, ""));   // „(1982)“ von einer früheren Auswahl ignorieren
    const alle = personenCache || [];
    const treffer = alle.filter((p) => PersonSuche.trifft(p, q)).sort(PersonSuche.sort).slice(0, 12);
    // v511: ähnlich geschriebene Namen auch zeigen (Dominik ↔ Domenik, Ganal ↔ Ganahl)
    const schon = new Set(treffer.map((p) => p.id));
    const aehnlich = q.length ? alle.filter((p) => !schon.has(p.id) && aufAehnlich(p, q)).sort(PersonSuche.sort).slice(0, 8) : [];
    const knopf = (p, ae) => `<button type="button" class="btn btn--ghost auf-treffer${ae ? " auf-treffer--aehnlich" : ""}" data-auf-p="${p.id}">${escapeHtml(aufName(p))}${aufJahre(p)}${ae ? ' <small>ähnlich geschrieben</small>' : ""}</button>`;
    box.innerHTML = treffer.map((p) => knopf(p, false)).join("") + aehnlich.map((p) => knopf(p, true)).join("") || '<p class="capture-status">Keine Person gefunden.</p>';
  });
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-auf-p]"); if (!b) return;
    aufBezug = aufPerson(b.dataset.aufP); inp.value = aufName(aufBezug) + aufJahre(aufBezug); inp.classList.add("auf-gewaehlt"); box.innerHTML = "";
    const n = aufKinderVon(aufBezug.id).length;
    const vl = document.getElementById("auf-vw-vorlage")?.value;
    aufVwMeldung(vl === "person_angaben" ? `${aufName(aufBezug)}: ${aufFamilienVon(aufBezug.id).length} Ehen/Partnerschaften im Bestand.` : vl === "frage" ? "" : `${aufName(aufBezug)}: ${n} Kinder im Bestand.`);
  });
}
async function aufgabeAnlegen() {
  const emp = document.getElementById("auf-vw-empfaenger")?.value, text = document.getElementById("auf-vw-text")?.value.trim();
  const vorlage = document.getElementById("auf-vw-vorlage")?.value || "kinder_enkel";
  if (!emp) return aufVwMeldung("Bitte wählen, wer die Aufgabe bekommt.", true);
  if (vorlage === "frage" && !text) return aufVwMeldung("Bitte die Frage ins Feld „Nachricht“ schreiben.", true);
  if (vorlage !== "frage" && !aufBezug) return aufVwMeldung("Bitte die Person aus dem Bestand wählen.", true);
  const standard = vorlage === "person_angaben" ? `Kannst du bitte die Angaben zu ${aufName(aufBezug)} prüfen und ergänzen – vor allem das Hochzeitsdatum? Was schon bekannt ist, steht bereits drin. Danke!` : AUF_STANDARD_TEXT;
  const { data, error } = await sb.from("aufgaben").insert({ empfaenger: emp, person_id: aufBezug?.id || null, person_name: aufBezug ? aufName(aufBezug) : null, vorlage, nachricht: text || standard }).select("id").single();
  if (error) return aufVwMeldung(/vorlage_check/.test(error.message || "") ? "Diese Vorlage kennt die Datenbank noch nicht – bitte SQL Paket 26 ausführen." : `Anlegen ging nicht: ${error.message}`, true);
  aufVwMeldung("📋 Aufgabe angelegt.");
  if (document.getElementById("auf-vw-push")?.checked) await aufMitteilen(data.id);
  document.getElementById("auf-vw-person").value = ""; document.getElementById("auf-vw-text").value = ""; aufBezug = null;
  await aufgabenVerwaltungLaden();
}

// ---------- Eigentümer: Prüfen und übernehmen ----------
function aufNorm(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, ""); }
function aufDubletten(x) {
  const g = aufDatumLesen(x.geburt), v = aufNorm(x.vorname), n = [aufNorm(x.nachname), aufNorm(x.ledigenname)].filter(Boolean);
  return (personenCache || []).filter((p) => aufNorm(p.vorname).split(/\s+/)[0] && aufNorm(p.vorname) === v
    && n.some((nn) => nn === aufNorm(p.nachname) || nn === aufNorm(p.Ledigenname))
    && (!g.jahr || !(p.geburtsjahr || p.geburtsdatum) || Math.abs(Number(String(p.geburtsdatum || p.geburtsjahr).slice(0, 4)) - g.jahr) <= 1));
}
function aufAenderungen(p, x) {
  const g = aufDatumLesen(x.geburt), d = [];
  if (x.vorname && x.vorname !== (p.vorname || "")) d.push(["vorname", "Vorname", p.vorname, x.vorname]);
  if (x.nachname !== (p.nachname || "") && x.nachname) d.push(["nachname", "Nachname", p.nachname, x.nachname]);
  if ((x.ledigenname || "") !== (p.Ledigenname || "") && x.ledigenname) d.push(["Ledigenname", "geb.", p.Ledigenname, x.ledigenname]);
  if (x.geburt && x.geburt !== aufDatumText(p) && (g.datum || g.jahr)) d.push(["geburt", "Geburt", aufDatumText(p), x.geburt]);
  if (x.geschlecht && x.geschlecht !== (p.geschlecht || "")) d.push(["geschlecht", "Geschlecht", p.geschlecht, x.geschlecht]);
  return d;
}
function aufFamilienWahlHtml(elternId, schluessel, anderer) {
  const fams = aufFamilienVon(elternId);
  const passt = anderer ? fams.find((f) => aufNorm(aufFamilieText(f, elternId)).includes(aufNorm(anderer).slice(0, 6))) : null;
  return `<select class="auf-fam" data-fam="${schluessel}">${fams.map((f) => `<option value="${f.id}" ${(passt ? passt === f : fams[0] === f) ? "selected" : ""}>Familie ${escapeHtml(aufFamilieText(f, elternId))}</option>`).join("")}<option value="neu" ${fams.length ? "" : "selected"}>neue Familie (nur dieser Elternteil)</option></select>`;
}
async function aufgabePruefen(id) {
  const a = aufListe.find((x) => x.id === id); if (!a) return;
  if (!personenCacheGeladen && typeof loadPersonen === "function") { try { await loadPersonen(); } catch {} }
  if (a.vorlage === "person_angaben") return aufPruefenPerson(a);   // v507
  if (a.vorlage === "frage") return aufPruefenFrage(a);
  const bezug = aufPerson(a.person_id);
  if (!bezug) { zeigeToast?.("Die Bezugsperson gibt es nicht mehr im Bestand."); return; }
  const wer = aufKonten.get(a.empfaenger)?.anzeigename || "?";
  const zeilen = [];   // {schl, art, x, elternSchl|elternId}
  let html = "";
  const zeile = (x, schl, art, elternId, elternSchl, ebene) => {
    const p = x.id ? aufPerson(x.id) : null;
    if (x.id && !p) return `<div class="auf-p-zeile auf-p--${ebene}"><span class="capture-status">${escapeHtml(x.vorname)} ${escapeHtml(x.nachname)} – nicht mehr im Bestand, übersprungen</span></div>`;
    zeilen.push({ schl, art, x, elternId, elternSchl });
    if (p) {
      const d = aufAenderungen(p, x);
      return `<div class="auf-p-zeile auf-p--${ebene}"><strong>${escapeHtml(aufName(p))}</strong>${aufJahre(p)} ${d.length ? `<div class="auf-p-diff">${d.map(([k, l, alt, neu]) => `<label><input type="checkbox" data-schl="${schl}" data-feld="${k}" checked> ${l}: <s>${escapeHtml(alt || "–")}</s> → <b>${escapeHtml(neu)}</b></label>`).join("")}</div>` : '<span class="capture-status">✓ unverändert</span>'}</div>`;
    }
    const dub = aufDubletten(x);
    const elternWahl = elternId ? aufFamilienWahlHtml(elternId, schl, x.anderer) : '<span class="capture-status">wird an das neue Kind darüber gehängt</span>';
    return `<div class="auf-p-zeile auf-p--${ebene} auf-p--neu"><label><input type="checkbox" data-schl="${schl}" data-neu ${dub.length ? "" : "checked"}> <b>＋ neu:</b> ${escapeHtml(x.vorname)} ${escapeHtml(x.nachname)}${x.ledigenname ? `, geb. ${escapeHtml(x.ledigenname)}` : ""} · ${escapeHtml(x.geburt || "ohne Geburtsdatum")} · ${escapeHtml(x.geschlecht)}</label>
      ${x.anderer ? `<div class="capture-status">anderer Elternteil laut ${escapeHtml(wer)}: ${escapeHtml(x.anderer)}</div>` : ""}
      <div class="auf-p-eltern">Kind von ${escapeHtml(art === "kind" ? aufName(bezug) : "")}${art === "kind" ? " – " : ""}${elternWahl}</div>
      ${dub.length ? `<div class="auf-p-dub">⚠ Vielleicht schon im Bestand: ${dub.slice(0, 3).map((p) => `<button type="button" class="link-btn" data-auf-person="${p.id}">${escapeHtml(aufName(p))}${aufJahre(p)}</button>`).join(", ")} – darum nicht angehakt</div>` : ""}</div>`;
  };
  (a.antwort?.kinder || []).forEach((k, i) => {
    html += `<div class="auf-p-kind">${zeile(k, `k${i}`, "kind", bezug.id, null, "kind")}`;
    (k.enkel || []).forEach((e, j) => { html += zeile(e, `k${i}e${j}`, "enkel", k.id || null, `k${i}`, "enkel"); });
    html += "</div>";
  });
  const f = komfortFenster(`<h3>📨 ${escapeHtml(wer)}: ${escapeHtml(AUF_VORLAGEN[a.vorlage] || "")}</h3>
    <p class="capture-status">Kinder von <strong>${escapeHtml(aufName(bezug))}</strong>${aufJahre(bezug)} · eingereicht ${gvZeit(a.eingereicht_am || a.erstellt_am, true)}. Angehakt wird übernommen; mögliche Doppelte sind nicht angehakt.</p>
    ${a.antwort?.bemerkung ? `<p class="auf-nachricht">💬 ${escapeHtml(a.antwort.bemerkung)}</p>` : ""}
    <div class="auf-pruefen">${html || '<p class="capture-status">Die Einreichung ist leer.</p>'}</div>
    <label class="auf-bemerkung">Notiz für dich (freiwillig)<input type="text" id="auf-p-notiz" maxlength="300" placeholder="z. B. Enkel Lukas fehlt noch das Datum"></label>
    <p class="form-message auf-meldung"></p>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-auf-zu>Abbrechen</button><button type="button" class="btn btn--ghost" data-auf-ablehnen>Nichts übernehmen</button><button type="button" class="btn btn--primary" data-auf-uebernehmen>✓ Angehakte übernehmen</button></div>`, { klasse: "komfort-fenster--aufgabe auf-fenster" });
  const meldung = f.querySelector(".auf-meldung");
  f.querySelector("[data-auf-zu]").addEventListener("click", () => komfortFensterZu());
  f.querySelectorAll("[data-auf-person]").forEach((b) => b.addEventListener("click", () => { komfortFensterZu(); openPersonDetail(b.dataset.aufPerson); }));
  // Enkel eines neuen Kindes nur übernehmbar, wenn das Kind übernommen wird
  const abh = () => zeilen.filter((z) => z.elternSchl).forEach((z) => {
    const kindNeu = f.querySelector(`input[data-schl="${z.elternSchl}"][data-neu]`);
    const cb = f.querySelector(`input[data-schl="${z.schl}"][data-neu]`);
    if (kindNeu && cb) { cb.disabled = !kindNeu.checked; if (!kindNeu.checked) cb.checked = false; }
  });
  f.addEventListener("change", abh); abh();
  const fertig = async (status, notiz) => {
    const { error } = await sb.from("aufgaben").update({ status, pruef_notiz: notiz || null }).eq("id", a.id);
    if (error) throw error;
  };
  f.querySelector("[data-auf-ablehnen]").addEventListener("click", async () => {
    if (!confirm("Diese Einreichung ohne Übernahme als erledigt markieren?")) return;
    try { await fertig("erledigt", f.querySelector("#auf-p-notiz").value.trim() || "nichts übernommen"); komfortFensterZu(); await aufgabenVerwaltungLaden(); } catch (e) { meldung.textContent = e.message || String(e); }
  });
  f.querySelector("[data-auf-uebernehmen]").addEventListener("click", async (ev) => {
    const knopf = ev.currentTarget; knopf.disabled = true; meldung.textContent = "Wird übernommen …";
    const quelle = `Aufgabe „${AUF_VORLAGEN[a.vorlage]}“ von ${wer}, ${new Date().toLocaleDateString("de-AT")}`;
    const neueIds = new Map();   // schl -> neue person id
    let neu = 0, geaendert = 0, verknuepft = 0;
    const familieFuer = async (elternId, wahl) => {
      if (wahl && wahl !== "neu") return wahl;
      const { data, error } = await sb.from("familien").insert({ partner_a_id: elternId, familientyp: "Eltern" }).select("id").single();
      if (error) throw error; return data.id;
    };
    try {
      for (const z of zeilen) {
        const x = z.x, g = aufDatumLesen(x.geburt);
        if (x.id) {
          const felder = [...f.querySelectorAll(`input[data-schl="${z.schl}"][data-feld]:checked`)].map((c) => c.dataset.feld);
          if (!felder.length) continue;
          const upd = {};
          for (const k of felder) {
            if (k === "geburt") { upd.geburtsdatum = g.datum; upd.geburtsjahr = g.jahr; }
            else if (k === "Ledigenname") upd.Ledigenname = x.ledigenname;
            else upd[k] = x[k];
          }
          const { error } = await sb.from("personen").update(upd).eq("id", x.id);
          if (error) throw error; geaendert++;
          continue;
        }
        if (!f.querySelector(`input[data-schl="${z.schl}"][data-neu]:checked`)) continue;
        const elternId = z.elternId || neueIds.get(z.elternSchl);
        if (!elternId) continue;
        const zeile = { vorname: x.vorname, nachname: x.nachname || null, Ledigenname: x.ledigenname || null, geschlecht: x.geschlecht, geburtsdatum: g.datum, geburtsjahr: g.jahr,
          Notiz: x.anderer ? `Anderer Elternteil laut ${wer}: ${x.anderer}` : null, herkunft_quelle: quelle };
        const { data: p, error } = await sb.from("personen").insert(zeile).select("id").single();
        if (error) throw error; neu++; neueIds.set(z.schl, p.id);
        const wahl = f.querySelector(`select[data-fam="${z.schl}"]`)?.value;
        const famId = await familieFuer(elternId, z.elternId ? wahl : "neu");
        const { error: e2 } = await sb.from("familien_kinder").insert({ familie_id: famId, kind_id: p.id, beziehungstyp: "biologisch" });
        if (e2) throw e2; verknuepft++;
      }
      const notiz = [f.querySelector("#auf-p-notiz").value.trim(), `${neu} neu, ${geaendert} korrigiert`].filter(Boolean).join(" · ");
      await fertig("erledigt", notiz);
      meldung.textContent = "";
      komfortFenster(`<h3>✓ Übernommen</h3><p>${neu} neue Personen (${verknuepft} verbunden), ${geaendert} korrigiert.</p><p class="capture-status">Alles steht im Änderungsprotokoll.</p><div class="tour-knoepfe"><button type="button" class="btn btn--primary" data-auf-ok>Schließen</button></div>`, { klasse: "komfort-fenster--aufgabe" })
        .querySelector("[data-auf-ok]").addEventListener("click", () => komfortFensterZu());
      try { await loadPersonen(); } catch {}
      await aufgabenVerwaltungLaden();
    } catch (err) {
      knopf.disabled = false;
      meldung.textContent = `Abgebrochen: ${err.message || err}. ${neu + geaendert ? `Bis dahin übernommen: ${neu} neu, ${geaendert} korrigiert – die Aufgabe bleibt offen.` : ""}`;
      try { await loadPersonen(); } catch {}
    }
  });
}
document.addEventListener("click", (e) => {
  const t = e.target.closest?.("[data-auf-pruefen],[data-auf-push],[data-auf-zurueck],[data-auf-loeschen]");
  if (!t) return;
  if (t.dataset.aufPruefen) void aufgabePruefen(t.dataset.aufPruefen);
  else if (t.dataset.aufPush) void aufMitteilen(t.dataset.aufPush);
  else if (t.dataset.aufZurueck) { if (confirm("Aufgabe zurückziehen?")) void sb.from("aufgaben").update({ status: "zurueckgezogen" }).eq("id", t.dataset.aufZurueck).then(aufgabenVerwaltungLaden); }
  else if (t.dataset.aufLoeschen) {
    const a = aufListe.find((x) => x.id === t.dataset.aufLoeschen);
    const hinweis = a?.status === "erledigt" ? "\n\nSchon übernommene Angaben bleiben im Bestand." : a?.status === "eingereicht" ? "\n\nDie Antwort wurde noch nicht übernommen und geht verloren." : "";
    if (!confirm(`Aufgabe endgültig löschen?${hinweis}`)) return;
    void sb.from("aufgaben").delete().eq("id", t.dataset.aufLoeschen).then(({ error }) => { if (error) zeigeToast?.(`Löschen ging nicht: ${error.message}`); return aufgabenVerwaltungLaden(); });
  }
});
document.querySelector('[data-pruefen-zu="aufgaben-box"]')?.addEventListener("click", () => { aufBezugSucheEinrichten(); void aufgabenVerwaltungLaden(); });
document.getElementById("auf-vw-vorlage")?.addEventListener("change", (e) => {   // v507
  const v = e.target.value, lab = document.getElementById("auf-vw-person-titel"), txt = document.getElementById("auf-vw-text");
  if (lab) lab.textContent = v === "person_angaben" ? "Angaben zu … " : v === "frage" ? "Zu welcher Person? (freiwillig) " : "Kinder und Enkel von … ";
  if (txt) txt.placeholder = v === "frage" ? "Deine Frage, z. B. Wie hieß der Hof in Innerberg?" : v === "person_angaben" ? "Leer lassen für: Kannst du bitte die Angaben … prüfen und ergänzen – vor allem das Hochzeitsdatum?" : "Kannst du bitte deine Kinder und Enkel mit Geburtsdatum eintragen? …";
});
document.getElementById("auf-vw-senden")?.addEventListener("click", () => void aufgabeAnlegen());
document.getElementById("auf-vw-laden")?.addEventListener("click", () => void aufgabenVerwaltungLaden());

// ---------- v507: Vorlage „Angaben zur Person“ (Geburt, Tod, Hochzeitsdaten je Familie) ----------
function aufFamDatumText(f) {
  if (f?.beginn) { const [y, m, d] = String(f.beginn).slice(0, 10).split("-"); return `${d}.${m}.${y}`; }
  return f?.beginn_jahr ? String(f.beginn_jahr) : "";
}
function aufTodText(p) {
  if (p?.sterbedatum) { const [y, m, d] = String(p.sterbedatum).slice(0, 10).split("-"); return `${d}.${m}.${y}`; }
  return p?.sterbejahr ? String(p.sterbejahr) : "";
}
function aufFamTitel(f) { return f.familientyp === "Partnerschaft" ? "zusammen seit" : "Hochzeit am"; }
async function aufFormularPerson(a) {
  const p = aufPerson(a.person_id);
  if (!p) { zeigeToast?.("Diese Person gibt es nicht mehr im Bestand."); return; }
  const alt = a.antwort || {};
  const fams = aufFamilienVon(p.id);
  const lebend = typeof personVermutlichLebend === "function" ? personVermutlichLebend(p) : !p.sterbedatum && !p.sterbejahr;
  const altFam = new Map((alt.familien || []).map((x) => [x.id, x]));
  const f = komfortFenster(`<h3>📋 Angaben zu ${escapeHtml(aufName(p))}</h3>
    ${a.nachricht ? `<p class="auf-nachricht">${escapeHtml(a.nachricht)}</p>` : ""}
    <p class="capture-status">Was schon bekannt ist, steht bereits drin – bitte ergänzen oder korrigieren. Unbekannten Tag oder Monat einfach leer lassen. Alles wird geprüft, bevor es in den Stammbaum kommt.</p>
    <form class="auf-form" novalidate>
      <fieldset class="auf-kind"><div class="auf-felder auf-felder--person">
        <div class="auf-datum-feld"><span>Geboren am</span>${aufDatumHtml("geburt", alt.geburt ?? aufDatumText(p), "Geboren am")}</div>
        ${!lebend || alt.tod ? `<div class="auf-datum-feld"><span>Gestorben am</span>${aufDatumHtml("tod", alt.tod ?? aufTodText(p), "Gestorben am")}</div>` : ""}
      </div></fieldset>
      ${fams.map((fam) => { const w = altFam.get(fam.id) || {}; return `<fieldset class="auf-kind" data-fam-id="${escapeHtml(fam.id)}">
        <p class="auf-enkel-titel"><strong>${escapeHtml(fam.familientyp === "Partnerschaft" ? "Partnerschaft" : "Ehe")} ${escapeHtml(aufFamilieText(fam, p.id))}</strong></p>
        <div class="auf-felder auf-felder--person">
          <div class="auf-datum-feld"><span>${aufFamTitel(fam)}</span>${aufDatumHtml("datum", w.datum ?? aufFamDatumText(fam), aufFamTitel(fam))}</div>
          <label>Ort / Kirche (freiwillig)<input type="text" data-f="ort" autocomplete="off" value="${escapeHtml(w.ort || "")}"></label>
        </div></fieldset>`; }).join("")}
      ${fams.length ? "" : '<p class="capture-status">Zu dieser Person ist noch keine Ehe eingetragen – Partner und Hochzeitsdatum bitte unten bei „Noch etwas dazu?“ hinschreiben.</p>'}
      <label class="auf-bemerkung">Noch etwas dazu? (freiwillig)<textarea data-f="bemerkung" rows="3" maxlength="1500">${escapeHtml(alt.bemerkung || "")}</textarea></label>
      <p class="form-message auf-meldung"></p>
      <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-auf-zu>Abbrechen</button><button type="submit" class="btn btn--primary">📨 Speichern und absenden</button></div>
    </form>`, { klasse: "komfort-fenster--aufgabe auf-fenster" });
  const form = f.querySelector("form"), meldung = f.querySelector(".auf-meldung");
  f.querySelector("[data-auf-zu]").addEventListener("click", () => komfortFensterZu());
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); meldung.textContent = "";
    f.querySelectorAll(".auf-fehler").forEach((x) => x.classList.remove("auf-fehler"));
    const felder = [...form.querySelectorAll('[data-f="geburt"],[data-f="tod"],[data-f="datum"]')];
    const falsch = felder.find((x) => aufDatumFehler(aufDatumWert(x)));
    if (falsch) { falsch.classList.add("auf-fehler"); falsch.querySelector("select")?.focus(); meldung.textContent = aufDatumFehler(aufDatumWert(falsch)); return; }
    const v = (sel) => form.querySelector(sel)?.value.trim() ?? "";
    const antwort = { version: 1, geburt: aufDatumWert(form.querySelector('[data-f="geburt"]')), ...(form.querySelector('[data-f="tod"]') ? { tod: aufDatumWert(form.querySelector('[data-f="tod"]')) } : {}),
      familien: [...form.querySelectorAll("[data-fam-id]")].map((fs) => ({ id: fs.dataset.famId, datum: aufDatumWert(fs.querySelector('[data-f="datum"]')), ort: fs.querySelector('[data-f="ort"]').value.trim() })),
      bemerkung: v('[data-f="bemerkung"]') };
    await aufAbsenden(a, antwort, form, meldung);
  });
}
// Gemeinsames Absenden (v507)
async function aufAbsenden(a, antwort, form, meldung) {
  const knopf = form.querySelector("[type=submit]"); knopf.disabled = true; const t = knopf.textContent; knopf.textContent = "… wird gesendet";
  const { error } = await sb.from("aufgaben").update({ antwort, status: "eingereicht" }).eq("id", a.id);
  knopf.disabled = false; knopf.textContent = t;
  if (error) { meldung.textContent = istNetzFehler?.(error) ? "Ohne Internet geht das Absenden nicht – bitte später nochmals." : `Speichern ging nicht: ${error.message}`; return; }
  komfortFenster(`<h3>Danke! 🙏</h3><p>Deine Angaben sind angekommen und werden durchgesehen.</p><p class="capture-status">Bis dahin kannst du sie unter ⚙ Konto › Meine Aufgaben noch ändern.</p><div class="tour-knoepfe"><button type="button" class="btn btn--primary" data-auf-ok>Schließen</button></div>`, { klasse: "komfort-fenster--aufgabe" })
    .querySelector("[data-auf-ok]").addEventListener("click", () => komfortFensterZu());
  void aufgabenKontoZeigen();
}
async function aufPruefenPerson(a) {
  const p = aufPerson(a.person_id);
  if (!p) { zeigeToast?.("Die Person gibt es nicht mehr im Bestand."); return; }
  const wer = aufKonten.get(a.empfaenger)?.anzeigename || "?", x = a.antwort || {};
  const zeilen = [];   // {ziel:"person"|"familie", id, feld, alt, neu, label}
  const vgl = (ziel, id, feld, label, alt, neu) => { if (neu && neu !== alt && (aufDatumLesen(neu).datum || aufDatumLesen(neu).jahr)) zeilen.push({ ziel, id, feld, label, alt, neu }); };
  vgl("person", p.id, "geburt", "Geboren", aufDatumText(p), x.geburt);
  if ("tod" in x) vgl("person", p.id, "tod", "Gestorben", aufTodText(p), x.tod);
  const fams = new Map(aufFamilienVon(p.id).map((f) => [f.id, f]));
  const orte = [];
  for (const w of x.familien || []) {
    const fam = fams.get(w.id); if (!fam) continue;
    const lbl = `${fam.familientyp === "Partnerschaft" ? "Partnerschaft" : "Hochzeit"} ${aufFamilieText(fam, p.id)}`;
    vgl("familie", fam.id, "datum", lbl, aufFamDatumText(fam), w.datum);
    if (w.ort) orte.push({ fam, lbl, ort: w.ort });
  }
  const html = zeilen.map((z, i) => `<label class="auf-p-zeile"><input type="checkbox" data-z="${i}" checked> ${escapeHtml(z.label)}: <s>${escapeHtml(z.alt || "–")}</s> → <b>${escapeHtml(z.neu)}</b>
      ${z.ziel === "familie" && fams.get(z.id)?.familientyp === "Eltern" ? `<span class="auf-p-eltern"><input type="checkbox" data-ehe="${i}" checked> als Ehe eintragen</span>` : ""}</label>`).join("")
    + orte.map((o, i) => `<label class="auf-p-zeile"><input type="checkbox" data-ort="${i}" checked> ${escapeHtml(o.lbl)} – Ort: <b>${escapeHtml(o.ort)}</b> <span class="capture-status">(in die Familien-Notiz)</span></label>`).join("");
  const f = komfortFenster(`<h3>📨 ${escapeHtml(wer)}: Angaben zu ${escapeHtml(aufName(p))}</h3>
    <p class="capture-status">${aufJahre(p)} · eingereicht ${gvZeit(a.eingereicht_am || a.erstellt_am, true)}. Angehakt wird übernommen.</p>
    ${x.bemerkung ? `<p class="auf-nachricht">💬 ${escapeHtml(x.bemerkung)}</p>` : ""}
    <div class="auf-pruefen">${html || '<p class="capture-status">✓ Keine Abweichungen zum Bestand.</p>'}</div>
    <label class="auf-bemerkung">Notiz für dich (freiwillig)<input type="text" id="auf-p-notiz" maxlength="300"></label>
    <p class="form-message auf-meldung"></p>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-auf-zu>Abbrechen</button><button type="button" class="btn btn--ghost" data-auf-person>Person öffnen</button><button type="button" class="btn btn--primary" data-auf-uebernehmen>✓ ${html ? "Angehakte übernehmen" : "Als erledigt markieren"}</button></div>`, { klasse: "komfort-fenster--aufgabe auf-fenster" });
  const meldung = f.querySelector(".auf-meldung");
  f.querySelector("[data-auf-zu]").addEventListener("click", () => komfortFensterZu());
  f.querySelector("[data-auf-person]").addEventListener("click", () => { komfortFensterZu(); openPersonDetail(p.id); });
  f.querySelector("[data-auf-uebernehmen]").addEventListener("click", async (ev) => {
    ev.currentTarget.disabled = true; let n = 0;
    try {
      const updP = {}, updF = new Map();
      zeilen.forEach((z, i) => {
        if (!f.querySelector(`[data-z="${i}"]`)?.checked) return;
        const d = aufDatumLesen(z.neu); n++;
        if (z.feld === "geburt") Object.assign(updP, { geburtsdatum: d.datum, geburtsjahr: d.jahr });
        else if (z.feld === "tod") Object.assign(updP, { sterbedatum: d.datum, sterbejahr: d.jahr });
        else { const u = updF.get(z.id) || {}; Object.assign(u, { beginn: d.datum, beginn_jahr: d.datum ? null : d.jahr }); if (f.querySelector(`[data-ehe="${i}"]`)?.checked) u.familientyp = "Ehe"; updF.set(z.id, u); }
      });
      orte.forEach((o, i) => {
        if (!f.querySelector(`[data-ort="${i}"]`)?.checked) return; n++;
        const u = updF.get(o.fam.id) || {};
        u.notiz = [o.fam.notiz, `${o.fam.familientyp === "Partnerschaft" ? "Ort" : "Hochzeit in"}: ${o.ort} (laut ${wer})`].filter(Boolean).join("\n");
        updF.set(o.fam.id, u);
      });
      if (Object.keys(updP).length) { const { error } = await sb.from("personen").update(updP).eq("id", p.id); if (error) throw error; }
      for (const [id, u] of updF) { const { error } = await sb.from("familien").update(u).eq("id", id); if (error) throw error; }
      const { error } = await sb.from("aufgaben").update({ status: "erledigt", pruef_notiz: [f.querySelector("#auf-p-notiz").value.trim(), `${n} übernommen`].filter(Boolean).join(" · ") }).eq("id", a.id);
      if (error) throw error;
      komfortFensterZu(); zeigeToast?.(`✓ ${n} Angaben übernommen`);
      try { await loadPersonen(); } catch {}
      await aufgabenVerwaltungLaden();
    } catch (err) { ev.currentTarget.disabled = false; meldung.textContent = `Abgebrochen: ${err.message || err}`; }
  });
}

// ---------- v507: Vorlage „Freie Frage“ ----------
function aufFormularFrage(a) {
  const f = komfortFenster(`<h3>📋 Eine Frage an dich</h3>
    <p class="auf-nachricht">${escapeHtml(a.nachricht || "")}</p>
    ${a.person_name ? `<p class="capture-status">Es geht um ${escapeHtml(a.person_name)}.</p>` : ""}
    <form class="auf-form" novalidate>
      <label class="auf-bemerkung">Deine Antwort<textarea data-f="text" rows="6" maxlength="4000">${escapeHtml(a.antwort?.text || "")}</textarea></label>
      <p class="form-message auf-meldung"></p>
      <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-auf-zu>Abbrechen</button><button type="submit" class="btn btn--primary">📨 Absenden</button></div>
    </form>`, { klasse: "komfort-fenster--aufgabe auf-fenster" });
  const form = f.querySelector("form"), meldung = f.querySelector(".auf-meldung");
  f.querySelector("[data-auf-zu]").addEventListener("click", () => komfortFensterZu());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = form.querySelector('[data-f="text"]').value.trim();
    if (!text) { meldung.textContent = "Bitte eine Antwort schreiben – auch „weiß ich nicht“ hilft."; return; }
    await aufAbsenden(a, { version: 1, text }, form, meldung);
  });
}
function aufPruefenFrage(a) {
  const wer = aufKonten.get(a.empfaenger)?.anzeigename || "?";
  const f = komfortFenster(`<h3>📨 ${escapeHtml(wer)} antwortet</h3>
    <p class="capture-status">Frage${a.person_name ? ` zu ${escapeHtml(a.person_name)}` : ""}: ${escapeHtml(a.nachricht || "")}</p>
    <p class="auf-nachricht">${escapeHtml(a.antwort?.text || "")}</p>
    <p class="capture-status">Übernommen wird hier nichts automatisch – trag ein, was passt.</p>
    <label class="auf-bemerkung">Notiz für dich (freiwillig)<input type="text" id="auf-p-notiz" maxlength="300"></label>
    <div class="tour-knoepfe"><button type="button" class="btn btn--ghost" data-auf-zu>Schließen</button>${a.person_id && aufPerson(a.person_id) ? '<button type="button" class="btn btn--ghost" data-auf-person>Person öffnen</button>' : ""}<button type="button" class="btn btn--primary" data-auf-fertig>✓ Erledigt</button></div>`, { klasse: "komfort-fenster--aufgabe auf-fenster" });
  f.querySelector("[data-auf-zu]").addEventListener("click", () => komfortFensterZu());
  f.querySelector("[data-auf-person]")?.addEventListener("click", () => { komfortFensterZu(); openPersonDetail(a.person_id); });
  f.querySelector("[data-auf-fertig]").addEventListener("click", async () => {
    const { error } = await sb.from("aufgaben").update({ status: "erledigt", pruef_notiz: f.querySelector("#auf-p-notiz").value.trim() || null }).eq("id", a.id);
    if (error) { zeigeToast?.(error.message); return; }
    komfortFensterZu(); await aufgabenVerwaltungLaden();
  });
}
