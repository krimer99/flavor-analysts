import { openStore, mode, newId } from "./store.js";

const $ = (sel) => document.querySelector(sel);

// Small element builder. Text always goes in as text, never as HTML.
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function niceDate(ymd) {
  const [y, m, d] = String(ymd || "").split("-").map(Number);
  return y && m && d ? `${MONTHS[m - 1]} ${d}, ${y}` : "";
}
function today() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}
function fmt(r) {
  return r == null ? "" : String(Math.round(r * 100) / 100);
}
// Each list has its own rating scale. Lists made before scales existed use 1 to 5, except Pizza and Books.
const OLD_SCALES = { list4: [1, 10], list5: [1, 10] };
function scaleOf(list) {
  if (list && typeof list.min === "number" && typeof list.max === "number" && list.max > list.min) return [list.min, list.max];
  return (list && OLD_SCALES[list.id]) || [1, 5];
}
// Lists can ask where you had it. Pizza was made before that choice existed, so it is turned on here.
const OLD_WHERE = { list4: true };
function hasWhere(list) {
  return !!list && (typeof list.hasWhere === "boolean" ? list.hasWhere : !!OLD_WHERE[list.id]);
}
function listOf(d) {
  return data.lists.find((l) => l.id === d.listId) || null;
}
function ratingColor(r, sc) {
  const t = Math.max(0, Math.min(1, (r - sc[0]) / (sc[1] - sc[0])));
  return `hsl(${Math.round(t * 125)} 72% 48%)`;
}
function badge(r, cls, sc) {
  if (r == null) return h("span", { class: "badge none " + (cls || "") }, "–");
  return h("span", { class: "badge " + (cls || ""), style: `background:${ratingColor(r, sc)}` }, fmt(r));
}

// Entries on a drink, oldest first.
function entriesOf(d) {
  return Object.entries(d.reviews || {})
    .map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.at || 0) - (b.at || 0));
}
// Each analyst's most recent rating on a drink.
// Each reviewer's most recent "would have again" answer on an item (true or false).
function latestAgain(d) {
  const out = new Map();
  for (const e of entriesOf(d)) if (typeof e.again === "boolean") out.set(e.by, e.again);
  return out;
}
// Books get their own wording.
const AGAIN_WORDS = { list5: ["Would read again", "Would not read again"] };
function againWords(list) {
  return (list && AGAIN_WORDS[list.id]) || ["Would have again", "Would not have again"];
}
function latestRatings(d) {
  const out = new Map();
  for (const e of entriesOf(d)) if (typeof e.rating === "number") out.set(e.by, e.rating);
  return out;
}
function average(d) {
  const v = [...latestRatings(d).values()];
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
// Photos. A small thumbnail rides along on the item; the full photo is fetched when opened.
function photosOf(d) {
  return Object.entries(d.photos || {}).map(([id, ph]) => ({ id, ...ph })).sort((a, b) => (a.at || 0) - (b.at || 0));
}
// Only ever show image data the app itself would have made.
function safeImg(src) {
  return typeof src === "string" && src.startsWith("data:image/jpeg;base64,") ? src : "";
}
function thumbOf(d) {
  const first = photosOf(d)[0];
  return first && safeImg(first.thumb) ? h("img", { class: "card-photo", src: safeImg(first.thumb), alt: "" }) : null;
}
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file is not a photo this phone can read.")); };
    img.src = url;
  });
}
function drawJpeg(img, w, h, sx, sy, sw, sh, quality) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return c.toDataURL("image/jpeg", quality);
}
// Shrinks a photo so it is quick to send and fits in the database (the cap is about 1 MB each).
async function makePhoto(file) {
  const img = await loadImage(file);
  const W = img.naturalWidth, H = img.naturalHeight;
  if (!W || !H) throw new Error("That file is not a photo this phone can read.");
  let side = 1280, full;
  do {
    const k = Math.min(1, side / Math.max(W, H));
    full = drawJpeg(img, Math.round(W * k), Math.round(H * k), 0, 0, W, H, 0.72);
    side = Math.round(side * 0.8);
  } while (full.length > 700000 && side > 300);
  const m = Math.min(W, H);
  const thumb = drawJpeg(img, 160, 160, (W - m) / 2, (H - m) / 2, m, m, 0.6);
  return { full, thumb };
}
async function addPhotoTo(drinkId, file) {
  let made;
  try { made = await makePhoto(file); } catch (e) { toast(e.message); return false; }
  return run(store.addPhoto(drinkId, newId(), { thumb: made.thumb, at: Date.now(), by: me.name }, made.full), "Photo added");
}

// How far apart the reviewers are on an item. Null until at least two people have rated it.
function gap(d) {
  const v = [...latestRatings(d).values()];
  return v.length > 1 ? Math.max(...v) - Math.min(...v) : null;
}
function lastActivity(d) {
  const e = entriesOf(d);
  return e.length ? e[e.length - 1].date || "" : "";
}

// ---------------------------------------------------------------- state
let store;
let data = { ready: false, lists: [], drinks: [] };
const ui = {
  listId: localStorage.getItem("dt-list") || null,
  sort: localStorage.getItem("dt-sort") || "new",
  query: "",
  openDrink: null,
};
const me = {
  get name() { return localStorage.getItem("dt-me") || ""; },
  set name(v) { localStorage.setItem("dt-me", v); },
};

const toastEl = document.getElementById("toast");
function toast(msg) {
  const t = toastEl;
  // An open sheet sits above the page, so the message has to live inside it to be seen.
  const open = [...document.querySelectorAll("dialog[open]")].pop();
  (open || document.body).append(t);
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 3200);
}
async function run(promise, okMsg) {
  try {
    await promise;
    if (okMsg) toast(okMsg);
    return true;
  } catch (e) {
    console.error(e);
    toast(e && e.code === "permission-denied"
      ? "Not allowed. Check the database rules."
      : "That did not save. Check your signal and try again.");
    return false;
  }
}

function sortedLists() {
  return [...data.lists].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
}
function currentList() {
  const lists = sortedLists();
  return lists.find((l) => l.id === ui.listId) || lists[0] || null;
}
function knownAnalysts() {
  const s = new Set();
  for (const d of data.drinks) for (const e of Object.values(d.reviews || {})) if (e.by) s.add(e.by);
  return [...s].sort();
}

// ---------------------------------------------------------------- home
function renderHome() {
  const tabs = $("#tabs");
  const cards = $("#cards");
  const list = currentList();
  tabs.replaceChildren(...sortedLists().map((l) =>
    h("button", {
      class: "tab" + (list && l.id === list.id ? " on" : ""),
      onclick: () => { ui.listId = l.id; localStorage.setItem("dt-list", l.id); renderHome(); },
    }, l.name, h("span", { class: "count" }, data.drinks.filter((d) => d.listId === l.id).length))));

  // Keep the selected tab on screen, so an empty list never shows with no tab lit up.
  const onTab = tabs.querySelector(".tab.on");
  if (onTab && list.id !== renderHome.shown) {
    renderHome.shown = list.id;
    tabs.scrollLeft = Math.max(0, onTab.offsetLeft - tabs.offsetLeft - 14);
  }

  if (!data.ready) { cards.replaceChildren(h("p", { class: "empty" }, "Loading...")); return; }
  $("#fab").hidden = !list;
  if (!list) {
    cards.replaceChildren(h("div", { class: "empty" },
      h("p", {}, "Nothing here yet."),
      mode === "cloud" && h("button", { class: "btn primary", onclick: importSeed }, "Load the spreadsheet ratings"),
      h("p", { class: "hint" }, "Or add a list from the menu at the top right.")));
    return;
  }

  const q = ui.query.trim().toLowerCase();
  let drinks = data.drinks.filter((d) => d.listId === list.id);
  if (q) {
    drinks = drinks.filter((d) => [d.name, d.flavor, d.vibe, d.where, ...Object.values(d.reviews || {}).flatMap((e) => [e.by, e.text])]
      .some((s) => String(s || "").toLowerCase().includes(q)));
  }
  const by = {
    new: (a, b) => lastActivity(b).localeCompare(lastActivity(a)) || (b.createdAt || 0) - (a.createdAt || 0),
    top: (a, b) => (average(b) ?? -1) - (average(a) ?? -1),
    low: (a, b) => (average(a) ?? 9) - (average(b) ?? 9),
    gap: (a, b) => (gap(b) ?? -1) - (gap(a) ?? -1) || lastActivity(b).localeCompare(lastActivity(a)),
    az: (a, b) => a.name.localeCompare(b.name) || (a.flavor || "").localeCompare(b.flavor || ""),
  }[ui.sort];
  drinks.sort(by);

  if (!drinks.length) {
    cards.replaceChildren(h("p", { class: "empty" }, q ? "Nothing matches that search." : "Nothing in this list yet. Tap + to add the first one."));
    return;
  }
  const sc = scaleOf(list);
  cards.replaceChildren(...drinks.map((d) => {
    const ratings = [...latestRatings(d)];
    const n = entriesOf(d).length;
    const g = ui.sort === "gap" ? gap(d) : null;
    const again = latestAgain(d);
    return h("button", { class: "card", onclick: () => openDetail(d.id) },
      badge(average(d), "big", sc),
      h("div", { class: "card-body" },
        h("div", { class: "card-name" }, d.name),
        h("div", { class: "card-flavor" }, d.flavor),
        h("div", { class: "chips" },
          ui.sort === "gap" && h("span", { class: "chip gap" }, g == null ? "Waiting on a second rating" : "Apart by " + fmt(g)),
          ratings.map(([who, r]) => h("span", { class: "chip" }, who, " ", h("b", { style: `color:${ratingColor(r, sc)}` }, fmt(r)),
            again.has(who) && h("span", { class: again.get(who) ? "yes" : "no", title: againWords(list)[again.get(who) ? 0 : 1] }, again.get(who) ? " ✓" : " ✗"))),
          list.hasCarb !== false && h("span", { class: "chip dim" }, d.carbonated ? "Carbonated" : "Still"),
          hasWhere(list) && d.where && h("span", { class: "chip dim" }, d.where),
          n > 1 && h("span", { class: "chip dim" }, n + " entries"),
          h("span", { class: "chip dim" }, niceDate(lastActivity(d))))),
      thumbOf(d));
  }));
}

async function importSeed() {
  if (!linkKey) { toast("Open the tracker from your link first, then try again."); return; }
  if (await run(store.importSeed(linkKey), "Spreadsheet ratings loaded")) renderHome();
}

// ---------------------------------------------------------------- sheets
function openSheet(id, ...content) {
  const dlg = $(id);
  dlg.replaceChildren(...content);
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  return dlg;
}
function closeSheet(id) {
  const dlg = $(id);
  if (dlg.open) dlg.close();
}
function sheetHead(title, id) {
  return h("div", { class: "sheet-head" },
    h("h2", {}, title),
    h("button", { class: "icon", "aria-label": "Close", onclick: () => closeSheet(id) }, "✕"));
}

// ---------------------------------------------------------------- detail
function openDetail(drinkId) {
  ui.openDrink = drinkId;
  renderDetail(true);
}
function renderDetail(fresh) {
  const d = data.drinks.find((x) => x.id === ui.openDrink);
  const dlg = $("#detail");
  if (!d) { ui.openDrink = null; closeSheet("#detail"); return; }
  if (!fresh && !dlg.open) return;
  const list = data.lists.find((l) => l.id === d.listId);
  const keep = dlg.scrollTop;
  openSheet("#detail",
    sheetHead(list ? list.name : "", "#detail"),
    h("div", { class: "detail-top" },
      badge(average(d), "huge", scaleOf(list)),
      h("div", {},
        h("h1", {}, d.name),
        h("p", { class: "flavor" }, d.flavor),
        h("div", { class: "chips" },
          list && list.hasCarb !== false && h("span", { class: "chip dim" }, d.carbonated ? "Carbonated" : "Still"),
          d.vibe && h("span", { class: "chip dim" }, "Vibe: " + d.vibe),
          hasWhere(list) && d.where && h("span", { class: "chip dim wrap" }, "Had it at: " + d.where)))),
    h("div", { class: "row" },
      h("button", { class: "btn primary grow", onclick: () => openEntryForm(d, null) }, "Add my rating"),
      h("button", { class: "btn", onclick: () => openDrinkForm(d) }, "Edit details")),
    h("div", { class: "photos" },
      photosOf(d).filter((ph) => safeImg(ph.thumb)).map((ph) =>
        h("button", { class: "photo", "aria-label": "Open photo", onclick: () => openViewer(d, ph) }, h("img", { src: safeImg(ph.thumb), alt: "" }))),
      h("label", { class: "photo add" },
        h("input", {
          type: "file", accept: "image/*", hidden: true,
          onchange: (ev) => { const f = ev.target.files[0]; if (f) { toast("Adding photo..."); addPhotoTo(d.id, f); } },
        }),
        h("span", {}, "+ Photo"))),
    h("div", { class: "entries" }, entriesOf(d).map((e) =>
      h("article", { class: "entry" },
        h("header", {},
          typeof e.rating === "number" ? badge(e.rating, "", scaleOf(list)) : h("span", { class: "badge note" }, "note"),
          h("div", { class: "who" }, h("b", {}, e.by), h("span", {}, niceDate(e.date)),
            typeof e.again === "boolean" && h("span", { class: e.again ? "yes" : "no" }, (e.again ? "✓ " : "✗ ") + againWords(list)[e.again ? 0 : 1])),
          h("button", { class: "link", onclick: () => openEntryForm(d, e) }, "Edit")),
        h("p", {}, e.text)))));
  if (!fresh) dlg.scrollTop = keep;
}

// The photo choice on the new item form: a tile like the one on the item screen, showing the pick.
function photoPicker() {
  const label = h("span", {}, "+ Photo");
  const tile = h("label", { class: "photo add" }, label);
  const note = h("span", { class: "hint" }, "Optional. Take one or pick from your library.");
  const input = h("input", { id: "f-photo", type: "file", accept: "image/*", hidden: true });
  input.addEventListener("change", () => {
    const f = input.files[0];
    const old = tile.querySelector("img");
    if (old) { URL.revokeObjectURL(old.src); old.remove(); }
    label.hidden = !!f;
    tile.classList.toggle("picked", !!f);
    if (f) tile.append(h("img", { src: URL.createObjectURL(f), alt: "Chosen photo" }));
    note.textContent = f ? "Photo chosen. Tap it to pick a different one." : "Optional. Take one or pick from your library.";
  });
  tile.prepend(input);
  return h("div", { class: "field" }, h("span", {}, "Photo"), h("div", { class: "pick" }, tile, note));
}

function openViewer(d, ph) {
  const img = h("img", { src: safeImg(ph.thumb), alt: "Photo", class: "loading" });
  openSheet("#viewer",
    img,
    h("div", { class: "row" },
      h("button", { class: "btn grow", onclick: () => closeSheet("#viewer") }, "Close"),
      h("button", {
        class: "btn danger",
        onclick: async () => {
          if (!confirm("Delete this photo?")) return;
          if (await run(store.deletePhoto(d.id, ph.id), "Photo deleted")) closeSheet("#viewer");
        },
      }, "Delete")));
  store.getPhoto(ph.id).then((full) => {
    if (safeImg(full)) img.src = full;
    img.classList.remove("loading");
  }).catch((e) => { console.error(e); img.classList.remove("loading"); toast("Could not load the full photo."); });
}

// ---------------------------------------------------------------- forms
function ratingField(start, sc) {
  const mid = (sc[0] + sc[1]) / 2;
  const on = h("input", { type: "checkbox", id: "f-rated", checked: start !== null });
  const num = h("input", { type: "number", id: "f-rating", inputmode: "decimal", min: sc[0], max: sc[1], step: "0.01", value: start ?? mid });
  const range = h("input", { type: "range", min: sc[0], max: sc[1], step: "0.1", value: start ?? mid, "aria-label": "Rating slider" });
  const paint = () => { num.style.background = ratingColor(Number(num.value) || sc[0], sc); };
  range.addEventListener("input", () => { num.value = range.value; paint(); });
  num.addEventListener("input", () => { range.value = num.value; paint(); });
  const box = h("div", { class: "rating-box" }, num, range);
  const sync = () => { box.classList.toggle("off", !on.checked); };
  on.addEventListener("change", sync);
  paint(); sync();
  return h("div", { class: "field" },
    h("label", { class: "check" }, on, `Give a rating (${sc[0]} to ${sc[1]})`),
    box);
}
function readRating(sc) {
  if (!$("#f-rated").checked) return null;
  const v = Number($("#f-rating").value);
  if (!(v >= sc[0] && v <= sc[1])) throw new Error(`Rating needs to be between ${sc[0]} and ${sc[1]}.`);
  return Math.round(v * 100) / 100;
}
function againField(value, list) {
  const opt = (val, label) => h("label", { class: "seg" },
    h("input", { type: "radio", name: "again", value: val, checked: String(value) === val || (val === "" && typeof value !== "boolean") }), h("span", {}, label));
  return h("div", { class: "field" }, h("span", {}, againWords(list)[0] + "?"),
    h("div", { class: "segs" }, opt("true", "Yes"), opt("false", "No"), opt("", "Skip")));
}
function readAgain() {
  const v = document.querySelector("#form input[name=again]:checked").value;
  return v === "" ? null : v === "true";
}
function field(label, input) {
  return h("label", { class: "field" }, h("span", {}, label), input);
}
function analystField(value) {
  const names = [...new Set([...knownAnalysts(), "Kenbo", "Zen", me.name, value].filter(Boolean))];
  return h("div", { class: "field" }, h("span", {}, "Reviewer"),
    h("div", { class: "segs" }, names.map((n) => h("label", { class: "seg" },
      h("input", { type: "radio", name: "by", value: n, checked: n === value }), h("span", {}, n)))));
}
function readAnalyst() {
  const pick = document.querySelector("#form input[name=by]:checked");
  if (!pick) throw new Error("Pick who is reviewing.");
  me.name = pick.value;
  return pick.value;
}

function openEntryForm(d, entry) {
  const sc = scaleOf(listOf(d));
  const form = h("form", { class: "form" },
    analystField(entry ? entry.by : me.name),
    ratingField(entry ? (typeof entry.rating === "number" ? entry.rating : null) : undefined, sc),
    againField(entry ? entry.again : null, listOf(d)),
    field("Date", h("input", { id: "f-date", type: "date", value: entry ? entry.date : today(), required: true })),
    field("Comments", h("textarea", { id: "f-text", rows: "6", value: entry ? entry.text : "" })),
    h("div", { class: "row" },
      h("button", { class: "btn primary grow", type: "submit" }, "Save"),
      entry && h("button", {
        class: "btn danger", type: "button",
        onclick: async () => {
          if (!confirm("Delete this entry?")) return;
          if (await run(store.deleteReview(d.id, entry.id), "Entry deleted")) closeSheet("#form");
        },
      }, "Delete")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    let review;
    try {
      review = { by: readAnalyst(), rating: readRating(sc), again: readAgain(), date: $("#f-date").value, text: $("#f-text").value.trim(), at: entry ? entry.at || 1 : Date.now() };
    } catch (e) { toast(e.message); return; }
    if (review.rating == null && review.again == null && !review.text) { toast("Add a rating or a comment."); return; }
    lock(form, true);
    const ok = await run(store.setReview(d.id, entry ? entry.id : newId(), review), "Saved");
    lock(form, false);
    if (ok) closeSheet("#form");
  });
  openSheet("#form", sheetHead(entry ? "Edit entry" : "Rate " + d.name, "#form"), form);
}

function openDrinkForm(d) {
  const list = d ? data.lists.find((l) => l.id === d.listId) : currentList();
  if (!list) return;
  const hasCarb = list.hasCarb !== false;
  const carb = (val, label) => h("label", { class: "seg" },
    h("input", { type: "radio", name: "carb", value: val, checked: d ? String(d.carbonated) === val : val === "true" }), h("span", {}, label));
  const form = h("form", { class: "form" },
    field(list.nameLabel || "Name", h("input", { id: "f-name", type: "text", value: d ? d.name : "", required: true, maxlength: "120", autocomplete: "off" })),
    field(list.subLabel || "Notes", h("input", { id: "f-flavor", type: "text", value: d ? d.flavor : "", maxlength: "200", autocomplete: "off" })),
    hasWhere(list) && field("Where you had it", h("input", { id: "f-where", type: "text", value: d ? d.where || "" : "", maxlength: "120", autocomplete: "off", placeholder: "Example: the Alberta St location, or delivery" })),
    list.hasVibe && field("Vibe", h("input", { id: "f-vibe", type: "text", value: d ? d.vibe : "", maxlength: "200", autocomplete: "off" })),
    hasCarb && h("div", { class: "field" }, h("span", {}, "Carbonated"), h("div", { class: "segs" }, carb("true", "Yes"), carb("false", "No"))),
    !d && [
      h("hr"),
      analystField(me.name),
      ratingField(undefined, scaleOf(list)),
      againField(null, list),
      field("Date", h("input", { id: "f-date", type: "date", value: today(), required: true })),
      field("Comments", h("textarea", { id: "f-text", rows: "5" })),
      photoPicker(),
    ],
    h("div", { class: "row" },
      h("button", { class: "btn primary grow", type: "submit" }, d ? "Save" : "Add"),
      d && h("button", {
        class: "btn danger", type: "button",
        onclick: async () => {
          if (!confirm(`Delete ${d.name} and all of its ratings?`)) return;
          if (await run(store.deleteDrink(d.id, photosOf(d).map((ph) => ph.id)), "Deleted")) { closeSheet("#form"); closeSheet("#detail"); }
        },
      }, "Delete")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fields = {
      listId: list.id,
      name: $("#f-name").value.trim(),
      flavor: $("#f-flavor").value.trim(),
      vibe: list.hasVibe ? $("#f-vibe").value.trim() : "",
      where: hasWhere(list) ? $("#f-where").value.trim() : "",
      carbonated: hasCarb && form.querySelector("input[name=carb]:checked").value === "true",
    };
    if (!fields.name) { toast("Add a name."); return; }
    const id = d ? d.id : newId();
    if (!d) {
      try {
        const review = { by: readAnalyst(), rating: readRating(scaleOf(list)), again: readAgain(), date: $("#f-date").value, text: $("#f-text").value.trim(), at: Date.now() };
        fields.createdAt = Date.now();
        fields.reviews = { [newId()]: review };
      } catch (e) { toast(e.message); return; }
    }
    lock(form, true);
    const photo = !d && $("#f-photo").files[0];
    const ok = await run(store.saveDrink(id, fields), d ? "Saved" : "Added");
    if (ok && photo) await addPhotoTo(id, photo);
    lock(form, false);
    if (ok) closeSheet("#form");
  });
  openSheet("#form", sheetHead(d ? "Edit details" : "New in " + list.name, "#form"), form);
}

function lock(form, on) {
  for (const b of form.querySelectorAll("button")) b.disabled = on;
}

function openMenu() {
  const nameIn = h("input", { type: "text", value: me.name, placeholder: "Example: Kenbo", maxlength: "20" });
  nameIn.addEventListener("change", () => { me.name = nameIn.value.trim(); toast("Saved on this phone"); });
  const listForm = h("form", { class: "form" },
    field("New list name", h("input", { id: "l-name", type: "text", required: true, maxlength: "60", placeholder: "Example: Tacos" })),
    h("div", { class: "row tight" },
      field("Lowest rating", h("input", { id: "l-min", type: "number", inputmode: "decimal", value: 1, required: true })),
      field("Highest rating", h("input", { id: "l-max", type: "number", inputmode: "decimal", value: 5, required: true }))),
    h("label", { class: "check" }, h("input", { id: "l-carb", type: "checkbox" }), "Include a Carbonated yes/no"),
    h("label", { class: "check" }, h("input", { id: "l-where", type: "checkbox" }), "Include Where you had it"),
    h("label", { class: "check" }, h("input", { id: "l-vibe", type: "checkbox" }), "Include a Vibe field"),
    h("button", { class: "btn", type: "submit" }, "Add list"));
  listForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const id = newId();
    const fields = { name: $("#l-name").value.trim(), nameLabel: "Name", subLabel: "Notes", hasCarb: $("#l-carb").checked, hasVibe: $("#l-vibe").checked, hasWhere: $("#l-where").checked, order: Date.now() };
    fields.min = Number($("#l-min").value); fields.max = Number($("#l-max").value);
    if (!fields.name) return;
    if (!(fields.max > fields.min)) { toast("Highest rating needs to be above the lowest."); return; }
    if (await run(store.saveList(id, fields), "List added")) {
      ui.listId = id; localStorage.setItem("dt-list", id);
      closeSheet("#form"); renderHome();
    }
  });
  openSheet("#form", sheetHead("Menu", "#form"),
    h("div", { class: "form" },
      field("Your name on this phone", nameIn),
      h("hr"), listForm, h("hr"),
      mode === "cloud"
        ? h("button", { class: "btn", onclick: async () => { triedLink = true; closeSheet("#form"); await store.signOut(); } }, "Sign out")
        : h("p", { class: "hint" }, "Preview mode. Changes stay on this device until the shared database is connected.")));
}

// ---------------------------------------------------------------- login
function showLogin(show) {
  $("#login").hidden = !show;
  $("#main").hidden = show;
}
// The link each person gets ends in #k=<key>&me=<name>. The key signs the phone in, so nobody types a login.
const linkParams = new URLSearchParams(location.hash.slice(1));
const linkKey = linkParams.get("k") || "";
if (linkParams.get("me") && !me.name) me.name = linkParams.get("me").slice(0, 20);
let triedLink = false;

async function signInWithKey(key, fromLink) {
  try {
    await store.signIn(key);
  } catch (e) {
    console.error(e);
    showLogin(true);
    const code = (e && e.code) || "";
    const why = code === "auth/network-request-failed" ? "No connection. Try again."
      : code === "auth/operation-not-allowed" || code === "auth/configuration-not-found" ? "Setup is not finished: Email/Password sign-in is not switched on in Firebase."
      : code === "auth/invalid-credential" || code === "auth/user-not-found" || code === "auth/wrong-password" || code === "auth/invalid-login-credentials"
        ? (fromLink ? "This link's key was not accepted. The tracker login may not be set up yet, or the link is out of date." : "That key was not accepted.")
      : "Could not open the tracker (" + (code || "unknown problem") + ").";
    $("#login-why").textContent = why;
    toast(fromLink ? "This link did not work." : "That key did not work.");
  }
}
function wireLogin() {
  $("#login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = $("#login-btn");
    btn.disabled = true;
    await signInWithKey($("#login-key").value.trim(), false);
    btn.disabled = false;
  });
}

// ---------------------------------------------------------------- start
async function start() {
  $("#search").addEventListener("input", (e) => { ui.query = e.target.value; renderHome(); });
  $("#sort").value = ui.sort;
  $("#sort").addEventListener("change", (e) => { ui.sort = e.target.value; localStorage.setItem("dt-sort", ui.sort); renderHome(); });
  $("#fab").addEventListener("click", () => openDrinkForm(null));
  $("#menu").addEventListener("click", openMenu);
  $("#detail").addEventListener("close", () => { ui.openDrink = null; });
  for (const dlg of document.querySelectorAll("dialog")) {
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  }
  $("#demo-flag").hidden = mode !== "demo";
  wireLogin();

  try {
    store = await openStore();
  } catch (e) {
    console.error(e);
    $("#cards").replaceChildren(h("p", { class: "empty" }, "Could not connect to the database. Check the Firebase settings."));
    return;
  }
  store.onAuth((user) => {
    if (!user) {
      data = { ready: false, lists: [], drinks: [] };
      if (linkKey && !triedLink) { triedLink = true; signInWithKey(linkKey, true); return; }
      if (!linkKey) $("#login-why").textContent = "This link is missing its key. Open the full link you were sent.";
      showLogin(true);
      return;
    }
    showLogin(false);
    renderHome();
    store.subscribe((snap) => {
      data = snap;
      renderHome();
      renderDetail(false);
    }, (err) => {
      console.error(err);
      $("#cards").replaceChildren(h("p", { class: "empty" },
        err && err.code === "permission-denied"
          ? "The database turned this phone away. Check the database rules."
          : "Lost the connection to the database. Pull down to reload."));
    });
  });
}
start();
