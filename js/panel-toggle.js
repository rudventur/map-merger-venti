// ═══════════════════════════════════════════════════════════════
//  panel-toggle.js — one hide / show pattern for every Snout First panel
//
//  Every panel gets the same three things:
//    1. a header strip (.sf-phead) with its name (.sf-ptitle) and, at the
//       end, the same toggle button (.sf-ptoggle: chevron + "hide"/"show")
//    2. when hidden, a small tab (.sf-ptab) at the panel's edge to bring it
//       back (the side panels' edge tabs, the tab under the top bar), or the
//       panel's own header when the panel collapses to its header
//    3. its open / hidden choice remembered on this device (localStorage,
//       STORE_KEY below), unless the panel opts out (pop-overs do)
//
//  Markup (no inline onclick needed; one delegated listener below):
//    <div class="sf-phead">
//      <span class="sf-ptitle">📊 STATS</span>
//      <button class="sf-ptoggle" type="button" data-panel-toggle="stats">
//        <span class="sf-pt-icon"></span><span class="sf-pt-label"></span>
//      </button>
//    </div>
//    <div class="sf-pbody">…what hides…</div>
//
//  Register once the panel exists:
//    sfPanels.register({ id: 'stats', el: '#sfStats', label: 'the stats', side: 'top' });
//  Options:
//    side      'top' | 'left' | 'right' | 'bottom' picks the chevrons
//              (▲▼ / ◀▶ / ▶◀ / ▼▲); may be a function (a column on wide
//              screens that becomes a bottom sheet on phones)
//    remember  false = never saved (pop-overs such as Trail and Pack)
//    open      starting state when nothing is saved (default true)
//    read()    how to tell whether the panel is open (default: no
//              .sf-panel-collapsed class on el)
//    apply(o)  how to open / hide it (default: toggles .sf-panel-collapsed
//              on el, which hides its .sf-pbody)
//  Every change also sets body.sf-hidden-<id> while the panel is hidden,
//  so page CSS can react (for example the top bar frees its height).
//
//  THREE SIZES (levels: true, added 2026-12-12). Instead of hide / show, the toggle
//  cycles  full → icon + title → icon only → full  (SIZE_NEXT below flips the order):
//    full   everything       title  the header only (el gets .sf-panel-title)
//    icon   hidden like before (.sf-panel-collapsed / apply(false), body.sf-hidden-<id>)
//  body.sf-size-<id>-title is set at title size. Saved as true | 'title' | 'icon'.
//  BACK BUTTON (back: true, or a function that returns true when it applies):
//  while the panel is open, the Back button closes it (needs rvView.backPush from
//  rvView.js; without it the panel simply has no Back behaviour).
//
//  Public: window.sfPanels — register, toggle, set, setSize, size, isOpen, sync,
//  saved, save, STORE_KEY.
// ═══════════════════════════════════════════════════════════════

(function () {

const STORE_KEY = 'sf_panels';          // { panelId: true (open) | false (hidden) }
const ICONS = {
  top:   { open: '▲', closed: '▼' },
  left:  { open: '◀', closed: '▶' },
  right: { open: '▶', closed: '◀' },
  bottom: { open: '▼', closed: '▲' }
};
const panels = {};

// ── Remembered choices (this device only) ──
function loadAll() {
  try { const v = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); return (v && typeof v === 'object') ? v : {}; }
  catch (e) { return {}; }
}
function saved(id, fallback) {
  const v = loadAll()[id];
  return typeof v === 'boolean' ? v : fallback;
}
function save(id, open) {
  const all = loadAll();
  all[id] = !!open;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch (e) {}
}

// Sizes (levels panels): 'full' | 'title' | 'icon'. Older saves: false → icon, 'small' → title.
const SIZE_NEXT = { full: 'title', title: 'icon', icon: 'full' };
const SIZE_LABEL = {
  full:  { icon: '▣', label: 'full',  words: 'full size',      next: 'icon and title' },
  title: { icon: '▭', label: 'title', words: 'icon and title', next: 'the icon only' },
  icon:  { icon: '◻', label: 'icon',  words: 'icon only',      next: 'full size' }
};
function savedSize(id, fallback) {
  const v = loadAll()[id];
  if (v === false || v === 'icon' || v === 'hidden') return 'icon';
  if (v === 'title' || v === 'small') return 'title';
  if (v === true) return 'full';
  return fallback || 'full';
}
function saveSize(id, size) {
  const all = loadAll();
  all[id] = size === 'full' ? true : size;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch (e) {}
}

// ── State ──
function elOf(p) { return typeof p.el === 'string' ? document.querySelector(p.el) : p.el; }
function isOpen(id) {
  const p = panels[id];
  if (!p) return false;
  if (p.levels) return p.size !== 'icon';
  if (p.read) return !!p.read();
  const el = elOf(p);
  return !!el && !el.classList.contains('sf-panel-collapsed');
}
function defaultApply(p, open) {
  const el = elOf(p);
  if (el) el.classList.toggle('sf-panel-collapsed', !open);
}
function set(id, open, opts) {
  const p = panels[id];
  if (!p) return;
  open = !!open;
  if (p.levels) { setSize(id, open ? 'full' : 'icon', opts); return; }
  if (p.apply) p.apply(open); else defaultApply(p, open);
  if (p.remember !== false && !(opts && opts.noSave)) save(id, open);
  sync(id);
}
function setSize(id, size, opts) {
  const p = panels[id];
  if (!p || !SIZE_NEXT[size]) return;
  p.size = size;
  const open = size !== 'icon';
  if (p.apply) p.apply(open); else defaultApply(p, open);
  const el = elOf(p);
  if (el) el.classList.toggle('sf-panel-title', size === 'title');
  document.body.classList.toggle('sf-size-' + id + '-title', size === 'title');
  if (p.remember !== false && !(opts && opts.noSave)) saveSize(id, size);
  sync(id);
}
function toggle(id) {
  const p = panels[id];
  if (p && p.levels) { setSize(id, SIZE_NEXT[p.size || 'full']); return; }
  set(id, !isOpen(id));
}

// Back button: close an open panel instead of leaving the page (rvView.backPush, see rvView.js)
function backSync(id) {
  const p = panels[id];
  if (!p || !p.back || !window.rvView || !rvView.backPush || p._booting) return;
  const wants = typeof p.back === 'function' ? !!p.back() : true;
  if (isOpen(id) && wants && !p._back) {
    p._back = rvView.backPush(() => { p._back = 0; set(id, false); });
  } else if ((!isOpen(id) || !wants) && p._back) {
    const b = p._back; p._back = 0; rvView.backDrop(b);
  }
}

// Bring every toggle for this panel (header button, edge tab) up to date.
function sync(id) {
  const p = panels[id];
  if (!p) return;
  const open = isOpen(id);
  const icons = ICONS[typeof p.side === 'function' ? p.side() : p.side] || ICONS.top;
  const el = elOf(p);
  document.querySelectorAll('[data-panel-toggle="' + id + '"]').forEach(b => {
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (el && el.id) b.setAttribute('aria-controls', el.id);
    b.title = (open ? 'Hide ' : 'Show ') + p.label;
    b.classList.toggle('sf-pt-open', open);
    const icon = b.querySelector('.sf-pt-icon');
    if (icon) icon.textContent = open ? icons.open : icons.closed;
    const label = b.querySelector('.sf-pt-label');
    if (label) label.textContent = open ? (label.dataset.open || 'hide') : (label.dataset.closed || 'show');
    if (p.levels) {   // three sizes: the header button shows the size it is at and says what a click does
      const L = SIZE_LABEL[p.size || 'full'];
      b.title = 'Showing ' + L.words + ' (' + p.label + '). Click for ' + L.next + '.';
      b.setAttribute('data-explain', 'Showing ' + L.words + ' (' + p.label + '). Each click goes full, then icon and title, then icon only, then full again. Your choice is remembered on this device.');
      if (!b.classList.contains('sf-ptab')) {   // edge tabs keep their chevron and "show" words
        if (icon) icon.textContent = L.icon;
        if (label) label.textContent = L.label;
      }
    }
  });
  document.body.classList.toggle('sf-hidden-' + id, !open);
  backSync(id);
}

function register(cfg) {
  if (!cfg || !cfg.id) return;
  const p = Object.assign({ side: 'top', label: 'this panel', remember: true, open: true }, cfg);
  panels[p.id] = p;
  // Panels with their own state (read/apply) restore themselves; the rest
  // start the way they were left on this device.
  p._booting = true;   // no Back step for the state a panel starts in
  if (p.levels) setSize(p.id, p.remember !== false ? savedSize(p.id, p.open === false ? 'icon' : 'full') : (p.open === false ? 'icon' : 'full'), { noSave: true });
  else if (!p.read) set(p.id, p.remember !== false ? saved(p.id, p.open) : p.open, { noSave: true });
  else sync(p.id);
  p._booting = false;
}

// One listener for every toggle button and tab on the page.
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-panel-toggle]');
  if (!b || !panels[b.dataset.panelToggle]) return;
  e.preventDefault();
  toggle(b.dataset.panelToggle);
});
// Toggles that are not real buttons (role="button") open with Enter or Space too.
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const b = e.target.closest && e.target.closest('[data-panel-toggle]');
  if (!b || b.tagName === 'BUTTON' || !panels[b.dataset.panelToggle]) return;
  e.preventDefault();
  toggle(b.dataset.panelToggle);
});

// ── Shared look (colours come from the page; override with the CSS variables) ──
function injectStyle() {
  if (document.getElementById('sfPanelStyle')) return;
  const css = `
    .sf-ptitle {
      font-family: 'Press Start 2P', monospace; font-size: .5rem; letter-spacing: 1px;
      color: var(--sf-panel-text, #ffcc66); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .sf-ptitle b { font-family: 'VT323', monospace; font-size: .85rem; color: #88cc44; font-weight: normal; margin-left: 4px; letter-spacing: 0; }
    .sf-ptoggle {
      margin-left: auto; flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px;
      background: none; border: 1px solid var(--sf-panel-accent, #cc8833); color: var(--sf-panel-text, #ffcc66);
      border-radius: 6px; cursor: pointer; font-family: 'VT323', monospace; font-size: .9rem;
      line-height: 1.2; padding: 1px 8px; white-space: nowrap;
    }
    .sf-ptoggle:hover, .sf-ptoggle:focus-visible { background: var(--sf-panel-accent, #cc8833); color: var(--sf-panel-ink, #1a120a); outline: none; }
    .sf-pt-icon { font-size: .7rem; }
    .sf-ptab {
      background: var(--sf-panel-accent, #cc8833); color: var(--sf-panel-ink, #1a120a);
      border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px;
      font-family: 'VT323', monospace; font-size: .9rem; user-select: none; padding: 0;
    }
    .sf-ptab:hover, .sf-ptab:focus-visible { filter: brightness(1.15); outline: none; }
    .sf-panel-collapsed > .sf-pbody { display: none; }
    .sf-panel-title > .sf-pbody { display: none; }
  `;
  const style = document.createElement('style');
  style.id = 'sfPanelStyle';
  style.textContent = css;
  document.head.appendChild(style);
}
injectStyle();

window.sfPanels = { register, toggle, set, setSize, size: id => (panels[id] && panels[id].size) || (isOpen(id) ? 'full' : 'icon'), isOpen, sync, saved, save, STORE_KEY };

})();
