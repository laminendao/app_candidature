(() => {
  "use strict";

  // ------------------------------------------------------------------ constantes
  const FIT = { hi: "Très bon fit", mid: "Fit correct", lo: "Fit partiel" };
  const STATUSES = ["À regarder", "À préparer", "Envoyée", "Entretien", "Offre reçue", "Refus", "Écartée"];
  const LANES = ["À préparer", "Envoyée", "Entretien", "Offre reçue", "Refus"];
  const RELANCE_DAYS = 14;
  const HIDDEN = new Set(["Refus", "Écartée"]);
  const IDF = new Set(["75", "77", "78", "91", "92", "93", "94", "95"]);
  const IDF_RE = /\b(paris|ile-de-france|île-de-france|essonne|hauts-de-seine|yvelines|val-de-marne|seine-saint-denis|val-d'oise|seine-et-marne|\(?(75|77|78|91|92|93|94|95)\)?)\b/i;
  const NEW_DAYS = 2;
  const PAGE = 30;
  const DAY = 86400000;
  const CC_STATUSES = ["—", "Je vise", "Dossier en cours", "Inscrit·e", "Admissible", "Lauréat·e", "Non retenu", "Pas pour moi"];
  const CC_DROP = new Set(["Non retenu", "Pas pour moi"]);
  const STATE_LABEL = { ok: ["OK", "hi"], warning: ["Partiel", "mid"], error: ["Erreur", "warn"], skipped: ["Non configurée", "lo"], blocked: ["Interdite (robots.txt)", "warn"], disabled: ["Désactivée", "lo"] };

  // ------------------------------------------------------------------ état
  const S = {
    profile: null, profiles: [], meta: null, offers: [], status: null,
    track: {}, custom: [], concours: null, cc: {}, ccFilter: "actifs",
    f: { cat: "all", q: "", status: "", source: "", sort: "score", onlyNew: false, idf: false, hide: true, gone: false },
    shown: PAGE, tab: "offres",
  };

  // ------------------------------------------------------------------ utilitaires
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : "";
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast("Sauvegarde impossible dans ce navigateur"); } },
  };
  const key = what => `suivi:${S.profile}:${what}`;
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const parseDate = s => { if (!s) return null; const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
  const fmtDate = s => { const d = parseDate(s); return d ? d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) : ""; };
  const daysFrom = s => { const d = parseDate(s); return d ? Math.round((d - today()) / DAY) : null; };
  const statusOf = uid => S.track[uid]?.status || STATUSES[0];
  const isNew = o => o.source !== "manuel" && o.first_seen && -daysFrom(o.first_seen) < NEW_DAYS;
  const inIdf = o => IDF.has(o.department) || IDF_RE.test(o.location || "");

  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600);
  }

  async function getJSON(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${url} : ${r.status}`);
    return r.json();
  }

  // ------------------------------------------------------------------ chargement
  async function boot() {
    try {
      const idx = await getJSON("data/profiles.json");
      S.profiles = idx.profiles || [];
      if (!S.profiles.length) throw new Error("aucun profil dans data/profiles.json");
      const wanted = new URLSearchParams(location.search).get("p") || store.get("suivi:profil", null);
      S.profile = S.profiles.some(p => p.id === wanted) ? wanted : S.profiles[0].id;
      const sel = $("#profile");
      sel.innerHTML = S.profiles.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
      sel.value = S.profile;
      $("#profile-wrap").hidden = S.profiles.length < 2;
      if (S.profiles.length < 2 && new URLSearchParams(location.search).has("p") && new URLSearchParams(location.search).get("add") !== "1") {
        const u = new URL(location.href); u.searchParams.delete("p"); history.replaceState(null, "", u.pathname + u.search + u.hash);
      }
      S.status = await getJSON("data/status.json").catch(() => null);
      await loadProfile();
    } catch (e) {
      const local = location.protocol === "file:";
      $("#error").hidden = false;
      $("#error").innerHTML = local
        ? "Le navigateur bloque la lecture des données quand la page est ouverte comme fichier. Lance <code>python3 -m http.server</code> dans le dossier, puis ouvre <code>http://localhost:8000</code>."
        : `Impossible de charger les données (${esc(e.message)}). Le collecteur a-t-il déjà tourné ?`;
      $("#updated").textContent = "";
    }
  }

  async function loadProfile() {
    const base = `data/profiles/${encodeURIComponent(S.profile)}/`;
    const [meta, data] = await Promise.all([getJSON(base + "meta.json"), getJSON(base + "offres.json")]);
    S.meta = meta; S.offers = data.offres || [];
    S.track = store.get(key("track"), {});
    S.custom = store.get(key("custom"), []);
    S.cc = store.get(key("concours"), {});
    S.concours = await getJSON(`profiles/${encodeURIComponent(S.profile)}/concours.json`).catch(() => null);
    store.set("suivi:profil", S.profile);
    const when = data.generated ? new Date(data.generated).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "jamais";
    $("#updated").textContent = `Profil : ${meta.name} · dernière collecte : ${when}`;
    document.title = `Suivi des candidatures – ${meta.name}`;
    $("#i-category").innerHTML = meta.categories.map(c => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join("");
    S.f.cat = "all"; S.shown = PAGE;
    renderAll();
    setupBookmarklet();
    openFromBookmarklet();
  }

  // ------------------------------------------------------------------ bouton « Ajouter au radar »
  function setupBookmarklet() {
    const app = location.origin + location.pathname;
    const code = `(()=>{const s=String(getSelection()).slice(0,600);window.open(${JSON.stringify(app)}+"?p=${encodeURIComponent(S.profile)}&add=1&t="+encodeURIComponent(document.title)+"&u="+encodeURIComponent(location.href)+"&s="+encodeURIComponent(s),"_blank")})()`;
    const a = $("#bookmarklet");
    a.href = "javascript:" + code;
    a.onclick = e => { e.preventDefault(); toast("Fais-le glisser dans ta barre de favoris"); };
    $("#btn-bm-copy").onclick = async () => {
      try { await navigator.clipboard.writeText(a.href); toast("Code copié : colle-le comme adresse d'un nouveau favori"); }
      catch { toast("Copie impossible : sélectionne le bouton ＋ Radar → clic droit → Copier l'adresse du lien"); }
    };
  }

  function openFromBookmarklet() {
    const q = new URLSearchParams(location.search);
    if (q.get("add") !== "1") return;
    let title = (q.get("t") || "").replace(/\s*[|·–-]\s*(LinkedIn|Indeed|Welcome to the Jungle|APEC|Hellowork|Glassdoor|JobTeaser)\b.*$/i, "").trim();
    let org = "";
    const m = title.match(/^(.*?)\s+(?:chez|at|@)\s+(.+)$/i);   // « Data Scientist chez Safran »
    if (m) { title = m[1]; org = m[2]; }
    $("#form").reset();
    $("#i-title").value = title;
    $("#i-org").value = org;
    $("#i-url").value = q.get("u") || "";
    $("#i-why").value = (q.get("s") || "").trim();
    switchTab("offres");
    $("#dlg").showModal();
    (org ? $("#i-location") : $("#i-org")).focus();
    const clean = new URL(location.href);
    ["add", "t", "u", "s"].concat(S.profiles.length < 2 ? ["p"] : []).forEach(k => clean.searchParams.delete(k));
    history.replaceState(null, "", clean);
  }

  // ------------------------------------------------------------------ données combinées
  function allOffers() {
    const feed = new Map(S.offers.map(o => [o.uid, o]));
    const mine = S.custom.map(o => ({ ...o, mine: true }));
    // Offres suivies qui ont disparu du flux : on garde la copie enregistrée
    const archived = Object.entries(S.track)
      .filter(([uid, t]) => !feed.has(uid) && t.snapshot && t.status && t.status !== STATUSES[0] && !mine.some(m => m.uid === uid))
      .map(([uid, t]) => ({ ...t.snapshot, uid, active: false, archived: true }));
    return [...S.offers, ...mine, ...archived];
  }

  function filtered() {
    const f = S.f, q = f.q.trim().toLowerCase();
    const list = allOffers().filter(o => {
      const st = statusOf(o.uid);
      if (f.cat !== "all" && o.category !== f.cat) return false;
      if (f.status && st !== f.status) return false;
      if (f.source && o.source !== f.source) return false;
      if (f.onlyNew && !isNew(o)) return false;
      if (f.idf && !inIdf(o)) return false;
      if (f.hide && !f.status && HIDDEN.has(st)) return false;
      if (!f.gone && o.active === false && st === STATUSES[0]) return false;
      if (q && ![o.title, o.org, o.location, o.contract, o.description, o.why, (o.reasons || []).join(" ")].join(" ").toLowerCase().includes(q)) return false;
      return true;
    });
    const dl = o => { const n = daysFrom(o.deadline); return n === null ? 1e6 : n < 0 ? 1e5 - n : n; };
    const sorts = {
      score: (a, b) => (b.score || 0) - (a.score || 0) || (b.published || "").localeCompare(a.published || ""),
      recent: (a, b) => (b.first_seen || b.published || "").localeCompare(a.first_seen || a.published || "") || (b.score || 0) - (a.score || 0),
      deadline: (a, b) => dl(a) - dl(b) || (b.score || 0) - (a.score || 0),
    };
    return list.sort(sorts[f.sort]);
  }

  // ------------------------------------------------------------------ rendu : offres
  function renderStats() {
    const all = allOffers().filter(o => o.active !== false);
    const n = s => Object.values(S.track).filter(t => t.status === s).length;
    const items = [
      ["Nouvelles (48 h)", all.filter(isNew).length, "new"],
      ["Très bon fit", all.filter(o => o.fit === "hi").length, ""],
      ["À préparer", n("À préparer"), ""],
      ["Envoyées", n("Envoyée") + n("Entretien") + n("Offre reçue"), ""],
    ];
    $("#stats").innerHTML = items.map(([l, v, c]) => `<div class="stat ${c}"><b>${v}</b><span>${l}</span></div>`).join("");
  }

  function renderFilters() {
    const all = allOffers().filter(o => o.active !== false);
    const cats = [{ id: "all", label: "Tout" }, ...S.meta.categories];
    $("#chips").innerHTML = cats.map(c => {
      const count = c.id === "all" ? all.length : all.filter(o => o.category === c.id).length;
      if (c.id !== "all" && !count) return "";
      return `<button class="chip" type="button" data-cat="${esc(c.id)}" aria-pressed="${S.f.cat === c.id}">${esc(c.label)}<small>${count}</small></button>`;
    }).join("");
    const sources = [...new Map(allOffers().map(o => [o.source, o.source_label || (o.mine ? "Ajoutée à la main" : o.source)])).entries()];
    const curSrc = S.f.source;
    $("#f-source").innerHTML = `<option value="">Toutes</option>` + sources.map(([id, l]) => `<option value="${esc(id)}">${esc(l)}</option>`).join("");
    $("#f-source").value = curSrc;
    $("#n-offres").textContent = all.length;
  }

  function deadlineBadge(o) {
    const n = daysFrom(o.deadline);
    if (n === null) return "";
    if (n < 0) return `<span class="pill warn">Clôturée</span>`;
    if (n <= 7) return `<span class="pill warn">${n === 0 ? "Dernier jour" : "J-" + n}</span>`;
    return `<span class="pill lo">J-${n}</span>`;
  }

  function card(o) {
    const st = statusOf(o.uid);
    const notes = S.track[o.uid]?.notes || "";
    const url = safeUrl(o.url);
    const contact = o.contact || o.extra?.contact || "";
    const id = esc(o.uid).replace(/[^a-zA-Z0-9_-]/g, "_");
    const gone = o.active === false;
    const why = o.why ? `<p class="why">${esc(o.why)}</p>` : "";
    const reasons = (o.reasons || []).length ? `<div class="reasons">Correspond :${o.reasons.map(r => `<span class="tag">${esc(r)}</span>`).join("")}</div>` : "";
    const also = (o.also_on || []).filter(a => safeUrl(a.url)).map(a => `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.source)}</a>`).join(" · ");
    // Inclinaison et nuance stables pour chaque post-it (dérivées de l'identifiant)
    let h = 0; for (const ch of o.uid) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const rot = ((Math.abs(h) % 7) - 3) * 0.55;
    const stamp = st !== STATUSES[0] ? `<span class="stamp st-${STATUSES.indexOf(st)}" aria-hidden="true">${esc(st)}</span>` : "";
    return `<article class="job cat-${esc(o.category || "autre")} ${o.mine || o.source === "manuel" ? "pinned" : ""} ${HIDDEN.has(st) || gone ? "dim" : ""}" style="--rot:${rot}deg" data-uid="${esc(o.uid)}">
      ${stamp}
      <div class="head"><span class="org">${esc(o.org || "Organisme non précisé")}</span><h3 class="title">${esc(o.title)}</h3></div>
      <div class="badges">
        ${isNew(o) ? `<span class="pill new">Nouvelle</span>` : ""}
        ${o.mine ? `<span class="pill mine">Ajoutée</span>` : ""}
        ${gone ? `<span class="pill lo">${o.archived ? "Archivée" : "Plus en ligne"}</span>` : ""}
        ${deadlineBadge(o)}
        <span class="pill ${esc(o.fit)}">${FIT[o.fit] || ""}${o.score != null && o.source !== "manuel" && !o.mine ? ` · <span class="score">${o.score}</span>` : ""}</span>
      </div>
      <div class="meta">
        ${o.location ? `<span>${esc(o.location)}</span>` : ""}
        ${o.contract ? `<span>${esc(o.contract)}</span>` : ""}
        ${o.salary ? `<span>${esc(o.salary)}</span>` : ""}
        ${o.deadline ? `<span class="mono">Date limite ${fmtDate(o.deadline)}</span>` : ""}
        ${o.published ? `<span class="mono">Publiée le ${fmtDate(o.published)}</span>` : ""}
        ${gone && o.last_seen ? `<span class="mono">Vue pour la dernière fois le ${fmtDate(o.last_seen)}</span>` : ""}
      </div>
      ${why}${reasons}
      ${contact ? `<div class="contact">Contact : <span class="mono">${esc(contact)}</span><button class="link-btn" type="button" data-copy="${esc(contact)}">Copier</button></div>` : ""}
      ${o.description ? `<details class="more"><summary>Résumé de l'annonce</summary><p>${esc(o.description)}</p></details>` : ""}
      <details class="more" ${notes ? "open" : ""}><summary>Mes notes</summary>
        <textarea id="notes-${id}" data-notes="${esc(o.uid)}" rows="3" placeholder="Relances, interlocuteurs, prochaines étapes…">${esc(notes)}</textarea>
      </details>
      <div class="foot">
        <div class="links">
          ${url ? `<a class="main" href="${esc(url)}" target="_blank" rel="noopener">Voir l'offre ↗</a>` : ""}
          <span class="mono">${esc(o.source_label || (o.mine ? "Ajoutée à la main" : ""))}${o.via ? ` via ${esc(o.via)}` : ""}</span>
          ${also ? `<span>Aussi sur : ${also}</span>` : ""}
        </div>
        <div class="right">
          ${o.mine ? `<button class="btn small danger" type="button" data-del="${esc(o.uid)}">Supprimer</button>` : ""}
          <label>Statut <select id="status-${id}" data-status="${esc(o.uid)}">${STATUSES.map(s => `<option${s === st ? " selected" : ""}>${s}</option>`).join("")}</select></label>
        </div>
      </div>
    </article>`;
  }

  function renderList() {
    const list = filtered();
    const page = list.slice(0, S.shown);
    $("#count").textContent = list.length ? `${list.length} offre${list.length > 1 ? "s" : ""}${list.length > page.length ? `, ${page.length} affichées` : ""}` : "";
    $("#list").innerHTML = page.length ? page.map(card).join("") : `<div class="empty">Aucune offre ne correspond à ces filtres.</div>`;
    $("#btn-more").hidden = list.length <= S.shown;
  }

  // ------------------------------------------------------------------ rendu : autres onglets
  function renderEcheances() {
    const items = [...(S.meta.echeances || [])].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    const upcoming = items.filter(e => e.date && daysFrom(e.date) >= 0).length;
    $("#n-echeances").textContent = upcoming || "";
    $("#echeances").innerHTML = items.length ? items.map(e => {
      const n = daysFrom(e.date);
      const when = e.date ? `${fmtDate(e.date)}<small>${n < 0 ? "passée" : n === 0 ? "aujourd'hui" : "dans " + n + " j"}</small>` : `À confirmer<small>date non fixée</small>`;
      const url = safeUrl(e.url);
      return `<li class="${n !== null && n < 0 ? "past" : ""}">
        <div class="when ${n !== null && n >= 0 && n <= 21 ? "soon" : ""}">${when}</div>
        <div><h3>${esc(e.title)}</h3>${e.detail ? `<p>${esc(e.detail)}</p>` : ""}${url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener">Site officiel ↗</a></p>` : ""}</div>
      </li>`;
    }).join("") : `<div class="empty">Aucune échéance dans ce profil.</div>`;
  }

  // ------------------------------------------------------------------ rendu : concours
  function ccState(c) {
    const o = daysFrom(c.opens), f = daysFrom(c.closes);
    if (f !== null && f < 0) return { id: "closed", label: "Clôturé", cls: "lo" };
    if (o !== null && o > 0) return { id: "soon", label: `Ouvre dans ${o} j`, cls: "mid" };
    if (f !== null) return { id: "open", label: f === 0 ? "Ouvert · dernier jour" : `Ouvert · J-${f}`, cls: f <= 10 ? "warn" : "hi" };
    return { id: "tbc", label: c.confirmed === false ? "Dates à confirmer" : "Au fil de l'eau", cls: "lo" };
  }
  const ccRank = { open: 0, soon: 1, tbc: 2, closed: 3 };
  const ccMine = id => S.cc[id] || {};
  function setCc(id, patch) { S.cc[id] = { ...S.cc[id], ...patch, updated: new Date().toISOString() }; store.set(key("concours"), S.cc); }

  function renderConcours() {
    const list = S.concours?.concours || [];
    const items = list.map(c => ({ c, st: ccState(c), mine: ccMine(c.id) }));
    const active = x => x.st.id !== "closed" && !CC_DROP.has(x.mine.status);
    const open = items.filter(x => x.st.id === "open" && !CC_DROP.has(x.mine.status)).length;
    $("#n-concours").textContent = open || "";
    if (!list.length) { $("#cc-chips").innerHTML = ""; $("#concours").innerHTML = `<div class="empty">Aucun concours dans ce profil : ajoute un fichier <code>concours.json</code>.</div>`; return; }
    const filters = [["actifs", "À suivre", items.filter(active).length], ["ouverts", "Ouverts maintenant", items.filter(x => x.st.id === "open").length], ["tous", "Tous", items.length]];
    $("#cc-chips").innerHTML = filters.map(([id, l, n]) => `<button class="chip" type="button" data-ccf="${id}" aria-pressed="${S.ccFilter === id}">${l}<small>${n}</small></button>`).join("");
    const shown = items.filter(x => S.ccFilter === "tous" || (S.ccFilter === "ouverts" ? x.st.id === "open" : active(x)))
      .sort((a, b) => ccRank[a.st.id] - ccRank[b.st.id]
        || (a.st.id === "soon" ? (a.c.opens || "").localeCompare(b.c.opens || "") : (a.c.closes || "9999").localeCompare(b.c.closes || "9999"))
        || ({ hi: 0, mid: 1, lo: 2 }[a.c.fit] ?? 3) - ({ hi: 0, mid: 1, lo: 2 }[b.c.fit] ?? 3));
    const upd = S.concours.updated ? ` Dates vérifiées le ${fmtDate(S.concours.updated)}.` : "";
    $("#concours-intro").innerHTML = `Concours de la fonction publique (recherche, enseignement supérieur, statistique publique).${esc(upd)} Ton statut, ta check-list et tes notes restent dans ce navigateur ; la liste se modifie dans <code>profiles/${esc(S.profile)}/concours.json</code>.`;
    $("#concours").innerHTML = shown.length ? shown.map(({ c, st, mine }) => {
      const id = esc(c.id), url = safeUrl(c.url), done = mine.todo || {};
      const status = mine.status || CC_STATUSES[0];
      const dates = c.opens || c.closes
        ? `<div class="cc-dates"><div><small>Ouverture</small><b>${c.opens ? fmtDate(c.opens) : "—"}</b></div><span aria-hidden="true">→</span><div><small>Clôture</small><b>${c.closes ? fmtDate(c.closes) : "—"}${c.closes_time ? ` <i>${esc(c.closes_time)}</i>` : ""}</b></div></div>`
        : "";
      const todo = (c.todo || []).length ? `<ul class="cc-todo">${c.todo.map((t, i) => `<li><label><input type="checkbox" data-cct="${id}" data-i="${i}"${done[i] ? " checked" : ""}> <span>${esc(t)}</span></label></li>`).join("")}</ul>` : "";
      const progress = (c.todo || []).length ? ` · ${c.todo.filter((_, i) => done[i]).length}/${c.todo.length}` : "";
      return `<article class="job cc ${st.id === "closed" || CC_DROP.has(status) ? "dim" : ""} cc-${st.id}" data-cc="${id}">
        ${status !== CC_STATUSES[0] ? `<span class="stamp cc-stamp" aria-hidden="true">${esc(status)}</span>` : ""}
        <div class="head"><span class="org">${esc(c.org)}</span><h3 class="title">${esc(c.title)}</h3></div>
        <div class="badges"><span class="pill ${st.cls}">${esc(st.label)}</span>${c.fit ? `<span class="pill ${esc(c.fit)}">${FIT[c.fit] || ""}</span>` : ""}${c.kind ? `<span class="pill lo">${esc(c.kind)}</span>` : ""}${c.confirmed === false ? `<span class="pill mid">Estimation</span>` : ""}</div>
        ${dates}
        ${c.steps ? `<p class="cc-steps">${esc(c.steps)}</p>` : ""}
        ${c.estimate ? `<p class="cc-steps">${esc(c.estimate)}</p>` : ""}
        ${c.why ? `<p class="why">${esc(c.why)}</p>` : ""}
        ${todo ? `<details class="more" ${status !== CC_STATUSES[0] && !CC_DROP.has(status) ? "open" : ""}><summary>À préparer${progress}</summary>${todo}</details>` : ""}
        <details class="more" ${mine.notes ? "open" : ""}><summary>Mes notes</summary><textarea data-ccn="${id}" rows="3" placeholder="Labos contactés, sections choisies, pièces envoyées…">${esc(mine.notes || "")}</textarea></details>
        <div class="foot">
          <div class="links">${url ? `<a class="main" href="${esc(url)}" target="_blank" rel="noopener">Site officiel ↗</a>` : ""}</div>
          <div class="right"><label>Mon statut <select data-ccs="${id}">${CC_STATUSES.map(x => `<option${x === status ? " selected" : ""}>${x}</option>`).join("")}</select></label></div>
        </div>
      </article>`;
    }).join("") : `<div class="empty">Rien dans ce filtre.</div>`;
  }

  $("#cc-chips").addEventListener("click", e => { const b = e.target.closest("[data-ccf]"); if (b) { S.ccFilter = b.dataset.ccf; renderConcours(); } });
  $("#concours").addEventListener("change", e => {
    const t = e.target;
    if (t.dataset.ccs) { setCc(t.dataset.ccs, { status: t.value }); renderConcours(); toast(`Statut : ${t.value}`); }
    else if (t.dataset.cct) {
      const todo = { ...(ccMine(t.dataset.cct).todo || {}), [t.dataset.i]: t.checked };
      setCc(t.dataset.cct, { todo });
      const c = (S.concours?.concours || []).find(x => x.id === t.dataset.cct);
      const sum = t.closest("details")?.querySelector("summary");
      if (c && sum) sum.textContent = `À préparer · ${c.todo.filter((_, i) => todo[i]).length}/${c.todo.length}`;
    }
  });
  $("#concours").addEventListener("input", e => {
    const id = e.target.dataset.ccn;
    if (id) { clearTimeout(setCc.t); const v = e.target.value; setCc.t = setTimeout(() => setCc(id, { notes: v }), 400); }
  });

  function renderLiens() {
    const groups = S.meta.liens || [];
    $("#liens").innerHTML = groups.length ? groups.map(g => `<section class="link-group"><h2>${esc(g.groupe)}</h2><ul>${
      (g.sites || []).filter(s => safeUrl(s.url)).map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.nom)} ↗</a></li>`).join("")
    }</ul></section>`).join("") : `<div class="empty">Aucun lien rapide dans ce profil.</div>`;
  }

  function renderSources() {
    const st = S.status;
    if (!st || !st.sources?.length) {
      $("#sources-intro").textContent = "Le collecteur n'a pas encore tourné. Lance le workflow « Collecte des offres » depuis l'onglet Actions du dépôt.";
      $("#sources").innerHTML = ""; $("#n-sources").textContent = ""; return;
    }
    const bad = st.sources.filter(s => ["error", "blocked"].includes(s.state)).length;
    $("#n-sources").textContent = bad ? `⚠ ${bad}` : "";
    $("#sources-intro").textContent = `Dernier passage : ${new Date(st.generated).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })} · ${st.raw} offres brutes, ${st.unique} après dédoublonnage (tous profils confondus).`;
    $("#sources").innerHTML = `<thead><tr><th>Source</th><th>État</th><th>Offres</th><th>Détail</th></tr></thead><tbody>${st.sources.map(s => {
      const [label, cls] = STATE_LABEL[s.state] || [s.state, "lo"];
      const warn = (s.warnings || []).length ? `<ul>${s.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : "";
      const name = safeUrl(s.homepage) ? `<a href="${esc(s.homepage)}" target="_blank" rel="noopener">${esc(s.label)}</a>` : esc(s.label);
      return `<tr><td>${name}</td><td><span class="pill ${cls}">${label}</span></td><td class="num">${s.count ?? 0}</td><td>${esc(s.message || "")}${warn}</td></tr>`;
    }).join("")}</tbody>`;
  }


  // ------------------------------------------------------------------ rendu : mes candidatures (tableau en colonnes)
  function renderBoard() {
    const byUid = new Map(allOffers().map(o => [o.uid, o]));
    const items = Object.entries(S.track).filter(([, t]) => LANES.includes(t.status))
      .map(([uid, t]) => ({ o: byUid.get(uid) || { ...(t.snapshot || {}), uid, archived: true }, t }))
      .filter(x => x.o.title);
    $("#n-candidatures").textContent = items.length || "";
    const ago = iso => { if (!iso) return null; return Math.max(0, Math.round((today() - parseDate(iso.slice(0, 10))) / DAY)); };
    $("#board").innerHTML = LANES.map((lane, li) => {
      const cards = items.filter(x => x.t.status === lane)
        .sort((a, b) => (b.t.since || b.t.updated || "").localeCompare(a.t.since || a.t.updated || ""));
      return `<section class="lane lane-${li}" data-lane="${esc(lane)}" aria-label="${esc(lane)}">
        <h2>${esc(lane)} <small>${cards.length}</small></h2>
        <div class="lane-body">${cards.length ? cards.map(({ o, t }) => {
          const d = ago(t.since || t.updated);
          const relance = lane === "Envoyée" && d !== null && d >= RELANCE_DAYS;
          const url = safeUrl(o.url);
          return `<article class="mini cat-${esc(o.category || "autre")}" draggable="true" data-uid="${esc(o.uid)}">
            <span class="org">${esc(o.org || "")}</span>
            <h3>${esc(o.title)}</h3>
            <div class="mini-meta">
              ${d !== null ? `<span>${d === 0 ? "aujourd'hui" : `depuis ${d} j`}</span>` : ""}
              ${deadlineBadge(o)}
              ${relance ? `<span class="pill warn">Relancer ?</span>` : ""}
              ${o.archived ? `<span class="pill lo">Archivée</span>` : ""}
            </div>
            ${t.notes ? `<p class="mini-notes">${esc(t.notes.slice(0, 140))}${t.notes.length > 140 ? "…" : ""}</p>` : ""}
            <div class="mini-foot">
              <button class="arrow" type="button" data-move="-1" ${li === 0 ? "disabled" : ""} aria-label="Colonne précédente">‹</button>
              ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Offre ↗</a>` : "<span></span>"}
              <button class="arrow" type="button" data-move="1" ${li === LANES.length - 1 ? "disabled" : ""} aria-label="Colonne suivante">›</button>
            </div>
          </article>`;
        }).join("") : `<p class="lane-empty">${li === 0 ? "Passe une offre en « À préparer » pour la voir ici." : "Glisse un post-it ici."}</p>`}</div>
      </section>`;
    }).join("");
  }

  function moveTo(uid, status) {
    if (!uid || !status || S.track[uid]?.status === status) return;
    setTrack(uid, { status });
    renderStats(); renderList(); renderBoard();
    toast(`Déplacé dans « ${status} »`);
  }

  const boardEl = () => $("#board");
  document.addEventListener("dragstart", e => {
    const c = e.target.closest?.(".mini"); if (!c) return;
    e.dataTransfer.setData("text/plain", c.dataset.uid); e.dataTransfer.effectAllowed = "move"; c.classList.add("dragging");
  });
  document.addEventListener("dragend", e => { e.target.closest?.(".mini")?.classList.remove("dragging"); document.querySelectorAll(".lane.over").forEach(l => l.classList.remove("over")); });
  document.addEventListener("dragover", e => { const l = e.target.closest?.(".lane"); if (!l || !boardEl().contains(l)) return; e.preventDefault(); document.querySelectorAll(".lane.over").forEach(x => x !== l && x.classList.remove("over")); l.classList.add("over"); });
  document.addEventListener("drop", e => { const l = e.target.closest?.(".lane"); if (!l || !boardEl().contains(l)) return; e.preventDefault(); l.classList.remove("over"); moveTo(e.dataTransfer.getData("text/plain"), l.dataset.lane); });
  document.addEventListener("click", e => {
    const b = e.target.closest?.("[data-move]"); if (!b || !boardEl().contains(b)) return;
    const uid = b.closest(".mini").dataset.uid, i = LANES.indexOf(S.track[uid]?.status) + Number(b.dataset.move);
    if (i >= 0 && i < LANES.length) moveTo(uid, LANES[i]);
  });

  function renderAll() { renderStats(); renderFilters(); renderList(); renderBoard(); renderConcours(); renderEcheances(); renderLiens(); renderSources(); }

  // ------------------------------------------------------------------ suivi
  function snapshot(uid) {
    const o = allOffers().find(x => x.uid === uid);
    if (!o) return S.track[uid]?.snapshot;
    const { uid: _, active, archived, mine, ...rest } = o;
    return { ...rest, description: (rest.description || "").slice(0, 300) };
  }
  function setTrack(uid, patch) {
    const now = new Date().toISOString();
    const changed = patch.status && patch.status !== S.track[uid]?.status;
    S.track[uid] = { ...S.track[uid], ...patch, ...(changed ? { since: now } : {}), snapshot: snapshot(uid), updated: now };
    store.set(key("track"), S.track);
  }

  // ------------------------------------------------------------------ événements
  function switchTab(tab) {
    S.tab = tab;
    document.querySelectorAll(".tab").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === tab));
    document.querySelectorAll(".panel").forEach(p => (p.hidden = p.id !== `panel-${tab}`));
    try { sessionStorage.setItem("suivi:onglet", tab); } catch {}   // onglet retenu sans toucher à l'adresse
  }
  document.querySelector(".tabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) switchTab(b.dataset.tab); });

  $("#profile").addEventListener("change", async e => {
    S.profile = e.target.value;
    const u = new URL(location.href); u.searchParams.set("p", S.profile); history.replaceState(null, "", u);
    await loadProfile();
  });
  $("#chips").addEventListener("click", e => { const b = e.target.closest("[data-cat]"); if (!b) return; S.f.cat = b.dataset.cat; S.shown = PAGE; renderFilters(); renderList(); });
  const bind = (sel, prop, ev = "change", get = el => el.value) => $(sel).addEventListener(ev, e => { S.f[prop] = get(e.target); S.shown = PAGE; renderList(); });
  bind("#q", "q", "input");
  bind("#sort", "sort");
  bind("#f-source", "source");
  bind("#f-new", "onlyNew", "change", el => el.checked);
  bind("#f-idf", "idf", "change", el => el.checked);
  bind("#f-hide", "hide", "change", el => el.checked);
  bind("#f-gone", "gone", "change", el => el.checked);
  $("#f-status").innerHTML = `<option value="">Tous</option>` + STATUSES.map(s => `<option>${s}</option>`).join("");
  bind("#f-status", "status");
  $("#btn-more").addEventListener("click", () => { S.shown += PAGE; renderList(); });

  $("#list").addEventListener("change", e => {
    const uid = e.target.dataset.status;
    if (uid) { setTrack(uid, { status: e.target.value }); renderStats(); renderList(); toast(`Statut : ${e.target.value}`); }
  });
  $("#list").addEventListener("input", e => {
    const uid = e.target.dataset.notes;
    if (uid) { clearTimeout(setTrack.t); const v = e.target.value; setTrack.t = setTimeout(() => setTrack(uid, { notes: v }), 400); }
  });
  $("#list").addEventListener("click", async e => {
    const c = e.target.closest("[data-copy]");
    if (c) {
      try { await navigator.clipboard.writeText(c.dataset.copy); toast("Adresse copiée"); }
      catch { const r = document.createRange(); r.selectNodeContents(c.previousElementSibling); getSelection().removeAllRanges(); getSelection().addRange(r); toast("Adresse sélectionnée : Ctrl+C"); }
      return;
    }
    const d = e.target.closest("[data-del]");
    if (!d) return;
    if (d.dataset.armed) {
      S.custom = S.custom.filter(o => o.uid !== d.dataset.del); delete S.track[d.dataset.del];
      store.set(key("custom"), S.custom); store.set(key("track"), S.track); renderAll(); toast("Offre supprimée");
    } else {
      d.dataset.armed = "1"; d.textContent = "Confirmer la suppression";
      setTimeout(() => { if (d.isConnected) { delete d.dataset.armed; d.textContent = "Supprimer"; } }, 3000);
    }
  });

  // Ajout manuel
  const dlg = $("#dlg");
  $("#btn-add").addEventListener("click", () => { $("#form").reset(); dlg.showModal(); $("#i-title").focus(); });
  $("#btn-cancel").addEventListener("click", () => dlg.close());
  $("#form").addEventListener("submit", e => {
    e.preventDefault();
    const v = s => $(s).value.trim();
    const slug = (v("#i-org") + "-" + v("#i-title")).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 40);
    const id = `${slug}-${Date.now().toString(36)}`;
    S.custom.push({
      uid: `perso:${id}`, id, source: "perso", source_label: "Ajoutée à la main",
      category: v("#i-category"), fit: v("#i-fit"), title: v("#i-title"), org: v("#i-org"), location: v("#i-location"),
      contract: v("#i-contract"), deadline: v("#i-deadline") || null, published: new Date().toISOString().slice(0, 10),
      why: v("#i-why"), contact: v("#i-contact"), url: v("#i-url"), active: true,
    });
    store.set(key("custom"), S.custom); dlg.close(); renderAll(); toast("Offre ajoutée");
  });

  // Export / import
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  $("#btn-export").addEventListener("click", () => {
    download(`suivi-${S.profile}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify({ version: 2, profile: S.profile, exported: new Date().toISOString(), track: S.track, custom: S.custom, concours: S.cc }, null, 1), "application/json");
    toast("Suivi exporté");
  });
  $("#file-import").addEventListener("change", async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (typeof data.track !== "object" || !Array.isArray(data.custom)) throw new Error();
      if (data.profile && data.profile !== S.profile) toast(`Attention : export du profil « ${data.profile} »`);
      S.track = { ...S.track, ...data.track };
      if (data.concours && typeof data.concours === "object") { S.cc = { ...S.cc, ...data.concours }; store.set(key("concours"), S.cc); }
      const ids = new Set(S.custom.map(o => o.uid));
      S.custom = [...S.custom, ...data.custom.filter(o => o && o.uid && !ids.has(o.uid))];
      store.set(key("track"), S.track); store.set(key("custom"), S.custom); renderAll(); toast("Suivi importé");
    } catch { toast("Fichier non reconnu : choisis un export de cette application"); }
    e.target.value = "";
  });
  $("#btn-manual").addEventListener("click", () => {
    const fromFeed = S.offers.filter(o => o.source === "manuel").map(o => ({
      id: o.source_id, category: o.category, fit: o.fit, org: o.org, title: o.title, location: o.location, contract: o.contract,
      deadline: o.deadline, published: o.published, why: o.why, contact: o.extra?.contact || "", url: o.url,
    }));
    const added = S.custom.map(o => ({ id: o.id, category: o.category, fit: o.fit, org: o.org, title: o.title, location: o.location,
      contract: o.contract, deadline: o.deadline, published: o.published, why: o.why, contact: o.contact, url: o.url }));
    download("manual.json", JSON.stringify([...fromFeed, ...added], null, 1) + "\n", "application/json");
    toast(`manual.json : à placer dans profiles/${S.profile}/`);
  });

  // Thème
  const applyTheme = t => { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; };
  applyTheme(store.get("suivi:theme", null));
  $("#btn-theme").addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = cur === "dark" ? "light" : "dark"; applyTheme(next); store.set("suivi:theme", next);
  });

  // Anciens liens en #onglet : on ouvre l'onglet puis on nettoie l'adresse
  {
    const fromHash = location.hash.slice(1);
    let start = ["candidatures", "concours", "echeances", "liens", "sources"].includes(fromHash) ? fromHash : null;
    try { start = start || sessionStorage.getItem("suivi:onglet"); } catch {}
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    if (start && start !== "offres") switchTab(start);
  }
  boot();
})();
