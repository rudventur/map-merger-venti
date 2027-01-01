// Nearby public transport times, shown at the closest map zoom.
(function () {
  const API = 'https://api.tfl.gov.uk';
  const MIN_ZOOM = 18.5;
  const REFRESH = 60000;
  const cats = [
    { key: 'train', label: '🚆 Trains' },
    { key: 'bus', label: '🚌 Buses' },
    { key: 'tube', label: '🚇 Tube & tram' },
    { key: 'other', label: '⛴️ Boats & more' }
  ];
  const style = document.createElement('style');
  style.textContent = `
    #nearbyTransit { position:fixed; left:42px; top:136px; width:min(390px,calc(100vw - 94px));
      max-height:calc(100dvh - 310px); z-index:850; display:flex; flex-direction:column;
      background:rgba(8,12,12,.95); color:#f2f2f2; border:1px solid #00ff88; border-radius:10px;
      font:14px/1.35 Arial,sans-serif; box-shadow:0 4px 18px rgba(0,0,0,.5); box-sizing:border-box; }
    #nearbyTransit[hidden], #nearbyTransit [hidden] { display:none !important; }
    #nearbyTransit * { box-sizing:border-box; }
    #nearbyTransit .nt-head { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 8px 6px 10px; }
    #nearbyTransit .nt-title { font-weight:bold; color:#00ff88; }
    #nearbyTransit button { font:inherit; color:#fff; background:#18221e; border:1px solid #466;
      border-radius:6px; min-height:34px; padding:5px 9px; cursor:pointer; }
    #nearbyTransit button:focus-visible, #nearbyTransit a:focus-visible { outline:2px solid #ffe600; outline-offset:1px; }
    #nearbyTransit .nt-tabs { display:flex; flex-wrap:nowrap; overflow-x:auto; gap:4px; padding:0 8px 6px; }
    #nearbyTransit .nt-tabs button { flex:1 0 auto; padding:4px 6px; font-size:12px; white-space:nowrap; }
    #nearbyTransit .nt-tabs button[aria-pressed="true"] { background:#064b2d; border-color:#00ff88; }
    #nearbyTransit .nt-head, #nearbyTransit .nt-tabs, #nearbyTransit .nt-foot { flex-shrink:0; }
    #nearbyTransit .nt-body { flex:1 1 auto; overflow-y:auto; overscroll-behavior:contain; padding:0 10px 8px; min-height:0; }
    #nearbyTransit .nt-stop { border-top:1px solid #304039; padding:7px 0; }
    #nearbyTransit .nt-name { font-weight:bold; display:flex; justify-content:space-between; gap:8px; overflow-wrap:anywhere; }
    #nearbyTransit .nt-name button { background:none; border:0; padding:0; text-align:left; font-weight:bold; }
    #nearbyTransit .nt-distance { flex:none; color:#bbb; font-weight:normal; font-size:12px; align-self:center; }
    #nearbyTransit .nt-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px; margin-top:5px; overflow-wrap:anywhere; }
    #nearbyTransit .nt-time { color:#ffe600; white-space:nowrap; }
    #nearbyTransit .nt-sub { color:#bbb; font-size:12px; grid-column:1/-1; margin-top:-5px; }
    #nearbyTransit .nt-muted { color:#ccc; font-size:13px; margin:6px 0; }
    #nearbyTransit .nt-foot { border-top:1px solid #304039; padding-top:6px; font-size:12px; color:#bbb; display:flex; justify-content:space-between; gap:8px; align-items:center; }
    #nearbyTransit a { color:#8ed8ff; }
    #nearbyTransit.nt-collapsed { width:auto; }
    @media (max-height:500px) {
      #nearbyTransit { top:58px; left:115px; right:auto; width:min(390px,calc(100vw - 275px)); max-height:calc(100dvh - 120px); }
    }
  `;
  document.head.appendChild(style);

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const panel = el('section');
  panel.id = 'nearbyTransit';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Nearby train and bus times');
  const head = el('div', 'nt-head');
  const toggle = el('button', '', 'Hide');
  toggle.type = 'button';
  head.append(el('div', 'nt-title', 'Nearby transport times'), toggle);
  const tabs = el('div', 'nt-tabs');
  const body = el('div', 'nt-body');
  const content = el('div');
  content.setAttribute('aria-live', 'polite');
  const foot = el('div', 'nt-foot');
  const attribution = el('a', '', 'Powered by TfL Open Data');
  attribution.href = 'https://tfl.gov.uk/info-for/open-data-users/';
  attribution.target = '_blank';
  attribution.rel = 'noopener';
  const retry = el('button', '', 'Refresh');
  retry.type = 'button';
  foot.append(attribution, retry);
  body.append(content);
  foot.style.padding = '6px 10px';
  panel.append(head, tabs, body, foot);
  document.body.appendChild(panel);

  let collapsed = false;
  try { collapsed = localStorage.getItem('rvNearbyTransitCollapsed') === '1'; } catch (e) {}
  let tab = 'all';
  let stops = [];
  let status = '';
  let controller = null;
  let generation = 0;
  let origin = null;
  let loadedAt = 0;
  let busy = false;
  let lastPos = null;
  let changedAt = 0;
  let lastStart = 0;
  let failed = false;
  let marked = null;
  const cache = new Map();

  for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel']) {
    panel.addEventListener(type, e => e.stopPropagation());
  }
  panel.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'Tab') e.stopPropagation();
  });

  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function distance(a, b) {
    const r = Math.PI / 180;
    const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 +
      Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function fmtDistance(m) { return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1) + ' km'; }
  function active() {
    return typeof G !== 'undefined' && G.zoom >= MIN_ZOOM && G.overlays.transit !== false;
  }
  function current() { return { lat: G.pos.lat, lng: G.pos.lng }; }

  async function get(path, signal) {
    const c = new AbortController();
    const abort = () => c.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 15000);
    try {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const res = await fetch(API + path, { signal: c.signal });
      if (!res.ok) throw new Error('Transport service returned ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  function category(s) {
    if (s.stopType === 'NaptanRailStation') return 'train';
    if (s.stopType === 'NaptanPublicBusCoachTram') {
      return (s.modes || []).includes('tram') && !(s.modes || []).includes('bus') ? 'tube' : 'bus';
    }
    if (s.stopType === 'NaptanBusCoachStation') return 'bus';
    if (s.stopType === 'NaptanMetroStation') return 'tube';
    return 'other';
  }

  function upcoming(s) {
    const now = Date.now();
    const seen = new Set();
    return (s.arrivals || []).filter(a => {
      const t = Date.parse(a.expectedArrival);
      if (!Number.isFinite(t) || t < now - 30000) return false;
      const key = [a.vehicleId, a.lineId || a.lineName, a.expectedArrival, a.destinationName].join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => Date.parse(a.expectedArrival) - Date.parse(b.expectedArrival));
  }

  function arrivalText(a, s) {
    const dest = clean(a.destinationName);
    const station = clean(s.commonName);
    const ending = dest && station && dest.toLowerCase() === station.toLowerCase();
    let where = dest || clean(a.towards);
    if (ending) where = 'Ends here';
    return [clean(a.lineName), where ? (ending ? '· ' + where : '→ ' + where) : ''].filter(Boolean).join(' ');
  }

  function timeText(a) {
    const t = Date.parse(a.expectedArrival);
    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(t));
    const mins = Math.max(0, Math.floor((t - Date.now()) / 60000));
    return clock;
  }

  function setCollapsed() {
    panel.classList.toggle('nt-collapsed', collapsed);
    tabs.hidden = collapsed;
    body.hidden = collapsed;
    foot.hidden = collapsed;
    toggle.textContent = collapsed ? 'Show' : 'Hide';
    toggle.setAttribute('aria-expanded', String(!collapsed));
  }
  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    try { localStorage.setItem('rvNearbyTransitCollapsed', collapsed ? '1' : '0'); } catch (e) {}
    setCollapsed();
    if (!collapsed) render();
  });

  let lastRendered = '';
  function render(force) {
    const available = cats.filter(c => stops.some(s => s.cat === c.key));
    if (tab !== 'all' && !available.some(c => c.key === tab) && !busy) tab = 'all';
    const pos = typeof G !== 'undefined' ? current() : null;
    const signature = JSON.stringify([
      tab, status, failed, busy, available.map(c => c.key),
      stops.map(s => [s.id, s.state, pos ? Math.round(distance(pos, s) / 10) : 0,
        upcoming(s).slice(0, 4).map(a => [arrivalText(a, s), timeText(a), a.platformName])])
    ]);
    if (!force && signature === lastRendered) return;
    lastRendered = signature;
    const scroll = body.scrollTop;
    const focused = document.activeElement && panel.contains(document.activeElement)
      ? document.activeElement.getAttribute('data-nt-focus') : null;

    tabs.replaceChildren();
    if (available.length) {
      for (const c of [{ key: 'all', label: 'Closest' }, ...available]) {
        const b = el('button', '', c.label);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(tab === c.key));
        b.setAttribute('data-nt-focus', 'tab-' + c.key);
        b.addEventListener('click', () => { tab = c.key; body.scrollTop = 0; render(true); });
        tabs.appendChild(b);
      }
    }
    content.replaceChildren();
    if (status) content.appendChild(el('p', 'nt-muted', status));
    const shown = [];
    for (const c of cats) {
      if (tab !== 'all' && tab !== c.key) continue;
      const list = stops.filter(s => s.cat === c.key);
      if (tab !== 'all') shown.push(...list);
      else if (list.length) {
        const alternative = !upcoming(list[0]).length && list[0].state !== 'loading'
          ? list.slice(1).find(s => upcoming(s).length) : null;
        if (alternative) {
          shown.push(alternative);
        } else shown.push(list[0]);
      }
    }
    for (const s of shown) {
      const section = el('div', 'nt-stop');
      const name = el('div', 'nt-name');
      const icon = cats.find(c => c.key === s.cat).label.split(' ')[0];
      let label = icon + ' ' + clean(s.commonName);
      const indicator = clean(s.indicator);
      if (s.cat === 'bus' && indicator) label += ' (' + (indicator.startsWith('->') ? 'direction ' + indicator.slice(2) : indicator) + ')';
      const locate = el('button', '', label);
      locate.type = 'button';
      locate.title = 'Show this stop on the map';
      locate.setAttribute('data-nt-focus', 'stop-' + s.id);
      locate.addEventListener('click', () => {
        G.pos.lat = s.lat;
        G.pos.lng = s.lng;
        marked = s.id;
      });
      name.append(locate, el('span', 'nt-distance', fmtDistance(distance(pos, s))));
      section.appendChild(name);
      if (s.state === 'loading') section.appendChild(el('div', 'nt-muted', 'Loading times…'));
      else if (s.state === 'error') section.appendChild(el('div', 'nt-muted', 'Could not load times for this stop.'));
      else {
        const list = upcoming(s).slice(0, tab === 'all' ? 2 : 4);
        if (!list.length) section.appendChild(el('div', 'nt-muted', 'No live times right now.'));
        for (const a of list) {
          const row = el('div', 'nt-row');
          row.append(el('span', '', arrivalText(a, s)), el('span', 'nt-time', timeText(a)));
          const platform = clean(a.platformName);
          if (platform && !/unknown/i.test(platform) && s.cat !== 'bus') {
            row.appendChild(el('span', 'nt-sub', /^[A-Z0-9]{1,3}$/i.test(platform) ? 'Platform ' + platform : platform));
          }
          section.appendChild(row);
        }
      }
      if (tab === 'all') {
        const first = stops.find(x => x.cat === s.cat);
        if (first && first !== s) {
          section.appendChild(el('div', 'nt-muted', 'The closer stop, ' + clean(first.commonName) +
            ' (' + fmtDistance(distance(pos, first)) + '), has no live times to show.'));
        }
      }
      content.appendChild(section);
    }
    if (shown.length) content.appendChild(el('p', 'nt-muted', 'Expected arrival times (London time). Tap a stop name to move the map there.'));
    retry.disabled = busy;
    retry.textContent = failed ? 'Try again' : 'Refresh';
    body.scrollTop = scroll;
    if (focused) {
      const next = Array.from(panel.querySelectorAll('[data-nt-focus]')).find(n => n.getAttribute('data-nt-focus') === focused);
      if (next) next.focus({ preventScroll: true });
    }
  }

  function cancel() {
    generation++;
    if (controller) controller.abort();
    controller = null;
    busy = false;
  }
  function reset() {
    cancel();
    stops = [];
    origin = null;
    loadedAt = 0;
    status = '';
    failed = false;
    marked = null;
    panel.hidden = true;
    lastRendered = '';
  }

  async function search(pos, radius, types, signal) {
    const q = new URLSearchParams({
      lat: pos.lat.toFixed(5), lon: pos.lng.toFixed(5),
      radius: String(radius), stopTypes: types, returnLines: 'false'
    });
    const d = await get('/StopPoint?' + q.toString(), signal);
    if (!d || !Array.isArray(d.stopPoints)) throw new Error('Unexpected transport response');
    return d.stopPoints;
  }

  async function load() {
    cancel();
    const gen = generation;
    controller = new AbortController();
    const signal = controller.signal;
    const pos = current();
    const movedFar = !origin || distance(origin, pos) > 100;
    origin = pos;
    loadedAt = lastStart = Date.now();
    busy = true;
    failed = false;
    if (movedFar) {
      stops = [];
      status = 'Looking for nearby trains and buses…';
      render();
    }
    if (pos.lat < 51.25 || pos.lat > 51.75 || pos.lng < -0.65 || pos.lng > 0.35) {
      // Check the wider UK too, but do not send coordinates outside TfL's supported area.
      stops = [];
      status = 'Live transport times are available in London only for now.';
      busy = false;
      render();
      return;
    }
    try {
      const results = await Promise.allSettled([
        search(pos, 800, 'NaptanPublicBusCoachTram,NaptanBusCoachStation', signal),
        search(pos, 1500, 'NaptanRailStation,NaptanMetroStation,NaptanFerryPort,NaptanLiftCableCarStop', signal)
      ]);
      if (gen !== generation) return;
      failed = results.some(r => r.status === 'rejected');
      const unique = new Map();
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        for (const s of r.value) {
          const id = s.naptanId || s.id;
          if (!id || !Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
          const item = Object.assign({}, s, { id, lng: s.lon, cat: category(s) });
          item.d = distance(pos, item);
          unique.set(item.cat + ':' + id, item);
        }
      }
      const all = Array.from(unique.values()).sort((a, b) => a.d - b.d);
      stops = [];
      for (const c of cats) {
        const list = all.filter(s => s.cat === c.key);
        if (c.key === 'other') {
          stops.push(...list.filter(s => s.d <= 700).slice(0, 1));
        } else {
          stops.push(...list.slice(0, 2));
        }
      }
      status = failed ? (stops.length ? 'Some nearby stops could not be loaded.' : 'Could not load transport times. Please try again.') :
        (stops.length ? '' : 'No nearby London transport found here.');
      for (const s of stops) {
        s.state = 'loading';
        const old = cache.get(s.id);
        if (old && Date.now() - old.at < REFRESH) {
          s.arrivals = old.arrivals;
          s.state = 'ready';
        }
      }
      render();
      async function loadArrivals(s) {
        const old = cache.get(s.id);
        if (old && Date.now() - old.at < REFRESH) {
          s.arrivals = old.arrivals;
          s.state = 'ready';
          return;
        }
        s.state = 'loading';
        try {
          const a = await get('/StopPoint/' + encodeURIComponent(s.id) + '/Arrivals', signal);
          if (!Array.isArray(a)) throw new Error('Unexpected arrival response');
          if (gen !== generation) return;
          s.arrivals = a;
          s.state = 'ready';
          cache.set(s.id, { at: Date.now(), arrivals: a });
        } catch (e) {
          if (gen !== generation) return;
          s.state = 'error';
          failed = true;
        }
        render();
      }
      const initial = stops.slice();
      await Promise.all(cats.map(async c => {
        await Promise.all(initial.filter(s => s.cat === c.key && s.state === 'loading').map(loadArrivals));
        if (gen !== generation || c.key === 'other') return;
        // Some stations have no live feed. Find the next nearby one that does.
        if (stops.some(s => s.cat === c.key && upcoming(s).length)) return;
        const extra = all.filter(s => s.cat === c.key).slice(2, 5);
        for (const s of extra) {
          await loadArrivals(s);
          if (gen !== generation) return;
          if (upcoming(s).length) {
            stops.push(s);
            render();
            break;
          }
        }
      }));
    } catch (e) {
      if (gen !== generation) return;
      failed = true;
      status = 'Could not load transport times. Please try again.';
    } finally {
      if (gen === generation) {
        busy = false;
        for (const [id, v] of cache) if (Date.now() - v.at >= REFRESH) cache.delete(id);
        render();
      }
    }
  }

  retry.addEventListener('click', () => {
    if (busy || (!failed && Date.now() - lastStart < 3000)) return;
    cache.clear();
    loadedAt = 0;
    load();
  });

  function tick() {
    if (!active()) {
      if (!panel.hidden) reset();
      return;
    }
    panel.hidden = false;
    if (document.hidden) return;
    const now = Date.now();
    const pos = current();
    if (!lastPos || distance(lastPos, pos) > 5) {
      lastPos = pos;
      changedAt = now;
    }
    const moved = !origin || distance(origin, pos) > 100;
    if (moved && origin && busy) {
      cancel();
      stops = [];
      status = 'Looking for nearby trains and buses…';
      // Force another load even if the player returns near the previous origin.
      loadedAt = 0;
      origin = null;
    }
    if ((moved || !origin) ) {
      if (now - changedAt >= 700 && now - lastStart >= 2000) load();
      else if (!origin && !stops.length) {
        status = 'Looking for nearby trains and buses…';
      }
    } else if (!busy && now - loadedAt >= REFRESH) {
      load();
    } else if (!busy && !loadedAt) {
      load();
    }
    render();
  }

  window.drawNearbyTransitTimes = function () {
    if (!active() || !stops.length) return;
    ctx.save();
    ctx.font = 'bold 12px Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const drawn = [];
    for (const s of stops) {
      const p = worldToScreen(s.lat, s.lng);
      if (p.x < -100 || p.y < -50 || p.x > cv.width + 100 || p.y > cv.height + 50) continue;
      const next = upcoming(s)[0];
      const icon = cats.find(c => c.key === s.cat).label.split(' ')[0];
      const label = icon + ' ' + clean(s.commonName) + (next ? ' · ' + clean(next.lineName) + ' ' + timeText(next) : '');
      const w = Math.min(ctx.measureText(label).width + 14, cv.width - 16);
      const x = Math.max(8, Math.min(cv.width - w - 8, p.x - w / 2));
      let y = p.y - 42;
      while (drawn.some(r => x < r.x + r.w && x + w > r.x && Math.abs(y - r.y) < 28)) y -= 28;
      drawn.push({ x, y, w });
      ctx.fillStyle = marked === s.id ? '#ffe600' : '#00ff88';
      ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(8,12,12,.92)';
      ctx.fillRect(x, y, w, 25);
      ctx.strokeStyle = marked === s.id ? '#ffe600' : '#00ff88';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, w, 25);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 7, y + 13, w - 14);
    }
    ctx.restore();
  };

  setCollapsed();
  setInterval(tick, 500);
  tick();
})();
