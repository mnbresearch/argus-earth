/* global Cesium */
// GOD'S EYE MODE — a full-screen surveillance HUD with target lock and an autopilot tour.
// Every animation is driven from requestAnimationFrame + performance.now() (no CSS keyframes),
// so the mode also records frame-perfectly for videos.
import { formatLatLon, haversineKm } from './core/geo.js';
import { fmtNum, esc } from './core/util.js';

const RETICLE = `<svg viewBox="-60 -60 120 120" width="120" height="120" aria-hidden="true">
  <circle r="44" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="6 5" class="ge-spin"/>
  <circle r="30" fill="none" stroke="currentColor" stroke-width="1" opacity=".55"/>
  <path d="M-56 -30 V-56 H-30 M30 -56 H56 V-30 M56 30 V56 H30 M-30 56 H-56 V30" fill="none" stroke="currentColor" stroke-width="3"/>
  <path d="M0 -16 V-6 M0 6 V16 M-16 0 H-6 M6 0 H16" stroke="currentColor" stroke-width="2"/>
</svg>`;

export function createGodsEye(app) {
  const root = document.createElement('div');
  root.id = 'godseye';
  root.hidden = true;
  root.innerHTML = `
    <div class="ge-vignette"></div><div class="ge-scan"></div>
    <i class="ge-corner tl"></i><i class="ge-corner tr"></i><i class="ge-corner bl"></i><i class="ge-corner br"></i>
    <div class="ge-tl">
      <div class="ge-title"><b>◉</b> GOD'S EYE</div>
      <div class="ge-sub">GLOBAL SURVEILLANCE · OPEN DATA</div>
      <div class="ge-feeds" data-ge="feeds"></div>
    </div>
    <div class="ge-tr"><div class="ge-clock" data-ge="clock"></div><div class="ge-date" data-ge="date"></div><div class="ge-rec"><i data-ge="rec"></i> LIVE</div></div>
    <div class="ge-bl" data-ge="pos"></div>
    <div class="ge-br" data-ge="counts"></div>
    <div class="ge-cross" data-ge="cross"></div>
    <div class="ge-reticle" data-ge="reticle" hidden>${RETICLE}<div class="ge-card" data-ge="card"></div></div>
    <div class="ge-banner" data-ge="banner" hidden></div>
    <div class="ge-ticker"><span data-ge="ticker"></span></div>
    <div class="ge-hint">ESC exit · SPACE next target · P pause tour</div>`;
  document.body.appendChild(root);
  const $ = (k) => root.querySelector(`[data-ge="${k}"]`);

  const st = { on: false, tour: true, step: -1, stepEnds: 0, lockAt: 0, banner: null, tickerX: 0, lastSlow: 0, target: null };

  // ------------------------------------------------------------------ tour
  function steps() {
    const L = app.layers;
    const out = [];
    const iss = L.iss.items[0];
    if (iss) out.push({ label: 'ISS · 408 KM · 7.66 KM/S', run: () => lock(iss), ms: 9000 });
    const air = [...L.aircraft.visible()].filter((e) => e.props.altitudeFt !== 'ground');
    const hi = air.sort((a, b) => b.altM - a.altM)[0];
    if (hi) out.push({ label: 'HIGHEST CONTACT IN SECTOR', run: () => lock(hi), ms: 9000 });
    const mil = L.military.visible();
    if (mil.length) out.push({ label: 'MILITARY CONTACT', run: () => lock(mil[Math.floor(Math.random() * mil.length)]), ms: 9000 });
    const q = [...L.quakes.items].filter((e) => Date.now() - new Date(e.time) < 3 * 86400000).sort((a, b) => b.props.mag - a.props.mag)[0];
    if (q) out.push({ label: `SEISMIC EVENT · M${q.props.mag.toFixed(1)}`, run: () => focus(q, 1200), ms: 7000 });
    const d = [...L.disasters.items].sort((a, b) => ({ Red: 0, Orange: 1, Green: 2 })[a.props.alertLevel] - ({ Red: 0, Orange: 1, Green: 2 })[b.props.alertLevel])[0];
    if (d) out.push({ label: `${d.props.alertLevel.toUpperCase()} ALERT · ${d.props.type.toUpperCase()}`, run: () => focus(d, 1500), ms: 7000 });
    out.push({ label: 'GLOBAL OVERVIEW', run: () => app.home(3), ms: 6000 });
    return out;
  }

  function nextStep() {
    const list = steps();
    st.step = (st.step + 1) % list.length;
    const s = list[st.step];
    s.run();
    flash(s.label);
    st.stepEnds = performance.now() + s.ms;
  }

  function lock(e) {
    if (!e) return;
    app.track(e);
    st.target = e;
    st.lockAt = performance.now();
    flash('TARGET ACQUIRED');
  }
  function focus(e, km) {
    app.untrack(true);
    app.select(e);
    st.target = e;
    st.lockAt = performance.now();
    app.viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(e.lon, e.lat - km / 250, km * 1000),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 },
      duration: 3,
    });
  }
  function flash(text) {
    st.banner = { text, at: performance.now() };
  }

  // ------------------------------------------------------------------ frame loop
  function frame() {
    if (!st.on) return;
    const now = performance.now();
    const t = now / 1000;
    if (st.tour && now > st.stepEnds) nextStep();

    // clock + blinking REC
    const d = new Date();
    $('clock').textContent = d.toISOString().slice(11, 19) + ' UTC';
    $('rec').style.opacity = Math.floor(t * 2) % 2 ? 0.25 : 1;

    // slower readouts (5×/s)
    if (now - st.lastSlow > 200) {
      st.lastSlow = now;
      $('date').textContent = d.toISOString().slice(0, 10) + ' · ORBIT ' + String(Math.floor(d.getTime() / 5.55e6) % 100000).padStart(5, '0');
      const c = app.viewCenter();
      const cam = app.viewer.camera;
      $('pos').innerHTML = `<div>LAT/LON <b>${formatLatLon(c.lat, c.lon, 3)}</b></div><div>ALT <b>${fmtNum(cam.positionCartographic.height / 1000, 1)} KM</b></div><div>HDG <b>${String(Math.round(Cesium.Math.toDegrees(cam.heading)) % 360).padStart(3, '0')}°</b> · PITCH <b>${Math.round(Cesium.Math.toDegrees(cam.pitch))}°</b></div><div>SENSOR <b>${app.sensors.mode.toUpperCase() === 'NORMAL' ? 'EO' : app.sensors.mode.toUpperCase()}</b></div>`;
      const L = app.layers;
      const n = (l) => (l.enabled ? fmtNum(l.visible().length) : '—');
      $('counts').innerHTML = `<div>AIR <b>${n(L.aircraft)}</b></div><div>MIL <b>${n(L.military)}</b></div><div>SAT <b>${n(L.satellites)}</b></div><div>SEISMIC <b>${n(L.quakes)}</b></div><div>ALERTS <b>${app.alerts.length}</b></div>`;
      $('feeds').innerHTML = Object.values(L)
        .filter((l) => l.enabled)
        .map((l) => `<div><i class="s-${l.status}"></i>${l.id.toUpperCase()}</div>`)
        .join('');
      const items = app.alerts.slice(0, 8).map((a) => a.title);
      if (!items.length) items.push('ALL FEEDS NOMINAL', 'NO ACTIVE ALERTS');
      const txt = items.map((x) => '▸ ' + x.toUpperCase()).join('      ');
      if ($('ticker').dataset.txt !== txt) {
        $('ticker').dataset.txt = txt;
        $('ticker').textContent = txt + '      ' + txt;
      }
    }

    // ticker scroll
    const tk = $('ticker');
    st.tickerX = (st.tickerX + 1.6) % Math.max(1, tk.scrollWidth / 2);
    tk.style.transform = `translateX(${-st.tickerX}px)`;

    // scanline sweep
    root.querySelector('.ge-scan').style.transform = `translateY(${((t * 0.25) % 1) * 100}vh)`;

    // target reticle follows the target's screen position
    const ret = $('reticle');
    const tg = st.target && (app.tracked || app.selected) ? app.selected || st.target : null;
    if (tg) {
      const p = app.livePosition(tg);
      const w = Cesium.SceneTransforms.worldToWindowCoordinates
        ? Cesium.SceneTransforms.worldToWindowCoordinates(app.viewer.scene, Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.altM))
        : Cesium.SceneTransforms.wgs84ToWindowCoordinates(app.viewer.scene, Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.altM));
      if (w) {
        const k = Math.min(1, (now - st.lockAt) / 700);
        const ease = 1 - Math.pow(1 - k, 3);
        const scale = 2.6 - 1.6 * ease;
        ret.hidden = false;
        ret.style.transform = `translate(${w.x - 60}px, ${w.y - 60}px)`;
        ret.querySelector('svg').style.transform = `scale(${scale}) rotate(${(1 - ease) * 90}deg)`;
        ret.querySelector('.ge-spin').style.transform = `rotate(${t * 40}deg)`;
        ret.style.opacity = k < 1 ? ease : 1;
        const pr = tg.props || {};
        const lines = [
          `<b>${esc(tg.name)}</b>`,
          tg.kind === 'aircraft' || tg.kind === 'military' ? `${esc(pr.type || '')} ${esc(pr.registration || '')}` : esc((tg.kind || '').toUpperCase()),
          `${formatLatLon(p.lat, p.lon, 2)}`,
          p.altM > 1 ? `ALT ${p.altM > 1e5 ? fmtNum(p.altM / 1000) + ' KM' : fmtNum(p.altM / 0.3048) + ' FT'}` : '',
          pr.groundSpeedKt ? `GS ${fmtNum(pr.groundSpeedKt)} KT · TRK ${fmtNum(pr.trackDeg)}°` : pr.speedKms ? `V ${pr.speedKms} KM/S` : pr.mag ? `MAG ${pr.mag} · DEPTH ${fmtNum(pr.depthKm)} KM` : pr.alertLevel ? `${esc(pr.alertLevel)} · ${esc(pr.country || '')}` : '',
          pr.squawk ? `SQUAWK ${esc(pr.squawk)}${pr.emergency ? ' · ' + esc(pr.emergency) : ''}` : '',
          `LOCK ${((now - st.lockAt) / 1000).toFixed(1)}s`,
        ].filter(Boolean);
        $('card').innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
        $('cross').hidden = true;
      } else ret.hidden = true;
    } else {
      ret.hidden = true;
      $('cross').hidden = false;
    }

    // banner: type-on then fade
    const bn = $('banner');
    if (st.banner) {
      const age = now - st.banner.at;
      const chars = Math.min(st.banner.text.length, Math.floor(age / 28));
      bn.hidden = age > 2600;
      bn.textContent = st.banner.text.slice(0, chars) + (chars < st.banner.text.length && Math.floor(t * 8) % 2 ? '▌' : '');
      bn.style.opacity = age > 2000 ? Math.max(0, 1 - (age - 2000) / 600) : 1;
    }
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ public API
  function set(on, { tour = true } = {}) {
    st.on = on;
    st.tour = tour;
    root.hidden = !on;
    document.body.classList.toggle('godseye', on);
    if (on) {
      for (const id of ['aircraft', 'military', 'satellites', 'iss', 'quakes', 'disasters']) if (!app.layers[id].enabled) app.layers[id].enable();
      st.step = -1;
      st.stepEnds = tour ? performance.now() + 1500 : Infinity;
      flash("GOD'S EYE · ONLINE");
      requestAnimationFrame(frame);
    } else {
      st.target = null;
    }
    return on;
  }
  document.addEventListener('keydown', (ev) => {
    if (!st.on || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    if (ev.key === 'Escape') set(false);
    else if (ev.key === ' ') {
      ev.preventDefault();
      nextStep();
    } else if (ev.key === 'p' || ev.key === 'P') {
      st.tour = !st.tour;
      st.stepEnds = st.tour ? performance.now() + 4000 : Infinity;
      flash(st.tour ? 'TOUR RESUMED' : 'TOUR PAUSED');
    }
  });
  return {
    get on() {
      return st.on;
    },
    set,
    toggle: () => set(!st.on),
    lock,
    focus,
    flash,
    next: nextStep,
    get state() {
      return st;
    },
    distanceTo: (e) => haversineKm(app.viewCenter().lat, app.viewCenter().lon, e.lat, e.lon),
  };
}
