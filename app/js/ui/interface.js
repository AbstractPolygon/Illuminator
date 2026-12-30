// Settings > Interface: how much of the app shows. "I use the app for" (an answer: Photographer, Content creator, ...) and "Show" (Essentials, Core, Expanded,
// Everything) pick which panels, sections, controls, choices and models show; Sections turns whole sections on or off by hand (both dropdowns then read Custom,
// until an answer is picked again). Nothing chosen: everything shows. The choice is kept in this browser (or desktop app).
//
// app/interface.json (made from the onboarding builder by scripts/interface-sync.mjs) says where each entry is in the page and from which level it shows for each
// answer (-1: not for that answer); what app/js/extra.js adds is joined to it (EXTRA.interfaceData). A hidden entry gets the class iface-off (display: none),
// apart from the page's own hidden, so the code that shows and hides controls for a photo keeps working. The Settings button and this tab never hide.
// Also here: the Settings dialog's tabs (General, Interface, Models).
import { tr } from '../i18n.js';
import { EXTRA } from '../extra.js';

const KEY = 'illuminator.interface';
const WELCOME_KEY = 'illuminator.welcomeDone';
// The answers' pictures (the onboarding builder's), and a level's: a page with more lines the more tools show.
const ICONS = {
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.6"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.2"/><path d="M10.6 9.2v5.6l4.4-2.8z"/><path d="M10.5 18.6h3"/>',
  keys: '<path d="M4 17C8 17 8 7 12 7s4 10 8 10"/><path d="M4 15.2 5.8 17 4 18.8 2.2 17z"/><path d="M12 5.2 13.8 7 12 8.8 10.2 7z"/><path d="M20 15.2 21.8 17 20 18.8 18.2 17z"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M15.8 14.2c2.4-.3 4.3 1.2 4.8 4.3"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  aperture: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5l3.2 7.4M20.1 9.4l-8 .9M17.3 18.6l-4.8-6.5M6.7 18.6l3.2-7.4M3.9 9.4l6.4 4.8M9.5 3.9 12 12"/>',
};
const svg = (inner) => `<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const levelIcon = (i) => svg(`<rect x="4" y="3" width="16" height="18" rx="2"/>${[0, 1, 2, 3].map((r) => `<path d="M7.5 ${6.8 + r * 3.5}h9" opacity="${r <= i ? 1 : 0.2}"/>`).join('')}`);
const OFF = 'iface-off';

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    // (Local Adjustments was a panel, and is a section of Retouch now)
    if (s && Array.isArray(s.custom) && s.custom.includes('p:local-adjustments')) s.custom = [...new Set([...s.custom.filter((x) => x !== 'p:local-adjustments'), 'p:retouch', 's:retouch/local-adjustments'])];
    if (s && typeof s === 'object') return { purpose: typeof s.purpose === 'string' ? s.purpose : null, level: Number.isInteger(s.level) ? s.level : 1, custom: Array.isArray(s.custom) ? s.custom : null };
  } catch {
    // (nothing kept)
  }
  return { purpose: null, level: 1, custom: null };
}

function keep(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // (kept for this session only)
  }
}

// Which groups of the Sections list are unfolded (a panel's id, or ':other').
const OPEN_KEY = 'illuminator.interfaceOpen';
function readOpen() {
  try {
    const a = JSON.parse(localStorage.getItem(OPEN_KEY) || '[]');
    return new Set(Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
function keepOpen(set) {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...set]));
  } catch {
    // (kept for this session only)
  }
}

// The Settings dialog's tabs.
function initTabs($) {
  const tabs = ['general', 'interface', 'models'];
  const pick = (name) => {
    for (const t of tabs) {
      $(`settings-tab-${t}`).setAttribute('aria-selected', String(t === name));
      $(`settings-tab-${t}`).tabIndex = t === name ? 0 : -1;
      $(`settings-${t}`).hidden = t !== name;
    }
  };
  tabs.forEach((t, i) => {
    const b = $(`settings-tab-${t}`);
    b.onclick = () => pick(t);
    b.onkeydown = (e) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = tabs[(i + step + tabs.length) % tabs.length];
      pick(next);
      $(`settings-tab-${next}`).focus();
    };
  });
  pick('general');
}

// Joins app/interface.json and what app/js/extra.js adds.
function join(data, extra) {
  if (!extra) return data;
  const boxes = { ...data.boxes };
  for (const [id, b] of Object.entries(extra.boxes || {})) boxes[id] = boxes[id] ? { ...boxes[id], ...(b.at && !boxes[id].at ? { at: b.at } : {}), leaves: [...boxes[id].leaves, ...b.leaves] } : b;
  const sections = data.sections.map((s) => (extra.subs && extra.subs[s.id] ? { ...s, subs: [...s.subs, ...extra.subs[s.id]] } : s));
  // (a section only this build has: after the panels, or with the sidebar's areas)
  for (const s of extra.sections || []) {
    const at = s.other ? sections.length : sections.findIndex((x) => x.other);
    sections.splice(at < 0 ? sections.length : at, 0, s);
  }
  return { ...data, sections, boxes, leaves: { ...data.leaves, ...(extra.leaves || {}) } };
}

export async function initInterface({ $ }) {
  initTabs($);
  const get = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [base, extra] = await Promise.all([get(new URL('../../interface.json', import.meta.url)), EXTRA && EXTRA.interfaceData ? EXTRA.interfaceData().catch(() => null) : null]);
  if (!base) return null;
  const data = join(base, extra);
  const purposes = data.purposes.filter((p) => !p.pro || EXTRA);
  const index = new Map(data.purposes.map((p, i) => [p.id, i]));
  let choice = load();
  if (choice.purpose && !index.has(choice.purpose)) choice = { purpose: null, level: 1, custom: null };

  // the section (and section within a panel) each entry is in: what the Sections list turns on and off
  const sectionOf = new Map();
  for (const s of data.sections) {
    if (s.other) {
      sectionOf.set(s.id, [s.id]);
      continue;
    }
    const top = data.boxes[s.id] ? data.boxes[s.id].leaves : data.leaves[s.id] ? [s.id] : [];
    for (const l of top) sectionOf.set(l, [s.id]);
    for (const u of s.subs || []) for (const l of (data.boxes[u] && data.boxes[u].leaves) || (data.leaves[u] ? [u] : [])) sectionOf.set(l, [s.id, u]);
  }
  const leavesOf = (id) => (data.boxes[id] ? data.boxes[id].leaves : data.leaves[id] ? [id] : []);

  // what the answer and level show
  const byAnswer = (id) => {
    if (!choice.purpose) return true;
    const lv = data.leaves[id].lv[index.get(choice.purpose)];
    return lv >= 0 && lv <= choice.level;
  };
  // the sections the answer shows (any entry in them shows)
  const presetSections = () => {
    const on = new Set();
    for (const s of data.sections) {
      if (leavesOf(s.id).some(byAnswer)) on.add(s.id);
      for (const u of s.subs || []) if (leavesOf(u).some(byAnswer)) on.add(u);
    }
    return on;
  };
  const shown = (id) => {
    if (!choice.custom) return byAnswer(id);
    const secs = sectionOf.get(id);
    if (!secs) return byAnswer(id);
    const on = new Set(choice.custom);
    if (!secs.every((x) => on.has(x))) return false;
    // (a section turned on by hand that the answer hides entirely: all of it)
    const own = secs[secs.length - 1];
    return byAnswer(id) || !leavesOf(own).some(byAnswer);
  };

  const targets = (at) => {
    const out = [];
    for (const [sel, up] of at || []) {
      let found;
      try {
        found = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of found) {
        const t = up ? el.closest(up) : el;
        if (t && !t.closest('#settings-interface') && t.id !== 'settings-btn') out.push(t);
      }
    }
    return out;
  };
  let showing = new Map();
  function apply() {
    // (nothing chosen: everything shows)
    if (!choice.purpose && !choice.custom) {
      showing = new Map();
      for (const el of document.querySelectorAll(`.${OFF}`)) el.classList.remove(OFF);
      return;
    }
    showing = new Map(Object.keys(data.leaves).map((id) => [id, shown(id)]));
    const marks = new Map();
    const mark = (els, on) => {
      for (const el of els) marks.set(el, (marks.get(el) || false) || on);
    };
    for (const [id, l] of Object.entries(data.leaves)) mark(targets(l.at), showing.get(id));
    for (const b of Object.values(data.boxes)) if (b.at) mark(targets(b.at), b.leaves.some((x) => showing.get(x)));
    for (const el of document.querySelectorAll(`.${OFF}`)) if (!marks.has(el)) el.classList.remove(OFF);
    for (const [el, on] of marks) el.classList.toggle(OFF, !on);
  }

  // ---- the Interface tab
  const purposeSel = $('interface-purpose');
  const levelSel = $('interface-level');
  const list = $('interface-sections');
  const OTHER = ':other';
  const openGroups = readOpen();
  // (a panel's sections, in the page's order)
  const inOrder = (ids) => {
    const where = new Map(ids.map((id) => [id, targets((data.boxes[id] || data.leaves[id] || {}).at)[0]]));
    return [...ids].sort((a, b) => (where.get(a) && where.get(b) && where.get(a) !== where.get(b) ? (where.get(a).compareDocumentPosition(where.get(b)) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1) : 0));
  };
  const headingOf = (id) => {
    const b = data.boxes[id] || data.leaves[id];
    for (const el of targets(b && b.at)) {
      const h = el.querySelector(':scope > summary h2, :scope > summary h3, :scope > summary');
      if (h && h.textContent.trim()) return h.textContent.replace(/\s+/g, ' ').trim();
    }
    return id.replace(/^.*[:/]/, '').replace(/-/g, ' ');
  };
  function render() {
    const custom = !!choice.custom;
    purposeSel.replaceChildren(
      new Option(tr('interface_custom'), ''),
      ...purposes.map((p) => new Option(tr(`interface_purpose_${p.id}`), p.id)),
    );
    purposeSel.value = custom ? '' : choice.purpose || '';
    purposeSel.title = choice.purpose && !custom ? tr(`interface_purpose_${choice.purpose}_desc`) : tr('interface_purpose_title');
    levelSel.replaceChildren(
      ...Array.from({ length: data.levels }, (_, i) => new Option(tr(`interface_level_${i}`), String(i))),
      ...(custom ? [new Option(tr('interface_custom'), 'custom')] : []),
    );
    levelSel.value = custom ? 'custom' : String(choice.level);
    levelSel.disabled = !choice.purpose;
    const on = custom ? new Set(choice.custom) : choice.purpose ? presetSections() : null;
    const row = (id, name, depth, parent = null) => {
      const label = Object.assign(document.createElement('label'), { className: `check interface-section${depth ? ' sub' : ''}` });
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: on ? on.has(id) : true });
      box.dataset.section = id;
      if (parent) box.dataset.parent = parent;
      label.append(box, document.createTextNode(` ${name}`));
      return label;
    };
    // (a panel with subsections, and Other areas, fold: a chevron beside them; folded by default, the open ones remembered)
    const group = (key, head, kids) => {
      const open = openGroups.has(key);
      const chevron = Object.assign(document.createElement('button'), { type: 'button', className: 'interface-chevron' });
      chevron.dataset.group = key;
      chevron.setAttribute('aria-expanded', String(open));
      chevron.setAttribute('aria-label', tr(open ? 'interface_fold' : 'interface_unfold', { name: head.textContent.trim() }));
      chevron.title = chevron.getAttribute('aria-label');
      const top = Object.assign(document.createElement('div'), { className: 'interface-group-head' });
      top.append(chevron, head);
      const body = Object.assign(document.createElement('div'), { className: 'interface-group-body', hidden: !open });
      body.append(...kids);
      const g = Object.assign(document.createElement('div'), { className: 'interface-group' });
      g.append(top, body);
      return g;
    };
    const rows = [];
    const others = data.sections.filter((s) => s.other);
    for (const s of data.sections.filter((x) => !x.other)) {
      const head = row(s.id, headingOf(s.id), 0);
      if (!(s.subs || []).length) {
        head.classList.add('no-subs');
        rows.push(head);
      } else rows.push(group(s.id, head, inOrder(s.subs).map((u) => row(u, headingOf(u), 1, s.id))));
    }
    if (others.length) {
      const head = Object.assign(document.createElement('p'), { className: 'interface-other', textContent: tr('interface_other_areas') });
      rows.push(group(OTHER, head, others.map((s) => row(s.id, tr(s.key), 1))));
    }
    list.replaceChildren(...rows);
    // (a panel partly on: its box shows a dash)
    for (const box of list.querySelectorAll('input[data-section]')) {
      const kids = list.querySelectorAll(`input[data-parent="${box.dataset.section}"]`);
      if (box.checked && kids.length && [...kids].some((k) => !k.checked)) box.indeterminate = true;
    }
  }
  function changed() {
    keep(choice);
    render();
    apply();
  }
  purposeSel.onchange = () => {
    // (Custom from an answer keeps what shows, for the Sections boxes to change)
    if (!purposeSel.value) choice = { ...choice, custom: choice.custom || (choice.purpose ? [...presetSections()] : null) };
    else choice = { ...choice, purpose: purposeSel.value, custom: null };
    changed();
  };
  levelSel.onchange = () => {
    if (levelSel.value === 'custom') return;
    choice = { ...choice, level: Number(levelSel.value), custom: null };
    changed();
  };
  list.onclick = (e) => {
    const chevron = e.target.closest('button[data-group]');
    if (!chevron) return;
    const key = chevron.dataset.group;
    if (openGroups.has(key)) openGroups.delete(key);
    else openGroups.add(key);
    keepOpen(openGroups);
    render();
    list.querySelector(`button[data-group="${CSS.escape(key)}"]`)?.focus();
  };
  list.onchange = (e) => {
    const box = e.target.closest('input[data-section]');
    if (!box) return;
    const on = choice.custom ? new Set(choice.custom) : choice.purpose ? presetSections() : new Set(data.sections.flatMap((s) => [s.id, ...(s.subs || [])]));
    const id = box.dataset.section;
    const s = data.sections.find((x) => x.id === id);
    if (box.checked) {
      on.add(id);
      if (box.dataset.parent) on.add(box.dataset.parent);
      else for (const u of (s && s.subs) || []) on.add(u);
    } else {
      on.delete(id);
      for (const u of (s && s.subs) || []) on.delete(u);
    }
    choice = { ...choice, custom: [...on] };
    changed();
  };
  $('interface-everything').onclick = () => {
    choice = { purpose: null, level: choice.level, custom: null };
    changed();
  };

  // ---- the welcome popups: at the first start (and from Show welcome screens again), what the app is used for, then how many tools to see; Skip keeps every tool
  const welcome = $('welcome-dialog');
  const pick = { purpose: null, level: null };
  const card = (html, label, desc, pressed, onPick) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'welcome-card' });
    b.setAttribute('aria-pressed', String(pressed));
    b.innerHTML = html;
    b.append(Object.assign(document.createElement('span'), { className: 'welcome-label', textContent: label }));
    if (desc) b.append(Object.assign(document.createElement('span'), { className: 'welcome-desc', textContent: desc }));
    b.onclick = onPick;
    b.ondblclick = () => (pick.level === null ? $('welcome-next') : $('welcome-start')).click();
    return b;
  };
  function step(n) {
    $('welcome-step-1').hidden = n !== 1;
    $('welcome-step-2').hidden = n !== 2;
    welcome.querySelectorAll('.welcome-dots i').forEach((d, i) => d.classList.toggle('on', i === n - 1));
    $('welcome-purposes').replaceChildren(...purposes.map((p) => card(svg(ICONS[p.icon] || ICONS.star), tr(`interface_purpose_${p.id}`), tr(`interface_purpose_${p.id}_desc`), p.id === pick.purpose, () => {
      pick.purpose = p.id;
      step(1);
    })));
    $('welcome-levels').replaceChildren(...Array.from({ length: data.levels }, (_, i) => card(levelIcon(i), tr(`interface_level_${i}`), tr(`interface_level_${i}_desc`), i === pick.level, () => {
      pick.level = i;
      step(2);
    })));
    $('welcome-next').disabled = !pick.purpose;
    $('welcome-start').disabled = pick.level === null;
    // (the card picked keeps the focus; a new step starts on its first card)
    const cards = n === 1 ? $('welcome-purposes') : $('welcome-levels');
    const on = cards.querySelector('[aria-pressed=true]') || cards.firstElementChild;
    if (on && welcome.open && !cards.contains(document.activeElement)) on.focus();
  }
  const done = () => {
    try {
      localStorage.setItem(WELCOME_KEY, '1');
    } catch {
      // (asked again next time)
    }
    welcome.close();
  };
  function openWelcome() {
    pick.purpose = choice.purpose;
    pick.level = choice.purpose ? choice.level : null;
    welcome.showModal();
    step(1);
    const first = $('welcome-purposes').querySelector('[aria-pressed=true]') || $('welcome-purposes').firstElementChild;
    if (first) first.focus();
  }
  $('welcome-next').onclick = () => step(2);
  $('welcome-back').onclick = () => step(1);
  $('welcome-skip').onclick = () => {
    choice = { purpose: null, level: choice.level, custom: null };
    changed();
    done();
  };
  $('welcome-start').onclick = () => {
    choice = { purpose: pick.purpose, level: pick.level, custom: null };
    changed();
    done();
  };
  // (Escape: as Skip, without changing what shows)
  welcome.addEventListener('cancel', () => {
    try {
      localStorage.setItem(WELCOME_KEY, '1');
    } catch {
      // (asked again next time)
    }
  });
  $('interface-welcome').onclick = () => {
    if ($('settings-dialog').open) $('settings-dialog').close();
    openWelcome();
  };

  render();
  apply();
  let seen = false;
  try {
    seen = localStorage.getItem(WELCOME_KEY) === '1' || localStorage.getItem(KEY) !== null;
  } catch {
    seen = true;
  }
  // (not under automated tests and scripted renders, as Settings' models note)
  if (!seen && (!navigator.webdriver || window.__showWelcome) && purposes.length) openWelcome();
  // (rows and choices the page adds later, such as a model's when it is downloaded, are hidden too)
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      apply();
    }, 250);
  }).observe(document.body, { childList: true, subtree: true });
  return { apply, choice: () => ({ ...choice }), shown: (id) => showing.get(id) !== false };
}
