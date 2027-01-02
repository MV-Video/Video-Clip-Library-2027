/* Demo video kiosk: navigation, IndexedDB video storage, playback, offline. */
(() => {
  "use strict";
  const CFG = window.KIOSK_CONFIG;
  // Categories added or removed in Settings, saved on this device only. An added category works like Airframe:
  // its videos sit right on Home, with empty slots up to three. A hidden category (Hide in Settings) is left off the main
  // screen and the bottom bar; its videos are kept and it comes back when Hide is unticked.
  // A deleted category (Delete in Settings) is gone from Home, the bottom bar, Settings and every Category list. Its
  // videos were set to Hidden when it was deleted, so they stay on this device under Settings > Hidden videos.
  // The category is kept in the stored list only so those videos still have a home record (and stay in backups).
  const CUSTOM_KEY = "kioskCustomSections", REMOVED_KEY = "kioskRemovedSections", HIDDEN_KEY = "kioskHiddenSections",
    DELETED_KEY = "kioskDeletedSections";
  const readList = (k) => { try { const a = JSON.parse(localStorage.getItem(k)); return Array.isArray(a) ? a : []; } catch { return []; } };
  (function applyCategoryEdits() {
    // Categories removed by an earlier version become hidden ones, so they can be brought back.
    const hidden = new Set([...readList(HIDDEN_KEY), ...readList(REMOVED_KEY)]);
    if (readList(REMOVED_KEY).length) { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])); localStorage.removeItem(REMOVED_KEY); }
    CFG.sections = CFG.sections || [];
    for (const c of readList(CUSTOM_KEY)) {
      if (!c || !c.id || CFG.sections.some((x) => x.id === c.id)) continue;
      CFG.sections.push({ id: c.id, name: c.name || "New category", custom: true });
      CFG.payloads.push({ id: `cus-${c.id}`, name: c.name || "New category", description: "", section: c.id, direct: true, inline: true,
        categories: [{ id: "overview", name: "Overview" }] });
    }
    // Every category can grow past its first tiles. A category made of fixed objects (SAR, Medical...) gets a hidden
    // "more" place after them: once its objects all have videos, one more empty tile appears, and so on.
    const deleted = new Set(readList(DELETED_KEY));
    for (const sec of CFG.sections) { sec.hidden = hidden.has(sec.id); sec.deleted = deleted.has(sec.id); }
    for (const sec of CFG.sections) {
      const ps = CFG.payloads.filter((p) => p.section === sec.id);
      if (ps.length && !ps.some((p) => p.inline))
        CFG.payloads.push({ id: `more-${sec.id}`, name: sec.name, description: "", section: sec.id, direct: true, inline: true, extra: true,
          categories: [{ id: "overview", name: "Overview" }] });
    }
  })();
  // What this device is, for messages such as "Changes apply to this iPhone only".
  const DEVICE = (() => {
    const ua = navigator.userAgent || "";
    if (/iPhone|iPod/.test(ua)) return "iPhone";
    if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? "phone" : "tablet";
    return "device";
  })();
  // The app version shown at the top of Settings, so everyone can tell which one they are using. Bump it by hand for
  // a release people should notice; it is separate from the service worker's VERSION (kiosk-vNN), which changes every deploy.
  const APP_VERSION = "1.0";
  const IDLE_MS = 120000;          // return to Home after 2 minutes with no touches

  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };

  /* ---------- IndexedDB ---------- */
  // "meta" holds small records for listing; "blobs" holds the video files keyed by the same id.
  let dbp;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open("kiosk", 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        const m = d.createObjectStore("meta", { keyPath: "id" });
        m.createIndex("byCat", ["payloadId", "categoryId"]);
        d.createObjectStore("blobs");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  async function allMeta() { const d = await db(); return req(d.transaction("meta").objectStore("meta").getAll()); }
  async function getBlob(id) { const d = await db(); return req(d.transaction("blobs").objectStore("blobs").get(id)); }
  async function putVideo(meta, file) {
    // Copy the video's bytes into memory first. On iPad, a file picked from Photos or Files can be a link to a
    // temporary copy that iPadOS later deletes; storing the bytes themselves keeps the video for good.
    const blob = new Blob([await file.arrayBuffer()], { type: meta.type || file.type || "video/mp4" });
    const d = await db(); const tx = d.transaction(["meta", "blobs"], "readwrite");
    tx.objectStore("blobs").put(blob, meta.id); tx.objectStore("meta").put(meta); await done(tx);
    // Read it back to be sure it was really saved.
    const back = await getBlob(meta.id);
    if (!back || back.size !== blob.size) throw new Error("the video did not save completely");
  }
  async function deleteVideo(id) {
    const d = await db(); const tx = d.transaction(["meta", "blobs"], "readwrite");
    tx.objectStore("blobs").delete(id); tx.objectStore("meta").delete(id); return done(tx);
  }

  /* ---------- State + navigation ---------- */
  let state = { payloadId: null, categoryId: null };
  let videos = [];
  const payload = (id) => CFG.payloads.find((p) => p.id === id);
  const category = (p, id) => p && p.categories.find((c) => c.id === id);
  // Videos visitors can see, in display order: by the payload's category order, then the order set in Settings,
  // then by title. Videos switched to Hidden (hidden: true) never show or play on the kiosk; Settings lists them under Hidden videos.
  // Older videos have no "order" yet; they sort after numbered ones, by title, as before.
  const ord = (v) => (Number.isFinite(v.order) ? v.order : Infinity);
  const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true });
  const catIndex = (v) => { const p = payload(v.payloadId); const i = p ? p.categories.findIndex((c) => c.id === v.categoryId) : -1; return i < 0 ? 1e6 : i; };
  const byPlace = (a, b) => (catIndex(a) - catIndex(b)) || ((ord(a) - ord(b)) || 0) || byTitle(a, b);
  // Restricted categories are ticked in Settings (the gear), saved on this device only. Every video in a restricted
  // category shows a red circle with a line through it on the kiosk, in place of its thumbnail, and never plays.
  // The videos themselves are unchanged and can still be edited from Settings.
  const RESTR_KEY = "kioskRestricted";
  const restrictedSecs = () => { try { return JSON.parse(localStorage.getItem(RESTR_KEY)) || {}; } catch { return {}; } };
  const isRestricted = (v) => { const p = payload(v.payloadId); return !!restrictedSecs()[(p && p.section) || "more"]; };
  const RESTRICTED_PIC = "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#1f2937"/>` +
    `<circle cx="80" cy="45" r="30" fill="none" stroke="#dc2626" stroke-width="8"/>` +
    `<line x1="58.8" y1="23.8" x2="101.2" y2="66.2" stroke="#dc2626" stroke-width="8" stroke-linecap="round"/></svg>`);
  // Under Development categories are ticked in Settings beside Restricted, saved on this device only. Every tile in one
  // shows the empty-object picture (a square in a circle) in green, in place of its thumbnail. Its videos still play and
  // its empty tiles still add videos. A category that is both Restricted and Under Development shows as Restricted.
  const DEV_KEY = "kioskUnderDev";
  const devSecs = () => { try { return JSON.parse(localStorage.getItem(DEV_KEY)) || {}; } catch { return {}; } };
  const isDevSec = (secId) => !!devSecs()[secId] && !restrictedSecs()[secId];
  const isDev = (v) => { const p = payload(v.payloadId); return isDevSec((p && p.section) || "more"); };
  const DEV_GREEN = "#22c55e", DEV_BG = "#1f2937";
  const DEV_PIC = "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="${DEV_BG}"/>` +
    `<circle cx="80" cy="60" r="26" fill="none" stroke="${DEV_GREEN}" stroke-width="4.5"/>` +
    `<rect x="67.5" y="47.5" width="25" height="25" rx="3.5" fill="${DEV_GREEN}"/></svg>`);
  const thumbOf = (v) => (isRestricted(v) ? RESTRICTED_PIC : isDev(v) ? DEV_PIC : v.thumb);
  // A video object can be saved with only a picture (noVideo: true) and its video added later. Its picture shows on
  // its tile all the same; it never plays, and unlocked, tapping it opens its entry to add the video.
  const hasVideo = (v) => !!v && !v.noVideo;
  const subOf = (v) => (isRestricted(v) ? "Restricted" : !hasVideo(v) ? "No video yet" : fmtDur(v.duration) || "\u00a0");
  // What tapping a video's tile does: play it; a picture-only object opens its entry (unlocked) or does nothing.
  const tapOf = (v) => (isRestricted(v) ? null : hasVideo(v) ? () => play(v)
    : document.body.classList.contains("locked") ? null : () => openEntry(v));
  // The small green circle in a tile picture's lower right corner: this object has an uploaded video.
  // wide: the picture is 16:9 (a clip card) instead of 4:3 (a Home tile).
  const vidMark = (v, wide) => (hasVideo(v) && !isRestricted(v)
    ? el("span", { class: wide ? "vmark wide" : "vmark", "aria-hidden": "true" }, el("span", { class: "vdot" })) : null);
  // A tile in an Under Development category is titled "Under Development" in place of its video or payload name.
  const DEV_TITLE = "Under Development";
  const titleOf = (v) => (isDev(v) ? DEV_TITLE : v.title);
  const vidsFor = (pid, cid) => videos.filter((v) => !v.hidden && v.payloadId === pid && (cid == null || v.categoryId === cid)).sort(byPlace);

  // Payload descriptions: config.js gives the default; Settings can change it, saved on this iPad only.
  const DESC_KEY = "kioskPayloadDesc";
  const descEdits = () => { try { return JSON.parse(localStorage.getItem(DESC_KEY)) || {}; } catch { return {}; } };
  const payloadDesc = (p) => { const d = descEdits(); return (p.id in d ? d[p.id] : p.description) || ""; };
  function setPayloadDesc(p, text) {
    const d = descEdits(); text = text.trim();
    if (text === (p.description || "")) delete d[p.id]; else d[p.id] = text;
    localStorage.setItem(DESC_KEY, JSON.stringify(d));
  }

  // Payload ("title") and category names: config.js gives the defaults; Upload can rename them, saved on this iPad only.
  // Only the shown name changes. Ids stay the same, so stored videos keep their place.
  const NAMES_KEY = "kioskNames";
  const nameEdits = () => { try { const n = JSON.parse(localStorage.getItem(NAMES_KEY)) || {}; return { p: n.p || {}, c: n.c || {} }; } catch { return { p: {}, c: {} }; } };
  function applyNames() {
    const n = nameEdits();
    for (const p of CFG.payloads) {
      if (p.baseName == null) p.baseName = p.name;
      p.name = n.p[p.id] || p.baseName;
      for (const c of p.categories) {
        if (c.baseName == null) c.baseName = c.name;
        c.name = n.c[`${p.id}|${c.id}`] || c.baseName;
      }
    }
  }
  function renameItems(p, c, pName, cName) {
    const n = nameEdits(); pName = pName.trim(); cName = cName.trim();
    // An empty box, or the config.js name, goes back to the config.js name.
    if (pName && pName !== p.baseName) n.p[p.id] = pName; else delete n.p[p.id];
    if (c) { const k = `${p.id}|${c.id}`; if (cName && cName !== c.baseName) n.c[k] = cName; else delete n.c[k]; }
    localStorage.setItem(NAMES_KEY, JSON.stringify(n));
    applyNames();
  }
  applyNames();

  // Category names (the sections: SAR, Medical, Agriculture...): config.js gives the defaults; Settings can rename them,
  // saved on this iPad only. Ids stay the same, so stored videos keep their place. Every Category list, the bottom bar
  // and the Home headings read these names.
  const SEC_KEY = "kioskSectionNames";
  const secEdits = () => { try { return JSON.parse(localStorage.getItem(SEC_KEY)) || {}; } catch { return {}; } };
  function applySectionNames() {
    const n = secEdits();
    for (const sec of CFG.sections || []) { if (sec.baseName == null) sec.baseName = sec.name; sec.name = n[sec.id] || sec.baseName; }
  }
  applySectionNames();
  const secName = (p) => { const sec = (CFG.sections || []).find((x) => x.id === (p && p.section)); return sec ? sec.name : "More"; };

  function go(next) { state = { payloadId: null, categoryId: null, ...next }; render(); $("#view").scrollTop = 0; }

  function render() {
    const view = $("#view"); view.replaceChildren();
    const p = payload(state.payloadId), c = category(p, state.categoryId);
    if (!p) renderHome(view); else if (!c) renderPayload(view, p); else renderCategory(view, p, c);
    // Home and a category's clips are one sideways row: those screens never move up or down.
    view.classList.toggle("sideways", !p || !!c || !!p.direct);
    renderCrumbs($("#crumbs"), p, c, null);
  }

  // Home is split into sections (SAR, Medical, Agriculture, Kinetic...). Payloads with no known section go under "More" at the end.
  function homeSections() {
    // A deleted category is left out, and its payloads don't fall into "More" either.
    const secs = (CFG.sections || []).filter((s) => !s.deleted).map((s) => ({ ...s, payloads: CFG.payloads.filter((p) => p.section === s.id) }));
    const known = new Set((CFG.sections || []).map((s) => s.id));
    const rest = CFG.payloads.filter((p) => !known.has(p.section));
    if (rest.length) secs.push({ id: "more", name: secs.length ? "More" : "Choose a payload", payloads: rest });
    return secs;
  }
  // The sections visitors see: every section except hidden ones.
  const shownSections = () => homeSections().filter((sec) => !sec.hidden);

  // Home is one row of payload squares that runs off the right edge and scrolls sideways.
  // Each section (SAR, Medical...) is a group in that row, with its name above its squares.
  function renderHome(view) {
    const row = el("div", { class: "strip home-row" });
    // Every object on Home is numbered in order across the whole row: 1, 2, 3... (12 with the standard set).
    let num = 0;
    for (const s of shownSections()) {
      const cards = el("div", { class: "group-cards" });
      // In a Restricted category every tile, empty ones too, shows the red circle with a line through it and does nothing when tapped.
      const locked = !!restrictedSecs()[s.id];
      // In an Under Development category the empty tiles show the same picture in green, titled "Under Development".
      const dev = isDevSec(s.id);
      const emptyCard = (n, label, desc, open) => locked
        ? objCard(n, [RESTRICTED_PIC], label, desc, "Restricted", null)
        : objCard(n, [], dev ? DEV_TITLE : label, desc, "0 videos", open, true, dev);
      for (const p of s.payloads) {
        // An "inline" payload (Airframe) has no card of its own: its videos and empty slots sit right on Home,
        // each one the same size and look as every other object.
        if (p.inline) {
          const vs = vidsFor(p.id);
          for (const v of vs) cards.append(objCard(++num, [thumbOf(v)], titleOf(v), null, subOf(v), tapOf(v), false, false, v));
          for (let i = vs.length; i < inlineTiles(p); i++) {
            const n = ++num;
            cards.append(emptyCard(n, `Video ${n}`, null, () => openEntry(null, p.id, p.categories[0].id, i + 1)));
          }
          continue;
        }
        // Every other payload is one video object, the same as a Airframe slot: with a video, tapping plays it;
        // empty, tapping opens a new video entry for it (unlocked only).
        const v = vidsFor(p.id)[0];
        cards.append(v
          ? objCard(++num, [thumbOf(v)], titleOf(v), v.description || payloadDesc(p), subOf(v), tapOf(v), false, false, v)
          : emptyCard(++num, p.name, payloadDesc(p), () => openEntry(null, p.id, p.categories[0].id, 1)));
      }
      if (!s.payloads.length) cards.append(el("div", { class: "empty" }, "Nothing here yet."));
      // On a phone held upright the tiles sit in two rows (three on taller phones): this many tiles across.
      cards.style.setProperty("--cols", String(Math.max(1, Math.ceil(cards.childElementCount / 2))));
      cards.style.setProperty("--cols3", String(Math.max(1, Math.ceil(cards.childElementCount / 3))));
      row.append(el("section", { class: "group", id: `sec-${s.id}` }, el("h2", { class: "section-h" }, s.name), cards));
    }
    // One "+ Add Video" tile at the far right end: a new video for any category, chosen on its video screen.
    const addCard = el("button", { class: "card obj add-card", type: "button", onclick: () => openEntry(null, null, null, null) },
      emptyPic(null), el("div", { class: "label" }, "+ Add Video"), el("div", { class: "sub" }, "Any category"));
    row.append(el("section", { class: "add-group" }, el("h2", { class: "section-h" }, "\u00a0"), el("div", { class: "group-cards" }, addCard)));
    row.addEventListener("scroll", (e) => { homeX = row.scrollLeft; spySection(e); }, { passive: true });
    view.append(row);
    // Coming back from a video or a video entry, Home opens on the same group it showed before, not the start.
    if (homeX) { row.scrollLeft = homeX; jumping = Date.now(); markSectionAt(row); }
  }
  let homeX = 0;
  const HIDDEN_CAT = "__hidden";
  // How many tiles an inline place shows. A category of its own (Airframe, or one added in Settings) starts with three
  // tiles; a category's "more" place shows only its videos. More videos are added with the one "+ Add Video" tile at
  // the far right end of the row.
  function inlineTiles(p) {
    const n = vidsFor(p.id).length;
    return p.extra ? n : Math.max(MIN_SLOTS, n);
  }
  // Where a new video goes in a category: its first empty tile, or after its last video.
  function nextFree(secId) {
    const f = fixedOf(secId), i = f.findIndex((q) => !vidsFor(q.id).length);
    if (i >= 0) return i + 1;
    const ip = inlineOf(secId);
    return f.length + (ip ? vidsFor(ip.id).length : 0) + 1;
  }

  // The gray picture every object shows until it has a video: a square in a circle, with a + in the square when
  // a video can be added (unlocked), and the object's number under it. All the same plain mid-tone gray.
  // dev: the category is Under Development, so the same picture is green on dark.
  function emptyPic(num, wide, hasVideo, dev) {
    const plus = !hasVideo && !document.body.classList.contains("locked");
    const ink = dev ? DEV_GREEN : "#fff", op = dev ? "1" : ".85";
    const svg = `<svg viewBox="0 0 140 140" aria-hidden="true"><circle cx="70" cy="70" r="62" fill="none" stroke="${ink}" stroke-width="10" opacity="${op}"/>` +
      `<rect x="40" y="40" width="60" height="60" rx="8" fill="${ink}" opacity="${op}"/>` +
      (plus ? `<path d="M70 52v36M52 70h36" stroke="${dev ? DEV_BG : "#6b7280"}" stroke-width="8" stroke-linecap="round"/>` : "") + `</svg>`;
    const pic = el("span", { class: (wide ? "objpic wide" : "objpic") + (dev ? " dev" : ""), "aria-hidden": "true" });
    pic.innerHTML = svg;
    if (num != null) pic.append(el("span", { class: "num" }, String(num)));
    return pic;
  }

  // One numbered object on Home. thumbs are its videos' thumbnails, front first: none (or no thumbnail) shows the
  // gray picture; one shows that thumbnail; more than one shows up to three piled up. The number stays in the corner.
  // slot: an empty Airframe place. Locked, it has nothing to play or add, so it does nothing when tapped.
  // v: the video shown, so the tile can carry the green mark when it has an uploaded video.
  function objCard(num, thumbs, label, desc, sub, onclick, slot, dev, v) {
    const pic = !thumbs.length ? emptyPic(num, false, false, dev)
      : thumbs.length > 1 ? stack(thumbs)
      : thumbs[0] ? el("img", { src: thumbs[0], alt: "" }) : emptyPic(num, false, true);
    const kids = [pic,
      pic.classList.contains("objpic") ? null : el("span", { class: "badge" }, String(num)),
      v ? vidMark(v) : null,
      el("div", { class: "label" }, label),
      desc ? el("div", { class: "desc" }, desc) : null,
      el("div", { class: "sub" }, sub)];
    if (slot && document.body.classList.contains("locked")) return el("div", { class: "card obj slot", "aria-disabled": "true" }, ...kids);
    // A Restricted video: shown, but nothing happens when it is tapped.
    if (!onclick) return el("div", { class: "card obj restricted", "aria-disabled": "true" }, ...kids);
    return el("button", { class: "card obj", type: "button", onclick }, ...kids);
  }

  // Bottom menu: one button per section (no Home button); each slides the row to that section.
  // The first section is lit at the start of the row.
  const firstSection = () => (shownSections()[0] || {}).id;
  function jumpTo(sectionId) {
    closePlayer();
    if (state.payloadId) go({});
    const row = $("#view .home-row");
    const g = sectionId && document.getElementById(`sec-${sectionId}`);
    jumping = Date.now();
    if (row) row.scrollTo({ left: g ? g.offsetLeft - row.offsetLeft - 28 : 0, behavior: "smooth" });
    markSection(sectionId || firstSection());
  }
  // The section lit in the bottom bar (the one on screen).
  const currentSection = () => { const b = document.querySelector("#crumbs .menu .chip.on"); const id = b && b.dataset.sec;
    return shownSections().some((x) => x.id === id) ? id : firstSection(); };
  function markSection(id) {
    document.querySelectorAll("#crumbs .menu .chip").forEach((b) => {
      const on = b.dataset.sec === id;
      b.classList.toggle("on", on); b.setAttribute("aria-current", on ? "true" : "false");
    });
  }
  // While someone swipes the row sideways, light up the section that is at the left edge.
  let jumping = 0;
  function spySection(e) {
    if (state.payloadId || Date.now() - jumping < 1000) return;
    markSectionAt(e.currentTarget);
  }
  function markSectionAt(row) {
    let cur = firstSection();
    for (const g of row.querySelectorAll(".group")) if (g.offsetLeft - row.offsetLeft - row.scrollLeft < row.clientWidth / 3) cur = g.id.slice(4);
    markSection(cur);
  }

  // A "direct" payload skips its category menu. With exactly one video, tapping it plays that video;
  // with more (or none), it opens one row of all its videos, so a second upload is never out of reach.
  function firstVideo(p) {
    for (const c of p.categories) { const vs = vidsFor(p.id, c.id); if (vs.length) return vs[0]; }
    return vidsFor(p.id)[0];
  }
  function openPayload(p) {
    const v = p.direct && vidsFor(p.id).length === 1 && firstVideo(p);
    if (v) play(v); else go({ payloadId: p.id });
  }

  // A visible Back button at the top left of every screen below Home: one step up, never a dead end.
  function heading(text, back) {
    return el("div", { class: "head" },
      el("button", { class: "back", type: "button", onclick: back }, "\u2039 Back"),
      el("h2", {}, text));
  }

  function renderPayload(view, p) {
    if (p.direct) {
      // All of a direct payload's videos in one row, one card per video.
      view.append(heading(p.name, () => go({})));
      view.append(clipRow(p, p.categories[0], vidsFor(p.id)));
      return;
    }
    view.append(heading(`${p.name}: choose a category`, () => go({})));
    const list = el("div", { class: "list" });
    for (const c of p.categories) {
      const vs = vidsFor(p.id, c.id), n = vs.length;
      // One clip shows its thumbnail; more than one shows up to three thumbnails stepped like a pile of cards.
      const pic = n > 1 ? stack(vs.map(thumbOf), "small")
                : n === 1 ? (thumbOf(vs[0]) ? el("img", { class: "thumb", src: thumbOf(vs[0]), alt: "" }) : el("span", { class: "ph" }, "▶"))
                : null;
      list.append(el("button", { class: "row", type: "button", onclick: () => go({ payloadId: p.id, categoryId: c.id }) },
        pic, c.name, el("span", { class: "count" }, n === 1 ? "1 video" : `${n} videos`), el("span", { class: "chev" }, "›")));
    }
    view.append(list);
  }

  // Up to three pictures piled up, each one stepped slightly right and down from the one behind it.
  // srcs[0] is the front picture. Never more than three, however many videos there are.
  const STACK_MAX = 3;
  function stack(srcs, size) {
    const pics = srcs.slice(0, STACK_MAX), n = pics.length;
    // Each picture behind shows about one sixth of its width at the left and one sixth of its height at the top
    // of the one in front. Every layer is the same size, and the whole pile fills the box:
    // layer = 6 / (5 + n) of the box, step = 1 / (5 + n) of the box (so step = layer / 6).
    const size100 = 600 / (5 + n), step100 = 100 / (5 + n);
    const box = el("span", { class: size ? `stack ${size}` : "stack", "aria-hidden": "true" });
    // Back to front, so the first picture is drawn last and sits on top, lowest and furthest right.
    for (let i = n - 1; i >= 0; i--) {
      const layer = pics[i] ? el("img", { src: pics[i], alt: "" }) : el("span", { class: "blank" }, "▶");
      const off = (n - 1 - i) * step100;
      Object.assign(layer.style, { left: `${off}%`, top: `${off}%`, width: `${size100}%`, height: `${size100}%` });
      box.append(layer);
    }
    return box;
  }

  function renderCategory(view, p, c) {
    view.append(heading(`${p.name} · ${c.name}`, () => go(p.direct ? {} : { payloadId: p.id })));
    view.append(clipRow(p, c, vidsFor(p.id, c.id)));
  }

  // Every category shows at least three places: its videos first, then empty slots until there are three.
  // Each card is one video, one to one: a video card plays that video, an empty slot opens one new video entry.
  const MIN_SLOTS = 3;
  function clipRow(p, c, vs) {
    // Clips run off the right edge in one sideways-scrolling row of thumbnail cards.
    const strip = el("div", { class: "strip clips" });
    strip.append(...clipCards(p, c, vs));
    return strip;
  }
  function clipCards(p, c, vs) {
    const out = [];
    for (const v of vs) {
      const kids = [thumbOf(v) ? el("img", { class: "thumb16", src: thumbOf(v), alt: "" }) : el("span", { class: "ph16" }, "▶"),
        vidMark(v, true),
        el("div", { class: "label" }, titleOf(v)),
        v.description ? el("div", { class: "desc" }, v.description) : null,
        el("div", { class: "dur" }, subOf(v))];
      const tap = tapOf(v);
      out.push(!tap
        ? el("div", { class: "card clip restricted", "aria-disabled": "true" }, ...kids)
        : el("button", { class: "card clip", type: "button", onclick: tap }, ...kids));
    }
    // Empty slots never play. Unlocked, tapping one opens a new entry for that one video; locked, they do nothing.
    const locked = document.body.classList.contains("locked");
    const dev = isDevSec((p && p.section) || "more");
    for (let i = vs.length; i < MIN_SLOTS; i++) {
      const kids = [emptyPic(null, true, false, dev),
        el("div", { class: "label" }, dev ? DEV_TITLE : `Video ${i + 1}`),
        el("div", { class: "dur" }, locked ? "Coming soon" : "Empty slot: tap to add a video")];
      out.push(locked
        ? el("div", { class: "card clip slot", "aria-disabled": "true" }, ...kids)
        : el("button", { class: "card clip slot", type: "button", onclick: () => openEntry(null, p.id, c && c.id, i + 1) }, ...kids));
    }
    return out;
  }

  function renderCrumbs(nav, p, c, v) {
    nav.replaceChildren();
    const menu = el("div", { class: "menu" });
    const btn = (id, label) => el("button", { class: "chip", type: "button", "data-sec": id, onclick: () => jumpTo(id) }, label);
    // A light gray line between every pair of buttons.
    for (const s of shownSections()) if (s.id !== "more" || (CFG.sections || []).length) {
      if (menu.childElementCount) menu.append(el("span", { class: "bar", "aria-hidden": "true" }));
      menu.append(btn(s.id, s.name));
    }
    nav.append(menu);
    // Inside a payload, a category or a video, the bar still shows only the sections, with the payload's section lit.
    // The Back button on screen (and Close on the player) steps back up.
    const row = !p && $("#view .home-row");
    if (row) markSectionAt(row); else markSection(p ? p.section || "more" : firstSection());
  }

  /* ---------- Playback ---------- */
  let currentUrl = null, playingVideo = null;
  async function play(v) {
    if (!v || v.hidden || isRestricted(v) || !hasVideo(v)) return;
    const blob = await getBlob(v.id);
    if (!blob) { alert("This video file is missing. Please upload it again."); return; }
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = URL.createObjectURL(blob);
    const video = $("#video");
    video.src = currentUrl;
    $("#vtitle").textContent = v.title;
    playingVideo = v;
    $("#player").classList.add("open");
    // The player takes the screen above the bottom bar, so the bar stays visible and visitors can always get back.
    document.body.classList.add("playing");
    $("#vtitle").classList.toggle("dark", v.titleColor === "black");
    placeTitleColor();
    renderCrumbs($("#crumbs"), payload(v.payloadId), category(payload(v.payloadId), v.categoryId), v);
    try { await video.play(); } catch { /* user can press play */ }
  }
  // A Black title is black only where it lies over the picture. The bars around a picture that doesn't fill the screen
  // (above it on an upright iPhone, beside it on a sideways one) are black, so any part of the title there stays white.
  function placeTitleColor() {
    const t = $("#vtitle"), video = $("#video");
    if (!t.classList.contains("dark")) return;
    const box = video.getBoundingClientRect(), at = t.getBoundingClientRect();
    const k = video.videoWidth ? Math.min(box.width / video.videoWidth, box.height / video.videoHeight) : 0;
    const w = video.videoWidth * k, h = video.videoHeight * k;
    t.style.backgroundPosition = `${box.left + (box.width - w) / 2 - at.left}px ${box.top + (box.height - h) / 2 - at.top}px`;
    t.style.backgroundSize = `${w}px ${h}px`;
  }
  for (const ev of ["loadedmetadata", "resize"]) $("#video").addEventListener(ev, placeTitleColor);
  if (window.ResizeObserver) new ResizeObserver(placeTitleColor).observe($("#player"));
  else window.addEventListener("resize", placeTitleColor);
  function closePlayer() {
    const video = $("#video");
    if (!$("#player").classList.contains("open")) return;
    video.pause(); video.removeAttribute("src"); video.load();
    if (currentUrl) { URL.revokeObjectURL(currentUrl); currentUrl = null; }
    $("#player").classList.remove("open");
    document.body.classList.remove("playing");
    playingVideo = null;
    render();
  }
  $("#closePlayer").addEventListener("click", closePlayer);
  // Unlocked only: Edit opens this video's entry, with the same fields as every other video.
  $("#editPlaying").addEventListener("click", () => { const v = playingVideo; if (!v) return; $("#video").pause(); openEntry(v); });
  // Full screen would hide the bottom bar, so if someone taps the video's full-screen button, come straight back out.
  $("#video").addEventListener("webkitbeginfullscreen", () => {
    const v = $("#video"); setTimeout(() => { try { v.webkitExitFullscreen(); } catch { /* ignore */ } }, 0);
  });
  document.addEventListener("fullscreenchange", () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); });
  document.addEventListener("webkitfullscreenchange", () => {
    if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
  });
  $("#video").addEventListener("ended", () => setTimeout(closePlayer, 1500));

  /* ---------- Upload ---------- */
  // Upload opens on the category on screen; from Home, on the one used last (not always the first payload).
  const lastUpload = () => { try { return JSON.parse(localStorage.getItem("kioskLastUpload")) || {}; } catch { return {}; } };
  function fillSelects(pid = state.payloadId || lastUpload().pid, cid = state.payloadId ? state.categoryId : lastUpload().cid) {
    const ps = $("#upPayload"), cs = $("#upCategory");
    // Titles are grouped under Home's sections (SAR, Medical, Agriculture...), in Home order.
    ps.replaceChildren(...homeSections().map((s) => el("optgroup", { label: s.name },
      ...s.payloads.map((p) => el("option", { value: p.id }, p.name)))));
    if (pid) ps.value = pid;
    // The text boxes beside each list hold the chosen item's current name, ready to edit.
    const fillCatName = () => { const c = category(payload(ps.value), cs.value); $("#upCategoryName").value = c ? c.name : ""; };
    const fillCats = () => {
      const p = payload(ps.value);
      cs.replaceChildren(...p.categories.map((c) => el("option", { value: c.id }, c.name)));
      if (p.id === pid && cid) cs.value = cid;
      $("#upPayloadName").value = p.name;
      $("#upDesc").value = payloadDesc(p);
      fillCatName();
    };
    ps.onchange = fillCats; cs.onchange = fillCatName; fillCats();
    document.querySelectorAll("#uploadDlg .pair").forEach((pair) => setRenaming(pair, false));
  }
  // Rename swaps the list for a text box holding the current name; Done swaps back (the new name is kept).
  function setRenaming(pair, on) {
    pair.classList.toggle("renaming", on);
    pair.querySelector(".ren").textContent = on ? "Done" : "Rename";
    if (on) { const i = pair.querySelector("input"); i.focus(); i.select(); }
  }
  document.querySelectorAll("#uploadDlg .pair .ren").forEach((b) => b.addEventListener("click", () => {
    const pair = b.closest(".pair"), on = !pair.classList.contains("renaming");
    if (!on) saveUploadNames(); else setRenaming(pair, true);
  }));
  // Save the Title and Category names and the Description typed in the Upload panel.
  function saveUploadNames() {
    const p = payload($("#upPayload").value), c = category(p, $("#upCategory").value);
    const pid = p.id, cid = c && c.id;
    renameItems(p, c, $("#upPayloadName").value, $("#upCategoryName").value);
    setPayloadDesc(p, $("#upDesc").value);
    fillSelects(pid, cid);
    render();
  }
  // Save keeps the names and description and closes the panel; Cancel closes it and keeps nothing that was not saved.
  $("#upSaveNames").addEventListener("click", () => { saveUploadNames(); $("#uploadDlg").close(); });

  // Read duration and grab a thumbnail frame. Never blocks the upload if it fails.
  // Thumbnails are stored with each video's record on this iPad as 640x360 JPEG data (sharp on the iPad's screen).
  const TW = 640, TH = 360;
  // Draw a picture or video frame into a 16:9 thumbnail. fit "contain" keeps the whole frame (black bars if needed);
  // "cover" fills the box and trims the edges, which suits photos.
  function toThumb(src, sw, sh, fit) {
    const c = document.createElement("canvas"); c.width = TW; c.height = TH;
    const ctx = c.getContext("2d"); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, TW, TH);
    const r = (fit === "cover" ? Math.max : Math.min)(TW / sw, TH / sh) || 1;
    const w = sw * r, h = sh * r;
    ctx.drawImage(src, (TW - w) / 2, (TH - h) / 2, w, h);
    return c.toDataURL("image/jpeg", 0.8);
  }
  // A picture from the Photo Library (or Files) made into a thumbnail.
  function imageThumb(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { try { resolve(toThumb(img, img.naturalWidth, img.naturalHeight, "cover")); } catch (e) { reject(e); } finally { URL.revokeObjectURL(url); } };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That picture could not be opened.")); };
      img.src = url;
    });
  }

  // Read duration and grab the video's first frame as its thumbnail. Never blocks the upload if it fails.
  // A frame can only be drawn once the browser has really decoded it. iPhone and iPad Safari don't load a video's
  // data for a video that isn't in the page or hasn't been asked to play, and "seeked" can arrive before the frame is
  // painted, which used to give an all-black thumbnail. So the probe video sits (invisible) in the page, is started
  // and paused once to make Safari load it, and each frame is checked after it is painted. If the first frame is
  // black (a fade-in), the first frame that isn't black is used, a little later in the video.
  const THUMB_TIMES = [0, 0.1, 0.25, 0.5, 1, 1.5, 2, 3, 4, 5, 7, 10];
  const waitFor = (target, ev, ms) => new Promise((res) => {
    const h = () => { clearTimeout(t); target.removeEventListener(ev, h); res(true); };
    const t = setTimeout(() => { target.removeEventListener(ev, h); res(false); }, ms);
    target.addEventListener(ev, h);
  });
  // Resolves once the current frame has been painted (or after a short wait where the browser can't tell us).
  const framePainted = (v) => new Promise((res) => {
    const t = setTimeout(res, 350);
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => { clearTimeout(t); res(); });
    else requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); res(); }));
  });
  // True when a picture (video frame or image) is black or nearly black all over.
  function isDark(src) {
    const c = document.createElement("canvas"); c.width = 32; c.height = 18;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, 32, 18);
    const px = ctx.getImageData(0, 0, 32, 18).data;
    let bright = 0, sum = 0;
    for (let i = 0; i < px.length; i += 4) {
      const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      sum += y; if (y > 40) bright++;
    }
    // Black: almost no pixel above dark gray, and a very low average.
    return sum / (px.length / 4) < 14 && bright < 6;
  }
  // A video's length. Some files (recorded on a phone, or with their index at the end) report no length, or an
  // endless one, until the browser has looked at the end of the file; seeking far past the end makes it do so.
  async function readDuration(v) {
    const ok = () => Number.isFinite(v.duration) && v.duration > 0;
    if (ok()) return v.duration;
    try {
      const changed = waitFor(v, "durationchange", 4000);
      v.currentTime = 1e101;
      await changed;
      if (!ok()) await waitFor(v, "durationchange", 2000);
      const d = ok() ? v.duration : 0;
      v.currentTime = 0; await waitFor(v, "seeked", 2000);
      return d;
    } catch { return 0; }
  }
  async function probe(file) {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = "auto";
    v.setAttribute("muted", ""); v.setAttribute("playsinline", ""); v.setAttribute("aria-hidden", "true");
    v.style.cssText = "position:fixed;left:0;top:0;width:16px;height:9px;opacity:0.01;pointer-events:none;z-index:-1";
    document.body.append(v);
    let duration = 0, thumb = null;
    const deadline = Date.now() + 15000;
    try {
      const failed = new Promise((res) => v.addEventListener("error", () => res(false), { once: true }));
      v.src = url;
      if (v.readyState < 1 && !(await Promise.race([waitFor(v, "loadedmetadata", 8000), failed]))) return { duration, thumb };
      duration = await readDuration(v);
      // Make Safari fetch and decode frames: a muted, inline play is always allowed. Paused again right away.
      if (v.readyState < 2) {
        const p = v.play(); if (p && p.catch) await Promise.race([p.catch(() => {}), waitFor(v, "loadeddata", 3000)]);
        v.pause();
        if (v.readyState < 2) await waitFor(v, "loadeddata", 4000);
      }
      if (!v.videoWidth) return { duration, thumb };
      let first = null;
      const times = THUMB_TIMES.filter((t) => !duration || t < duration);
      for (const t of times.length ? times : [0]) {
        if (Date.now() > deadline) break;
        if (Math.abs(v.currentTime - t) > 0.001) { v.currentTime = t; await waitFor(v, "seeked", 4000); }
        if (v.readyState < 2) await waitFor(v, "loadeddata", 2000);
        await framePainted(v);
        let dark;
        try { dark = isDark(v); } catch { dark = false; }
        const shot = toThumb(v, v.videoWidth, v.videoHeight, "contain");
        if (!first) first = shot;
        if (!dark) { thumb = shot; break; }
      }
      // A video that is black all the way through keeps its true first frame.
      if (!thumb) thumb = first;
    } catch { /* keep whatever was read */ }
    finally {
      v.pause(); v.removeAttribute("src"); try { v.load(); } catch {}
      v.remove(); URL.revokeObjectURL(url);
    }
    return { duration, thumb };
  }

  $("#pickBtn").addEventListener("click", () => $("#upFile").click());
  $("#upFile").addEventListener("change", async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    if (!files.length) return;
    saveUploadNames();
    const status = $("#status"), pid = $("#upPayload").value, cid = $("#upCategory").value;
    localStorage.setItem("kioskLastUpload", JSON.stringify({ pid, cid }));
    const customTitle = $("#upTitle").value.trim();
    let ok = 0;
    // New clips go to the end of their category's order.
    let nextOrder = videos.filter((v) => v.payloadId === pid && v.categoryId === cid).reduce((m, v) => Math.max(m, Number.isFinite(v.order) ? v.order : 0), 0)
                    || videos.filter((v) => v.payloadId === pid && v.categoryId === cid).length;
    for (const [i, f] of files.entries()) {
      status.textContent = `Saving ${i + 1} of ${files.length}: ${f.name}…`;
      try {
        const { duration, thumb } = await probe(f);
        const meta = {
          id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
          payloadId: pid, categoryId: cid,
          title: (files.length === 1 && customTitle) || f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
          type: f.type || "video/mp4", size: f.size, fileName: f.name, duration, thumb, firstFrame: !!thumb, added: Date.now(), order: ++nextOrder
        };
        await putVideo(meta, f);
        ok++;
      } catch (err) {
        status.textContent = `Could not save ${f.name}: ${err && err.message ? err.message : err}. The iPad may be out of space.`;
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
    videos = await allMeta();
    status.textContent = `Saved ${ok} of ${files.length} video${files.length > 1 ? "s" : ""}. They play offline from now on.`;
    $("#upTitle").value = "";
    render();
  });
  // The on-screen keyboard stays down until a text box is tapped. Opening a dialog focuses its first control
  // (in Settings that is a category name box), and closing one puts focus back where it was (a Settings box
  // under a video screen opened from Hidden videos); either would bring the keyboard up untouched. So a text box
  // given focus that way gives it up again.
  const typingField = (n) => n && (n.tagName === "TEXTAREA" || (n.tagName === "INPUT" && !/^(checkbox|radio|button|submit|file|range|color)$/.test(n.type)));
  const dropTypingFocus = () => { if (typingField(document.activeElement)) document.activeElement.blur(); };
  function showDlg(dlg) { dlg.showModal(); dropTypingFocus(); }
  // "Are you sure?" with Yes and No. Resolves true for Yes; No, Escape or a tap outside the buttons is No.
  // With labels { no, other, yes }, the buttons say those instead, and the middle one (other) resolves "other".
  function ask(title, text, labels) {
    const dlg = $("#askDlg"), { no = "No", other = "", yes = "Yes" } = labels || {};
    $("#askNo").textContent = no; $("#askOther").textContent = other; $("#askOther").hidden = !other; $("#askYes").textContent = yes;
    $("#askTitle").textContent = title; $("#askText").textContent = text; $("#askText").hidden = !text;
    return new Promise((resolve) => {
      const finish = (yes) => { dlg.removeEventListener("close", onClose); if (dlg.open) dlg.close(); resolve(yes); };
      const onClose = () => finish(false);
      dlg.addEventListener("close", onClose);
      $("#askYes").onclick = () => finish(true);
      $("#askNo").onclick = () => finish(false);
      $("#askOther").onclick = () => finish("other");
      showDlg(dlg);
    });
  }
  document.querySelectorAll("dialog").forEach((dlg) => dlg.addEventListener("close", dropTypingFocus));
  function openUpload(pid, cid) { fillSelects(pid, cid); $("#status").textContent = ""; showDlg($("#uploadDlg")); }

  document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

  /* ---------- Video entry ---------- */
  // One video at a time, with the standard fields every video has: Title, Category, Description, Order, Visibility,
  // Thumbnail and (for a stored video) Delete. Empty slots open a new entry with the same fields plus the file to add.
  // Nothing is stored until Save. Back and Cancel throw the edit away. The record written is the same shape Settings
  // writes, so nothing about how videos are stored on the iPad changes.
  let entry = null;
  // Category in the entry is one of Home's sections (SAR, Medical, Agriculture, Kinetic, Airframe), and Order is which
  // object in that section the video sits in: 1 is the first object of the section, 2 the next, and so on.
  // A section with one "inline" payload (Airframe) keeps its videos in order inside that payload;
  // every other section has one object per payload, each holding one video.
  const secPayloads = (secId) => CFG.payloads.filter((p) => (p.section || "more") === secId);
  // A section is its fixed objects (one video each) followed by its inline place, which holds any number of videos.
  const fixedOf = (secId) => secPayloads(secId).filter((p) => !p.inline);
  const inlineOf = (secId) => secPayloads(secId).find((p) => p.inline) || null;
  const secCount = (secId) => { const ip = inlineOf(secId), f = fixedOf(secId).length, n = ip ? vidsFor(ip.id).length : 0; return f ? f + n : Math.max(MIN_SLOTS, n); };
  function placeOf(v, pid, slot) {
    const p = payload(v ? v.payloadId : pid), sec = (p && p.section) || "more";
    if (p && p.inline) {
      const f = fixedOf(sec).length;
      const sibs = videos.filter((x) => x.payloadId === p.id).sort(byPlace);
      return { section: sec, order: f + (v ? (sibs.indexOf(v) + 1 || sibs.length + 1) : (slot || sibs.length + 1)) };
    }
    return { section: sec, order: fixedOf(sec).indexOf(p) + 1 || 1 };
  }
  function openEntry(v, pid, cid, slot) {
    if (document.body.classList.contains("locked")) return;
    // From the "+ Add Video" tile: the category on screen, at its first empty tile (or after its last video).
    const anyCat = !v && !pid;
    let { section, order } = anyCat ? { section: currentSection(), order: 0 } : placeOf(v, pid, slot);
    if (anyCat) order = nextFree(section);
    entry = v
      ? { v, file: null, title: v.title, description: v.description || "", section, order, show: !v.hidden, del: false,
          titleColor: v.titleColor === "black" ? "black" : "white",
          thumb: v.thumb || null, customThumb: !!v.customThumb, firstFrame: !!v.firstFrame && !v.customThumb,
          picName: v.picName || "", picCamera: !!v.picCamera }
      : { v: null, file: null, title: "", description: "", section, order, show: true, del: false, titleColor: "white",
          thumb: null, customThumb: false, firstFrame: false, picName: "", picCamera: false, duration: 0, slot: anyCat ? null : homeNumber(pid, slot), anyCat };
    // Where a stored video is now, so Category and Order can tell a move to another category from a change in place.
    if (v) { entry.fromSection = section; entry.fromOrder = order; }
    renderEntry();
    showDlg($("#entryDlg"));
  }
  // The object's number on Home (1-15), for the heading of a new entry.
  function homeNumber(pid, slot) {
    let n = 0;
    for (const s of shownSections()) for (const p of s.payloads) {
      if (p.inline) { const k = inlineTiles(p); if (p.id === pid) return n + (slot || 1); n += k; }
      else { n++; if (p.id === pid) return n; }
    }
    return slot || 1;
  }
  function renderEntry() {
    const d = entry, body = $("#entryBody");
    $("#entryHead").textContent = d.v ? d.v.title : d.slot ? `Video ${d.slot}: new video` : "New video";
    const field = (label, input) => el("label", { class: "e-field" }, el("span", {}, label), input);
    const title = el("input", { type: "text", maxlength: "120", placeholder: "Video title" });
    title.value = d.title; title.addEventListener("input", () => { d.title = title.value; });
    // Title color: the title over the playing video is white, or black for videos with a light background.
    const colorBtns = ["white", "black"].map((c) => el("button", { type: "button", class: "e-seg", onclick: () => { d.titleColor = c; showColor(); } },
      el("span", { class: `e-dot ${c}`, "aria-hidden": "true" }), c === "white" ? "White" : "Black"));
    const showColor = () => colorBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(d.titleColor === ["white", "black"][i])));
    const colorField = el("div", { class: "e-color" }, el("span", { class: "e-lbl" }, "Title color in video"),
      el("div", { class: "e-segs", role: "group", "aria-label": "Title color in video" }, ...colorBtns));
    showColor();
    const place = el("select", {});
    // The last choice, * HIDDEN * (always at the bottom of the list), is not a place on Home: a video put there is kept on this device but shows nowhere,
    // not on Home and not in the bottom bar. Settings lists it under Hidden videos; picking a category brings it back.
    place.replaceChildren(...homeSections().map((sec) => el("option", { value: sec.id }, sec.hidden ? `${sec.name} (hidden)` : sec.name)),
      el("option", { value: HIDDEN_CAT }, "* HIDDEN *"));
    place.value = d.show ? d.section : HIDDEN_CAT;
    place.addEventListener("change", () => {
      d.show = place.value !== HIDDEN_CAT; showHidden();
      if (!d.show) return;
      d.section = place.value; order.max = secCount(d.section) + 1;
      // A new video goes to the chosen category's first empty tile, or after its last video. So does a stored video
      // moved to another category (or brought back from Hidden): it never lands on a tile that already has a video,
      // so nothing there is moved out.
      // Picking its own category again puts its old Order back.
      if (!d.v || d.v.hidden || d.section !== d.fromSection) d.order = nextFree(d.section);
      else d.order = d.fromOrder;
      order.value = d.order;
    });
    const desc = el("input", { type: "text", maxlength: "160", placeholder: "Short description (optional)" });
    desc.value = d.description; desc.addEventListener("input", () => { d.description = desc.value; });
    const order = el("input", { type: "number", min: "1", max: String(secCount(d.section) + 1), step: "1", inputmode: "numeric" });
    order.value = d.order; order.addEventListener("input", () => { d.order = parseInt(order.value, 10); });
    // In Hidden, Order doesn't apply, so it is left out, and a note says where to find the video again.
    const visHint = el("div", { class: "e-vishint" }, "Hidden: kept on this device but not shown on Home or in the bottom bar. To bring it back, open Settings (the gear) > Hidden videos > Open, and pick a category.");
    const orderField = field("Order", order);
    const showHidden = () => { visHint.hidden = d.show; orderField.hidden = !d.show; };
    // Video file: a new entry (or a picture-only object) picks one; a stored video shows its size and length.
    const needsFile = !d.v || !hasVideo(d.v);
    const fileInp = el("input", { type: "file", accept: "video/mp4,video/quicktime,video/*", hidden: "" });
    // The label says what is attached: "Image file" for an object with only a picture, "Video file" otherwise. Under it,
    // the file's name. A browser never tells a web app which folder or album a picked file came from, so no location is
    // shown; the one source this app does know is its own Take photo, whose file has only a made-up name.
    const fileLbl = el("span", { class: "e-lbl" });
    const fileName = el("span", { class: "e-info e-fname" });
    const fileInfo = el("span", { class: "e-info" });
    const icon = (path) => { const i = el("span", { "aria-hidden": "true" }); i.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`; return i.firstChild; };
    const fileBtn = el("button", { type: "button", class: "e-big primary" },
      icon(`<rect x="2.5" y="5" width="14" height="14" rx="2.5"/><path d="M16.5 10l5-3v10l-5-3M9.5 9v6M6.5 12h6"/>`), "Add video");
    const showFile = () => {
      const facts = (size, dur) => [fmtSize(size), fmtDur(dur)].filter(Boolean).join(" · ");
      const image = needsFile && !d.file && !!d.thumb;
      fileLbl.textContent = image ? "Image file" : "Video file";
      // Objects saved before names were kept have none to show.
      fileName.textContent = d.file ? d.file.name
        : image ? (d.picCamera ? "Photo taken with the camera" : d.picName || "File name not recorded")
        : !needsFile ? d.v.fileName || "File name not recorded" : "";
      fileName.hidden = !fileName.textContent;
      // A stored video being swapped for another one (Change video) shows the new file until Save.
      if (d.file) fileInfo.textContent = facts(d.file.size, d.duration) + (needsFile ? "" : ". New video: tap Save to use it.");
      else if (!needsFile) fileInfo.textContent = facts(d.v.size, d.v.duration);
      else fileInfo.textContent = d.v ? "No video yet: only a picture is saved." : "No video chosen yet. You can save with only a picture.";
    };
    fileBtn.addEventListener("click", () => fileInp.click());
    fileInp.addEventListener("change", async () => {
      const f = fileInp.files[0]; fileInp.value = ""; if (!f) return;
      d.file = f; d.duration = 0; showFile(); fileInfo.textContent = "Reading video…";
      const { duration, thumb } = await probe(f);
      d.duration = duration;
      if (!d.customThumb) { d.thumb = thumb; d.firstFrame = !!thumb; }
      if (!d.title.trim()) { d.title = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "); title.value = d.title; }
      fileBtn.lastChild.textContent = "Choose a different video";
      showPic(); syncChange();
    });
    // Thumbnail: the video's first frame is used automatically. Change thumbnail picks a picture instead;
    // Use first frame goes back to the video's own.
    const pic = el("span", { class: "s-thumb e-thumb" });
    const picFile = el("input", { type: "file", accept: "image/*", hidden: "" });
    // Take photo opens the camera straight away; the plain picker above offers the Photo Library and Files.
    const camFile = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: "" });
    const changePic = el("button", { type: "button", class: "e-big" },
      icon(`<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>`), "Change thumbnail");
    // Change thumbnail opens a short menu: Use first frame, Photo Library or Files, Take photo.
    const menuItem = (label, path, onclick) => { const b = el("button", { type: "button", class: "e-menu-item" }, icon(path), label); b.addEventListener("click", () => { closeMenu(); onclick(); }); return b; };
    const resetPic = menuItem("Use first frame", `<rect x="2.5" y="5" width="14" height="14" rx="2.5"/><path d="M16.5 10l5-3v10l-5-3"/>`, () => useFirstFrame());
    const libPic = menuItem("Photo Library or Files", `<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>`, () => picFile.click());
    const camPic = menuItem("Take photo", `<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>`, () => camFile.click());
    // A computer has no camera to take a thumbnail with here, so Take photo is only offered on touch screens.
    camPic.hidden = !(window.matchMedia && matchMedia("(pointer: coarse)").matches);
    const menu = el("div", { class: "e-menu", role: "menu", hidden: "" }, resetPic, libPic, camPic);
    const closeMenu = () => { menu.hidden = true; changePic.setAttribute("aria-expanded", "false"); };
    const cap = el("span", { class: "e-cap" });
    const note = el("div", { class: "e-note" });
    const showPic = () => {
      const vid = !needsFile || !!d.file;
      pic.replaceChildren(d.thumb ? el("img", { src: d.thumb, alt: "" }) : !vid ? "" : "▶");
      pic.classList.toggle("bars", !d.thumb && !vid);
      // Use first frame needs a video; it is ticked when the first frame is what's in use.
      resetPic.disabled = !vid;
      resetPic.classList.toggle("on", !!d.firstFrame && !!d.thumb);
      cap.textContent = d.customThumb ? "Thumbnail: your picture"
        : d.thumb ? "Thumbnail: first frame of the video (automatic)"
        : "The video's first frame becomes the thumbnail automatically, or choose a picture now and add the video later.";
      showFile();
    };
    changePic.setAttribute("aria-haspopup", "menu"); changePic.setAttribute("aria-expanded", "false");
    changePic.addEventListener("click", () => { menu.hidden = !menu.hidden; changePic.setAttribute("aria-expanded", String(!menu.hidden)); });
    for (const inp of [picFile, camFile]) inp.addEventListener("change", async () => {
      const f = inp.files[0]; inp.value = ""; if (!f) return;
      note.textContent = "";
      try { d.thumb = await imageThumb(f); d.customThumb = true; d.firstFrame = false; d.picName = f.name; d.picCamera = inp === camFile; showPic(); }
      catch (e) { note.textContent = e.message || "That picture could not be used."; }
    });
    const useFirstFrame = async () => {
      note.textContent = "";
      const src = d.file || (d.v && hasVideo(d.v) ? await getBlob(d.v.id) : null);
      const t = src ? (await probe(src)).thumb : null;
      if (!t) { note.textContent = "Could not read the video's first frame."; return; }
      d.thumb = t; d.customThumb = false; d.firstFrame = true; showPic();
    };
    showPic();
    // A stored video has Change video (pick another file to put in its place, kept on Save) and Delete.
    // Delete asks one question, "Are you sure you want to delete this video?"; Yes removes it from this device's storage
    // right away and closes the entry. Other devices, backup files and the original file in Photos or Files are not touched.
    const change = el("button", { type: "button", class: "e-change" }, "Change video");
    const syncChange = () => { change.textContent = d.file ? "Choose a different video" : "Change video"; };
    change.addEventListener("click", () => fileInp.click());
    const del = el("button", { type: "button", class: "s-del" }, "Delete");
    del.addEventListener("click", async () => {
      if (!(await ask("Are you sure you want to delete this video?", ""))) return;
      del.disabled = true;
      try { await deleteVideo(d.v.id); videos = await allMeta(); closeEntry(); }
      catch (err) { note.textContent = `Could not delete: ${err && err.message ? err.message : err}`; del.disabled = false; }
    });
    body.replaceChildren(
      el("div", { class: "e-top" },
        el("div", { class: "e-pic" }, pic, cap, picFile, camFile),
        el("div", { class: "e-file" }, fileLbl, fileName, fileInfo, needsFile ? fileBtn : null, fileInp,
          el("div", { class: "e-menu-wrap" }, changePic, menu))),
      field("Title", title), colorField, field("Category", place), field("Description", desc),
      el("div", { class: "e-row" }, orderField, d.v ? el("div", { class: "e-acts" }, hasVideo(d.v) ? change : null, del) : null),
      visHint, note);
    showHidden(); syncChange();
  }
  // Which payload and category a saved entry goes to, from the Category (section) and Order chosen.
  function entryTarget(d) {
    const ip = inlineOf(d.section), ps = fixedOf(d.section);
    // Hidden: the video keeps the place it had (a new one is filed under the category it was opened from), but holds
    // no tile there, so its tile is free for another video.
    if (!d.show) {
      if (d.v) return { payloadId: d.v.payloadId, categoryId: d.v.categoryId, pos: d.v.order };
      const p = ip || ps[0];
      return p ? { payloadId: p.id, categoryId: p.categories[0].id, pos: Infinity } : { error: "That category has no video objects." };
    }
    if (ip && (Number.isFinite(d.order) ? d.order : 1) > ps.length)
      return { payloadId: ip.id, categoryId: d.v && d.v.payloadId === ip.id ? d.v.categoryId : ip.categories[0].id, pos: d.order - ps.length };
    if (!ps.length) return { error: "That category has no video objects." };
    const n = Math.min(Math.max(Number.isFinite(d.order) ? d.order : 1, 1), ps.length), tp = ps[n - 1];
    // A video coming back from Hidden has no tile of its own yet, so it can't swap with the video on the one it picks.
    const back = d.v && d.v.hidden;
    const sameObj = d.v && !back && d.v.payloadId === tp.id;
    // A video from another category can't swap either: the video on that tile would be sent off to the other
    // category. Only two videos of the same category trade tiles.
    const moving = d.v && !back && d.fromSection !== d.section;
    // Hidden videos hold no tile: only a shown video makes an object taken.
    const other = videos.filter((x) => x.payloadId === tp.id && !x.hidden).sort(byPlace).find((x) => !d.v || x.id !== d.v.id);
    const name = homeSections().find((x) => x.id === d.section).name;
    if (other && !sameObj && (!d.v || back || moving)) return { error:
      `Object ${n} in ${name} already has a video ("${other.title}"). Pick another Order, or delete that video first.` };
    return { payloadId: tp.id, categoryId: sameObj ? d.v.categoryId : tp.categories[0].id, pos: 1, swap: other && !sameObj && !back ? other : null };
  }
  // Put one record at a place and position; the other videos there are renumbered 1, 2, 3...
  // swapIn: the video that takes rec's old tile in the place it is leaving, at rec's old position there.
  function placeRecord(rec, place, pos, leaving, swapIn) {
    const sibs = videos.filter((x) => x.id !== rec.id && placeKey(x) === place).sort(byPlace);
    pos = Number.isFinite(pos) ? Math.min(Math.max(pos, 1), sibs.length + 1) : sibs.length + 1;
    sibs.splice(pos - 1, 0, rec);
    const out = sibs.map((x, i) => (x.order === i + 1 && x !== rec ? null : { ...x, order: i + 1 })).filter(Boolean);
    // The videos left behind in the old category close the gap.
    if (leaving && leaving !== place) {
      const left = videos.filter((x) => x.id !== rec.id && placeKey(x) === leaving).sort(byPlace);
      if (swapIn) left.splice(Math.min(Math.max((swapIn.order || 1) - 1, 0), left.length), 0, swapIn);
      left.forEach((x, i) => { if (x === swapIn || x.order !== i + 1) out.push({ ...x, order: i + 1 }); });
    }
    return out;
  }
  async function saveEntry() {
    const d = entry, btns = [$("#entrySave")], note = $("#entryBody .e-note");
    // A new object needs a video, or at least a picture (its video can be added later).
    if (!d.v && !d.file && !d.thumb) { note.textContent = "Choose a video file or a thumbnail picture first."; return; }
    btns.forEach((b) => { b.disabled = true; });
    try {
      {
        const target = entryTarget(d);
        if (target.error) { note.textContent = target.error; return; }
        const { payloadId, categoryId, pos, swap } = target;
        const place = `${payloadId}|${categoryId}`;
        const base = { ...(d.v || { id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())), added: Date.now() }) };
        // A video file chosen now: a new object, or a picture-only object getting its video.
        // Or Change video: a stored video's file swapped for the one chosen now, under the same id, title and place.
        const adding = !!d.file;
        if (adding) { Object.assign(base, { type: d.file.type || "video/mp4", size: d.file.size, fileName: d.file.name, duration: d.duration }); delete base.noVideo; }
        else if (!d.v) Object.assign(base, { size: 0, duration: 0, noVideo: true });
        const fallback = d.v ? d.v.title : d.file ? d.file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ") : "Untitled";
        const rec = { ...base, payloadId, categoryId, title: d.title.trim() || fallback, titleColor: d.titleColor, hidden: !d.show,
                      thumb: d.thumb, customThumb: d.customThumb, firstFrame: d.firstFrame };
        // The name of the picture in use, when the user chose one (not for the video's own first frame).
        delete rec.picName; delete rec.picCamera;
        if (d.customThumb && d.picCamera) rec.picCamera = true; else if (d.customThumb && d.picName) rec.picName = d.picName;
        const text = d.description.trim();
        if (text) rec.description = text; else delete rec.description;
        // Moving a video onto an object that already has one (in the same category): that video takes this one's old object.
        const swapIn = swap ? { ...swap, payloadId: d.v.payloadId, categoryId: d.v.categoryId, order: d.v.order } : null;
        const recs = placeRecord(rec, place, pos, d.v && placeKey(d.v), swapIn);
        if (swapIn && !recs.some((x) => x.id === swapIn.id)) recs.push(swapIn);
        const mine = recs.find((x) => x.id === rec.id);
        if (adding) { note.textContent = "Saving video…"; await putVideo(mine, d.file); }
        const dbh = await db(); const tx = dbh.transaction("meta", "readwrite");
        for (const r of recs) if (!adding || r.id !== rec.id) tx.objectStore("meta").put(r);
        await done(tx);
        if (adding && !d.v) localStorage.setItem("kioskLastUpload", JSON.stringify({ pid: payloadId, cid: categoryId }));
      }
      videos = await allMeta();
      closeEntry();
    } catch (err) {
      note.textContent = `Could not save: ${err && err.message ? err.message : err}. The iPad may be out of space.`;
    } finally { btns.forEach((b) => { b.disabled = false; }); }
  }
  // Back and Cancel both leave without saving. Coming from the player, the player closes too, so the list shows the change.
  function closeEntry() {
    entry = null;
    if ($("#entryDlg").open) $("#entryDlg").close();
    // Keep Home's sideways row where it was, so a Airframe slot stays in view after Save.
    const row = $("#view .home-row"), x = row ? row.scrollLeft : 0;
    if ($("#player").classList.contains("open")) closePlayer(); else render();
    // Opened from Settings > Hidden videos: Settings stays open underneath, with its list brought up to date.
    if (draft && $("#settingsDlg").open) renderSettings();
    const again = $("#view .home-row"); if (again && x) again.scrollLeft = x;
  }
  $("#entrySave").addEventListener("click", saveEntry);
  $("#entryCancel").addEventListener("click", closeEntry);
  $("#entryBack").addEventListener("click", closeEntry);
  // Only the dialog's own cancel (the Escape key) closes the entry. A file picker closed without choosing anything
  // also sends "cancel", from its hidden file box inside this dialog; that one leaves the entry open where it was.
  $("#entryDlg").addEventListener("cancel", (e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); closeEntry(); });

  /* ---------- Settings ---------- */
  // Edits a copy of every video's details; Save writes them to this iPad, Cancel throws the copy away.
  // Video records keep all their old fields and gain four optional ones: description, order, hidden and titleColor ("black"; anything else is white).
  // Delete is part of the same edit: a video marked for deletion is removed from this iPad only when Save is tapped.
  let draft = null, draftStart = "", importing = false;
  // What Save would store, to tell whether anything was changed. An added category left without a name isn't stored.
  const draftState = () => JSON.stringify(draft.cats.filter((d) => !(d.fresh && !d.name.trim())));
  const unsaved = () => !!draft && draftState() !== draftStart;
  // One Close button until something is changed; then Cancel and Save.
  function settingsButtons() {
    const u = unsaved();
    $("#settingsCancel").textContent = u ? "Cancel" : "Close";
    $("#settingsSave").hidden = !u;
  }
  const placeKey = (v) => `${v.payloadId}|${v.categoryId}`;
  function openSettings() {
    // Settings holds the categories: add, rename, Restricted, Under Development, Hide and Delete.
    // Each video's own details are set on its video screen.
    const r = restrictedSecs(), u = devSecs();
    draft = {
      videos: [],
      desc: Object.fromEntries(CFG.payloads.map((p) => [p.id, payloadDesc(p)])),
      cats: (CFG.sections || []).filter((sec) => !sec.deleted).map((sec) => ({ id: sec.id, name: sec.name, base: sec.custom ? null : sec.baseName, custom: !!sec.custom,
        restricted: !!r[sec.id], dev: !!u[sec.id], hidden: !!sec.hidden, del: false, count: videos.filter((v) => { const p = payload(v.payloadId); return p && p.section === sec.id; }).length }))
    };
    draftStart = draftState();
    $("#settingsDevice").textContent = DEVICE;
    $("#appVersion").textContent = `ver ${APP_VERSION}`;
    exportBuild = null;
    renderSettings(); showStorage();
    $("#settingsBody").scrollTop = 0;
    showDlg($("#settingsDlg"));
  }

  function renderSettings() {
    const body = $("#settingsBody"); body.replaceChildren();
    body.append(el("h4", {}, "Video Categories"),
      el("ul", { class: "s-hint s-bullets" },
        ...["Indicate the Category Titles to display on the Home Screen.",
            "Category Titles display on a selectable list when adding or modifying a video.",
            "Videos marked Restricted are inaccessible from the Home Screen until unchecked.",
            "Under Development videos will play.",
            "Hiding a Category and its Videos does not delete Videos.",
            "Deleting a Category changes all its Videos to Hidden.",
            "Hidden Videos can be reclassified to different Categories.",
            "Best to keep Videos under 30 seconds."].map((t) => el("li", {}, t))));
    // A title over each column of checkboxes: Restricted (red), Under Development (green), Hide (blue), Delete (red outline).
    const list = el("div", { class: "cat-list" },
      el("div", { class: "cat-row cat-head", "aria-hidden": "true" }, el("span", {}),
        el("span", { class: "h-restr" }, "Restricted"), el("span", { class: "h-dev" }, "Under Develop\u00adment"),
        el("span", { class: "h-hide" }, "Hide"), el("span", { class: "h-del" }, "Delete")));
    const box = (cls, label, on, set) => {
      const b = el("input", { type: "checkbox", class: `cat-flag ${cls}`, "aria-label": label }); b.checked = on;
      b.addEventListener("change", () => set(b));
      return b;
    };
    for (const d of draft.cats) {
      const name = el("input", { type: "text", maxlength: "40", placeholder: d.base || "Category name", "aria-label": "Category name" });
      name.value = d.name; name.addEventListener("input", () => { d.name = name.value; });
      const what = d.name || d.base || "category";
      const cb = box("flag-restr", `Restricted: ${what}`, d.restricted, (b) => { d.restricted = b.checked; });
      const dv = box("flag-dev", `Under Development: ${what}`, d.dev, (b) => { d.dev = b.checked; });
      // Hide leaves the category off the main screen and the bottom bar. Its videos are kept, and are not set to Hidden.
      const hd = box("flag-hide", `Hide: ${what}`, d.hidden, (b) => { d.hidden = b.checked; row.classList.toggle("hid", d.hidden); });
      // Delete asks first. Yes marks the row; the category goes, and its videos are set to Hidden, only when Save is tapped.
      const dl = box("flag-del", `Delete: ${what}`, d.del, async (b) => {
        if (!b.checked) { d.del = false; row.classList.remove("del"); return; }
        const n = d.count;
        const yes = await ask(`Delete the category "${what}"?`,
          `Are you sure? When you tap Save, it is removed from this ${DEVICE}` +
          (n ? `, and its ${n === 1 ? "video is" : `${n} videos are`} set to Hidden (kept, and listed under Hidden videos).` : "."));
        b.checked = d.del = yes; row.classList.toggle("del", yes); settingsButtons();
      });
      const row = el("div", { class: "cat-row" + (d.hidden ? " hid" : "") + (d.del ? " del" : "") }, name, cb, dv, hd, dl);
      list.append(row);
    }
    const add = el("button", { type: "button", class: "cat-add" }, "+ Add category");
    add.addEventListener("click", () => {
      draft.cats.push({ id: `c${Date.now().toString(36)}`, name: "", base: null, custom: true, restricted: false, dev: false, hidden: false, del: false, count: 0, fresh: true });
      // The new row's name box is left for a tap, so the keyboard doesn't pop up on its own.
      renderSettings();
    });
    body.append(list, add);
    // Hidden videos: put in the Hidden category on their video screen, so they show nowhere else. Open brings up that screen.
    const hiddenVids = videos.filter((v) => v.hidden).sort(byPlace);
    const secName = (v) => { const p = payload(v.payloadId), s = (CFG.sections || []).find((x) => x.id === ((p && p.section) || "more"));
      return s ? (s.deleted ? `${s.name} (deleted)` : s.name) : ""; };
    body.append(el("h4", {}, "Hidden videos"),
      el("p", { class: "s-hint" }, hiddenVids.length
        ? "These videos are in the Hidden category: kept on this device but not shown on Home. Tap Open, pick a category and tap Save to bring one back."
        : "No hidden videos."),
      el("div", { class: "hid-list" }, ...hiddenVids.map((v) => el("div", { class: "hid-row" },
        el("span", { class: "hid-title" }, v.title), el("span", { class: "hid-cat" }, secName(v)),
        el("button", { type: "button", class: "hid-open", onclick: () => openEntry(v) }, "Open")))));
    body.append(...backupSection());
    settingsButtons();
  }

  async function saveSettings() {
    const btn = $("#settingsSave"); btn.disabled = true;
    try {
      // Renumber each category 1, 2, 3... by the numbers typed in. On a tie, a video whose number was just changed goes first.
      const groups = {};
      for (const d of draft.videos) if (!d.del) (groups[d.place] ||= []).push(d);
      const removed = draft.videos.filter((d) => d.del);
      if (removed.length && !(await ask(removed.length === 1 ? "Are you sure you want to delete this video?" : `Are you sure you want to delete these ${removed.length} videos?`, ""))) return;
      const out = [];
      for (const list of Object.values(groups)) {
        list.map((d, i) => ({ d, i, n: Number.isFinite(d.order) ? d.order : Infinity, moved: d.order !== d.startOrder || placeKey(d.v) !== d.place }))
          .sort((a, b) => ((a.n - b.n) || 0) || (b.moved - a.moved) || (a.i - b.i))
          .forEach(({ d }, i) => {
            const [payloadId, categoryId] = d.place.split("|");
            const rec = { ...d.v, payloadId, categoryId, title: d.title.trim() || d.v.title, order: i + 1, hidden: !d.show,
                          thumb: d.thumb, customThumb: d.customThumb, firstFrame: d.firstFrame };
            const text = d.description.trim();
            if (text) rec.description = text; else delete rec.description;
            out.push(rec);
          });
      }
      // Deleted categories: every video in one is set to Hidden, so it is kept and listed under Hidden videos.
      const gone = new Set(draft.cats.filter((d) => d.del).map((d) => d.id));
      for (const v of videos) if (gone.has(secOfVideo(v)) && !v.hidden && !out.some((r) => r.id === v.id)) out.push({ ...v, hidden: true });
      for (const rec of out) if (gone.has(secOfVideo(rec))) rec.hidden = true;
      const dbh = await db(); const tx = dbh.transaction("meta", "readwrite");
      for (const rec of out) tx.objectStore("meta").put(rec);
      await done(tx);
      for (const d of removed) await deleteVideo(d.v.id);
      const edits = {};
      for (const p of CFG.payloads) { const t = (draft.desc[p.id] || "").trim(); if (t !== (p.description || "")) edits[p.id] = t; }
      localStorage.setItem(DESC_KEY, JSON.stringify(edits));
      // Categories: names, added, hidden, deleted, Restricted and Under Development. The page reloads so every screen picks them up.
      // A deleted category added in Settings is dropped for good once none of its videos is left; one from config.js,
      // or one that still holds (hidden) videos, stays on the deleted list.
      const hasVideos = (id) => videos.some((v) => secOfVideo(v) === id && !removed.some((d) => d.v.id === v.id));
      const deletedBefore = (CFG.sections || []).filter((s) => s.deleted).map((s) => ({ id: s.id, name: s.name, custom: !!s.custom, del: true }));
      const keep = [...draft.cats.filter((d) => !(d.fresh && !d.name.trim()) && !(d.del && d.custom && !hasVideos(d.id))),
        ...deletedBefore.filter((d) => !d.custom || hasVideos(d.id))];
      const names = {}, restr = {}, dev = {};
      for (const d of keep) {
        if (!d.custom && d.name.trim() && d.name.trim() !== d.base) names[d.id] = d.name.trim();
        if (d.del) continue;
        if (d.restricted) restr[d.id] = true;
        if (d.dev) dev[d.id] = true;
      }
      localStorage.setItem(SEC_KEY, JSON.stringify(names));
      localStorage.setItem(RESTR_KEY, JSON.stringify(restr));
      localStorage.setItem(DEV_KEY, JSON.stringify(dev));
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(keep.filter((d) => d.custom).map((d) => ({ id: d.id, name: d.name.trim() || "New category" }))));
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(keep.filter((d) => d.hidden && !d.del).map((d) => d.id)));
      localStorage.setItem(DELETED_KEY, JSON.stringify(keep.filter((d) => d.del).map((d) => d.id)));
      draft = null;
      $("#settingsDlg").close();
      location.reload();
    } catch (err) {
      alert(`Could not save: ${err && err.message ? err.message : err}`);
    } finally { btn.disabled = false; }
  }
  // Space used, shown at the bottom of Settings.
  async function showStorage() {
    const info = $("#storageInfo"); info.textContent = "";
    if (!(navigator.storage && navigator.storage.estimate)) return;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const total = videos.reduce((t, v) => t + (v.size || 0), 0);
    info.textContent = `${videos.length} video${videos.length === 1 ? "" : "s"} (${fmtSize(total)}). Using ${fmtSize(usage)} of about ${fmtSize(quota)} available to this app.`;
  }
  /* ---------- Backup: export and import ---------- */
  // Export backup makes one settings file (.json: category names and order, Restricted, Under Development and Hidden, payload
  // names and descriptions) and one file per category holding that category's videos (titles, descriptions, order,
  // thumbnails and the video files themselves, byte for byte, never re-encoded). One file per category keeps each file
  // small enough to AirDrop, and a failed transfer means sending that one category again.
  // Import backup reads either kind: a settings file applies its settings; a category file adds the category (if this
  // device does not have it) and its videos. A video that is already on this device (same id) is left exactly as it is here.
  //
  // Everything in one file (.mvkiosk, the easiest way to set up a new device): the same layout as a category file, but
  // its header (kind "mv-kiosk-all") holds the settings and every category with its videos, and the video bytes of all
  // categories follow one after another, in the order the header lists them.
  //
  // Category file layout (.mvkiosk): the text "MVKIOSK-CATEGORY 1\n", the header's length in bytes as 12 digits and
  // "\n", the header (UTF-8 JSON), then each video's bytes one after another, in the order the header lists them.
  // What people call the one file that carries this kiosk's set-up to another iPhone or iPad.
  const CONFIG = "CapReel Config";
  const BK_MAGIC = "MVKIOSK-CATEGORY 1\n", BK_SETTINGS = "mv-kiosk-settings", BK_ALL = "mv-kiosk-all";
  const enc = new TextEncoder();
  const stamp = () => new Date().toISOString().slice(0, 10);
  const safeName = (s) => (s || "Category").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 60) || "Category";
  const secOfVideo = (v) => { const p = payload(v.payloadId); return (p && p.section) || "more"; };

  function settingsBackup() {
    return {
      kind: BK_SETTINGS, version: 1, exported: new Date().toISOString(), from: DEVICE, title: CFG.title,
      // Every category in Home order, with its name and flags. Custom ones (added in Settings) are made again on import.
      // count: how many videos the category had, so a new device can list the category files still to import.
      categories: (CFG.sections || []).map((sec, i) => ({ id: sec.id, name: sec.name, order: i + 1, custom: !!sec.custom,
        restricted: !!restrictedSecs()[sec.id], dev: !!devSecs()[sec.id], hidden: !!sec.hidden, deleted: !!sec.deleted,
        count: videos.filter((v) => secOfVideo(v) === sec.id).length })),
      payloadNames: nameEdits(), payloadDescriptions: descEdits()
    };
  }
  // One category's part of a backup: its details, its videos' details and their files.
  async function categoryParts(sec, i) {
    const vs = videos.filter((v) => secOfVideo(v) === sec.id).sort(byPlace);
    const blobs = [], list = [];
    for (const v of vs) {
      const { thumbFixed, ...meta } = v;      // thumbFixed is this device's own note; the other device checks again
      // A picture-only object has no file: its details (and picture) come across on their own.
      if (!hasVideo(v)) { list.push({ ...meta, size: 0, payloadName: (payload(v.payloadId) || {}).name || "" }); continue; }
      const b = await getBlob(v.id);
      if (!b) continue;                       // a video whose file is missing can't be carried over
      blobs.push(b);
      list.push({ ...meta, size: b.size, payloadName: (payload(v.payloadId) || {}).name || "" });
    }
    return { category: { id: sec.id, name: sec.name, order: i + 1, custom: !!sec.custom, restricted: !!restrictedSecs()[sec.id],
      dev: !!devSecs()[sec.id], hidden: !!sec.hidden, deleted: !!sec.deleted }, videos: list, blobs };
  }
  const packFile = (headObj, blobs, name) => {
    const head = enc.encode(JSON.stringify(headObj));
    return new File([BK_MAGIC, String(head.length).padStart(12, "0") + "\n", head, ...blobs], name, { type: "application/octet-stream" });
  };
  const nVideos = (n) => `${n} video${n === 1 ? "" : "s"}`;
  function categoryBackup(part) {
    const { category, videos: list, blobs } = part;
    const file = packFile({ kind: "mv-kiosk-category", version: 1, exported: new Date().toISOString(), from: DEVICE, category, videos: list },
      blobs, `${CONFIG} - ${safeName(category.name)} - ${stamp()}.mvkiosk`);
    return { label: category.name, detail: nVideos(list.length), file };
  }
  // Settings and every category in one file.
  function allBackup(parts) {
    const n = parts.reduce((t, x) => t + x.videos.length, 0);
    const file = packFile({ kind: BK_ALL, version: 1, exported: new Date().toISOString(), from: DEVICE, settings: settingsBackup(),
      categories: parts.map((x) => ({ category: x.category, videos: x.videos })) }, parts.flatMap((x) => x.blobs),
      `${CONFIG} - ${stamp()}.mvkiosk`);
    return { label: CONFIG, detail: `everything: settings and ${nVideos(n)}`, file };
  }
  // The one Everything file, and the same backup as separate files (Settings plus one per category).
  async function buildBackup() {
    const files = [{ label: "Settings", detail: "names, order, Restricted, Under Development, Hidden",
      file: new File([JSON.stringify(settingsBackup(), null, 1)], `${CONFIG} settings - ${stamp()}.json`, { type: "application/json" }) }];
    const secs = [...(CFG.sections || [])];
    // Videos whose payload has no known section are kept too, under "More".
    if (videos.some((v) => secOfVideo(v) === "more") && !secs.some((s) => s.id === "more")) secs.push({ id: "more", name: "More" });
    const parts = [];
    for (const [i, sec] of secs.entries()) parts.push(await categoryParts(sec, i));
    files.push(...parts.map(categoryBackup));
    return { all: allBackup(parts), files };
  }

  // iPad and iPhone: the Share sheet (AirDrop, Save to Files...). A computer, or a browser that can't share files: a download.
  const touch = window.matchMedia && matchMedia("(pointer: coarse)").matches;
  const canShareFiles = (files) => { try { return touch && !!navigator.canShare && navigator.canShare({ files }); } catch { return false; } };
  function download(file) {
    const url = URL.createObjectURL(file), a = el("a", { href: url, download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function sendFiles(files, note) {
    if (canShareFiles(files)) {
      try { await navigator.share({ files }); note.textContent = `Shared ${files.length === 1 ? files[0].name : `${files.length} files`}.`; }
      catch (e) {
        // NotAllowedError: the share sheet must open straight from a tap, and this one came too late (the file took a
        // while to prepare). It is ready now, so the next tap opens it at once.
        note.textContent = e && e.name === "AbortError" ? "" : e && e.name === "NotAllowedError" ? `Ready. Tap Export File again to share it.`
          : `Could not share: ${e && e.message ? e.message : e}`;
      }
      return;
    }
    for (const [i, f] of files.entries()) { if (i) await new Promise((r) => setTimeout(r, 400)); download(f); }
    note.textContent = files.length === 1 ? `Downloaded ${files[0].name}.` : `Downloaded ${files.length} files.`;
  }

  // Reads a file chosen with Import backup and says what it is.
  async function readBackup(file) {
    const start = await file.slice(0, BK_MAGIC.length + 13).text();
    if (start.startsWith(BK_MAGIC)) {
      const n = parseInt(start.slice(BK_MAGIC.length, BK_MAGIC.length + 12), 10), at = BK_MAGIC.length + 13;
      if (!Number.isFinite(n) || n <= 0) throw new Error("its header is damaged");
      const head = JSON.parse(await file.slice(at, at + n).text());
      const all = head.kind === BK_ALL;
      const parts = all ? head.categories || [] : [head];
      if (!parts.every((x) => Array.isArray(x.videos))) throw new Error("its header is damaged");
      let off = at + n;
      for (const x of parts) for (const v of x.videos) { v.offset = off; off += v.size; }
      if (off > file.size) throw new Error("the file is incomplete (the transfer may have stopped early). Send it again");
      return all ? { kind: "all", head } : { kind: "category", head };
    }
    let data;
    try { data = JSON.parse(await file.text()); } catch { data = null; }
    if (data && data.kind === BK_SETTINGS) return { kind: "settings", data };
    throw new Error("it is not a CapReel backup file");
  }

  // Custom categories after an import: the file's custom categories (in its order) first, then any this device has
  // that the file doesn't, so nothing on this device is lost.
  function applySettingsBackup(data) {
    const cats = (data.categories || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const known = new Set((CFG.sections || []).filter((s) => !s.custom).map((s) => s.id));
    const mine = readList(CUSTOM_KEY);
    const custom = cats.filter((c) => c.custom && c.id).map((c) => ({ id: c.id, name: c.name || "New category" }));
    for (const c of mine) if (!custom.some((x) => x.id === c.id)) custom.push(c);
    const names = {};
    for (const c of cats) if (!c.custom && known.has(c.id) && c.name) {
      const base = ((CFG.sections || []).find((s) => s.id === c.id) || {}).baseName;
      if (c.name !== base) names[c.id] = c.name;
    }
    // Restricted stays on when either side has it: an import never makes a restricted video playable.
    const restr = restrictedSecs(), dev = {}, hidden = [], deleted = [];
    for (const c of cats) { if (c.restricted) restr[c.id] = true; if (c.dev) dev[c.id] = true; if (c.hidden) hidden.push(c.id); if (c.deleted) deleted.push(c.id); }
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(custom));
    localStorage.setItem(SEC_KEY, JSON.stringify(names));
    localStorage.setItem(RESTR_KEY, JSON.stringify(restr));
    // A settings file from before Under Development existed leaves this device's Under Development ticks as they are.
    if (cats.some((c) => "dev" in c)) localStorage.setItem(DEV_KEY, JSON.stringify(dev));
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
    // A settings file from before Delete existed leaves this device's deleted categories as they are.
    if (cats.some((c) => "deleted" in c)) localStorage.setItem(DELETED_KEY, JSON.stringify(deleted));
    if (data.payloadNames) localStorage.setItem(NAMES_KEY, JSON.stringify(data.payloadNames));
    if (data.payloadDescriptions) localStorage.setItem(DESC_KEY, JSON.stringify(data.payloadDescriptions));
    // This device's own videos in a category the file deletes: start() sets them to Hidden when the page reloads.
    const gone = new Set(deleted), moved = videos.filter((v) => !v.hidden && gone.has(secOfVideo(v))).length;
    return `Settings applied: ${cats.length} categor${cats.length === 1 ? "y" : "ies"}.` +
      (moved ? ` ${nVideos(moved)} in a deleted category moved to Hidden videos.` : "");
  }

  // Adds a category file's category (when this device doesn't have it) and its videos.
  // replacing: null to append (videos already here are left alone), or, to overwrite, the ids of every video in the
  // chosen files: each one this device has is set back to the file's version.
  async function importCategory(file, head, progress, replacing) {
    const c = head.category || {};
    const secs = CFG.sections || [];
    // Same category: same id, or (for one added in Settings) the same name.
    let sec = secs.find((s) => s.id === c.id)
      || (c.custom ? secs.find((s) => s.custom && s.name.trim().toLowerCase() === String(c.name || "").trim().toLowerCase()) : null);
    let added = false, secId = sec ? sec.id : c.id;
    if (!sec && c.id && c.id !== "more") {
      // A category this device doesn't have: added like one made with + Add category.
      const list = readList(CUSTOM_KEY);
      if (!list.some((x) => x.id === c.id)) list.push({ id: c.id, name: c.name || "New category" });
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(list));
      if (c.dev) { const u = devSecs(); u[c.id] = true; localStorage.setItem(DEV_KEY, JSON.stringify(u)); }
      if (c.hidden) { const h = readList(HIDDEN_KEY); if (!h.includes(c.id)) h.push(c.id); localStorage.setItem(HIDDEN_KEY, JSON.stringify(h)); }
      added = true;
    }
    // Restricted in the file restricts it here too, also in a category this device already had.
    if (c.restricted && secId) { const r = restrictedSecs(); r[secId] = true; localStorage.setItem(RESTR_KEY, JSON.stringify(r)); }
    // Where each video goes. Its own payload when this device has it in the same category; otherwise the category's
    // place for any number of videos. A fixed object that already shows another video keeps it, and the imported one
    // goes after the category's other videos instead.
    const fixedIds = new Set(fixedOf(secId).map((p) => p.id));
    const inlineId = sec ? (inlineOf(secId) || {}).id : `cus-${c.id}`;
    const okPayload = (pid) => { const p = payload(pid); return p && (p.section || "more") === secId; };
    const counts = {};
    let ok = 0, same = 0, over = 0;
    for (const [i, v] of head.videos.entries()) {
      progress(`Adding ${c.name || "category"}: video ${i + 1} of ${head.videos.length}…`);
      const { offset, size, payloadName, ...meta } = v;
      const have = videos.find((x) => x.id === meta.id);
      if (have && !replacing) {
        // Already on this device: never added twice, and what is here (its details, place and file) is never replaced.
        // Only a missing file is filled in: a picture-only object whose video is in the import, or a file that was lost.
        if (!meta.noVideo && !(await getBlob(have.id))) {
          const { noVideo, ...mine } = have;
          await putVideo({ ...mine, type: meta.type, size, fileName: meta.fileName, duration: meta.duration }, file.slice(offset, offset + size, meta.type || "video/mp4"));
          videos = await allMeta();
          ok++;
        } else same++;
        continue;
      }
      let pid = added ? (meta.payloadId === `cus-${c.id}` ? meta.payloadId : inlineId) : okPayload(meta.payloadId) ? meta.payloadId : inlineId;
      if (!pid) pid = (fixedOf(secId)[0] || {}).id;
      if (!pid) continue;
      if (fixedIds.has(pid) && !meta.hidden && videos.some((x) => x.payloadId === pid && !x.hidden && x.id !== meta.id && !(replacing && replacing.has(x.id)))) pid = inlineId || pid;
      const p = payload(pid);
      const categoryId = p && p.categories.some((k) => k.id === meta.categoryId) ? meta.categoryId : p ? p.categories[0].id : meta.categoryId || "overview";
      let order = meta.order;
      if (pid !== meta.payloadId) {
        const key = `${pid}|${categoryId}`;
        counts[key] ??= videos.filter((x) => placeKey(x) === key && x.id !== meta.id).reduce((m, x) => Math.max(m, Number.isFinite(x.order) ? x.order : 0), 0);
        order = ++counts[key];
      }
      const rec = { ...meta, payloadId: pid, categoryId, order, size, imported: Date.now() };
      if (meta.noVideo) {
        // A picture-only object: just its details. A video this device already has for it is kept.
        if (hasVideo(have)) { delete rec.noVideo; Object.assign(rec, { type: have.type, size: have.size, fileName: have.fileName, duration: have.duration }); }
        const d = await db(); const tx = d.transaction("meta", "readwrite");
        tx.objectStore("meta").put(rec); await done(tx);
      } else await putVideo(rec, file.slice(offset, offset + size, meta.type || "video/mp4"));
      if (have) over++; else ok++;
      videos = await allMeta();
    }
    return `${c.name || "Category"}: ${added ? "category added, " : ""}${ok} video${ok === 1 ? "" : "s"} added` +
      (over ? `, ${over} overwritten` : "") + (same ? `, ${same} already on this ${DEVICE} and left unchanged` : "") + ".";
  }

  // Imports the chosen files and leaves a checklist of what came across (✓) and what is still to do (○ or ✗).
  async function importFiles(files, note) {
    // On iPhone and iPad a Safari tab keeps its own storage, apart from the Home Screen app: a config loaded there
    // would seem to vanish. So it is only loaded in the app opened from its Home Screen icon.
    if (!inHomeScreenApp()) { showHomeScreenFirst(note); return; }
    // Room for it: the videos are copied in, so the files need about their own size free.
    const need = files.reduce((t, f) => t + f.size, 0), free = await freeSpace();
    if (free != null && need > free) {
      showChecklist(note, [{ s: "bad", text: `Not loaded: this needs about ${fmtBytes(need)} but only ${fmtBytes(free)} is free for this app. ` +
        `Free up space (Settings > General > ${DEVICE} Storage), then try again. Nothing was changed.` }], "Not enough space");
      return;
    }
    const items = [];
    const okItem = (text) => items.push({ s: "ok", text }), badItem = (text) => items.push({ s: "bad", text });
    let changed = false, settings = null;
    const got = new Set();
    // Settings first (an Everything file holds them too), so category files imported with them land in the right place.
    const read = [];
    for (const f of files) {
      try { read.push({ f, ...(await readBackup(f)) }); }
      catch (e) { badItem(`${f.name}: not imported, ${e && e.message ? e.message : e}.`); }
    }
    // Something is on this device already: say what, and import only as the user chooses.
    const ids = new Set(read.flatMap((r) => (r.kind === "all" ? r.head.categories : r.kind === "category" ? [r.head] : []).flatMap((x) => x.videos.map((v) => v.id))));
    const how = read.length ? await howToImport(read.some((r) => r.kind !== "category"), ids) : "append";
    if (!how) {
      note.textContent = "Import canceled. Nothing was changed.";
      return;
    }
    const rank = { all: 0, settings: 1, category: 2 };
    read.sort((a, b) => rank[a.kind] - rank[b.kind]);
    const addCategory = async (r, head) => {
      okItem(await importCategory(r.f, head, (t) => { note.textContent = t; }, how === "overwrite" ? ids : null));
      got.add((head.category || {}).id); changed = true;
    };
    for (const r of read) {
      try {
        if (r.kind === "all") {
          settings = r.head.settings; okItem(applySettingsBackup(settings)); changed = true;
          // Empty categories in an Everything file come across with the settings; only ones with videos get a line.
          for (const part of r.head.categories) if (part.videos.length) await addCategory(r, part); else got.add((part.category || {}).id);
        } else if (r.kind === "settings") { settings = r.data; okItem(applySettingsBackup(r.data)); changed = true; }
        else await addCategory(r, r.head);
      } catch (e) {
        badItem(`${r.f.name}: not imported, ${e && e.message ? e.message : e}. The ${DEVICE} may be out of space.`);
      }
    }
    // Categories the settings list with videos whose files haven't come across yet.
    if (settings) for (const c of settings.categories || []) {
      if (c.count && !got.has(c.id)) items.push({ s: "todo", text: `${c.name}: ${nVideos(c.count)} still to import. Pick its category file next.` });
    }
    if (!items.length) return;
    if (changed && !items.some((x) => x.s !== "ok")) okItem(`Done: this ${DEVICE} is set up. Close Settings to see Home.`);
    showChecklist(note, items);
    if (changed) {
      sessionStorage.setItem("kioskImportList", JSON.stringify(items));
      draft = null;
      setTimeout(() => location.reload(), 1200);
    }
  }
  // Settings changed on this device: any saved category or name setting that isn't empty.
  function hasOwnSettings() {
    const filled = (x) => (x && typeof x === "object" ? Object.values(x).some(filled) : x !== false && x != null);
    return [CUSTOM_KEY, HIDDEN_KEY, DELETED_KEY, SEC_KEY, RESTR_KEY, DEV_KEY, NAMES_KEY, DESC_KEY].some((k) => {
      try { return filled(JSON.parse(localStorage.getItem(k))); } catch { return false; }
    });
  }
  // The warning before an import onto a device that already has videos or settings. Resolves "append", "overwrite", or
  // null to cancel; a device with neither isn't asked. withSettings: the import also replaces this device's category
  // settings. ids: the videos in the chosen files.
  async function howToImport(withSettings, ids) {
    const n = videos.length, hid = videos.filter((v) => v.hidden).length, own = hasOwnSettings();
    if (!n && !(own && withSettings)) return "append";
    const has = n ? `${n} existing video${n === 1 ? "" : "s"}${hid ? ` (${hid} hidden)` : ""}${own ? " and its own settings" : ""}` : "its own settings";
    const title = `This ${DEVICE} already has ${has}`, replaced = "Category settings will be replaced by the ones in the file.";
    const both = videos.filter((v) => ids.has(v.id)).length;
    // Append and Overwrite only differ when a video is on this device and in the file.
    if (!both) return (await ask(title, (n && ids.size ? "None of them are in the file, so they will all be kept. " : "") + (withSettings ? `${replaced} ` : "") + "Do you still want to import?")) ? "append" : null;
    const which = both < n ? `${both} of them ${both === 1 ? "is" : "are"}` : n === 1 ? "It is" : "All of them are", them = both === 1 ? "it" : "them";
    const pick = await ask(title, `${which} also in the file.\n\n` +
      `Append: keep ${them} as ${both === 1 ? "it is" : "they are"} and add only new videos.\n\n` +
      `Overwrite: replace ${them} with the file's version and add new videos. Changes made to ${them} on this ${DEVICE} are lost.` +
      (both < n ? " Your other videos are kept." : "") +
      (withSettings ? `\n\nEither way, ${replaced[0].toLowerCase()}${replaced.slice(1)}` : ""), { no: "Cancel", other: "Append", yes: "Overwrite" });
    return pick === "other" ? "append" : pick ? "overwrite" : null;
  }
  // iPhone and iPad: true only in the app opened from its Home Screen icon. Other devices have no separate app.
  function inHomeScreenApp() {
    if (DEVICE !== "iPhone" && DEVICE !== "iPad") return true;
    return navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
  }
  function showHomeScreenFirst(note) {
    showChecklist(note, [
      { s: "bad", text: `Not loaded: this is a Safari tab. A Safari tab keeps its own storage, so a ${CONFIG} loaded here would not show up in the ${CFG.title} app.` },
      { s: "todo", text: "In Safari, tap Share (or \u22ef), then Add to Home Screen." },
      { s: "todo", text: `Open ${CFG.title} from its new Home Screen icon and tap Import File there.` }], `Open ${CFG.title} from the Home Screen first`);
  }
  // Bytes this app can still store, or null when the browser can't say.
  async function freeSpace() {
    try {
      if (!(navigator.storage && navigator.storage.estimate)) return null;
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      return quota ? Math.max(0, quota - usage) : null;
    } catch { return null; }
  }
  // The file picker behind Import File (the config file or its separate parts); chosen files go to importFiles.
  function configPicker(note, busy) {
    const pick = el("input", { type: "file", multiple: "", hidden: "" });
    pick.addEventListener("change", async () => {
      const files = [...pick.files]; pick.value = ""; if (!files.length) return;
      busy(true); importing = true;
      try { await importFiles(files, note); } finally { busy(false); importing = false; }
    });
    return pick;
  }

  // The after-import checklist, shown under Import File.
  function showChecklist(note, items, heading) {
    const mark = { ok: "\u2713", todo: "\u25cb", bad: "\u2717" };
    note.replaceChildren(el("div", { class: "bk-check-h" }, heading || "New device checklist"),
      el("ul", { class: "bk-check" }, ...items.map((x) => el("li", { class: x.s }, el("span", { class: "mk", "aria-hidden": "true" }, mark[x.s]), x.text))));
  }

  let exportBuild = null;     // the CapReel Config being prepared for Export; cleared each time Settings opens
  // Text that can be selected (shown in the element given), with a Copy button and, on touch devices, a Text button.
  function sendRow(shown, text, what) {
    const said = el("span", { class: "link-said", role: "status" });
    const copy = el("button", { type: "button", class: "bk-btn" }, "Copy");
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); said.textContent = `${what} copied.`; }
      catch {
        // Copying isn't allowed here: select the text, so it can be copied by hand.
        getSelection().selectAllChildren(shown); said.textContent = "Press and hold the selected text, then tap Copy.";
      }
    });
    // Opens a new text message with the text already in it and To left blank, for the user to pick who gets it.
    // "?&body=" is the form both iPhone/iPad and Android read. Only on touch devices: many computers can't send texts.
    const sms = touch ? el("a", { class: "bk-btn link-sms", href: `sms:?&body=${encodeURIComponent(text)}` }, "Text") : null;
    if (sms) sms.addEventListener("click", () => { said.textContent = ""; });
    return el("div", { class: "link-row" }, shown, copy, sms, said);
  }
  // Step 1 of sharing: this app's own web address.
  function linkRow() {
    const url = new URL("./", location.href).href;
    return sendRow(el("span", { class: "link-url" }, url), url, "Link");
  }
  // Step 2 of sharing: how to put the app on the new device and import into it, boxed. What is sent is the same list as plain text.
  function directionsRow() {
    const steps = [["On new iPhone or iPad, open received URL link"], ["Share"], ["Add to Home Screen", "(Open as WebApp with green button ON)"],
      ["You can set up your own Videos and Settings."],
      ["OR coordinate with an existing user or access Google Drive to import videos and settings from a CapReel Config File."],
      ["Open the CapReel WebApp on your device"], ["Open the gear icon in upper right for WebApp Settings"],
      ["Scroll down to \u201cSetup videos and settings ON new device\u201d section."], ["Import File"],
      ["Review imported Videos and Settings, then edit, delete, or add your own."]];
    const box = el("ul", { class: "s-hint s-bullets dir-box" },
      ...steps.map(([step, more]) => el("li", {}, step, more ? el("br") : null, more)));
    return sendRow(box, steps.map((x) => `\u2022 ${x.join("\n  ")}`).join("\n"), "Directions");
  }
  // The Backup part of Settings.
  function backupSection() {
    // Each section has its own message line: export messages sit under the export notes, import ones under Import File.
    const note = el("div", { class: "bk-note", role: "status" });
    const importNote = el("div", { class: "bk-note", id: "bkNote", role: "status" });
    const list = el("div", { class: "bk-list" });
    const verb = touch ? "Share" : "Download";
    const exportBtn = el("button", { type: "button", class: "bk-btn" }, "Export File");
    // Export goes straight to the share sheet (AirDrop) or, on a computer, a download. iPhone and iPad
    // only open the share sheet straight from a tap, so the file is prepared as soon as Settings opens; by the time
    // Export is tapped it is ready and shared at once. The summary line below says what it holds.
    // Made once each time Settings opens (not again when Settings redraws), so it matches what is stored now.
    let ready = null;
    exportBuild ||= buildBackup();
    const building = exportBuild.then((r) => (ready = r));
    building.catch(() => { exportBuild = null; });
    function showList({ all: one, files }) {
      const all = files.map((x) => x.file);
      const total = all.reduce((t, f) => t + f.size, 0);
      const row = (x, cls, send) => el("div", { class: "bk-row" + (cls ? ` ${cls}` : "") },
        el("span", { class: "bk-name" }, x.label), el("span", { class: "bk-info" }, `${x.detail} · ${fmtBytes(x.file.size)}`),
        send ? el("button", { type: "button", class: "bk-send", onclick: () => sendFiles([x.file], note) }, verb) : null);
      // The separate files stay out of the way, behind one line, for a library too big to send as one file.
      list.replaceChildren(row(one, "bk-one", false),
        el("details", { class: "bk-parts" }, el("summary", { class: "bk-sub" }, "Big library? Send it in parts instead"),
          ...files.map((x) => row(x, "", true)),
          el("button", { type: "button", class: "bk-btn bk-all", onclick: () => sendFiles(all, note) }, `${verb} all ${all.length} files (${fmtBytes(total)})`)));
    }
    const after = () => touch
      ? `On the new ${DEVICE === "iPad" ? "iPhone or iPad" : "iPad or iPhone"}, open ${CFG.title} from its Home Screen icon, tap Import File and pick that one file.`
      : `On the new device, open ${CFG.title}, tap Import File and pick that one file.`;
    // While Export runs (preparing, then the share sheet open) the button stays solid blue; when it is done, one line
    // under the button says what to do next.
    const nextLine = el("div", { class: "bk-next", role: "status" });
    const share = (r) => {
      showList(r); note.textContent = after();
      return sendFiles([r.all.file], note).then(() => {
        if (touch && !/^(Ready|Could not)/.test(note.textContent))
          nextLine.replaceChildren("AirDrop to another device.", el("span", { class: "bk-find" }, ` On that device, look in Files > Downloads (or Recents) for the ${CONFIG} File.`));
      });
    };
    exportBtn.addEventListener("click", () => {
      exportBtn.disabled = true; exportBtn.classList.add("bk-busy"); nextLine.textContent = "";
      const done = () => { exportBtn.disabled = false; exportBtn.classList.remove("bk-busy"); };
      if (ready) { share(ready).finally(done); return; }
      note.textContent = `Preparing the ${CONFIG}…`;
      building.then(share)
        .catch((e) => { note.textContent = `Could not make the ${CONFIG}: ${e && e.message ? e.message : e}`; })
        .finally(done);
    });
    // Import: pick the CapReel Config File (or the Settings file and category files) and it's all imported.
    const importBtn = el("button", { type: "button", class: "bk-btn bk-setup" }, "Import File");
    const pick = configPicker(importNote, (b) => { importBtn.disabled = exportBtn.disabled = b; });
    importBtn.addEventListener("click", () => { if (inHomeScreenApp()) pick.click(); else showHomeScreenFirst(importNote); });
    // Kept at the bottom of Settings: sharing first, then setting up the new device, each below a dividing line. Under each button,
    // what it does, step by step, so nobody taps one without knowing what will happen.
    const steps = (title, items) => el("div", { class: "bk-what" }, el("div", { class: "bk-what-h" }, title),
      el("ul", { class: "s-hint s-bullets" }, ...items.map((t) => el("li", {}, t))));
    const action = (btn, text) => el("div", { class: "bk-action" }, btn, el("div", { class: "bk-hint" }, text));
    return [el("hr", { class: "s-divider" }),
      // First, how someone with a new device gets the app itself; the config file (Step 3) then brings the videos.
      el("h4", {}, "Share videos and all settings TO a new device"),
      el("div", { class: "step-title" }, "Step 1: Share link for WebApp"),
      linkRow(),
      el("p", { class: "s-hint" }, "Send above link to a user or new device."),
      el("div", { class: "step-title" }, "Step 2: Send directions to setup on new device"),
      directionsRow(),
      el("div", { class: "step-title" }, "Step 3: Share all videos and settings in the CapReel Config File"),
      el("div", { class: "bk-actions" }, action(exportBtn, "Export and share via AirDrop to a new device")), nextLine,
      steps("Notes about exporting CapReel Config File", [
        "Changes nothing on this device.",
        `Creates one ${CONFIG} File with all video files and related settings.`,
        "When ready, option to Share is opened.",
        "Choose AirDrop to the new device.",
        "For a large video library, it may be sent in parts. ~500MB takes <30 seconds.",
        "Videos are copied unchanged.",
        `${CONFIG} File is the size of all videos. If you save it to your own device, delete it after transfer: open Files, find it under Recents or where you saved it, press and hold the file, then tap Delete.`]),
      list, note,
      el("hr", { class: "s-divider" }),
      el("h4", {}, "Setup videos and settings ON new device"),
      el("p", { class: "s-lead" }, "After WebApp is setup and the CapReel Config File is received on the new device, import the CapReel Config File into the WebApp."),
      el("div", { class: "bk-actions" },
        // Where an AirDropped config lands, so nobody has to hunt for it when the file picker opens.
        action(importBtn, `Look in Downloads or Recents for the ${CONFIG} File.`), pick), importNote,
      steps("Notes about importing CapReel Config File", [
        "System checks there is room for file; if not, nothing loads.",
        "Adds Categories, Titles, Descriptions, Thumbnails, and all video object settings.",
        "If this device already has videos from the file, choose Append to keep them as they are and add only new videos, or Overwrite to replace them with the file's version. Category settings are replaced by the ones in the file.",
        "Saves immediately, displays what has imported and anything left to import."])];
  }
  function fmtBytes(b) { return b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : fmtSize(b); }

  $("#settingsBtn").addEventListener("click", openSettings);
  $("#settingsSave").addEventListener("click", saveSettings);
  $("#settingsCancel").addEventListener("click", () => { draft = null; $("#settingsDlg").close(); });
  // A tap outside the window closes it, the same as Cancel. With unsaved changes it asks first. It does nothing while an
  // import or a save is running. The press must start outside too, so dragging over text to select it doesn't count.
  const outsideSettings = (e) => {
    const dlg = $("#settingsDlg"), r = dlg.getBoundingClientRect();
    return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  for (const t of ["input", "change"]) $("#settingsBody").addEventListener(t, settingsButtons);
  let pressedOutside = false;
  $("#settingsDlg").addEventListener("pointerdown", (e) => { pressedOutside = outsideSettings(e); });
  $("#settingsDlg").addEventListener("click", async (e) => {
    if (!pressedOutside || !outsideSettings(e)) return;
    pressedOutside = false;
    if (!draft || importing || $("#settingsSave").disabled) return;
    if (unsaved() && !(await ask("Close without saving?", "Your category changes will be lost."))) return;
    draft = null; $("#settingsDlg").close();
  });
  $("#settingsDlg").addEventListener("cancel", (e) => { if (e.target === e.currentTarget) draft = null; });

  /* ---------- Idle reset ---------- */
  let idleTimer;
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      const playing = $("#player").classList.contains("open") && !$("#video").paused;
      if (playing || document.querySelector("dialog[open]")) return resetIdle();
      closePlayer(); go({});
    }, IDLE_MS);
  };
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));
  $("#video").addEventListener("ended", resetIdle);

  /* ---------- Helpers ---------- */
  function fmtDur(s) { if (!s || !isFinite(s)) return ""; s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
  function fmtSize(b) { if (!b) return "0 MB"; const gb = b / 1e9; return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(b / 1e6).toFixed(0)} MB`; }

  // Videos saved before the first-frame fix may have a black (or missing) automatic thumbnail. Once per video,
  // in the background after Home is up, those are read again from the stored video and saved if a better frame is found.
  // A picture the user chose is never touched.
  const imgDark = (src) => new Promise((res) => {
    const img = new Image();
    img.onload = () => { try { res(isDark(img)); } catch { res(false); } };
    img.onerror = () => res(true);
    img.src = src;
  });
  // A video saved without its length (it couldn't be read at the time) has it read again from the stored video,
  // so every tile shows its length as 0:00. Tried once per video each time the kiosk opens, until it is found.
  async function repairThumbs() {
    let changed = false;
    for (const v of videos.slice()) {
      if (!hasVideo(v)) continue;             // a picture-only object has no video to read
      const noLen = !(Number.isFinite(v.duration) && v.duration > 0);
      const thumbCheck = !v.customThumb && !v.thumbFixed;
      if (!noLen && !thumbCheck) continue;
      try {
        const badThumb = thumbCheck && (!v.thumb || (await imgDark(v.thumb)));
        if (!noLen && !badThumb) continue;
        const blob = await getBlob(v.id);
        const got = blob ? await probe(blob) : { duration: 0, thumb: null };
        const rec = { ...v };
        if (badThumb) { rec.thumbFixed = true; if (got.thumb) { rec.thumb = got.thumb; rec.firstFrame = true; changed = true; } }
        if (noLen && got.duration > 0) { rec.duration = got.duration; changed = true; }
        const d = await db(); const tx = d.transaction("meta", "readwrite"); tx.objectStore("meta").put(rec); await done(tx);
      } catch (e) { console.warn("Video check failed", e); }
    }
    // Only redraw when nothing is open on top, so no one's edit is disturbed.
    if (changed) {
      videos = await allMeta();
      if (!document.querySelector("dialog[open]") && !$("#player").classList.contains("open")) render();
    }
  }

  // A video in a deleted category that isn't set to Hidden would show nowhere, not even under Hidden videos. That
  // happens when an imported file deletes a category this device has videos in, so those are set to Hidden here.
  async function hideStranded() {
    const gone = new Set((CFG.sections || []).filter((s) => s.deleted).map((s) => s.id));
    const lost = videos.filter((v) => !v.hidden && gone.has(secOfVideo(v)));
    if (!lost.length) return;
    const d = await db(); const tx = d.transaction("meta", "readwrite");
    for (const v of lost) tx.objectStore("meta").put({ ...v, hidden: true });
    await done(tx);
    videos = await allMeta();
  }

  /* ---------- Start ---------- */
  async function start() {
    // iPhone and iPad Safari only show a button's pressed look (:active) when the page listens for touches.
    document.addEventListener("touchstart", () => {}, { passive: true });
    // iPads (which Safari reports as a Mac with a touch screen) get room for the window buttons at the top left.
    const ua = navigator.userAgent || "";
    if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) document.body.classList.add("ipad");
    document.title = CFG.title; $("#title").textContent = CFG.title;
    // Lock is gone: an iPad that was locked before this update opens unlocked.
    localStorage.removeItem("kioskLocked");
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    try { videos = await allMeta(); } catch (e) { console.error(e); videos = []; }
    try { await hideStranded(); } catch (e) { console.warn("Could not move videos to Hidden", e); }
    render(); resetIdle();
    // After an import the page reloads: Settings opens again with what was imported.
    let imported = null;
    try { imported = JSON.parse(sessionStorage.getItem("kioskImportList")); } catch {}
    if (Array.isArray(imported)) {
      sessionStorage.removeItem("kioskImportList"); openSettings();
      const n = $("#bkNote"); if (n) { showChecklist(n, imported); n.scrollIntoView({ block: "center" }); }
    }
    repairThumbs();
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch((e) => console.warn("Service worker failed", e));
      // When a newer version takes over from an older one, reload once so the iPad shows it straight away.
      if (navigator.serviceWorker.controller) {
        let reloaded = false;
        navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded) { reloaded = true; location.reload(); } });
      }
    }
  }
  start();
})();
