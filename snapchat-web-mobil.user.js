// ==UserScript==
// @name         Snapchat Web Mobil
// @description  Snapchat Web als Handy-Ansicht mit Menueleiste
// @version      0.47
// @updateURL    https://raw.githubusercontent.com/jxlius07/snapchat-web-mobil/main/snapchat-web-mobil.user.js
// @downloadURL  https://raw.githubusercontent.com/jxlius07/snapchat-web-mobil/main/snapchat-web-mobil.user.js
// @match        https://web.snapchat.com/*
// @match        https://www.snapchat.com/web*
// @run-at       document-start
// @inject-into  auto
// @grant        none
// ==/UserScript==
// Aendert die Darstellung und hat eine eigene Hochkant-Kamera. Aufnahmen bleiben auf dem Geraet,
// bis du sie selbst einfuegst, teilst oder sendest.
(function () {
  'use strict';
  if (document.documentElement) run();
  else {
    const o = new MutationObserver(() => {
      if (document.documentElement) { o.disconnect(); run(); }
    });
    o.observe(document, { childList: true });
  }

  function run() {
  const ZIELBREITE = 430;   // groesser = alles kleiner
  const SEITENBREITE = 1024; // ab 850 px zeigt Snapchat Namen und Suche
  const store = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* egal */ } }
  };
  const MODES = ['Original', 'HD', 'Hochkant'];
  let mode = Number(store.get('scm-mode', '2')) % 3;
  let flip = store.get('scm-flip', '1') === '1';
  // Austausch mit dem Kamerateil, der im Kontext der Seite laufen muss
  const D = document.documentElement.dataset;
  const sync = () => { D.scmMode = mode; D.scmFlip = flip ? '1' : ''; D.scmLens = ''; D.scmSmooth = '1'; D.scmSelfie = store.get('scm-selfie', '1') === '1' ? '1' : ''; D.scmTurn = store.get('scm-turn', ''); D.scmRecTurn = store.get('scm-rec-turn', ''); };
  sync();

  // Original: Snapchat unveraendert. HD: hoehere Aufloesung anfordern.
  // Hochkant: Bild lokal auf 1080x1920 zuschneiden, egal was die Kamera liefert.
  const phone = navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 500;
  const rawGUM = navigator.mediaDevices && navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  function cameraPatch() {
  const D = document.documentElement.dataset;
  if (D.scmReady) return;
  D.scmReady = '1';
  // iOS erlaubt Ton nur bei Videos, die ein Tipp freigegeben hat. Das Snap-Video entsteht aber erst
  // nach dem Tipp. Darum bei jedem Tipp leere Videos freigeben und Snapchat diese benutzen lassen.
  let voiceNow = null; // laufende Tonaufnahme
  let warm = () => {}; // Ton- und Bildprozess vorbereiten
  let mic = null, micWait = null, micUsed = 0, actx = null, openMic = async () => null, closeMic = () => {}, openMics = () => 0;
  // Sagt iOS, ob gerade abgespielt oder aufgenommen wird (Medien- statt Anruf-Lautstaerke)
  const session = t => {
    const a = navigator.audioSession;
    try { if (a && a.type !== t) { a.type = t; log('Tonmodus ' + a.type); } } catch (e) { log('Tonmodus: ' + e.name); }
    D.scmSession = a ? a.type + (a.state ? ', ' + a.state : '') : 'nicht steuerbar';
  };
  const pool = [], create = Document.prototype.createElement;
  const refill = e => {
    if (!e.isTrusted) return;
    while (pool.length < 3) {
      const v = create.call(document, 'video');
      v.load();
      pool.push(v);
    }
    if (actx && actx.state !== 'running' && (micUsed || !actx.scmFree)) {
      actx.resume().then(() => { actx.scmFree = true; setTimeout(() => { if (!micUsed && !D.scmDown) actx.suspend().catch(() => {}); }, 200); }).catch(() => {});
    }
  };
  for (const t of ['touchend', 'click']) document.addEventListener(t, refill, true);
  Document.prototype.createElement = function (name, ...a) {
    if (this === document && pool.length && !a.length && String(name).toLowerCase() === 'video') return pool.shift();
    return create.call(this, name, ...a);
  };
  D.scmSilent = '';
  // Fehlen Safari Angaben zur Tonspur, rechnet Snapchat mit falschen Werten. Gilt auch fuer Kopien der Spur.
  const settings = MediaStreamTrack.prototype.getSettings;
  MediaStreamTrack.prototype.getSettings = function () {
    const g = settings.call(this);
    return this.kind === 'audio' && D.scmCam ? { ...g, sampleRate: 48000, channelCount: 1 } : g;
  };
  // Nur waehrend etwas hoerbar laeuft als Medienwiedergabe anmelden, sonst bleibt Snapchat in der Dynamic Island
  const playing = new Set();
  const loud = v => !v.paused && !v.ended && !v.muted && v.volume > 0 && !v.srcObject;
  let rest = () => {};
  const heard = v => { if (v && v.play && !v.muted && !v.srcObject) { playing.add(v); if (v.tagName === 'VIDEO') known.add(v); rest(); } };
  // iOS spielt den Ton weiter, wenn ein Video von der Seite verschwindet oder verdeckt wird. Dann anhalten.
  const known = new Set();
  setInterval(() => {
    for (const v of known) {
      const shown = v.isConnected && v.getClientRects().length > 0;
      if (shown) {
        v.scmIn = true;
        if (v.scmHid) { v.scmHid = false; play.call(v).catch(() => {}); }
      } else if (v.scmIn) {
        if (!v.paused) { v.pause(); v.scmHid = v.isConnected; }
        if (!v.isConnected) { known.delete(v); playing.delete(v); }
      }
    }
  }, 250);
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { heard(this); return play.call(this); };
  for (const t of ['play', 'playing', 'volumechange']) document.addEventListener(t, e => { if (loud(e.target)) heard(e.target); }, true);
  const lines = [], t0 = Date.now();
  const log = x => {
    lines.push(((Date.now() - t0) / 1000).toFixed(1) + ' ' + String(x).slice(0, 140));
    if (lines.length > 40) lines.shift();
    D.scmLog = lines.join('\n');
  };
  log('Encoder: ' + ['VideoEncoder', 'AudioEncoder', 'MediaRecorder'].map(n => n + ' ' + (window[n] ? 'ja' : 'NEIN')).join(', '));
  const told = new Set();
  const active = new Set(); // laufende Bild- und Tonquellen
  // Kommt der Encoder nicht nach, staut sich das Video und wird nach dem Loslassen erst fertig gerechnet.
  // Dann lieber sofort einzelne Bilder auslassen. Meldet er sich gar nicht, wird nicht gebremst.
  const coders = new Set();
  const behind = () => {
    const now = performance.now();
    for (const c of coders) {
      if (c.scmOutAt ? c.scmIn - c.scmOut > 300000 && now - Math.max(c.scmOutAt, c.scmInAt) < 500 : c.scmN > 10 && now - c.scmAt < 2000) return true;
    }
    return false;
  };
  let fed = 0;
  setInterval(() => { if (D.scmRec && !D.scmDown && performance.now() - fed > 1500) { D.scmRec = ''; log('Aufnahme-Zustand aufgehoben'); } }, 500);
  let quick = false, upAt = 0, late = 0; // upAt: Finger losgelassen
  const since = () => upAt ? ', ' + Math.round(performance.now() - upAt) + ' ms nach Loslassen' : '';
  const stopAll = () => { if (!D.scmDown) for (const f of [...active]) f(); };
  let fixed = null, voiceCfg = null, voice = 0, voiceOut = 0;
  // Ohne diese Angaben kann der Ton nicht ins Video gepackt werden. WebKit laesst sie teils weg.
  const describe = m => {
    const d = m && m.decoderConfig, c = voiceCfg || {}, x = d && d.description;
    const old = x ? new Uint8Array(ArrayBuffer.isView(x) ? x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) : x.slice(0)) : new Uint8Array(0);
    const rate = (d && d.sampleRate) || c.sampleRate || 48000, ch = (d && d.numberOfChannels) || c.numberOfChannels || 1;
    // Erwartet werden die nackten 2 bis 5 Bytes (AudioSpecificConfig). WebKit liefert teils die ganze
    // Beschreibung drumherum (beginnt mit 3, die gesuchten Bytes stehen hinter der 5). So ist die Tonspur unlesbar.
    let good = old;
    if (old[0] === 3) {
      good = new Uint8Array(0);
      for (let k = 1; k < old.length - 3; k++) {
        if (old[k] !== 5) continue;
        let q = k + 1, n = 0;
        do { n = n << 7 | old[q] & 127; } while (old[q++] & 128 && q < k + 5);
        if (n >= 2 && n <= 8 && q + n <= old.length && old[q] >> 3 === 2) { good = old.slice(q, q + n); break; }
      }
    }
    if (good.length < 2 || good.length > 8 || good[0] >> 3 !== 2) {
      const f = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000].indexOf(rate), bits = 2 << 11 | (f < 0 ? 3 : f) << 7 | ch << 3;
      good = new Uint8Array([bits >> 8, bits & 255]);
    }
    const hex = a => [...a.slice(0, 45)].map(v => v.toString(16).padStart(2, '0')).join('');
    log('Ton-Beschreibung ' + (old.length ? hex(old) : 'fehlt') + (hex(old) === hex(good) ? ' ok' : ' -> ' + hex(good)));
    return { ...m, decoderConfig: { codec: (d && d.codec) || c.codec || 'mp4a.40.2', sampleRate: rate, numberOfChannels: ch, description: good } };
  };
  for (const k of ['error', 'warn']) {
    const say = console[k];
    console[k] = function (...a) {
      try { const x = a.map(v => v && v.message || String(v)).join(' '); if (/record|audio|encod|mux|microph/i.test(x)) log('Snapchat meldet: ' + x); } catch (e) { /* egal */ }
      return say.apply(this, a);
    };
  }
  const RawEncoder = window.AudioEncoder;
  // Ton-Format, das der Ton-Test auf diesem Geraet als brauchbar gefunden hat
  const shape = () => { try { return localStorage.getItem('scm-ton-format') || 'f32-planar'; } catch (e) { return 'f32-planar'; } };
  const pack = (format, planar, ch, rate, timestamp) => { // planar: Float32Array, Kanaele hintereinander
    const n = planar.length / ch;
    let data = planar;
    if (format !== 'f32-planar') {
      data = format === 'f32' ? new Float32Array(planar.length) : new Int16Array(planar.length);
      for (let c = 0; c < ch; c++) for (let i = 0; i < n; i++) {
        const v = planar[c * n + i], at = format === 's16-planar' ? c * n + i : i * ch + c;
        data[at] = format === 'f32' ? v : Math.max(-1, Math.min(1, v)) * 32767;
      }
    }
    return new AudioData({ format, sampleRate: rate, numberOfFrames: n, numberOfChannels: ch, timestamp, data });
  };
  for (const n of ['VideoEncoder', 'AudioEncoder']) {
    const C = window[n];
    if (!C) continue;
    window[n] = class extends C {
      constructor(init) {
        let out = 0, me = null;
        super({
          output: (...a) => {
            if (me) { me.scmOut = Math.max(me.scmOut, a[0].timestamp); me.scmOutAt = performance.now(); }
            if (n === 'AudioEncoder') { voiceOut++; if (!out) a[1] = describe(a[1]); }
            if (!out++) log(n + ' liefert Daten');
            try { return init.output(...a); } catch (e) { if (out < 3) log(n + ' Ausgabe FEHLER ' + e.name + ' ' + e.message); throw e; }
          },
          error: e => { log(n + ' FEHLER ' + e.name + ' ' + e.message); return init.error(e); }
        });
        me = this;
        this.scmIn = this.scmInAt = this.scmOut = this.scmOutAt = this.scmN = this.scmAt = 0;
      }
      static async isConfigSupported(c) {
        const short = x => x.codec + (x.width ? ' ' + x.width + 'x' + x.height : ' ' + x.sampleRate + '/' + x.numberOfChannels);
        let res = null, why = '';
        try { res = await super.isConfigSupported(c); } catch (e) { why = e.name; }
        if (n === 'AudioEncoder' && !(res && res.supported)) {
          // Safari ist bei fehlenden Angaben streng: mit vollstaendigen Werten noch einmal fragen
          for (const rate of [c.sampleRate || 48000, 48000, 44100]) for (const ch of [c.numberOfChannels || 1, 1, 2]) for (const bitrate of [c.bitrate, 128000, 96000, 64000]) {
            const full = { ...c, sampleRate: rate, numberOfChannels: ch, ...(bitrate ? { bitrate } : {}) };
            const t = await super.isConfigSupported(full).catch(() => null);
            if (t && t.supported) {
              fixed = full;
              log('Ton-Format angepasst: ' + short(full) + ' ' + (full.bitrate || ''));
              return { supported: true, config: c };
            }
          }
        }
        const k = n[0] + ' ' + short(c) + ' ' + (res ? res.supported ? 'ja' : 'NEIN' : 'Fehler ' + why);
        if (!told.has(k)) { told.add(k); log('Geht ' + k + '?'); }
        if (n === 'VideoEncoder' && res && res.supported && !quick) {
          const t = await super.isConfigSupported({ ...c, latencyMode: 'realtime' }).catch(() => null);
          quick = !!(t && t.supported);
        }
        if (why) throw new TypeError(why);
        return res;
      }
      async flush() {
        if (n === 'AudioEncoder' && voiceNow) {
          const w = voiceNow;
          voiceNow = null;
          try {
            const { data } = await w.finish(), ch = Math.min(voiceCfg && voiceCfg.numberOfChannels || 1, 2);
            for (let i = 0; i < data.length; i += 2048) {
              let d = data.slice(i, i + 2048);
              if (ch === 2) { const q = new Float32Array(d.length * 2); q.set(d); q.set(d, d.length); d = q; }
              const a = pack(shape(), d, ch, 48000, Math.round(w.born * 1000 + i / 48000 * 1e6));
              super.encode(a);
              a.close();
            }
          } catch (e) { log('Ton einfuegen FEHLER ' + e.name + ' ' + e.message); }
        }
        if (n === 'VideoEncoder') {
          D.scmRec = '';
          coders.delete(this);
          log('Snapchat beendet das Video' + since() + ', Rueckstau ' + Math.max(0, Math.round((this.scmIn - this.scmOut) / 1000)) + ' ms, gebremst ' + late);
          if (D.scmDown !== undefined) setTimeout(() => { if (voiceOut || performance.now() - told.quiet < 3000) return; told.quiet = performance.now(); D.scmSilent = String(Date.now()); log(voice ? 'Ton angefordert, aber der Encoder liefert NICHTS' : 'Snapchat hat KEINEN Ton angefordert'); }, 4000);
        }
        setTimeout(stopAll, 80); // Snapchat beendet die Quellen nicht selbst: Mikrofon und Zeichnen liefen sonst weiter
        await super.flush();
        log(n + ' fertig' + since());
      }
      encode(...a) {
        if (n === 'VideoEncoder' && D.scmRec !== '1') D.scmRec = '1'; // solange Bilder kommen, laeuft die Aufnahme
        if (n === 'VideoEncoder') {
          fed = performance.now();
          if (!this.scmN++) { this.scmAt = performance.now(); this.scmOut = a[0].timestamp; late = 0; coders.add(this); }
          this.scmIn = a[0].timestamp; this.scmInAt = performance.now();
        }
        return super.encode(...a);
      }
      close() { coders.delete(this); return super.close(); }
      configure(c) {
        log(n + ' Start ' + c.codec + (c.width ? ' ' + c.width + 'x' + c.height : ' ' + c.sampleRate + '/' + c.numberOfChannels));
        if (n === 'AudioEncoder') { c = fixed ? { ...c, ...fixed } : c; voiceCfg = c; }
        if (n === 'VideoEncoder' && D.scmCam && c.width === 720 && c.height === 1280 && !small()) {
          c = { ...c, width: 1080, height: 1920, bitrate: Math.max(c.bitrate || 0, 8e6) };
          log('Video in 1080x1920');
        }
        if (n === 'VideoEncoder' && quick) { c = { ...c, latencyMode: 'realtime' }; log('Encoder in Echtzeit'); }
        try { return super.configure(c); } catch (e) { log(n + ' FEHLER ' + e.name + ' ' + e.message); throw e; }
      }
    };
  }
  // Safari fehlt MediaStreamTrackProcessor. Ohne ihn macht Snapchat beim Halten nur ein Foto.
  // Nachbau: liefert Bilder und Ton der laufenden Kamera an Snapchats eigene Aufnahme.
  const parts = ['VideoEncoder', 'AudioEncoder', 'VideoFrame', 'AudioData', 'ReadableStream'].filter(n => !window[n]);
  if ('MediaStreamTrackProcessor' in window) log('Aufnahme: vorhanden');
  else if (parts.length) log('Aufnahme nicht moeglich, es fehlt: ' + parts.join(', '));
  else {
    log('Aufnahme: Nachbau bereit');
    const micros = () => Math.round(performance.now() * 1000);
    const preview = () => {
      for (const v of document.querySelectorAll('video')) {
        const t = v.offsetWidth > 100 && v.srcObject && v.srcObject.getVideoTracks()[0];
        if (t && t.readyState === 'live') return t;
      }
      return null;
    };
    let pressed = -1e9;
    const finger = () => !!D.scmDown || !!D.scmHold || performance.now() - pressed < 3000;
    document.addEventListener('pointerdown', e => { if (e.clientY > innerHeight * 0.55 && preview()) pressed = performance.now(); }, true);
    class TrackProcessor {
      constructor(init) {
        const kind = init.track.kind;
        const filming = finger();
        if (!filming && !told.has('x' + kind)) { told.add('x' + kind); log('Liest die Kamera mit, ohne zu filmen (' + kind + ')'); }
        const born = performance.now();
        let track = init.track, done = false, count = 0, dropped = 0, clean = () => {};
        // Nach erneutem Oeffnen gibt Snapchat teils eine beendete Spur weiter
        if (track.readyState === 'ended') {
          track = kind === 'video' ? preview() : null;
          if (kind === 'video') log('Ersatzspur ' + (track ? 'ja' : 'nein'));
        }
        if (kind === 'video' && filming) { fed = performance.now(); D.scmRec = '1'; voice = voiceOut = 0; }
        if (kind === 'audio') { voice++; log('Snapchat fordert Ton an'); }
        const stop = why => { if (!done) { done = true; log(kind + ' fertig (' + why + '): ' + count + ', verworfen ' + dropped + (kind === 'video' ? ', ' + (count * 1000 / (performance.now() - born)).toFixed(0) + ' B/s' : '')); clean(); } };
        let end = null, thirst = 0;
        this.readable = new ReadableStream({
          start: c => {
            const quit = () => { active.delete(quit); if (!done) { stop('Aufnahme fertig'); try { c.close(); } catch (e) { /* egal */ } } };
            end = quit;
            if (filming) active.add(quit);
            // Holt niemand mehr Bilder ab, die Quelle nach 3 s schliessen. Sonst laeuft sie ewig nebenher.
            const full = () => {
              if (c.desiredSize > 0) { thirst = 0; return false; }
              thirst = thirst || performance.now();
              if (performance.now() - thirst > 3000 && !done) { log('Vergessene Bildquelle geschlossen'); quit(); }
              return true;
            };
            const put = f => {
              const lag = !done && kind === 'video' && filming && behind();
              if (lag) late++;
              if (done || lag || kind === 'video' && c.desiredSize <= 0) { dropped++; f.close(); return; }
              count++;
              c.enqueue(f);
            };
            const ended = () => { if (!done && track && track.readyState === 'ended') { stop('Spur zu Ende'); try { c.close(); } catch (e) { /* egal */ } } return done; };
            try { (kind === 'video' ? video : audio)(put, ended, full); }
            catch (e) { log(kind + ' FEHLER ' + e.name + ' ' + e.message); throw e; }
          },
          cancel: () => { active.delete(end); stop('Snapchat'); }
        }, { highWaterMark: kind === 'video' && filming ? 8 : init.maxBufferSize || 30 });

        function video(put, ended, full) {
          if (!track) throw new Error('keine Kamera');
          // Ohne Lens direkt von der Kamera: gleichmaessiger als der Umweg ueber Snapchats Vorschau
          const pv = [...document.querySelectorAll('video')].find(e => e.offsetWidth > 100 && e.srcObject && e.srcObject.getVideoTracks()[0]);
          const own = pv && owner.get(pv.srcObject.getVideoTracks()[0]);
          if (filming && own && own.on() && own !== sharp && !taps.size) { sharp = own; log('Filmt mit der sichtbaren Kamera'); }
          if (filming && pv && sharp && sharp.on() && D.scmCam) {
            const a = tiny(pv), same = apart(a, tiny(sharp.cv)), flipped = apart(a, tiny(sharp.cv, true));
            if (Math.min(same, flipped) < 16) {
              const turn = turned(pv, same, flipped), W = small() ? 720 : 1080, H = W * 16 / 9;
              filmBox(W, H);
              if (!taps.size) startFilm(W, H, turn);
              log('Filmt direkt von der Kamera' + (taps.size ? ' (zweite Aufnahme)' : ''));
              const mine = (f, t) => {
                if (ended()) return;
                if (filming && full()) { dropped++; return; }
                try { put(new VideoFrame(f, { timestamp: t })); }
                catch (e) { if (!dropped++) log('Bild FEHLER ' + e.name + ' ' + e.message); }
              };
              taps.add(mine);
              const watch = setInterval(ended, 150);
              clean = () => {
                clearInterval(watch); taps.delete(mine);
                if (!taps.size) log('Bildweg ' + film.way + ', Aufwand ' + (film.cost / Math.max(1, film.n)).toFixed(1) + ' ms, laengste Pause ' + Math.round(film.gap) + ' ms (bei ' + ((film.gapAt || 0) / 1000).toFixed(1) + ' s), ausgelassen ' + film.lost + ', verpasst ' + film.gone + ', Vorschau uebersprungen ' + film.skipped + ', Zeichnen ' + film.avg.toFixed(1) + ' ms');
                if (!taps.size && film.way === 'Direkt' && sharp.gpu && film.n > 20 && film.avg > 22) { // hier langsamer als gedacht
                  try { localStorage.setItem('scm-chip', '0'); } catch (e) { /* egal */ }
                  log('Grafikchip zu langsam, naechstes Mal ueber 2D');
                }
              };
              return;
            }
            if (filming) log('Lens aktiv: filmt ueber Snapchats Bild');
          }
          const v = document.createElement('video');
          v.muted = true; v.playsInline = true; v.autoplay = true;
          v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
          v.srcObject = new MediaStream([track]);
          document.body.append(v);
          const css = filming && !!pv && cssFlip(pv) !== !!D.scmRecTurn; // Vorschau erst beim Anzeigen gespiegelt: Aufnahme genauso drehen
          const big = filming && D.scmCam && (css || !small()) ? plain(small() ? 720 : 1080, small() ? 1280 : 1920) : null, bx = big && big.getContext('2d', { alpha: false });
          if (css && bx) bx.setTransform(-1, 0, 0, 1, big.width, 0);
          let last = 0;
          const next = () => v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
          const tick = () => {
            if (ended()) return;
            const t = micros();
            if (v.videoWidth && t - last >= 20000) {
              last = t;
              try {
                if (bx && Math.abs(v.videoWidth / v.videoHeight - 9 / 16) < 0.01) { bx.drawImage(v, 0, 0, big.width, big.height); put(new VideoFrame(big, { timestamp: t })); }
                else put(new VideoFrame(v, { timestamp: t }));
              }
              catch (e) { if (!dropped++) log('Bild FEHLER ' + e.name + ' ' + e.message); }
            }
            next();
          };
          const watch = setInterval(ended, 150);
          clean = () => { clearInterval(watch); v.srcObject = null; v.remove(); };
          v.play().catch(e => log('Bildquelle: ' + e.name));
          next();
        }

        function audio(put, ended) {
          track = null;
          const w = voiceNow = startVoice(voiceWay(), born);
          const watch = setInterval(ended, 200);
          clean = () => {
            clearInterval(watch);
            w.finish().then(x => {
              log(x.info);
              if (x.peak < 0.0005) {
                D.scmSilent = String(Date.now());
                const next = { A: 'C', C: 'B', B: 'D', D: 'A' }[w.way]; // war nichts zu hoeren: naechstes Mal anders
                try { localStorage.setItem('scm-voice', next); } catch (e) { /* egal */ }
              }
            });
          };
        }
      }
    }
    // Snapchat entscheidet beim Laden, ob es ueberhaupt eine Tonspur holt. Darum sofort Ja sagen.
    // Nur die Lens-Technik (laeuft aus blob:/wasm) darf ihn nicht sehen, sonst baut sie die Vorschau damit.
    const caller = () => {
      const l = String(new Error().stack || '').split('\n'), own = /^Error/.test(l[0]) ? 3 : 2; // eigene Zeilen weglassen
      return l.slice(own);
    };
    Object.defineProperty(window, 'MediaStreamTrackProcessor', {
      configurable: true,
      get: () => {
        const from = caller(), lens = from.slice(0, 7).some(l => /blob:|wasm|emval/i.test(l));
        // Ein weiterer Teil von Snapchat wuerde damit dauernd die Kamera mitlesen. Er fragt direkt nach dem
        // Oeffnen aus einem kurzen Aufruf, die Pruefung fuers Filmen dagegen tief aus dem Seitenaufbau.
        const side = !lens && !finger() && from.filter(l => /https?:/.test(l)).length < 6;
        const k = lens ? 'Lens-Technik: nein' : side ? 'Mitleser: nein' : 'Snapchat: ja';
        if (!lens && !side) D.scmSeen = '1';
        if (!told.has(k)) { told.add(k); log('Filmen moeglich? ' + k + ' [' + from.slice(0, 3).map(l => l.trim().slice(0, 18) + '…' + l.trim().slice(-12)).join(' ').slice(0, 95) + ']'); }
        return lens || side ? undefined : TrackProcessor;
      },
      set: () => {}
    });
  }
  const clock = Date.now() - performance.now();
  const recorder = `registerProcessor('scm-tap', class extends AudioWorkletProcessor {
    constructor() { super(); this.b = new Float32Array(2048); this.n = 0; this.f = 0; }
    process(i) {
      const c = i[0] && i[0][0];
      for (let k = 0; k < 128; k++) {
        if (!this.n) this.f = currentFrame + k;
        this.b[this.n++] = c ? c[k] : 0;
        if (this.n === 2048) { this.port.postMessage({ d: this.b, frame: this.f, now: Date.now() }, [this.b.buffer]); this.b = new Float32Array(2048); this.n = 0; }
      }
      return true;
    }
  });`;
  let tapBad = false;
  warm = () => { helper(); if (actx) loadTap(actx).catch(() => {}); };
  const loadTap = ctx => ctx.scmTap = ctx.scmTap || ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([recorder], { type: 'text/javascript' })));
  async function tapNode(ctx) {
    if (tapBad || !ctx.audioWorklet) return null;
    try {
      await Promise.race([loadTap(ctx), new Promise((_, no) => setTimeout(() => no(new Error('Zeit')), 2500))]);
      return new AudioWorkletNode(ctx, 'scm-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    } catch (e) { tapBad = true; log('Ton-Prozess geht nicht: ' + e.name + ' ' + e.message); return null; }
  }
  // ---- Tonaufnahme: sammelt alles und gibt am Ende ein fertiges Stueck zurueck ----
  // A normales Mikrofon, Rekorder von iOS   B unbearbeitetes Mikrofon, Rekorder von iOS
  // C normales Mikrofon, eigener Prozess    D unbearbeitetes Mikrofon, eigener Prozess
  const voiceWay = () => { try { const w = localStorage.getItem('scm-voice'); return /^[ABCD]$/.test(w) ? w : 'A'; } catch (e) { return 'A'; } };
  const isRaw = way => way === 'B' || way === 'D';
  function startVoice(way, born) {
    const rate = 48000, native = way < 'C', pieces = [];
    let rec = null, node = null, src = null, ctx = null, over = null, opened = 0;
    micUsed++;
    const ready = openMic(isRaw(way)).then(async t => {
      if (!t || over) return;
      opened = performance.now();
      if (native) {
        rec = new MediaRecorder(new MediaStream([t]), { audioBitsPerSecond: 160000 });
        rec.ondataavailable = e => { if (e.data.size) pieces.push(e.data); };
        rec.start();
        return;
      }
      ctx = actx || new AudioContext({ sampleRate: rate });
      ctx.resume().catch(() => {});
      node = await tapNode(ctx);
      if (over) return;
      let zero = null;
      if (node) node.port.onmessage = e => {
        const { d, frame, now } = e.data;
        if (zero === null) zero = now - clock - (frame + d.length) / rate * 1000;
        pieces.push([d, zero + frame / rate * 1000]);
      };
      else {
        node = ctx.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = e => {
          const at = (e.playbackTime || ctx.currentTime) * 1000;
          if (zero === null) zero = performance.now() - 4096 / rate * 1000 - at;
          pieces.push([new Float32Array(e.inputBuffer.getChannelData(0)), zero + at]);
        };
      }
      src = ctx.createMediaStreamSource(new MediaStream([t]));
      src.connect(node);
      node.connect(ctx.destination);
    }).catch(e => log('Ton FEHLER ' + e.name + ' ' + e.message));
    const finish = async () => {
      const stopped = performance.now(), out = new Float32Array(Math.max(1, Math.round((stopped - born) / 1000 * rate)));
      await ready;
      let begin = 0, holes = 0;
      const lay = (d, start) => {
        let at = Math.round((start - born) / 1000 * rate);
        if (at < 0) { d = d.subarray(Math.min(d.length, -at)); at = 0; }
        if (at < out.length) out.set(d.subarray(0, out.length - at), at);
      };
      try {
        if (native) {
          if (rec) {
            const done = new Promise(ok => { rec.onstop = ok; setTimeout(ok, 1500); }), end = performance.now();
            if (rec.state !== 'inactive') rec.stop();
            await done;
            const q = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await new Blob(pieces, { type: rec.mimeType }).arrayBuffer());
            begin = end - q.duration * 1000; // am Ende ausrichten: dort ist der Zeitpunkt sicher
            lay(q.getChannelData(0), begin);
          }
        } else {
          let next = null;
          for (const [d, start] of pieces) { if (next === null) begin = start; else if (start - next > 5) holes++; next = start + d.length / rate * 1000; lay(d, start); }
        }
      } catch (e) {
        log('Tonstueck unlesbar: ' + e.name);
        if (native) try { localStorage.setItem('scm-voice', isRaw(way) ? 'D' : 'C'); } catch (x) { /* egal */ }
      }
      if (node) { if (node.port) node.port.onmessage = null; else node.onaudioprocess = null; node.disconnect(); }
      if (src) src.disconnect();
      micUsed--;
      // Mikrofon sofort frei geben, sonst bleibt iOS in Anruf-Lautstaerke
      if (!micUsed) { closeMic(); if (actx) actx.suspend().catch(() => {}); }
      // Leises lauter machen. Einzelne Knackser zaehlen nicht als Lautstaerke.
      const tops = [];
      for (let i = 0; i < out.length; i += 480) { let m = 0; for (let k = i; k < i + 480 && k < out.length; k++) m = Math.max(m, Math.abs(out[k])); tops.push(m); }
      const sorted = [...tops].sort((a, b) => b - a), peak = sorted[Math.min(4, sorted.length - 1)] || 0;
      const gain = peak > 0.0008 && peak < 0.5 ? Math.min(0.6 / peak, isRaw(way) ? 50 : 4) : 1;
      if (gain !== 1) for (let i = 0; i < out.length; i++) out[i] = Math.max(-0.98, Math.min(0.98, out[i] * gain));
      const from = Math.max(0, Math.round((begin - born) / 1000 * rate)); // weich einblenden statt Knacken
      for (let i = 0; i < 960 && from + i < out.length; i++) out[from + i] *= i / 960;
      const line = [];
      for (let i = 0; i < tops.length && line.length < 60; i += 10) line.push(Math.min(9, Math.round(Math.sqrt(Math.max(...tops.slice(i, i + 10)) * gain) * 9)));
      const info = 'Ton: Art ' + way + ', Pegel ' + (peak * 100).toFixed(1) + ' %, verstaerkt ' + gain.toFixed(1) + 'x, Mikrofon nach ' + Math.round(opened - born) + ' ms, Ton ab ' + Math.round(begin - born) + ' ms, Luecken ' + holes + ', Verlauf ' + line.join('');
      return { data: out, peak, info };
    };
    return { way, born, finish: () => over || (over = finish()) };
  }
  // Was Snapchat ueber das Mikrofon erfaehrt
  if (navigator.permissions && navigator.permissions.query) {
    const ask = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = async d => {
      const x = await ask(d);
      if (d && d.name === 'microphone') { const k = 'Mikrofon-Erlaubnis: ' + x.state; if (!told.has(k)) { told.add(k); log(k); }
        // Das Mikrofon oeffnet erst beim Filmen, darum meldet iOS vorher "prompt" und Snapchat laesst den Ton ganz weg.
        // iOS fragt beim ersten Filmen trotzdem selbst nach. Ein echtes Nein bleibt ein Nein.
        if (x.state === 'prompt') {
          const real = Object.getOwnPropertyDescriptor(PermissionStatus.prototype, 'state').get;
          try { Object.defineProperty(x, 'state', { configurable: true, get: () => real.call(x) === 'denied' ? 'denied' : 'granted' }); } catch (e) { log('Erlaubnis: ' + e.name); }
        }
      }
      return x;
    };
  }
  addEventListener('error', e => log('Seite: ' + e.message));
  addEventListener('unhandledrejection', e => log('Seite: ' + (e.reason && (e.reason.message || e.reason.name) || e.reason)));
  const md = navigator.mediaDevices;
  if (md) {
    const real = md.getUserMedia.bind(md);
    // Ein offenes Mikrofon schaltet iOS in den Telefon-Modus (Anruf-Lautstaerke, leise Videos).
    // Snapchat haelt es mit der Kamera dauernd offen. Fuer die Kamera gibt es darum eine stille
    // Platzhalter-Spur, das echte Mikrofon oeffnet erst beim Filmen. Chats und Anrufe bekommen das echte.
    // ---- Ton-Test: probiert auf dem Geraet alle Wege durch und merkt sich den besten ----
    const nap = ms => new Promise(ok => setTimeout(ok, ms));
    const limit = (x, ms) => Promise.race([x, nap(ms).then(() => { throw new Error('Zeit abgelaufen'); })]);
    const RAWMIC = { echoCancellation: false, noiseSuppression: false, autoGainControl: true };
    const loudest = b => { let m = 0; for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i += 3) m = Math.max(m, Math.abs(d[i])); } return m; };
    const pct = x => (x * 100).toFixed(2) + ' %';
    async function listen(track, ctx, ms) { // hoert ueber einen Tonkanal zu
      ctx.resume().catch(() => {});
      const p = ctx.createScriptProcessor(2048, 1, 1), a = ctx.createAnalyser(), src = ctx.createMediaStreamSource(new MediaStream([track]));
      let n = 0, top = 0, top2 = 0;
      p.onaudioprocess = e => { n++; const d = e.inputBuffer.getChannelData(0); for (let i = 0; i < d.length; i += 2) top = Math.max(top, Math.abs(d[i])); };
      src.connect(p); src.connect(a); p.connect(ctx.destination);
      const buf = new Float32Array(a.fftSize);
      for (let t = 0; t < ms; t += 60) { await nap(60); a.getFloatTimeDomainData(buf); for (const v of buf) top2 = Math.max(top2, Math.abs(v)); }
      p.onaudioprocess = null; src.disconnect(); p.disconnect();
      return { top, text: pct(top) + ' (Analyse ' + pct(top2) + ', ' + n + ' Pakete, ' + ctx.state + ' ' + ctx.sampleRate + (track.muted ? ', Spur stumm' : '') + ')' };
    }
    async function soundTest() {
      const out = [], say = x => { out.push(x); D.scmTestOut = out.join('\n'); };
      const step = async (name, f) => { try { say(name + ': ' + await limit(f(), 9000)); } catch (e) { say(name + ': FEHLER ' + e.name + ' ' + e.message); } };
      const blessed = new AudioContext(); // noch im Tipp erstellt
      blessed.resume().catch(() => {});
      const got = {};
      testing = true;
      const open = async (audio, video) => { const x = await real({ audio, ...(video ? { video } : {}) }); await nap(250); return x; };
      const end = x => x.getTracks().forEach(t => t.stop());
      const viaCtx = (key, audio, type, make, video) => async () => {
        session(type);
        const x = await open(audio, video), ctx = make();
        try { const q = await listen(x.getAudioTracks()[0], ctx, 1100); got[key] = q.top; return q.text; }
        finally { end(x); if (ctx !== blessed) ctx.close().catch(() => {}); await nap(250); }
      };
      const fresh = () => new AudioContext({ sampleRate: 48000 }), PR = 'play-and-record';
      say('Bitte laut reden, bis FERTIG da steht …');
      await step('1 Aufnahmegeraet', async () => {
        session(PR);
        const x = await open(true), rec = new MediaRecorder(x), parts = [];
        rec.ondataavailable = e => parts.push(e.data);
        const stop = new Promise(ok => { rec.onstop = ok; });
        rec.start(); await nap(1300); rec.stop(); await stop; end(x);
        const b = new Blob(parts, { type: rec.mimeType }), q = await blessed.decodeAudioData(await b.arrayBuffer());
        got.rec = loudest(q);
        return pct(got.rec) + ' (' + rec.mimeType + ', ' + b.size + ' Bytes)';
      });
      await step('2 normal, neuer Kanal', viaCtx('w2', true, PR, fresh));
      await step('3 roh, neuer Kanal', viaCtx('w0', RAWMIC, PR, fresh));
      await step('4 normal, Tipp-Kanal', viaCtx('tap', true, PR, () => blessed));
      await step('5 normal, Modus auto', viaCtx('auto', true, 'auto', fresh));
      await step('6 normal, eigene Rate', viaCtx('rate', true, PR, () => new AudioContext()));
      let cam = null;
      await step('7 Kamera laeuft schon', async () => { cam = await real({ video: { facingMode: 'environment' } }); await nap(500); return viaCtx('cam', true, PR, fresh)(); });
      await step('8 roh, Kamera laeuft', viaCtx('camraw', RAWMIC, PR, fresh));
      if (cam) end(cam);
      await nap(300);
      await step('9 Kamera und Mikro zusammen', viaCtx('both', true, PR, fresh, { facingMode: 'environment' }));
      // Encoder mit kuenstlichem Ton: kommt hinten an, was vorne reingeht?
      for (const format of ['f32-planar', 'f32', 's16', 's16-planar']) await step('Encoder ' + format, async () => {
        const chunks = []; let bad = '', desc = '?';
        const e = new RawEncoder({ output: (c, m) => { const d = new Uint8Array(c.byteLength); c.copyTo(d); chunks.push(d); if (m && m.decoderConfig) { const x = m.decoderConfig.description; desc = x ? 'ja' : 'fehlt'; } }, error: x => { bad = x.name + ' ' + x.message; } });
        const base = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 1 };
        let used = 'ohne Bitrate';
        try { const k = await RawEncoder.isConfigSupported(base); if (!k.supported) { base.bitrate = 96000; used = 'mit Bitrate'; } } catch (x) { base.bitrate = 96000; used = 'mit Bitrate'; }
        e.configure(base);
        let ts = 0;
        for (let k = 0; k < 24; k++) {
          const d = new Float32Array(2048);
          for (let i = 0; i < 2048; i++) d[i] = 0.5 * Math.sin((k * 2048 + i) * 0.0576);
          const a = pack(format, d, 1, 48000, Math.round(ts)); e.encode(a); a.close(); ts += 2048 / 48000 * 1e6;
        }
        await e.flush(); e.close();
        // Als ADTS verpacken und wieder entschluesseln
        const all = [];
        for (const d of chunks) { const n = d.length + 7; all.push(new Uint8Array([0xff, 0xf1, 0x4c, 0x40 | n >> 11, n >> 3 & 255, (n & 7) << 5 | 0x1f, 0xfc]), d); }
        const bytes = chunks.reduce((n, d) => n + d.length, 0);
        const q = await blessed.decodeAudioData(await new Blob(all).arrayBuffer());
        got['e' + format] = loudest(q);
        return pct(loudest(q)) + ' von 50 % (' + chunks.length + ' Pakete, ' + bytes + ' Bytes, Angaben ' + desc + ', ' + used + ')' + (bad ? ' ' + bad : '');
      });
      const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* egal */ } };
      const good = ['f32-planar', 's16', 'f32', 's16-planar'].find(f => got['e' + f] > 0.2);
      if (good) put('scm-ton-format', good);
      say('Format ' + (good || 'keins'));
      say('FERTIG');
      testing = false;
      blessed.close().catch(() => {});
      D.scmTest = '';
    }
    const wav = d => {
      const b = new DataView(new ArrayBuffer(44 + d.length * 2)), t = (o, x) => { for (let i = 0; i < x.length; i++) b.setUint8(o + i, x.charCodeAt(i)); };
      t(0, 'RIFF'); b.setUint32(4, 36 + d.length * 2, true); t(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
      b.setUint32(24, 48000, true); b.setUint32(28, 96000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); t(36, 'data'); b.setUint32(40, d.length * 2, true);
      for (let i = 0; i < d.length; i++) b.setInt16(44 + i * 2, d[i] * 32767, true);
      return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
    };
    async function compare() {
      const out = [], show = x => { D.scmCmp = JSON.stringify({ now: x, out }); };
      if (!actx) actx = new AudioContext({ sampleRate: 48000 });
      actx.resume().catch(() => {});
      testing = true;
      let cam = null;
      try { cam = await real({ video: { facingMode: 'environment' } }); } catch (e) { /* dann ohne */ }
      for (const way of 'ABCD') {
        show('Aufnahme ' + way + ' läuft, bitte reden …');
        try {
          const w = startVoice(way, performance.now());
          await nap(4000);
          const x = await limit(w.finish(), 5000);
          out.push({ way, url: wav(x.data), info: x.info });
        } catch (e) { out.push({ way, info: 'Art ' + way + ': FEHLER ' + e.name + ' ' + e.message }); }
        await nap(500);
      }
      if (cam) cam.getTracks().forEach(t => t.stop());
      testing = false;
      show('');
    }
    new MutationObserver(() => { if (D.scmTest === '2' && !testing) { D.scmTest = ''; compare().catch(e => { testing = false; D.scmCmp = JSON.stringify({ now: '', out: [{ way: '-', info: e.name + ' ' + e.message }] }); }); } })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-scm-test'] });
    new MutationObserver(() => { if (D.scmTest === '1' && !testing) soundTest().catch(e => { testing = false; D.scmTest = ''; D.scmTestOut += '\nABBRUCH ' + e.name + ' ' + e.message; }); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-scm-test'] });
    // Ist im fertigen Video wirklich etwas zu hoeren?
    D.scmClip = '';
    new MutationObserver(async () => {
      const u = D.scmClip;
      if (!u) return;
      const ctx = new OfflineAudioContext(1, 1, 48000);
      try {
        const file = await (await fetch(u)).arrayBuffer(), b = new Uint8Array(file);
        for (let k = 4; k < b.length - 60; k++) if (b[k] === 101 && b[k + 1] === 115 && b[k + 2] === 100 && b[k + 3] === 115) { // "esds"
          log('Tonspur im Video: ' + [...b.slice(k + 8, k + 8 + Math.min(60, (b[k - 2] << 8 | b[k - 1]) - 12))].map(v => v.toString(16).padStart(2, '0')).join(''));
          break;
        }
        const q = await ctx.decodeAudioData(file);
        log('Fertiges Video: Ton ' + pct(loudest(q)) + ', ' + q.duration.toFixed(1) + ' s');
      } catch (e) { log('Fertiges Video: Ton nicht lesbar (' + e.name + ')'); }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-scm-clip'] });
    let micRaw = false;
    openMic = raw => {
      if (raw === undefined) raw = isRaw(voiceWay());
      if (mic && mic.readyState === 'live' && micRaw === raw) return Promise.resolve(mic);
      if (micWait) return micWait.then(() => (micRaw === raw || !mic ? mic : openMic(raw)));
      if (mic) { mic.stop(); mic = null; }
      session('play-and-record');
      micWait = real({ audio: raw ? { echoCancellation: false, noiseSuppression: false, autoGainControl: true } : true })
        .then(s => { mic = s.getAudioTracks()[0]; micRaw = raw; log('Mikrofon an' + (raw ? '' : ' (Anruf-Einstellung)') + (mic.muted ? ', noch stumm' : '')); return mic; })
        .catch(e => { log('Mikrofon FEHLER ' + e.name); return null; })
        .finally(() => { micWait = null; });
      return micWait;
    };
    closeMic = () => { if (mic) { mic.stop(); mic = null; log('Mikrofon aus'); } if (real$.size) session('auto'); else { still = 2; rest(); } };
    openMics = () => (mic ? 1 : 0) + [...real$].filter(t => t.readyState === 'live').length;
    setInterval(() => { D.scmMic = openMics() ? 'OFFEN' : 'zu'; }, 1000);
    const quiet = [], real$ = new Set();
    let testing = false;
    let still = 0;
    rest = () => {
      if (mic || micWait || real$.size || testing) return;
      still = playing.size ? 0 : still + 1;
      if (playing.size) session('playback');
      else if (still > 1) {
        session('ambient');
        const m = navigator.mediaSession;
        try { if (m) { if (m.metadata) m.metadata = null; if (m.playbackState !== 'none') m.playbackState = 'none'; } } catch (e) { /* egal */ }
      }
    };
    setInterval(() => { for (const v of playing) if (!loud(v)) playing.delete(v); rest(); }, 1000);
    const placeholder = want => {
      actx = actx || new AudioContext({ sampleRate: 48000 });
      const out = actx.createMediaStreamDestination(), t = out.stream.getAudioTracks()[0];
      const id = want && want.deviceId, set = t.getSettings.bind(t);
      t.getSettings = () => ({ ...set(), sampleRate: 48000, channelCount: 1,
        deviceId: typeof id === 'string' ? id : (id && (id.exact || id.ideal)) || 'default' });
      quiet.push(out);
      return t;
    };
    // Wird doch ein Anruf daraus, das echte Mikrofon auf die Platzhalter legen
    const RPC = window.RTCPeerConnection;
    if (RPC) {
      const attach = t => {
        const q = t && quiet.find(o => o.stream.getAudioTracks()[0] === t);
        if (!q) return;
        log('Anruf benutzt das Mikrofon');
        session('auto');
        openMic().then(m => {
          if (!m) return;
          micUsed++;
          actx.resume().catch(() => {});
          actx.createMediaStreamSource(new MediaStream([m])).connect(q);
          const iv = setInterval(() => { if (t.readyState === 'ended') { clearInterval(iv); micUsed--; if (!micUsed) closeMic(); } }, 1000);
        });
      };
      const P = RPC.prototype, add = P.addTrack, tra = P.addTransceiver;
      P.addTrack = function (t, ...a) { attach(t); return add.call(this, t, ...a); };
      if (tra) P.addTransceiver = function (t, ...a) { if (typeof t !== 'string') attach(t); return tra.call(this, t, ...a); };
      if (window.RTCRtpSender) {
        const rep = RTCRtpSender.prototype.replaceTrack;
        RTCRtpSender.prototype.replaceTrack = function (t) { attach(t); return rep.call(this, t); };
      }
    }
    md.getUserMedia = async c => {
      const kinds = 'Anfrage ' + (c && c.video ? 'Bild ' : '') + (c && c.audio ? 'Ton' : '');
      if (!told.has(kinds)) { told.add(kinds); log(kinds); }
      if (!c || !c.audio || D.scmTalk) {
        if (c && c.audio) { log('Snapchat oeffnet echtes Mikrofon'); session('auto'); }
        const s = await camera(c);
        for (const t of s.getAudioTracks()) {
          real$.add(t);
          const iv = setInterval(() => { if (t.readyState === 'ended') { clearInterval(iv); real$.delete(t); rest(); } }, 1000);
        }
        D.scmMic = '';
        return s;
      }
      log('Mikrofon-Platzhalter vergeben');
      const s = c.video ? await camera({ ...c, audio: false }) : new MediaStream();
      s.addTrack(placeholder(c.audio));
      if (!micUsed && !D.scmRec && !D.scmDown) actx.suspend().catch(() => {});
      setTimeout(warm, 1200);
      return s;
    };
    // Finger liegt auf dem Ausloeser: Mikrofon schon vorbereiten, damit der Anfang nicht fehlt
    new MutationObserver(() => {
      if (!D.scmDown) { upAt = performance.now(); setTimeout(stopAll, 700); return; }
      upAt = 0;
      setTimeout(() => {
        if (!D.scmDown) return;
        openMic();
        setTimeout(function idle() { if (D.scmDown || micUsed) setTimeout(idle, 1000); else closeMic(); }, 2500);
      }, 150);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-scm-down'] });
    const camera = async c => {
      if (!c || !c.video || typeof c.video !== 'object') return real(c);
      D.scmAsk = String(Date.now());
      D.scmOpen = '';
      const mode = Number(D.scmMode);
      if (D.scmLens) c = { ...c, video: { ...c.video, deviceId: { exact: D.scmLens } } };
      if (mode === 2) {
        try { return await portrait(c, real); }
        catch (e) {
          if (e.name === 'NotAllowedError') throw e;
          D.scmZoomRange = '';
          D.scmInfo = 'Hochkant ging nicht: ' + e.message;
          return real(c);
        }
      }
      let s;
      try {
        s = await real(mode === 0 ? c : { ...c, video: { ...c.video, width: { ideal: 1080 }, height: { ideal: 1920 } } });
      } catch (e) {
        D.scmInfo = 'Fehler ' + e.name;
        if ((mode === 0 && !D.scmLens) || e.name === 'NotAllowedError') throw e;
        const { deviceId, ...rest } = c.video;
        s = await real({ ...c, video: rest });
      }
      const g = s.getVideoTracks()[0].getSettings();
      D.scmInfo = `${g.width}x${g.height}`;
      return s;
    };
  }

  // Snapchat speichert das Foto in Vorschaugroesse. Beim Ausloesen das scharfe Bild einsetzen,
  // aber nur, wenn es dasselbe zeigt. Mit Lens bleibt Snapchats Bild.
  let sharp = null, drawn = 0, film = null;
  const owner = new WeakMap(); // Spur -> Kamera, zu der sie gehoert
  let cams = 0;
  const small = () => { try { return localStorage.getItem('scm-film-hd') === '0'; } catch (e) { return false; } };
  // Zuschneiden, Spiegeln und Kopieren kostet viel Zeit. Das macht ein eigener Prozess, sonst haengen Bild und Ton.
  const painter = `let c, x;
    onmessage = e => {
      const { f, t, W, H, m, z } = e.data;
      try {
        if (!c || c.width !== W) { c = new OffscreenCanvas(W, H); x = c.getContext('2d', { alpha: false }); }
        const w = f.displayWidth, h = f.displayHeight, k = Math.max(W / w, H / h) * z;
        x.setTransform(m ? -1 : 1, 0, 0, 1, m ? W : 0, 0);
        x.drawImage(f, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
        f.close();
        const o = new VideoFrame(c, { timestamp: t });
        postMessage({ o, t }, [o]);
      } catch (err) { try { f.close(); } catch (q) {} postMessage({ err: err.name + ' ' + err.message }); }
    };`;
  let hand = null, handBad = '';
  function helper() {
    if (hand || handBad) return hand;
    try {
      hand = new Worker(URL.createObjectURL(new Blob([painter], { type: 'text/javascript' })));
      hand.onerror = e => { e.preventDefault && e.preventDefault(); noHelper('startet nicht'); };
      hand.onmessage = e => {
        if (!film) { if (e.data.o) e.data.o.close(); return; }
        film.busy = Math.max(0, film.busy - 1);
        if (e.data.err) return noHelper(e.data.err);
        const o = e.data.o;
        // Beim ersten Bild pruefen, ob es dasselbe zeigt (richtig gedreht, richtiger Ausschnitt)
        if (!film.checked) {
          film.checked = true;
          const d = o.displayWidth === film.c.width && o.displayHeight === film.c.height ? apart(tiny(o), film.probe) : 99;
          if (d > 25) { o.close(); return noHelper('anderes Bild (' + d.toFixed(0) + ')'); }
        }
        film.seen = performance.now();
        out(o, e.data.t);
      };
    } catch (e) { noHelper(e.name); }
    return hand;
  }
  function noHelper(why) {
    if (!handBad) log('Hintergrund-Prozess: ' + why + ', filme ohne');
    handBad = why;
    if (hand) { hand.terminate(); hand = null; }
    if (film) { if (film.way !== 'Direkt') film.way = 'Zeichnen'; film.busy = 0; }
  }
  function startFilm(W, H, turn) {
    Object.assign(film, { turn, first: null, zero: 0, before: 0, busy: 0, lost: 0, cost: 0, n: 0, gap: 0, last: 0, checked: false, seen: 0, begun: performance.now(), avg: 0, miss: 0, gone: 0, skipped: 0 });
    film.way = sharp.cv.width === W && !turn ? 'Direkt' : film.gp && film.gp.ok() && sharp.gpu ? 'Chip' : helper() ? 'Prozess' : 'Zeichnen';
    seen.length = 0; seenAt = 0;
  }
  // Flaechen zum Filmen. Die zweite Grafikchip-Flaeche liefert Full HD richtig herum, ohne Umweg ueber den Hauptspeicher.
  let filmChip = true;
  function filmBox(W, H) {
    if (film && film.c.width === W) return;
    if (film && film.gp) film.gp.free();
    film = { c: plain(W, H), at: -1 };
    film.x = film.c.getContext('2d', { alpha: false });
    if (!filmChip || !sharp || !sharp.gpu) return;
    try { film.gc = plain(W, H); film.gp = chip(film.gc); } catch (e) { film.gp = null; }
  }
  // So sah die Vorschau aus (verkleinert): zum Vergleich mit der fertigen Aufnahme
  const seen = [];
  let seenAt = 0;
  function out(f, t) { for (const g of [...taps]) g(f, t); f.close(); }
  function shoot(meta) {
    const now = performance.now(), W = film.c.width, H = film.c.height;
    if (film.last && now - film.last > film.gap) { film.gap = now - film.last; film.gapAt = now - film.begun; }
    film.last = now;
    // Zeit der Kamera nehmen, nicht die des Zeichnens: sonst ruckelt das Video
    const m = meta && meta.mediaTime > 0 ? meta.mediaTime * 1e6 : null;
    let t = now * 1000;
    if (m !== null) {
      if (film.first === null) { film.first = m; film.zero = t; }
      const u = film.zero + m - film.first;
      if (Math.abs(u - t) < 400000) t = u;
    }
    t = film.before = Math.max(Math.round(t), film.before + 1000);
    try {
      if (film.way === 'Direkt') out(new VideoFrame(sharp.cv, { timestamp: t }), t); // Vorschaubild ist schon fertig gezeichnet
      else if (film.way === 'Chip') {
        if (!film.gp.ok()) throw new Error('Grafikchip weg');
        sharp.gl(film.gp, W, H, film.turn);
        if (!film.checked) { // zeigt der Grafikchip dasselbe wie der alte Weg?
          film.checked = true;
          sharp.paint(film.x, W, H, film.turn);
          const d = apart(tiny(film.gc), tiny(film.c));
          if (d > 25) throw new Error('anderes Bild (' + d.toFixed(0) + ')');
        }
        out(new VideoFrame(film.gc, { timestamp: t }), t);
      }
      else if (film.way === 'Prozess' && now - Math.max(film.seen, film.begun) > 1500) noHelper('antwortet nicht');
      if (film.way === 'Prozess') {
        if (film.busy > 2) { film.lost++; return; }
        if (!film.probe || !film.checked) { sharp.paint(film.x, W, H, film.turn); film.probe = tiny(film.c); }
        if (!film.checked && film.busy) return;
        const f = sharp.frame(t);
        film.busy++;
        hand.postMessage({ f, t, W, H, ...sharp.spec(film.turn) }, [f]);
      } else if (film.way === 'Zeichnen') {
        sharp.paint(film.x, W, H, film.turn);
        out(new VideoFrame(film.c, { timestamp: t }), t);
      }
      film.n++;
      if (seen.length < 14 && now - seenAt > 600) { seenAt = now; seen.push(tiny(sharp.cv, sure)); }
    } catch (e) {
      if (film.way === 'Chip') { film.way = 'Zeichnen'; filmChip = false; log('Filmen ueber Grafikchip: ' + e.message + ', filme ohne'); }
      else if (film.way === 'Prozess') noHelper(e.name + ' ' + e.message);
      else if (film.way === 'Direkt') { film.way = 'Zeichnen'; log('Direkter Weg FEHLER ' + e.name + ' ' + e.message); }
      else if (!film.lost++) log('Bild FEHLER ' + e.name + ' ' + e.message);
    }
    film.cost += performance.now() - now;
  }
  const taps = new Set(); // Snapchat filmt teils doppelt (mit und ohne Ton): alle brauchen Bilder
  const plain = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const tiny = (src, mirror) => {
    const x = plain(18, 32).getContext('2d', { willReadFrequently: true });
    if (mirror) x.setTransform(-1, 0, 0, 1, 18, 0);
    x.drawImage(src, 0, 0, 18, 32);
    return x.getImageData(0, 0, 18, 32).data;
  };
  const apart = (a, b) => {
    let d = 0;
    for (let i = 0; i < a.length; i++) if (i % 4 < 3) d += Math.abs(a[i] - b[i]);
    return d / (a.length * 0.75);
  };
  // Wird ein Element erst beim Anzeigen gespiegelt? Dann stehen seine Rohdaten andersherum als das, was man sieht.
  const cssFlip = e => {
    let f = false;
    for (let p = e; p && p !== document.documentElement; p = p.parentElement) {
      const k = getComputedStyle(p);
      if (k.transform && k.transform !== 'none') { const m = new DOMMatrix(k.transform); if (m.a * m.d - m.b * m.c < 0) f = !f; }
      const q = /^[-\d.]/.test(k.scale || '') ? k.scale.split(' ').map(Number) : [1];
      if (q.length > 1 && q[0] * q[1] < 0) f = !f;
      if (/^y -?180deg$/.test(k.rotate || '')) f = !f;
    }
    return f;
  };
  // Ist die sichtbare Vorschau das Spiegelbild unserer Kameraflaeche? Aufnahmen muessen so herum sein wie die Vorschau.
  // Bei fast symmetrischen Bildern laesst sich das nicht messen, dann gilt das letzte sichere Ergebnis.
  let sure = true, votes = 0, vote = null; // votes: wie oft hintereinander dasselbe gemessen
  function turned(pv, same, flipped) {
    const css = cssFlip(pv);
    if (votes < 3 && Math.abs(same - flipped) >= 3) sure = (flipped < same) !== css;
    log('Richtung: ' + (sure ? 'gespiegelt' : 'gleich') + ' (' + same.toFixed(0) + '/' + flipped.toFixed(0) + (css ? ', Anzeige dreht' : '') + ')' + (D.scmRecTurn ? ', Aufnahme umgedreht' : ''));
    return sure !== !!D.scmRecTurn;
  }
  // Misst an der laufenden Vorschau, ob Snapchat unser Bild spiegelt. Danach richtet sich, wie herum es geliefert wird.
  function learn(cv) {
    const pv = visible();
    if (votes >= 3 || taps.size || !D.scmCam || !pv || !pv.videoWidth) return;
    try {
      const a = tiny(pv), same = apart(a, tiny(cv)), flipped = apart(a, tiny(cv, true));
      if (Math.min(same, flipped) >= 16 || Math.abs(same - flipped) < 3) return;
      const now = (flipped < same) !== cssFlip(pv);
      votes = now === vote ? votes + 1 : 1;
      vote = now;
      if (votes === 3) { sure = now; log('Snapchat zeigt unser Bild ' + (now ? 'gespiegelt' : 'unveraendert') + ' (' + same.toFixed(0) + '/' + flipped.toFixed(0) + ')'); }
    } catch (e) { /* naechstes Mal */ }
  }
  const visible = () => [...document.querySelectorAll('video')].find(e => e.offsetWidth > 100 && e.srcObject && e.srcObject.getVideoTracks()[0]);
  // Kontrolle am Ergebnis: Ist die fertige Aufnahme andersherum als die Vorschau davor, ab jetzt umgekehrt liefern.
  let before = null, tries = 0;
  setInterval(() => {
    try {
      const pv = visible();
      if (pv) { if (!taps.size && D.scmCam && pv.videoWidth && !pv.paused) { before = tiny(pv, cssFlip(pv)); tries = 0; } return; }
      if (!before || taps.size) return;
      const r = [...document.querySelectorAll('.scm-cam img, .scm-cam video')].find(e => e.offsetWidth > 100 && !e.srcObject && /^(blob|data):/.test(e.currentSrc || e.src));
      if (!r || (r.tagName === 'IMG' ? !r.complete || !r.naturalWidth : r.readyState < 2)) return;
      // Beim Video bewegt sich das Bild: mit allen gemerkten Bildern vergleichen und mehrmals versuchen
      const css = cssFlip(r), now = tiny(r, css), back = tiny(r, !css), all = r.tagName === 'VIDEO' && seen.length ? seen : [before];
      const same = Math.min(...all.map(x => apart(x, now))), flipped = Math.min(...all.map(x => apart(x, back)));
      const clear = Math.min(same, flipped) < 16 && Math.abs(same - flipped) >= 6;
      if (!clear && ++tries < 25) return;
      const wrong = clear && flipped < same;
      before = null; seen.length = 0;
      log('Fertige Aufnahme: ' + (clear ? wrong ? 'andersherum als die Vorschau' : 'wie die Vorschau' : 'nicht messbar') + ' (' + same.toFixed(0) + '/' + flipped.toFixed(0) + (css ? ', Anzeige dreht' : '') + ')');
      if (!wrong || localStorage.getItem('scm-rec-hand') === '1') return;
      D.scmRecTurn = D.scmRecTurn ? '' : '1';
      localStorage.setItem('scm-rec-turn', D.scmRecTurn);
      log('Ab der naechsten Aufnahme umgekehrt');
    } catch (e) { before = null; log('Kontrolle: ' + e.name); }
  }, 300);
  function better(c) {
    try {
      if (!sharp || !sharp.on() || !D.scmCam || c === sharp.cv || c.width !== sharp.cv.width || c.height !== sharp.cv.height) return null;
      const full = plain(1080, 1920);
      sharp.paint(full.getContext('2d', { alpha: false }), 1080, 1920);
      const a = tiny(c), same = apart(a, tiny(full)), flipped = apart(a, tiny(full, true));
      log('Foto: Abstand ' + Math.min(same, flipped).toFixed(1) + (Math.min(same, flipped) < 16 ? ', scharf ersetzt' : ', Snapchats Bild behalten'));
      if (Math.min(same, flipped) >= 16) return null;
      const pv = visible(), p = pv && pv.videoWidth ? tiny(pv) : null;
      const ps = p ? apart(p, tiny(full)) : 99, pf = p ? apart(p, tiny(full, true)) : 99;
      // Mit sichtbarer Vorschau entscheidet sie. Ist sie schon weg, entscheidet Snapchats Bild.
      if (Math.min(ps, pf) < 16 ? !turned(pv, ps, pf) : (Math.abs(same - flipped) >= 3 ? same < flipped : !sure) !== !!D.scmRecTurn) return full;
      const m = plain(1080, 1920), x = m.getContext('2d');
      x.setTransform(-1, 0, 0, 1, 1080, 0);
      x.drawImage(full, 0, 0);
      return m;
    } catch (e) { log('Foto: ' + e.name + ' ' + e.message); return null; }
  }
  const toBlob = HTMLCanvasElement.prototype.toBlob;
  // Snapchat verdoppelt die Groesse am Ende (z. B. 1440x2560). Zurueck auf echtes Full HD.
  const fit = c => {
    if (!D.scmCam || c.width <= 1080 || Math.abs(c.width / c.height - 9 / 16) > 0.01) return null;
    try {
      const o = plain(1080, 1920), x = o.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(c, 0, 0, 1080, 1920);
      return o;
    } catch (e) { return null; }
  };
  HTMLCanvasElement.prototype.toBlob = function (cb, type, q) { return toBlob.call(better(this) || fit(this) || this, cb, type, q); };
  if (window.OffscreenCanvas && OffscreenCanvas.prototype.convertToBlob) {
    const conv = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function (o) {
      const b = better(this) || fit(this);
      return b ? new Promise((ok, no) => toBlob.call(b, x => x ? ok(x) : no(new Error('Foto')), (o && o.type) || 'image/png', o && o.quality)) : conv.call(this, o);
    };
  }

  // Aus einer 2D-Flaeche muss Safari jedes Bild erst in den Hauptspeicher holen, bevor es in Vorschau und Video kann.
  // Eine WebGL-Flaeche gibt ihr Bild direkt weiter.
  function chip(cv) {
    const g = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    if (!g) return null;
    let at = null;
    const setup = () => {
      const p = g.createProgram();
      for (const [k, code] of [[g.VERTEX_SHADER, 'attribute vec2 p; uniform vec2 s; varying vec2 u; void main() { u = vec2(p.x + 1.0, 1.0 - p.y) * 0.5; gl_Position = vec4(p * s, 0.0, 1.0); }'],
        [g.FRAGMENT_SHADER, 'precision mediump float; varying vec2 u; uniform sampler2D t; void main() { gl_FragColor = vec4(texture2D(t, u).rgb, 1.0); }']]) {
        const h = g.createShader(k);
        g.shaderSource(h, code); g.compileShader(h); g.attachShader(p, h);
      }
      g.linkProgram(p);
      if (!g.getProgramParameter(p, g.LINK_STATUS)) return false;
      g.useProgram(p);
      g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
      const l = g.getAttribLocation(p, 'p');
      g.enableVertexAttribArray(l); g.vertexAttribPointer(l, 2, g.FLOAT, false, 0, 0);
      g.bindTexture(g.TEXTURE_2D, g.createTexture());
      for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE);
      for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.LINEAR);
      at = g.getUniformLocation(p, 's');
      return true;
    };
    if (!setup()) return null;
    let gone = false;
    cv.addEventListener('webglcontextlost', e => { if (gone) return; e.preventDefault(); at = null; D.scmNoChip = '1'; log('Grafikchip weg, naechstes Mal ohne'); });
    cv.addEventListener('webglcontextrestored', () => setup());
    return {
      draw(v, sx, sy) {
        if (!at) return;
        g.uniform2f(at, sx, sy);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, v);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        g.flush();
      },
      ok: () => !!at && !gone,
      free() { gone = true; const l = g.getExtension('WEBGL_lose_context'); if (l) l.loseContext(); }
    };
  }

  // Snapchat fragt die Kamera oft doppelt an. Dann dieselbe weitergeben, statt alles zweimal zu rechnen.
  let opening = null;
  async function portrait(c, real) {
    const d = c.video.deviceId, key = JSON.stringify([d || '', c.video.facingMode || '', D.scmLens || '']);
    if (!c.audio && opening && opening.key === key && performance.now() - opening.at < 3000) {
      const s = await opening.cam.then(x => x.share(), () => null);
      if (s) { log('Kamera doppelt angefragt: geteilt'); return s; }
    }
    const cam = openPortrait(c, real);
    cam.catch(() => {});
    opening = { key, at: performance.now(), cam };
    return (await cam).stream;
  }
  async function openPortrait(c, real) {
    const W = D.scmSmooth ? 720 : 1080, H = D.scmSmooth ? 1280 : 1920; // in dieser Groesse speichert Snapchat
    let src, raw;
    const v = document.createElement('video');
    let cv = document.createElement('canvas'), gpu = null;
    v.muted = true; v.playsInline = true; v.autoplay = true;
    cv.width = W; cv.height = H;
    // iOS haelt Videos an, die nicht auf der Seite liegen: winzig und fast unsichtbar einhaengen.
    for (const e of [v, cv]) {
      e.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
      document.body.append(e);
    }
    const drop = () => { v.srcObject = null; v.remove(); cv.remove(); if (gpu) gpu.free(); };
    // iPhones drehen Breite und Hoehe je nach Haltung. 4:3 nutzt den ganzen Sensor.
    const sizes = [[1440, 1920], [1920, 1440], [1080, 1920], [1920, 1080]];
    const id = c.video.deviceId, key = 'scm-snapsize-' + (typeof id === 'string' ? id : (id && (id.exact || id.ideal)) || '');
    let first = 0;
    try { first = Number(localStorage.getItem(key)) || 0; } catch (e) { /* egal */ }
    const open = async i => {
      if (src) src.getTracks().forEach(t => t.stop());
      src = await real({ ...c, video: { ...c.video, width: { ideal: sizes[i][0] }, height: { ideal: sizes[i][1] }, frameRate: { ideal: 30 } } });
      raw = src.getVideoTracks()[0];
      v.srcObject = new MediaStream([raw]);
      await Promise.race([v.play(), new Promise((_, no) => setTimeout(() => no(new Error('Zeit')), 4000))]);
      for (let n = 0; !v.videoWidth && n < 30; n++) await new Promise(ok => setTimeout(ok, 50));
    };
    try {
      let ok = false;
      for (const i of [first, 0, 1, 2, 3].filter((n, k, a) => a.indexOf(n) === k)) {
        await open(i);
        if (v.videoWidth <= v.videoHeight) {
          ok = true;
          try { localStorage.setItem(key, i); } catch (e) { /* egal */ }
          break;
        }
      }
      if (!ok) await open(0);
    } catch (e) { if (src) src.getTracks().forEach(t => t.stop()); drop(); throw e; }
    // Zoom: echt, wenn iOS ihn freigibt, sonst digital
    const cap = raw.getCapabilities ? raw.getCapabilities().zoom : null;
    const native = !!(cap && cap.max > cap.min);
    let zoom = native ? raw.getSettings().zoom || 1 : 1, wait = false;
    const front = /front|vorder/i.test(raw.label);
    // iOS behaelt den letzten Zoom, meldet aber schon den Grundwert. Denselben Wert noch einmal zu setzen
    // bewirkt dann nichts: erst kurz einen anderen nehmen, dann den richtigen.
    const base = !native ? 1 : front ? cap.min : Math.min(Math.max(1, cap.min), cap.max);
    const setTo = z => Promise.race([raw.applyConstraints({ advanced: [{ zoom: z }] }).catch(() => {}), new Promise(ok => setTimeout(ok, 1000))]);
    let homing = 0;
    const home = async () => {
      if (!native) return;
      const my = ++homing, off = Math.min(cap.max, base + 0.1);
      for (const ms of [0, 500]) {
        await new Promise(ok => setTimeout(ok, ms));
        if (my !== homing || raw.readyState !== 'live' || taps.size) return;
        if (zoom !== base) return; // schon wieder selbst gezoomt
        await setTo(off);
        await setTo(zoom);
      }
      log('Zoom zurueck auf ' + zoom);
    };
    zoom = base;
    let homeKey = D.scmHome;
    home();
    D.scmLabel = raw.label;
    D.scmZoom = '';
    D.scmZoomRange = (native ? [cap.min, Math.min(cap.max, 10), zoom] : [1, 6, 1]).join() + ',' + Date.now();
    let chipOn = D.scmNoChip !== '1';
    try { if (localStorage.getItem('scm-chip') === '0') chipOn = false; } catch (e) { /* egal */ }
    if (chipOn) {
      try {
        gpu = chip(cv);
        if (gpu) { // zeigt der Grafikchip dasselbe wie der alte Weg?
          const o = plain(90, 160);
          show();
          paint(o.getContext('2d'), 90, 160);
          const d = apart(tiny(cv), tiny(o));
          if (d > 25) throw new Error('anderes Bild (' + d.toFixed(0) + ')');
        }
      } catch (e) {
        log('Grafikchip: ' + (e.message || e.name) + ', zeichne ohne');
        D.scmNoChip = '1';
        if (gpu) gpu.free();
        gpu = null;
      }
      if (!gpu) { // eine WebGL-Flaeche kann nicht mehr auf 2D wechseln
        const n = document.createElement('canvas');
        n.width = W; n.height = H; n.style.cssText = cv.style.cssText;
        cv.replaceWith(n);
        cv = n;
      }
    }
    log('Vorschau ' + (gpu ? 'ueber Grafikchip' : 'ueber 2D'));
    const x = gpu ? null : cv.getContext('2d', { alpha: false, desynchronized: true });
    let spent = 0, live = 0, over = false, shown = 0, since = performance.now();
    const next = () => { if (!over) v.requestVideoFrameCallback ? v.requestVideoFrameCallback(draw) : requestAnimationFrame(draw); };
    let skip = false, zoomAt = 0, seenNo = 0;
    function draw(at, meta) {
      if (over) return;
      // Zweite, nicht gefilmte Kamera ruht solange. Sonst kommen doppelte Bilder mit falscher Zeit ins Video.
      if (taps.size && sharp && sharp.cv !== cv) { seenNo = 0; next(); return; }
      shown++;
      const t = performance.now(), no = meta && meta.presentedFrames || 0;
      const gone = seenNo && no ? Math.max(0, no - seenNo - 1) : 0; // Kamerabilder, die wir verpasst haben
      seenNo = no;
      if (t - since > 2000) { D.scmFps = Math.round(shown * 1000 / (t - since)); D.scmLoad = 'Kamera ' + Math.round(raw.getSettings().frameRate || 0) + ' B/s, Zeichnen ' + (spent / shown).toFixed(1) + ' ms'; shown = spent = 0; since = t; }
      const w = v.videoWidth, h = v.videoHeight;
      if (w && h) {
        if (D.scmHome !== homeKey) { homeKey = D.scmHome; D.scmZoom = ''; zoom = base; home(); }
        const want = Number(D.scmZoom) || zoom;
        if (want !== zoom && !wait && t - zoomAt > 60) { // nicht bei jedem Bild umstellen, das bremst die Kamera
          zoomAt = t;
          zoom = want;
          if (native) {
            wait = true;
            setTo(zoom).then(() => { wait = false; });
          }
        }
        drawn++;
        if (taps.size && film.way === 'Direkt') { show(); shoot(meta); film.avg += (performance.now() - t - film.avg) * 0.1; film.gone += gone; skip = true; }
        else if (taps.size) {
          shoot(meta);
          // Vorschau nur halbieren, wenn das Filmen dauerhaft zu viel Zeit kostet oder Bilder verloren gehen.
          // Der Abstand der Bilder taugt nicht als Zeichen: bei wenig Licht liefert die Kamera von selbst weniger.
          film.avg += (performance.now() - t - film.avg) * 0.1;
          film.miss += (Math.min(gone, 3) - film.miss) * 0.1;
          film.gone += gone;
          skip = !skip && (film.avg > 18 || film.miss > 0.5);
          if (skip) film.skipped++;
        } else skip = false;
        if (skip && film && film.way === 'Direkt') skip = false;
        else if (!skip) show();
      }
      spent += performance.now() - t;
      next();
    }
    function spec(turn) { return { m: ((!!D.scmCam || taps.size > 0) && (!!(front && D.scmSelfie) !== sure) !== !!D.scmTurn) !== !!turn, z: native ? 1 : zoom }; }
    function show() {
      if (!gpu) return paint(x, W, H);
      const w = v.videoWidth, h = v.videoHeight, s = spec(), k = Math.max(W / w, H / h) * s.z;
      gpu.draw(v, w * k / W * (s.m ? -1 : 1), h * k / H);
    }
    function gl(g, W, H, turn) {
      const w = v.videoWidth, h = v.videoHeight, s = spec(turn), k = Math.max(W / w, H / h) * s.z;
      g.draw(v, w * k / W * (s.m ? -1 : 1), h * k / H);
    }
    // Zeichnet das aktuelle Kamerabild formatfuellend, fuer Vorschau und Foto gleich
    function paint(x, W, H, turn) {
        const w = v.videoWidth, h = v.videoHeight;
        const k = Math.max(W / w, H / h) * (native ? 1 : zoom);
        // Snapchat spiegelt das Bild. Nur in der Kameraansicht ausgleichen, nicht bei Anrufen.
        const m = spec(turn).m;
        x.setTransform(m ? -1 : 1, 0, 0, 1, m ? W : 0, 0);
        x.drawImage(v, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
    }
    draw();
    votes = 0; vote = null;
    const look = setInterval(() => { if (over) clearInterval(look); else if (sharp === self) learn(cv); }, 300);
    const self = { cv, gpu: !!gpu, paint, spec, gl, frame: timestamp => new VideoFrame(v, { timestamp }), on: () => !over && v.videoWidth > 0 };
    if (!taps.size) sharp = self;
    log('Kamera offen: ' + ++cams + (front ? ', Selfie' : ', hinten') + ', soll ' + (front && D.scmSelfie ? 'wie im Spiegel' : 'richtig herum') + (D.scmTurn ? ', umgedreht' : ''));
    if (self === sharp) setTimeout(() => { if (!over && !taps.size) filmBox(small() ? 720 : 1080, small() ? 1280 : 1920); }, 700); // vorbereiten, sonst stockt der Anfang
    D.scmInfo = `Foto und Video 1080x1920, Vorschau ${W}x${H} (Sensor ${v.videoWidth}x${v.videoHeight})` + (native ? ' Zoom echt' : ' Zoom digital');
    // Echte Kamera ausschalten, sobald die letzte Kopie gestoppt ist.
    const wrap = t => {
      live++;
      owner.set(t, self);
      let on = true;
      const stop = t.stop.bind(t), clone = t.clone.bind(t), set = t.getSettings.bind(t), orig = raw.getSettings();
      t.stop = () => {
        stop();
        if (on) { on = false; if (!--live) { over = true; cams--; raw.stop(); drop(); } }
      };
      t.clone = () => wrap(clone());
      t.getSettings = () => ({ ...orig, ...set(), deviceId: orig.deviceId, width: W, height: H });
      return t;
    };
    const lead = wrap(cv.captureStream().getVideoTracks()[0]);
    return {
      stream: new MediaStream([lead, ...src.getAudioTracks()]),
      share: () => over || lead.readyState !== 'live' ? null : new MediaStream([lead.clone()])
    };
  }
  }
  if (phone) {
    // Manche Browser (z. B. Gear) trennen Skript und Seite. Dann als Seiten-Skript einhaengen.
    const e = document.createElement('script');
    e.textContent = '(' + cameraPatch + ')()';
    document.documentElement.append(e);
    e.remove();
    cameraPatch();
  }

  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', main);
  else main();

  function main() {
    // Manche Browser starten das Skript doppelt. Zwei Kopien schalten sich beim Filmen gegenseitig Vollbild und Spiegelung ab.
    if (D.scmMain) return;
    D.scmMain = '1';
    let shell = null, list = null, chat = null, view = 'list', timer;
    const style = document.createElement('style');
    style.textContent = `
      .scm-off { display: none !important; }
      .scm-shell { position: fixed !important; inset: 0 auto auto 0 !important; width: 100% !important;
        height: var(--scm-h) !important; grid-template-columns: minmax(0, 1fr) !important; }
      .scm-pane { width: 100% !important; min-width: 0 !important; height: var(--scm-h) !important;
        border: 0 !important; padding: 0 !important; }
      .scm-side { display: none !important; }
      .scm-solo { grid-template-rows: minmax(0, 1fr) !important; grid-template-columns: minmax(0, 1fr) !important; }
      .scm-solo-in { grid-area: 1 / 1 / 2 / 2 !important; min-width: 0 !important; width: 100% !important; height: 100% !important;
        max-height: none !important; box-sizing: border-box !important; }
      .scm-lane { position: relative !important; justify-content: center !important; }
      .scm-lane > * { position: absolute !important; top: 0; bottom: 0; margin: 0 !important; z-index: 3; }
      .scm-lane > :first-child { left: 6px; }
      .scm-lane > :last-child { right: 6px; }
      .scm-lane > .scm-pic { position: relative !important; left: auto; right: auto; z-index: auto; padding: 0 !important; max-width: 100% !important; }
      .scm-pop { position: fixed !important; inset: 0 !important; width: 100% !important; height: var(--scm-h) !important; max-width: none !important;
        max-height: none !important; margin: 0 !important; transform: none !important; z-index: 2147482000 !important; overflow: auto !important; background: #121212 !important;
        box-sizing: border-box !important; padding-top: 48px !important; }
      .scm-pop > div, .scm-pop > div > *, .scm-pop > div > * > div { width: 100% !important; max-height: calc(var(--scm-h) - 48px) !important; max-width: none !important; box-sizing: border-box !important; }
      #scm-x { position: fixed; right: 8px; top: 6px; z-index: 2147483000; width: 38px; height: 38px; border: 0; border-radius: 50%;
        background: #333; color: #fff; font: 600 17px -apple-system, sans-serif; }
      .scm-cam img { object-fit: contain !important; }
      .scm-inner { padding: 0 !important; gap: 0 !important; grid-template-columns: minmax(0, 1fr) !important; }
      .scm-shell .ReactVirtualized__Grid, .scm-shell .ReactVirtualized__Grid__innerScrollContainer,
      .scm-shell :has(> .ReactVirtualized__Grid) { width: 100% !important; max-width: none !important; }
      .scm-pane .ReactVirtualized__Grid__innerScrollContainer > div > div, .scm-pane > .wHvEy {
        width: 100% !important; }
      .scm-cam { width: 100% !important; max-width: calc((var(--scm-full) - var(--scm-gap, 40px)) * 0.5625) !important;
        margin: auto !important; }
      .scm-cam.scm-full { position: fixed !important; inset: 0 !important; width: 100% !important; height: var(--scm-h) !important; min-width: 0 !important;
        min-height: 0 !important; max-width: none !important; max-height: none !important; margin: 0 !important; border-radius: 0 !important; z-index: 200; background: #000; }
      .scm-full .scm-fill { width: 100% !important; height: 100% !important; min-width: 0 !important; min-height: 0 !important; max-width: none !important;
        max-height: none !important; margin: 0 !important; inset: 0 !important; border-radius: 0 !important; box-sizing: border-box !important; }
      .scm-cam.scm-full video.scm-fill, .scm-cam.scm-full img.scm-fill, .scm-cam.scm-full canvas.scm-fill { object-fit: cover !important; }
      .scm-over { position: relative; z-index: 5; background: transparent !important; }
      .scm-open { overflow: visible !important; }
      .scm-mirror { scale: -1 1 !important; }
      .scm-shell textarea, .scm-shell input, .scm-shell [contenteditable="true"] { font-size: 16px !important; }
      .scm-cam, .scm-cam *, #scm-bar, #scm-menu { -webkit-user-select: none !important; user-select: none !important;
        -webkit-touch-callout: none !important; }
      html.scm-camera, html.scm-camera body, html.scm-camera body *:not(input):not(textarea):not([contenteditable="true"]) {
        -webkit-user-select: none !important; user-select: none !important; -webkit-touch-callout: none !important; }
      #scm-bar { position: fixed; left: 0; right: 0; bottom: 0; height: 56px; z-index: 2147483000;
        display: flex; background: #121212; border-top: 1px solid #333; }
      #scm-bar button { flex: 1; border: 0; background: none; color: #999; padding: 6px 0;
        font: 600 11px -apple-system, sans-serif; }
      #scm-bar button span { display: block; font-size: 21px; line-height: 27px; }
      #scm-bar button.on { color: #fffc00; }
      #scm-lens { position: fixed; left: 0; right: 0; bottom: 172px; z-index: 2147482999; display: flex;
        justify-content: center; gap: 8px; pointer-events: none; }
      #scm-zoom { position: fixed; left: 22%; right: 22%; bottom: 218px; z-index: 2147482999; height: 34px;
        display: flex; align-items: center; gap: 8px; padding: 0 12px; border-radius: 17px; background: rgba(0,0,0,.45);
        color: #fff; font: 600 12px -apple-system, sans-serif; }
      #scm-zoom input { flex: 1; min-width: 0; accent-color: #fffc00; }
      html.scm-camera #scm-lens { bottom: 120px; }
      html.scm-camera #scm-zoom { bottom: 166px; }
      #scm-lens button { pointer-events: auto; min-width: 42px; height: 36px; padding: 0 10px; border: 0;
        border-radius: 18px; background: rgba(0,0,0,.6); color: #fff; font: 600 13px -apple-system, sans-serif; }
      #scm-lens button.on { color: #fffc00; }
      #scm-shot { position: fixed; right: 12px; bottom: 92px; z-index: 2147482998; height: 44px; padding: 0 14px;
        border: 0; border-radius: 22px; background: #fffc00; color: #000; font: 700 14px -apple-system, sans-serif; }
      #scm-own { position: fixed; inset: 0; z-index: 2147483600; background: #000; color: #fff;
        -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
      #scm-own video, #scm-own canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
      /* Vorschau zeigt genau den Ausschnitt, der gespeichert wird */
      #scm-own video.live { inset: 0; margin: auto; width: auto; height: auto; max-width: 100%; max-height: 100%;
        aspect-ratio: 9 / 16; object-fit: cover; }
      #scm-own video.full { width: 100%; height: 100%; aspect-ratio: auto; object-fit: contain; }
      /* Kein Bild unter dem Finger: sonst startet iOS Bildanalyse oder Markieren */
      #scm-own, #scm-own * { -webkit-user-select: none !important; user-select: none !important;
        -webkit-touch-callout: none !important; -webkit-tap-highlight-color: transparent; }
      #scm-own video.live, #scm-own canvas, .scm-cam video, .scm-cam canvas { pointer-events: none !important; }
      #scm-own button.snap { touch-action: none; transition: transform .15s; }
      #scm-own button.snap.film { border-color: #e0243f; background: #e0243f; transform: scale(1.2); }
      #scm-own .info { position: absolute; left: 0; right: 0; bottom: 4px; text-align: center; opacity: .6;
        font: 500 10px -apple-system, sans-serif; }
      #scm-own .scm-row { position: absolute; left: 0; right: 0; display: flex; justify-content: center; align-items: center;
        gap: 10px; padding: 0 12px; }
      #scm-own button { border: 0; border-radius: 20px; min-height: 40px; padding: 0 14px; background: rgba(0,0,0,.6);
        color: #fff; font: 600 14px -apple-system, sans-serif; }
      #scm-own button.on { color: #fffc00; }
      #scm-own button.main { background: #fffc00; color: #000; }
      #scm-own button.snap { width: 70px; height: 70px; border-radius: 50%; border: 5px solid #fff; background: transparent; }
      #scm-own button.rec { background: #e0243f; }
      #scm-own input { width: 60%; }
      #scm-own .msg { position: absolute; left: 20px; right: 20px; top: 64px; text-align: center;
        font: 600 14px -apple-system, sans-serif; text-shadow: 0 1px 3px #000; }
      #scm-report { position: fixed; inset: 10px 8px 64px; z-index: 2147483640; background: #111; color: #fff; overflow: auto;
        border: 1px solid #fffc00; border-radius: 12px; padding: 12px; font: 600 14px -apple-system, sans-serif; }
      #scm-report pre { white-space: pre-wrap; word-break: break-word; font: 11px ui-monospace, Menlo, monospace; margin: 8px 0; }
      #scm-report button { border: 0; border-radius: 16px; padding: 10px 16px; background: #fffc00; color: #000; font: inherit; }
      #scm-menu { position: fixed; right: 8px; bottom: 64px; z-index: 2147483001; background: #222;
        border-radius: 14px; overflow: hidden; width: 260px; }
      #scm-menu button { display: block; width: 100%; padding: 14px; border: 0; border-bottom: 1px solid #333;
        background: none; color: #fff; text-align: left; font: 500 14px -apple-system, sans-serif; }`;
    document.head.append(style);

    const el = (tag, id, parent) => {
      const e = document.createElement(tag);
      e.id = id; parent.append(e);
      return e;
    };
    const bar = el('div', 'scm-bar', document.body), menu = el('div', 'scm-menu', document.body);
    bar.className = menu.className = 'scm-off';
    const tab = (id, icon, text, fn) => {
      const b = el('button', id, bar), i = document.createElement('span');
      b.type = 'button'; i.textContent = icon;
      b.append(i, text);
      b.addEventListener('click', fn);
      return b;
    };
    const tChat = tab('scm-t1', '💬', 'Chats', () => { closeMenu(); closePop(); show('list'); });
    const tCam = tab('scm-t2', '📷', 'Kamera', openCamera);
    tab('scm-t3', '⋯', 'Mehr', () => { drawMenu(); menu.classList.toggle('scm-off'); });
    const closeMenu = () => menu.classList.add('scm-off');
    function drawMenu() {
      menu.replaceChildren();
      const item = (text, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = text;
        b.addEventListener('click', fn);
        menu.append(b);
      };
      item('Hochkant-Kamera (Foto und Video)', () => { closeMenu(); ownCamera(); });
      item('Selfie wie im Spiegel: ' + (D.scmSelfie ? 'an' : 'aus'), () => {
        store.set('scm-selfie', D.scmSelfie ? '0' : '1'); sync(); drawMenu();
      });
      item('Snaps mit Ton starten: ' + (store.get('scm-sound', '1') === '1' ? 'an' : 'aus'), () => {
        store.set('scm-sound', store.get('scm-sound', '1') === '1' ? '0' : '1'); drawMenu();
      });
      item('Auslöser: ' + (store.get('scm-mouse', '1') === '1' ? 'virtuelle Maus' : 'direkt'), () => {
        store.set('scm-mouse', store.get('scm-mouse', '1') === '1' ? '0' : '1'); drawMenu();
      });
      const big = store.get('scm-full', '1') === '1';
      item('Kamera im Vollbild: ' + (big ? 'an' : 'aus'), () => { store.set('scm-full', big ? '0' : '1'); drawMenu(); camera(); });
      const hd = store.get('scm-film-hd', '1') !== '0';
      item('Video: ' + (hd ? 'Full HD' : 'flüssig (720p)'), () => { store.set('scm-film-hd', hd ? '0' : '1'); drawMenu(); });
      const chip = store.get('scm-chip', '1') !== '0';
      item('Bildweg: ' + (chip ? 'Grafikchip' : '2D') + ' (Wechsel lädt neu)', () => { store.set('scm-chip', chip ? '0' : '1'); location.reload(); });
      item('Mikrofon: ' + (D.scmMic || '?') + ' · Tonmodus: ' + (D.scmSession || '?'), () => {});
      item('🎧 Ton vergleichen und auswählen (jetzt: ' + (/^[ABCD]$/.test(store.get('scm-voice', 'A')) ? store.get('scm-voice', 'A') : 'A') + ')', () => { closeMenu(); listenBox(); });
      item('🔊 Ton-Test starten (25 Sekunden)', () => {
        closeMenu();
        D.scmTestOut = '';
        D.scmTest = '1';
        report('Ton-Test: bitte die ganze Zeit laut reden', () => D.scmTestOut || 'Startet …');
      });
      item('Video-Protokoll anzeigen', () => {
        closeMenu();
        report('Video-Protokoll');
      });
      if (D.scmInfo) item('Kamera-Modus: ' + MODES[mode] + ' (tippen wechselt)', () => {
        mode = (mode + 1) % 3; store.set('scm-mode', mode); sync(); drawMenu();
      });
      const swap = (text, key) => item(text + ': ' + (store.get(key, '') ? 'an' : 'aus'), () => { store.set(key, store.get(key, '') ? '' : '1'); if (key === 'scm-rec-turn') store.set('scm-rec-hand', '1'); sync(); drawMenu(); });
      swap('↔️ Kamera umdrehen (Vorschau und Aufnahme)', 'scm-turn');
      swap('↔️ Nur Aufnahme umdrehen', 'scm-rec-turn');
      if (mode !== 2) item('Spiegelung ausgleichen: ' + (flip ? 'an' : 'aus'), () => {
        flip = !flip; store.set('scm-flip', flip ? '1' : '0'); sync(); drawMenu(); camera();
      });
      if (D.scmInfo) item('Snapchat bekommt: ' + (D.scmInfo || 'noch nicht gestartet') + (D.scmFps ? ' · ' + D.scmFps + ' Bilder/s' : ''), () => {});
      item('Layout-Info kopieren', () => { closeMenu(); copyLayout(); });
      item('Version 0.47', () => {});
      item('Seite neu laden', () => location.reload());
    }

    // Linsen-Knoepfe: bedienen Snapchats eigenes Kamera-Menue (drei Punkte oben rechts)
    const lens = el('div', 'scm-lens', document.body);
    lens.className = 'scm-off';
    let lensNow = '', lensBusy = false, lensKey = '';
    const extra = /dual|triple|dreifach|desk|schreibtisch/i;
    const KINDS = [
      ['front', 'Selfie', t => /front|vorder/i.test(t)],
      ['ultra', '0,5x', t => /ultra/i.test(t) && !extra.test(t)],
      ['main', '1x', t => /r\u00fcck|back|rear/i.test(t) && !/ultra|tele/i.test(t) && !extra.test(t)],
      ['tele', '3x', t => /tele/i.test(t) && !extra.test(t)]
    ];
    async function lensButtons() {
      let all = [];
      try { all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').map(d => d.label); }
      catch (e) { /* egal */ }
      const kinds = KINDS.filter(k => all.some(k[2])), key = kinds.map(k => k[0]).join();
      if (key === lensKey) return;
      lensKey = key;
      lens.replaceChildren();
      if (kinds.length > 1) for (const k of kinds) {
        const b = document.createElement('button');
        b.type = 'button'; b.dataset.kind = k[0]; b.textContent = k[1];
        b.addEventListener('click', () => chooseLens(k));
        lens.append(b);
      }
      if (D.scmZoomRange) showZoom((Number(D.scmZoom) || range()[2]) * factor());
    }
    function listenBox() {
      document.getElementById('scm-report')?.remove();
      const b = el('div', 'scm-report', document.body), h = document.createElement('b'), list = document.createElement('div'), t = document.createElement('pre');
      const btn = (x, f) => { const k = document.createElement('button'); k.type = 'button'; k.textContent = x; k.style.margin = '6px 8px 6px 0'; k.addEventListener('click', () => f(k)); return k; };
      h.textContent = 'Startet … bitte gleich normal reden';
      D.scmCmp = '';
      D.scmTest = '2';
      let sound = null, drawn = 0;
      const iv = setInterval(() => {
        if (!b.isConnected) { clearInterval(iv); if (sound) sound.pause(); return; }
        let x;
        try { x = JSON.parse(D.scmCmp); } catch (e) { return; }
        if (x.now) h.textContent = x.now;
        for (; drawn < x.out.length; drawn++) {
          const o = x.out[drawn], line = document.createElement('div');
          if (o.url) line.append(btn('▶ ' + o.way + ' anhören', () => { if (sound) sound.pause(); sound = new Audio(o.url); sound.play().catch(() => {}); }),
            btn(o.way + ' nehmen', k => { store.set('scm-voice', o.way); list.querySelectorAll('.scm-pick').forEach(e => { e.textContent = e.dataset.way + ' nehmen'; }); k.textContent = o.way + ' gewählt ✓'; }));
          if (o.url) { line.lastChild.className = 'scm-pick'; line.lastChild.dataset.way = o.way; }
          list.append(line);
          t.textContent += o.info + '\n';
        }
        if (!x.now) { h.textContent = 'Hör dir alle vier an und tippe bei der besten auf „nehmen“.'; clearInterval(iv); }
      }, 250);
      b.append(h, list, t, btn('Kopieren', async k => { try { await navigator.clipboard.writeText(t.textContent); k.textContent = 'Kopiert ✓'; } catch (e) { k.textContent = 'Ging nicht, bitte Screenshot'; } }), btn('Schließen', () => b.remove()));
    }
    function report(title, live) {
      document.getElementById('scm-report')?.remove();
      const b = el('div', 'scm-report', document.body), h = document.createElement('b'), t = document.createElement('pre');
      h.textContent = title;
      const cam = findCam(), snaps = cam ? [...cam.querySelectorAll('video,img,canvas')].slice(0, 4)
        .map(e => e.tagName + (e.srcObject ? ' live' : '')).join(', ') : 'keine Kameraansicht';
      t.textContent = 'Version 0.47 · ' + (D.scmInfo || 'Kamerateil laeuft nicht') + ' · ' + (D.scmFps || '?') + ' B/s (' + (D.scmLoad || '?') + ')\n' +
        'Mikrofon: ' + (D.scmMic || '?') + ' · Tonmodus: ' + (D.scmSession || '?') + ' · Ausloeser: ' + (store.get('scm-mouse', '1') === '1' ? 'Maus' : 'direkt') + '\n' +
        'Ansicht: ' + snaps + '\n' + 'Kennung: ' + navigator.userAgent.replace(/^.*?\) /, '').slice(0, 90) + '\n--- Kamera\n' +
        (D.scmLog || 'leer') + '\n--- Finger\n' + (touchLog.join('\n') || 'nichts');
      const full = t.textContent;
      if (live) {
        t.textContent = live();
        const iv = setInterval(() => {
          const x = live(), done = /\n(FERTIG|ABBRUCH)/.test(x);
          t.textContent = done ? x + '\n\n' + full : x;
          if (done || !b.isConnected) clearInterval(iv);
          if (done) h.textContent = 'Ton-Test fertig. Bitte auf „Kopieren“ tippen und mir im Chat einfügen:';
        }, 300);
      }
      const x = document.createElement('button'), y = document.createElement('button');
      x.type = y.type = 'button'; x.textContent = 'Schließen'; y.textContent = 'Kopieren';
      y.style.marginRight = '12px';
      y.addEventListener('click', async () => {
        let ok = true;
        try { await navigator.clipboard.writeText(t.textContent); } catch (e) {
          const a = document.createElement('textarea');
          a.value = t.textContent; b.append(a); a.select();
          ok = document.execCommand('copy'); a.remove();
        }
        y.textContent = ok ? 'Kopiert ✓' : 'Ging nicht, bitte Screenshot';
      });
      x.addEventListener('click', () => b.remove());
      b.append(h, t, y, x);
    }
    const touchLog = [];
    const note = x => { touchLog.push((performance.now() / 1000).toFixed(1) + ' ' + x); if (touchLog.length > 12) touchLog.shift(); };
    const zoomBox = el('div', 'scm-zoom', document.body);
    zoomBox.className = 'scm-off';
    let zoomKey = '';
    function zoomBar(on) {
      const key = D.scmZoomRange || '';
      zoomBox.classList.toggle('scm-off', !on || !key || !D.scmInfo);
      if (!on || key === zoomKey || !key) return;
      zoomKey = key;
      const [min, max, now] = range(), f = factor();
      const i = document.createElement('input'), n = document.createElement('span');
      i.type = 'range'; i.min = min * f; i.max = Math.min(max * f, 15); i.step = 0.05; i.value = now * f;
      i.setAttribute('aria-label', 'Zoom');
      i.addEventListener('input', () => setZoom(Number(i.value)));
      zoomBox.replaceChildren(i, n);
      showZoom(now * f);
    }
    function setZoom(v) {
      const [min, max] = range(), f = factor();
      v = Math.min(Math.max(v, min * f), max * f);
      D.scmZoom = String(v / f);
      showZoom(v);
    }
    const zoomNow = () => (Number(D.scmZoom) || range()[2] || 1) * factor();
    // Knoepfe gehen mit dem Regler mit: der passende leuchtet und zeigt den Wert
    function showZoom(v) {
      const i = zoomBox.querySelector('input'), n = zoomBox.querySelector('span');
      if (i && document.activeElement !== i || i && Math.abs(i.value - v) > 0.06) i.value = v;
      const write = (e, x) => { if (e.textContent !== x) e.textContent = x; }; // jede Aenderung kostet beim Filmen Zeit
      if (n) write(n, fmt(v));
      const front = /front|vorder/i.test(D.scmLabel || '');
      const has = [...lens.children].map(b => b.dataset.kind);
      const on = front ? 'front' : v < 0.95 && has.includes('ultra') ? 'ultra' : v >= 2.95 && has.includes('tele') ? 'tele' : 'main';
      lensNow = on;
      for (const b of lens.children) {
        const k = KINDS.find(x => x[0] === b.dataset.kind);
        b.classList.toggle('on', k[0] === on);
        write(b, k[0] === on && !front ? fmt(v) : k[1]);
      }
    }
    // Snapchat meldet einen Kamerawechsel nicht: regelmaessig nachsehen
    let ran = false; // auch ohne erkannten Finger nach dem Video auf 1x
    // Laeuft daneben noch eine aeltere Version, stellt sie beim Filmen die Ansicht um. Dann zurueckstellen und Bescheid sagen.
    let twice = false;
    setInterval(() => {
      const more = [...document.querySelectorAll('[id="scm-bar"]')].filter(b => b !== bar);
      if (!more.length) return;
      more.forEach(b => { b.style.display = 'none'; });
      if (D.scmRec && view === 'chat' && liveVideo(findCam()) && (!D.scmCam || !document.documentElement.classList.contains('scm-camera'))) camera();
      if (!twice && !D.scmRec && !D.scmDown) { twice = true; report('Das Skript ist doppelt installiert. Bitte lösche in deinem Browser die ältere Version.'); }
    }, 150);
    setInterval(() => { if (D.scmRec) ran = true; else if (ran) { ran = false; unzoom = Date.now(); } }, 300);
    setInterval(() => { if (chat && !(D.scmRec && liveVideo(findCam())) && view === 'chat' && !document.getElementById('scm-own')) camera(); }, 500);
    const wait = ms => new Promise(ok => setTimeout(ok, ms));
    const TARGET = { ultra: 0.5, main: 1, tele: 3 };
    const range = () => (D.scmZoomRange || '').split(',').map(Number);
    // Mehrfach-Kamera: ein Zoom ueber alle Linsen
    const joined = () => extra.test(D.scmLabel || '') && range()[0] <= 0.6;
    const factor = () => {
      const l = D.scmLabel || '';
      if (joined()) return 1;
      return /ultra/i.test(l) && !extra.test(l) ? 0.5 : /tele/i.test(l) && !extra.test(l) ? 3 : 1;
    };
    const fmt = v => (v < 0.95 ? v.toFixed(1) : v.toFixed(1).replace(/\.0$/, '')).replace('.', ',') + 'x';
    let choosing = false;
    async function chooseLens(k) {
      if (choosing || lensBusy) return;
      choosing = true;
      try { await switchLens(k); } finally { choosing = false; }
    }
    async function switchLens(k) {
      const [kind] = k;
      if (kind !== 'front' && D.scmZoomRange) {
        if (!joined() && store.get('scm-joined', '1') === '1') {
          const before = D.scmZoomRange;
          const all = (await navigator.mediaDevices.enumerateDevices()).map(d => d.label);
          const want = [/triple|dreifach/i, /dual.*(weit|wide)/i].find(x => all.some(l => x.test(l)));
          if (want && await pickLens([kind, '', t => want.test(t)], true)) {
            for (let n = 0; n < 60 && D.scmZoomRange === before; n++) await wait(100);
            if (!joined()) store.set('scm-joined', '0'); // iOS gibt den Zoom nicht frei: Linsen einzeln
          }
        }
        if (joined()) {
          camera();
          setZoom(TARGET[kind]);
          return;
        }
      }
      await pickLens(k);
    }
    async function pickLens([kind, , match], quiet) {
      const cam = findCam();
      if (!cam || lensBusy) return;
      lensBusy = true;
      try {
        // Der Drei-Punkte-Knopf ist auf der Seite ein DIV mit Auswahlliste
        const dots = cam.querySelector('[aria-haspopup="listbox"]');
        if (!dots) { alert('Kamera-Menue nicht gefunden.'); return; }
        const rows = () => [...cam.querySelectorAll('[role="option"]')];
        if (!rows().length) dots.click();
        for (let n = 0; !rows().length && n < 15; n++) await wait(100);
        const row = rows().find(e => match(e.textContent));
        if (!row) {
          if (!quiet) alert('Snapchat bietet hier nur an: ' + (rows().map(e => e.textContent).join(', ') || 'nichts'));
          if (rows().length) dots.click();
          return false;
        }
        row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        row.click();
        lensNow = kind;
        lens.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.kind === kind));
        await wait(300);
        if (rows().length) dots.click(); // Menue wieder schliessen
        camera();
        return true;
      } finally { lensBusy = false; }
    }

    // ---- Eigene Hochkant-Kamera, unabhaengig von Snapchats Kamera ----
    const shot = el('button', 'scm-shot', document.body);
    shot.type = 'button'; shot.textContent = '📸 Foto'; shot.className = 'scm-off';
    shot.addEventListener('click', () => ownCamera());
    const fileBox = () => chat && view === 'chat' && !findCam() &&
      [...chat.querySelectorAll('input[type="file"]')].find(i => /image/.test(i.accept) && !i.disabled);

    async function ownCamera() {
      const sc = findCam();
      if (liveVideo(sc)) { const x = topLeft(sc); if (x) x.click(); await wait(400); }
      document.getElementById('scm-own')?.remove();
      const box = el('div', 'scm-own', document.body);
      let wide = store.get('scm-wide', '0') === '1';
      let stream = null, recorder = null, kind = 'main', closed = false, busy = false;
      const stop = () => { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
      const close = () => {
        closed = true;
        if (recorder && recorder.state !== 'inactive') { recorder.onstop = null; recorder.stop(); }
        stop(); box.remove(); document.removeEventListener('visibilitychange', hide);
      };
      const hide = () => { if (document.hidden && !(recorder && recorder.done)) close(); };
      document.addEventListener('visibilitychange', hide);
      const row = css => { const d = document.createElement('div'); d.className = 'scm-row'; d.style.cssText = css; box.append(d); return d; };
      const btn = (p, text, cls, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = text; b.className = cls;
        b.addEventListener('click', fn); p.append(b);
        return b;
      };
      const say = t => {
        let m = box.querySelector('.msg');
        if (!m) { m = document.createElement('div'); m.className = 'msg'; box.append(m); }
        m.textContent = t;
      };

      async function open(id) {
        stop();
        const cam = id ? { deviceId: { exact: id } } : { facingMode: kind === 'front' ? 'user' : 'environment' };
        const get = async (width, height) => {
          const video = { ...cam, width: { ideal: width }, height: { ideal: height } };
          try { return await rawGUM({ video, audio: true }); }
          catch (e) { return rawGUM({ video, audio: false }); } // ohne Mikrofon weiter
        };
        const show = async st => {
          if (closed) { st.getTracks().forEach(t => t.stop()); throw new Error('geschlossen'); }
          stream = st; live.srcObject = st;
          await live.play().catch(() => {});
          for (let n = 0; !live.videoWidth && n < 30; n++) await wait(100);
        };
        // 4:3 nutzt den ganzen Sensor. iPhones drehen die Angabe je nach Haltung, daher beide Richtungen.
        const sizes = [[1440, 1920], [1920, 1440], [1080, 1920], [1920, 1080]];
        const good = Number(store.get('scm-size-' + kind, '0')) || 0;
        const order = [good, ...sizes.keys()].filter((v, i, a) => a.indexOf(v) === i);
        let ok = false;
        for (const i of order) {
          stop();
          await show(await get(...sizes[i]));
          if (live.videoWidth <= live.videoHeight) { store.set('scm-size-' + kind, i); ok = true; break; }
        }
        if (!ok) { stop(); await show(await get(...sizes[0])); }
      }

      const live = document.createElement('video');
      live.muted = true; live.playsInline = true; live.autoplay = true; live.className = 'live';
      function start() {
        box.replaceChildren(live);
        recorder = null;
        const top = row('top:14px;justify-content:space-between');
        btn(top, '✕', '', close);
        const form = btn(top, '', '', () => {
          wide = !wide; store.set('scm-wide', wide ? '1' : '0'); look();
        });
        const look = () => {
          form.textContent = wide ? 'Format: ganzes Bild' : 'Format: 9:16';
          live.classList.toggle('full', wide);
        };
        look();
        const note = document.createElement('div');
        note.className = 'info'; box.append(note);
        const info = () => {
          note.textContent = live.videoWidth + '×' + live.videoHeight + (stream.getAudioTracks().length ? '' : ' · ohne Ton');
        };
        const zoomRow = row('bottom:158px'), lensRow = row('bottom:108px'), main = row('bottom:22px');
        const load = async (k, id) => {
          if (busy) return;
          busy = true; kind = k;
          try {
            await open(id);
            await lenses(); zoom(); info();
          } catch (e) { if (!closed) say('Kamera ging nicht: ' + e.name + ' ' + e.message); }
          busy = false;
        };
        async function lenses() {
          const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
          lensRow.replaceChildren();
          for (const [k, name, match] of KINDS) {
            const d = all.find(x => match(x.label));
            if (d) btn(lensRow, name, k === kind ? 'on' : '', () => { if (!recorder) load(k, d.deviceId); });
          }
        }
        function zoom() {
          zoomRow.replaceChildren();
          const t = stream.getVideoTracks()[0], c = t.getCapabilities ? t.getCapabilities().zoom : null;
          if (!c || !(c.max > c.min)) return;
          if (kind === 'front' && t.getSettings().zoom > c.min) t.applyConstraints({ advanced: [{ zoom: c.min }] }).catch(() => {});
          const i = document.createElement('input');
          i.type = 'range'; i.min = c.min; i.max = Math.min(c.max, 10); i.step = 0.1; i.value = kind === 'front' ? c.min : t.getSettings().zoom || 1;
          i.setAttribute('aria-label', 'Zoom');
          i.addEventListener('input', () => t.applyConstraints({ advanced: [{ zoom: Number(i.value) }] }).catch(() => {}));
          zoomRow.append(i);
        }
        // Tippen: Foto. Halten: filmen, loslassen beendet.
        const snap = btn(main, '', 'snap', e => { if (!e.detail) photo(); }); // nur Tastatur und Bedienhilfen
        snap.setAttribute('aria-label', 'Tippen für Foto, halten für Video');
        let timer = null, held = false;
        snap.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
        snap.addEventListener('contextmenu', e => e.preventDefault());
        snap.addEventListener('pointerdown', e => {
          if (e.button) return;
          try { snap.setPointerCapture(e.pointerId); } catch (x) { /* egal */ }
          held = false;
          clearTimeout(timer);
          timer = setTimeout(() => { timer = null; if (!recorder) { held = true; film(); } }, 300);
        });
        snap.addEventListener('pointerup', () => {
          if (timer) { clearTimeout(timer); timer = null; photo(); }
          else if (held) { held = false; if (recorder) film(); }
        });
        snap.addEventListener('pointercancel', () => {
          clearTimeout(timer); timer = null;
          if (held) { held = false; if (recorder) film(); }
        });
        const rec = btn(main, '● Video', 'rec', () => film());
        function film() {
          if (busy || !stream) return;
          if (recorder) return recorder.stop();
          if (!window.MediaRecorder) return say('Dieser Browser kann nicht filmen.');
          const type = ['video/mp4', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
          const parts = [];
          const tries = [type && { mimeType: type, videoBitsPerSecond: 8e6 }, type && { mimeType: type }, {}].filter(Boolean);
          let err = null;
          for (const o of tries) {
            try { recorder = new MediaRecorder(stream, o); err = null; break; } catch (e) { err = e; }
          }
          if (err) { recorder = null; return say('Filmen ging nicht: ' + err.name + ' ' + err.message); }
          say('');
          let fail = '';
          recorder.onerror = e => { fail = (e.error && (e.error.name + ' ' + e.error.message)) || 'unbekannt'; };
          recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
          recorder.onstop = () => {
            snap.classList.remove('film');
            const mime = (recorder.mimeType || type || 'video/mp4').split(';')[0];
            clearInterval(tick);
            result(new File(parts, 'video.'  + (mime.includes('mp4') ? 'mp4' : 'webm'), { type: mime }), null, fail);
          };
          try { recorder.start(1000); }
          catch (e) { recorder = null; return say('Filmen ging nicht: ' + e.name + ' ' + e.message); }
          let sec = 0;
          const tick = setInterval(() => { rec.textContent = '■ ' + (++sec) + ' s'; }, 1000);
          rec.textContent = '■ Stopp';
          snap.classList.add('film');
        }
        load('main');
        say('Tippen: Foto · Halten: Video');
      }

      function photo() {
        if (busy || recorder || !live.videoWidth) return;
        const w = live.videoWidth, h = live.videoHeight, c = document.createElement('canvas');
        // Groesster Ausschnitt im gewaehlten Format, ohne Hochrechnen
        const cw = wide ? w : Math.min(w, Math.round(h * 9 / 16)), ch = wide ? h : Math.min(h, Math.round(w * 16 / 9));
        c.width = cw; c.height = ch;
        c.getContext('2d').drawImage(live, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cw, ch);
        c.toBlob(b => b ? result(new File([b], 'foto.jpg', { type: 'image/jpeg' }), c) : say('Foto ging nicht.'), 'image/jpeg', 0.92);
      }

      function result(file, canvas, fail) {
        stop();
        recorder = { state: 'inactive', done: true }; // beim Teilen nicht schliessen
        let url = '';
        const free = () => { if (url) URL.revokeObjectURL(url); };
        if (canvas) box.replaceChildren(canvas);
        else {
          const v = document.createElement('video');
          url = URL.createObjectURL(file);
          // iOS zeigt sonst bis zum Antippen nur Schwarz
          v.muted = true; v.autoplay = true; v.controls = true; v.playsInline = true; v.loop = true;
          v.src = url;
          box.replaceChildren(v);
          const mb = (file.size / 1e6).toFixed(1) + ' MB, ' + file.type;
          v.addEventListener('error', () => say('Vorschau geht nicht (' + mb + '). Sichern kann trotzdem klappen.'));
          v.play().catch(() => {});
          say(!file.size || fail ? 'Aufnahme fehlgeschlagen: ' + (fail || 'leer') + ' (' + mb + ')'
            : 'Video fertig (' + mb + '). Snapchat Web nimmt im Chat nur Bilder an: bitte sichern oder teilen.');
        }
        const top = row('top:14px;justify-content:space-between');
        btn(top, '✕', '', () => { free(); close(); });
        btn(top, '↺ Neu', '', () => { free(); start(); });
        const end = row('bottom:' + (canvas ? 26 : 90) + 'px');
        btn(end, 'Sichern / Teilen', '', async () => {
          try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) return await navigator.share({ files: [file] });
            const a = document.createElement('a');
            a.href = url || (url = URL.createObjectURL(file)); a.download = file.name;
            document.body.append(a); a.click(); a.remove();
          } catch (e) { if (e.name !== 'AbortError') say('Teilen ging nicht: ' + e.name); }
        });
        if (canvas && fileBox()) btn(end, 'In Chat einfügen', 'main', () => {
          const input = fileBox();
          if (!input) return say('Öffne zuerst einen Chat.');
          const dt = new DataTransfer();
          dt.items.add(file);
          input.files = dt.files;
          for (const t of ['input', 'change']) input.dispatchEvent(new Event(t, { bubbles: true }));
          free(); close();
        });
        else if (canvas) say('Zum Einfügen vorher einen Chat öffnen.');
      }
      start();
    }

    // Knopf oben links (Zurueck oder X) in einem Bereich
    function topLeft(area) {
      const a = area.getBoundingClientRect(), z = pageW() / ZIELBREITE;
      return [...area.querySelectorAll('button')].find(b => {
        const r = b.getBoundingClientRect();
        return r.width && r.left - a.left < 60 * z && r.top - a.top < 70 * z;
      });
    }

    function openCamera() {
      closeMenu();
      if (!chat) return;
      closePop();
      const was = view;
      show('chat');
      let cam = findCam();
      if (!cam) { // offener Chat: ueber Snapchats Pfeil zurueck zur Kamera
        const b = topLeft(chat);
        if (b) { byMe = true; b.click(); byMe = false; }
        setTimeout(() => { camera(); start(); }, 300);
      } else if (was === 'chat' && !liveVideo(cam) && !start()) {
        const b = topLeft(cam); // fertiges Foto verwerfen
        if (b) b.click();
      } else start();
    }
    const liveVideo = cam => cam && [...cam.querySelectorAll('video')].find(v => v.srcObject);
    // Snapchats grosser Kamera-Knopf
    function start() {
      const cam = findCam(), z = pageW() / ZIELBREITE;
      if (!cam || liveVideo(cam)) return false;
      const b = [...cam.querySelectorAll('button')].find(k => {
        const r = k.getBoundingClientRect();
        return r.width > 110 * z && Math.abs(r.width - r.height) < 12 * z;
      });
      if (b) b.click();
      return !!b;
    }
    let byMe = false;

    const pageW = () => document.documentElement.clientWidth;
    function viewport() {
      if (!phone) return;
      let m = document.querySelector('meta[name="viewport"]');
      if (!m) { m = document.createElement('meta'); m.name = 'viewport'; document.head.append(m); }
      const k = (Math.min(screen.width, screen.height) / SEITENBREITE).toFixed(4);
      const want = `width=${SEITENBREITE}, initial-scale=${k}, minimum-scale=${k}, maximum-scale=${k}, user-scalable=no`;
      if (m.content !== want) m.content = want;
    }

    let full = 0, base = 0, baseW = 0;
    const typing = () => {
      const e = document.activeElement;
      return !!e && (e.isContentEditable || e.tagName === 'TEXTAREA' || e.tagName === 'INPUT' && !/range|checkbox|button|file/.test(e.type));
    };
    function fit() {
      if (!shell) return;
      const z = Math.max(1, pageW() / ZIELBREITE), v = window.visualViewport;
      const h = v && Math.abs(v.width - pageW()) < pageW() * 0.05 ? v.height : innerHeight;
      if (baseW !== pageW() || !typing() || h > base) { base = h; baseW = pageW(); }
      const keys = h < base * 0.85; // Tastatur offen, auch wenn der Browser die ganze Seite verkleinert
      const cam = findCam();
      const talk = view === 'chat' && !cam; // offener Chat braucht den Platz
      const live = document.documentElement.classList.contains('scm-camera') || fullOn || isClip(cam, liveVideo(cam)); // laufende Kamera bekommt die ganze Hoehe
      const b = talk || live || keys && !cam ? 0 : 56;
      bar.classList.toggle('scm-off', !b || keys);
      // In Kamera und Snap-Vorschau bleibt alles stehen, die Tastatur legt sich nur darueber
      const use = keys && cam ? base : h;
      if (!keys) full = h / z - b;
      const set = (k, x) => {
        const n = x.toFixed(1) + 'px', st = document.documentElement.style;
        if (st.getPropertyValue(k) !== n) st.setProperty(k, n);
      };
      if (document.body.style.zoom !== String(z)) document.body.style.zoom = z;
      document.body.style.margin = 0;
      set('--scm-h', use / z - b);
      set('--scm-full', full || use / z - b);
      if (scrollY) scrollTo(0, 0);
    }
    // iOS scrollt beim Tippen auch Bereiche, die gar nicht scrollen sollen. Dann rutscht der Snap hoch.
    const upright = e => {
      if (e.scrollTop > 0 && /hidden|clip/.test(getComputedStyle(e).overflowY)) e.scrollTop = 0;
    };
    document.addEventListener('scroll', e => {
      const t = e.target;
      if (t === document) { if (scrollY) scrollTo(0, 0); return; }
      if (chat && t.nodeType === 1 && (chat.contains(t) || t.contains(chat)) && !/INPUT|TEXTAREA/.test(t.tagName) && !t.isContentEditable) upright(t);
    }, true);
    document.addEventListener('focusout', () => setTimeout(fit, 250));

    function show(v) {
      view = v;
      list.classList.toggle('scm-off', v !== 'list');
      chat.classList.toggle('scm-off', v !== 'chat');
      tChat.classList.toggle('on', v === 'list');
      tCam.classList.toggle('on', v === 'chat');
      camera();
    }

    let camHit = null, camMiss = 0;
    const isCam = d => /^(0\.5625 \/ 1|9 \/ 16)$/.test(getComputedStyle(d).aspectRatio);
    function findCam(fresh) {
      if (!chat || view !== 'chat') return camHit = null;
      if (camHit && camHit.isConnected && chat.contains(camHit) && isCam(camHit) && !camHit.closest('.scm-view')) return camHit;
      camHit = null;
      if (!fresh && performance.now() - camMiss < 80) return null;
      camHit = searchCam();
      if (!camHit) camMiss = performance.now();
      return camHit;
    }
    function searchCam() {
      for (const d of chat.querySelectorAll('div'))
        if (!d.closest('.swiper-vertical, .scm-view') && /^(0\.5625 \/ 1|9 \/ 16)$/.test(getComputedStyle(d).aspectRatio)) return d;
      return null;
    }

    // Geoeffneter Snap und Chat liegen am Computer nebeneinander: hier nur den Snap zeigen.
    // ---- Ton bei Snaps: laut starten, ohne den Ton-Knopf zweimal zu druecken ----
    let muted = null; // Video, das iOS nur stumm erlaubt hat
    let silent = '';
    function clips(own) {
      if (D.scmSilent && D.scmSilent !== silent) {
        silent = D.scmSilent;
        setTimeout(() => report('Video ist da, aber ohne Ton. Bitte mach hiervon einen Screenshot:'), 1500);
      }
      if (view !== 'chat') return;
      for (const v of chat.querySelectorAll('video')) {
        const src = v.currentSrc || v.src;
        if (v.srcObject || !src || v.dataset.scmPlay === src || v.closest('.swiper-vertical') || v.offsetWidth < 100) continue;
        v.dataset.scmPlay = src;
        if (own && own.contains(v) && /^blob:/.test(src)) D.scmClip = src;
        v.playsInline = true;
        loud(v, src, !!own && own.contains(v));
      }
    }
    async function loud(v, src, own) {
      const same = () => v.isConnected && (v.currentSrc || v.src) === src;
      if (store.get('scm-sound', '1') !== '1') {
        if (own && v.paused) { v.muted = true; v.play().catch(() => {}); }
        return;
      }
      const before = taps, start = v.paused;
      for (let n = 0; n < 2; n++) {
        if (!same() || taps !== before) return; // ab dem ersten Tipp entscheidest du
        if (n && !v.muted) return;
        v.muted = false;
        if (!v.volume) v.volume = 1;
        let ok = true;
        if (start || v.paused) await v.play().catch(e => { ok = e.name !== 'NotAllowedError'; });
        await wait(180);
        if (!same()) return;
        // iOS haelt ein Video an, das ohne Tipp laut werden soll: dann stumm weiter und beim naechsten Tipp laut
        if (!ok || v.paused && !v.ended && taps === before) {
          v.muted = true;
          muted = v;
          note('Ton erst nach Tipp erlaubt');
          v.play().catch(() => {});
          return;
        }
        await wait(500);
      }
    }
    let taps = 0;
    document.addEventListener('touchend', e => {
      if (!e.isTrusted) return;
      const v = muted, t = e.target;
      if (chat && chat.contains(t)) taps++;
      muted = null;
      // Auf Knoepfen nichts tun, sonst schaltet Snapchats Ton-Knopf gleich wieder aus
      if (!v || !v.isConnected || t.closest && t.closest('button, a, input, [role="button"]')) return;
      v.muted = false;
      v.play().catch(() => {});
    }, true);

    // Snapchat legt den Snap als zweite Spalte (Rasterplatz "secondary") neben den Chat. Ohne eigenen Platz 1
    // bleiben ihm 0 Pixel Breite. Erkannt wird er am Aufbau, denn die Textfelder haben keine lesbaren Namen.
    let side = null, sideFor = null; // ausgeblendeter Chat, gezeigter Snap
    const SOLO = ['scm-side', 'scm-solo', 'scm-solo-in', 'scm-view', 'scm-lane', 'scm-pic'];
    const picture = k => [...k.querySelectorAll('div')].find(d => !d.closest('.swiper-vertical') && isCam(d));
    function snapOnly() {
      const inner = chat.firstElementChild;
      if (side && !(view === 'chat' && side.isConnected && sideFor.isConnected && side.parentElement === inner)) {
        for (const k of SOLO) document.querySelectorAll('.' + k).forEach(e => e.classList.remove(k));
        side = sideFor = null;
      }
      if (view !== 'chat' || !inner) return;
      const main = side || inner.firstElementChild;
      const snap = sideFor || [...inner.children].find(k => k !== main && k !== pop && getComputedStyle(k).position !== 'fixed' && !k.querySelector('.swiper-vertical') && picture(k));
      if (!snap || !main) return;
      side = main; sideFor = snap;
      main.classList.add('scm-side');
      inner.classList.add('scm-solo');
      snap.classList.add('scm-solo-in');
      // Mit Antwortfeld und ohne laufende Kamera ist es ein geoeffneter Snap, sonst die Kamera im Chat
      const seenSnap = !liveVideo(snap) && !!snap.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
      const pic = seenSnap && picture(snap);
      snap.classList.toggle('scm-view', !!pic);
      if (!pic) { snap.querySelectorAll('.scm-lane, .scm-pic').forEach(e => e.classList.remove('scm-lane', 'scm-pic')); return; }
      pic.classList.add('scm-pic');
      if (pic.parentElement !== snap) pic.parentElement.classList.add('scm-lane');
    }
    let watched = null, stuck = 0, healed = 0, ok0 = '';
    // Nur bis nach dem Oeffnen das erste Bild da war. Danach nie eingreifen, sonst waere ein fertiger Snap weg.
    function heal(cam, vid) {
      const ask = D.scmAsk;
      if (vid && vid !== watched && vid.requestVideoFrameCallback) {
        watched = vid;
        let n = 0;
        const tick = () => { if (++n > 4) ok0 = D.scmAsk; else vid.requestVideoFrameCallback(tick); };
        vid.requestVideoFrameCallback(tick);
      }
      if (D.scmDown) ok0 = ask;
      if (!ask || ask === ok0 || document.hidden || vid && !vid.requestVideoFrameCallback) { stuck = 0; return; }
      const z = pageW() / ZIELBREITE;
      const idle = [...cam.querySelectorAll('button')].some(b => { const q = b.getBoundingClientRect(); return q.width > 110 * z && Math.abs(q.width - q.height) < 12 * z; });
      if (!vid && idle) { stuck = 0; return; } // steht auf "Kamera starten"
      if (++stuck < 14 || Date.now() - Number(ask) < 7000 || Date.now() - healed < 25000) return; // zweimal pro Sekunde
      healed = Date.now(); stuck = 0; ok0 = ask;
      note('Kamera haengt, oeffne neu');
      const x = topLeft(cam);
      if (x) { x.click(); setTimeout(() => { if (view === 'chat') start(); }, 900); }
    }
    let unzoom = 0; // nach einem Video wieder auf 1x
    let nudged = 0;
    // Beides auf einmal fasst Snapchat zusammen und zeichnet nicht neu, darum mit Pause
    function nudge(b) {
      if (performance.now() - nudged < 400) return;
      nudged = performance.now();
      const go = t => b.dispatchEvent(new MouseEvent(t, { bubbles: true, view: window, relatedTarget: document.body }));
      go('mouseover');
      setTimeout(() => go('mouseout'), 80);
    }

    // Kamera (9:16) in den Bildschirm einpassen, Spotlight-Spalte und Story-Karte ausblenden.
    function camera() {
      if (!chat) return;
      shot.classList.add('scm-off');
      snapOnly();
      const inner = chat.firstElementChild;
      if (inner) {
        inner.classList.add('scm-inner');
        for (const k of inner.children) if (k.querySelector('.swiper-vertical')) k.classList.add('scm-off');
      }
      const cam = findCam();
      D.scmCam = cam ? '1' : '';
      D.scmTalk = view === 'chat' && !cam ? '1' : ''; // offener Chat: echtes Mikrofon fuer Anruf und Sprachnachricht
      chat.querySelectorAll('.scm-cam').forEach(e => e !== cam && e.classList.remove('scm-cam'));
      const vid = liveVideo(cam);
      wide(cam, vid);
      clips(cam && !vid ? cam : null);
      lens.classList.toggle('scm-off', !vid);
      document.documentElement.classList.toggle('scm-camera', !!vid);
      zoomBar(!!vid);
      if (cam && view === 'chat') heal(cam, vid);
      const press = vid && [...cam.querySelectorAll('button')].filter(b => {
        const c = cam.getBoundingClientRect(), q = b.getBoundingClientRect();
        return Math.abs(q.left + q.width / 2 - c.left - c.width / 2) < c.width * 0.1 && q.top > c.top + c.height * 0.6;
      });
      if (press) press.forEach(b => { b.style.touchAction = 'none'; });
      if (vid && vid.currentTime > 0.5 && !vid.paused) {
        D.scmOpen = '1';
        // Ausloeser neu zeichnen lassen, damit Snapchat noch einmal fragt, ob Filmen geht
        if (!D.scmSeen && press) press.forEach(nudge);
      }
      shot.classList.toggle('scm-off', !!pop || !!side || !fileBox());
      if (vid) lensButtons();
      if (unzoom && !D.scmDown && !D.scmRec && Date.now() - unzoom > 900) {
        unzoom = 0;
        D.scmHome = String(Date.now()); // die Kamera stellt sich selbst zurueck, auch wenn sie gerade verdeckt ist
        D.scmZoom = '';
        if (range()[2]) showZoom((/front|vorder/i.test(D.scmLabel || '') ? range()[0] : Math.max(1, range()[0])) * factor());
      }
      // Fertiges Foto hat unten noch eine Knopfleiste und braucht mehr Rand.
      document.documentElement.style.setProperty('--scm-gap', vid ? '10px' : 110 + room + 'px');
      fit();
      chat.querySelectorAll('.scm-mirror').forEach(e => e !== vid && e.classList.remove('scm-mirror'));
      if (vid) vid.classList.toggle('scm-mirror', flip && lensNow !== 'front' && !(mode === 2 && D.scmZoomRange));
      if (!cam) { if (grown) grow(null, null); return; }
      cam.classList.add('scm-cam');
      if (vid) room = 0;
      grow(cam, vid);
      if (!vid) sendable(cam);
      if (!vid) for (const e of [chat, ...chat.querySelectorAll('div')]) if (e.scrollTop > 0 && !e.closest('.swiper-vertical')) upright(e);
      for (let p = cam; p && p !== chat; p = p.parentElement)
        for (const s of p.parentElement.children) {
          const c = s !== p && getComputedStyle(s);
          if (c && c.position === 'absolute' && c.pointerEvents === 'none' && s.querySelector('img'))
            s.classList.add('scm-off');
        }
    }

    // Fertiges Video so gross zeigen wie beim Filmen. Snapchats Aufbau bleibt gleich, nur das Bild wird
    // vergroessert; die Knopfleiste darunter liegt dann auf dem Bild.
    let liveBox = null, grown = null;
    // Vollbild: Kamera und fertige Aufnahme ohne Raender. Snapchat verschachtelt mehrere 9:16-Kaesten, alle muessen mit.
    let fullOn = false;
    // Ragen Knoepfe der fertigen Aufnahme unten aus dem Bild, die Aufnahme so weit verkleinern, bis alle zu sehen sind.
    let room = 0;
    function sendable(cam) {
      if (grown) return;
      const v = window.visualViewport, z = pageW() / ZIELBREITE;
      const end = Math.min(innerHeight, v ? v.offsetTop + v.height : innerHeight) - (bar.classList.contains('scm-off') ? 0 : bar.getBoundingClientRect().height);
      if (typing() || !end) return;
      const box = cam.getBoundingClientRect();
      let low = 0;
      for (const b of cam.querySelectorAll('button')) {
        const q = b.getBoundingClientRect();
        if (q.width && q.top > box.top + box.height * 0.7 && !b.closest('form, ul')) low = Math.max(low, q.bottom);
      }
      const more = (low + 8 * z - end) / z;
      if (low && more > 1 && room < 400) { // doppelt, weil der Kasten mittig sitzt
        room = Math.min(400, room + Math.ceil(more * 2));
        document.documentElement.style.setProperty('--scm-gap', 110 + room + 'px');
        note('Aufnahme verkleinert um ' + room);
        setTimeout(check, 60);
      }
    }
    function wide(cam, vid) {
      // Nur die laufende Kamera. Bei der fertigen Aufnahme lag "Senden an" sonst auf dem iPhone ausserhalb des Bildschirms.
      const on = !!cam && !!vid && store.get('scm-full', '1') === '1';
      if (!on || fullOn && !cam.classList.contains('scm-full')) for (const k of ['scm-full', 'scm-fill']) document.querySelectorAll('.' + k).forEach(e => e.classList.remove(k));
      fullOn = on;
      if (!on) return;
      cam.classList.add('scm-full');
      const min = cam.offsetWidth * 0.5;
      for (const e of cam.querySelectorAll('div, video, img, canvas')) {
        if (e.classList.contains('scm-fill') || e.offsetWidth < min || e.tagName === 'DIV' && !isCam(e) || e.closest('[role="listbox"], ul, form')) continue;
        for (let p = e; p && p !== cam; p = p.parentElement) p.classList.add('scm-fill');
      }
    }
    function grow(cam, vid) {
      if (vid && fullOn) liveBox = null; else if (vid) { const q = cam.getBoundingClientRect(); if (q.width > 100) liveBox = { x: q.left + q.width / 2, y: q.top, w: q.width, page: pageW() }; }
      const clip = isClip(cam, vid);
      if (grown && (!clip || grown !== cam)) {
        grown.style.removeProperty('transform'); grown.style.removeProperty('transform-origin');
        for (const k of ['scm-over', 'scm-open']) chat.querySelectorAll('.' + k).forEach(e => e.classList.remove(k));
        grown = null;
      }
      if (!clip || !liveBox || liveBox.page !== pageW()) return;
      const old = cam.style.transform;
      cam.style.transform = 'none';
      const q = cam.getBoundingClientRect(), k = liveBox.w / q.width, z = Number(document.body.style.zoom) || 1;
      if (!(k > 1.02 && k < 2.5)) { cam.style.transform = old === 'none' ? '' : old; return; }
      // Verschiebung in Bildschirmpunkten messen statt den Seitenzoom zu raten
      cam.style.transformOrigin = '50% 0';
      cam.style.transform = `translate(0px, 100px) scale(${k.toFixed(4)})`;
      const unit = (cam.getBoundingClientRect().top - q.top) / 100 || z;
      const want = `translate(${((liveBox.x - q.left - q.width / 2) / unit).toFixed(1)}px, ${((liveBox.y - q.top) / unit).toFixed(1)}px) scale(${k.toFixed(4)})`;
      cam.style.transform = want;
      grown = cam;
      for (let p = cam; p && p !== chat; p = p.parentElement) {
        if (p !== cam) p.classList.add('scm-open');
        for (let n = p.nextElementSibling; n; n = n.nextElementSibling)
          if (n.querySelector('button') && getComputedStyle(n).position === 'static') n.classList.add('scm-over');
      }
    }
    const isClip = (cam, vid) => !!cam && !vid && [...cam.querySelectorAll('video')].some(v => !v.srcObject && (v.currentSrc || v.src));

    function check() {
      // Beim Halten des Ausloesers aendert sich am Aufbau nichts, die Pruefung kostet aber Bilder. Danach nachholen.
      if (D.scmRec && liveVideo(findCam())) { clearTimeout(timer); timer = setTimeout(check, 400); return; }
      viewport();
      if (shell && shell.isConnected && list.isConnected && chat.isConnected) { popup(); return camera(); }
      const grid = document.querySelector('.ReactVirtualized__Grid');
      if (!grid) return;
      let p = grid;
      while (p.parentElement && p.parentElement !== document.body) {
        const q = p.parentElement;
        if (getComputedStyle(q).display === 'grid' && p.nextElementSibling) {
          shell = q; list = p; chat = p.nextElementSibling;
          break;
        }
        p = q;
      }
      if (!shell) return;
      shell.classList.add('scm-shell');
      list.classList.add('scm-pane');
      chat.classList.add('scm-pane');
      list.addEventListener('click', e => {
        if (e.target.closest('.ReactVirtualized__Grid')) setTimeout(() => show('chat'), 150);
      });
      chat.addEventListener('click', e => {
        // Snapchats eigener Zurueck-Pfeil oben links im Chat
        const b = e.target.closest('button');
        if (byMe || !b || chat.querySelector('.scm-cam')) return;
        const r = b.getBoundingClientRect(), z = pageW() / ZIELBREITE;
        if (r.left < 40 * z && r.top < 60 * z) setTimeout(() => show('list'), 150);
      }, true); // vor Snapchat messen, danach kann der Knopf schon weg sein
      chat.addEventListener('contextmenu', e => { if (e.target.closest('.scm-cam')) e.preventDefault(); });
      // Snapchats Ausloeser hoert auf Zeiger-Ereignisse. iOS soll beim Halten nichts markieren.
      // Der Finger wird Snapchat als gedrueckte Maustaste gemeldet.
      let press = null;
      const send = (type, e) => {
        note('-> Maus ' + type);
        press.node.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, view: window, pointerId: press.id, pointerType: 'mouse', isPrimary: true,
          button: 0, buttons: type === 'pointerdown' ? 1 : 0, pressure: type === 'pointerdown' ? 0.5 : 0,
          clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY }));
      };
      const finger = e => {
        if (!e.isTrusted || store.get('scm-mouse', '1') !== '1') return;
        if (e.type === 'pointerdown') {
          const cam = findCam(), b = e.target.closest && e.target.closest('button');
          if (!b || e.pointerType === 'mouse' || !liveVideo(cam) || !cam.contains(b)) return;
          const c = cam.getBoundingClientRect(), q = b.getBoundingClientRect();
          if (Math.abs(q.left + q.width / 2 - c.left - c.width / 2) > c.width * 0.1 || q.top < c.top + c.height * 0.6) return;
          press = { node: b, id: e.pointerId, x: q.left + q.width / 2, y: q.top + q.height / 2 };
          note('Finger drauf');
          D.scmHold = D.scmDown = '1';
          began = performance.now();
          e.stopImmediatePropagation();
          const p = press;
          p.go = () => { if (!p.sent) { p.sent = true; clearTimeout(p.wait); send('pointerdown', e); } };
          if (D.scmSeen) p.go();
          else { nudged = 0; nudge(b); p.wait = setTimeout(p.go, 170); }
          return;
        }
        if (!press || e.pointerId !== press.id) return;
        e.stopImmediatePropagation();
        if (e.type === 'pointercancel') { note('iOS bricht ab, halte weiter'); press.lost = true; }
        if (e.type === 'pointerup') release(e);
      };
      let began = 0;
      const release = e => {
        if (!press) return;
        press.go();
        const held = performance.now() - began;
        D.scmDown = '';
        note('Finger weg nach ' + (held / 1000).toFixed(1) + ' s, Aufnahme ' + (D.scmRec ? 'laeuft' : 'NICHT gestartet'));
        setTimeout(() => { if (!press) D.scmHold = ''; }, 1500);
        if (held > 700) unzoom = Date.now();
        if (held > 700) setTimeout(() => {
          const cam = findCam(true);
          const clip = cam && [...cam.querySelectorAll('video')].some(v => !v.srcObject && (v.currentSrc || v.src));
          if (!clip && !press) report('Video hat nicht geklappt. Bitte mach hiervon einen Screenshot:');
          else if (clip && /kein(en)? (ton|sound)|no sound/i.test(cam.textContent) && !document.getElementById('scm-report')) report('Snapchat sagt „Kein Ton“. Bitte mach hiervon einen Screenshot:');
        }, 5000);
        // Der Finger kann beim Zoomen weit gewandert sein: immer am Ausloeser loslassen, nicht dort, wo er gerade ist
        setTimeout(() => { if (!press && !D.scmDown) D.scmRec = ''; }, 4000); // sonst bliebe die Ansicht im Aufnahme-Zustand
        const at = { clientX: press.x, clientY: press.y, screenX: press.x, screenY: press.y }, id = press.id, first = press.node;
        const nodes = () => {
          const cam = findCam(), l = [];
          if (!liveVideo(cam)) return l; // schon in der Vorschau des fertigen Snaps: nichts mehr anfassen
          if (first.isConnected && cam.contains(first)) l.push(first);
          const c = cam.getBoundingClientRect();
          for (const b of cam.querySelectorAll('button')) {
            const q = b.getBoundingClientRect();
            if (q.width && b !== first && Math.abs(q.left + q.width / 2 - c.left - c.width / 2) < c.width * 0.1 && q.top > c.top + c.height * 0.6) l.push(b);
          }
          return l;
        };
        const tell = type => {
          const l = nodes();
          for (const node of l) { press = { node, id }; send(type, at); }
          press = null;
          return l.length;
        };
        tell('pointerup');
        // Snapchat beendet die Aufnahme erst beim Abbruch-Signal. Wiederholen, bis sie wirklich zu Ende ist.
        for (const ms of [80, 350, 800, 1400, 2200, 3200]) setTimeout(() => {
          if (ms < 350 && held < 700) return;
          if (press || !D.scmRec && (held < 700 || ms > 800)) return;
          if (tell('pointercancel') && ms > 350) note('Aufnahme lief noch, stoppe erneut');
        }, ms);
      };
      for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave', 'pointerout'])
        document.addEventListener(t, finger, true);
      for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, e => {
        if (press) { const p = press, q = e.changedTouches[0]; setTimeout(() => { if (press === p) release(q); }, 60); }
      }, true);
      document.addEventListener('touchstart', e => {
        const cam = findCam();
        if (!liveVideo(cam) || !cam.contains(e.target)) return;
        const c = cam.getBoundingClientRect(), t = e.touches[0];
        // Mitte unten = Ausloeser. Lenses, X und Menue bleiben normal bedienbar.
        const mid = Math.abs(t.clientX - c.left - c.width / 2) < c.width * 0.1 && t.clientY > c.top + c.height * 0.6;
        const other = e.target.closest('button, a, [role="option"], [aria-haspopup]');
        if (!mid && other) return;
        if (window.getSelection) getSelection().removeAllRanges();
        if (e.cancelable) e.preventDefault();
      }, { passive: false, capture: true });
      // Zoomen: Finger hoch oder runter (auch beim Halten des Ausloesers) oder mit zwei Fingern
      let pull = null;
      const apartBy = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      const grab = e => {
        const cam = findCam();
        pull = null;
        if (!D.scmZoomRange || !liveVideo(cam) || !cam.contains(e.target)) return;
        const t = e.touches, c = cam.getBoundingClientRect();
        const mid = Math.abs(t[0].clientX - c.left - c.width / 2) < c.width * 0.1 && t[0].clientY > c.top + c.height * 0.6;
        if (t.length < 2 && !mid && e.target.closest('button, a, [role="option"], [aria-haspopup]')) return;
        pull = { y: t[0].clientY, x: t[0].clientX, v: zoomNow(), two: t.length > 1 ? apartBy(t) : 0, on: false };
      };
      document.addEventListener('touchstart', grab, { passive: true, capture: true });
      document.addEventListener('touchmove', e => {
        if (!pull) return;
        const t = e.touches, w = pageW();
        if (e.cancelable) e.preventDefault();
        if (pull.two) { if (t.length > 1) { pull.on = true; setZoom(pull.v * apartBy(t) / pull.two); } return; }
        const up = pull.y - t[0].clientY;
        if (!pull.on) {
          if (Math.abs(up) < w * 0.04) return;
          if (Math.abs(t[0].clientX - pull.x) > Math.abs(up)) { if (!press) pull = null; return; }
          pull.on = true; pull.y = t[0].clientY; // ohne Sprung anfangen
          return;
        }
        setZoom(pull.v * Math.exp((pull.y - t[0].clientY) / w * 3)); // halbe Bildschirmbreite = etwa 4,5-fach
      }, { passive: false, capture: true });
      for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, e => { if (!e.touches.length) pull = null; else if (pull) grab(e); }, true);
      let x0 = 0, y0 = 0;
      chat.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
      chat.addEventListener('touchend', e => { // nach rechts wischen: zur Chatliste
        const t = e.changedTouches[0], w = pageW();
        if (press || pull && pull.on) return;
        if (t.clientX - x0 > w * 0.3 && Math.abs(t.clientY - y0) < w * 0.15) show('list');
      }, { passive: true });
      show(view);
      dispatchEvent(new Event('resize'));
    }

    // "Freunde adden" und "Neuer Chat" haengt Snapchat fest in den Chatbereich, der hier ausgeblendet ist.
    // Das X zum Schliessen ist der Knopf in der Liste. Darum Fenster gross zeigen und ein eigenes X dazu.
    let pop = null, popBtn = null, headBtn = null, headAt = -1e9;
    const popX = el('button', 'scm-x', document.body);
    popX.type = 'button'; popX.textContent = '✕'; popX.className = 'scm-off';
    popX.setAttribute('aria-label', 'Schließen');
    popX.addEventListener('click', () => { closePop(); show('list'); });
    document.addEventListener('click', e => {
      if (!e.isTrusted || view !== 'list' || !list || !list.contains(e.target) || e.target.closest('.ReactVirtualized__Grid')) return;
      const b = e.target.closest('button');
      if (b) { headBtn = b; headAt = performance.now(); setTimeout(check, 250); }
    }, true);
    function dropPop() {
      pop.classList.remove('scm-pop');
      popX.classList.add('scm-off');
      pop = popBtn = null;
    }
    function closePop() {
      if (!pop) return;
      const p = pop, b = popBtn;
      dropPop();
      headAt = -1e9;
      // Snapchat kann es durch den Tipp daneben schon selbst geschlossen haben, dann nicht wieder oeffnen
      setTimeout(() => { if (p.isConnected && b.isConnected) b.click(); }, 60);
    }
    function popup() {
      if (pop) {
        if (pop.isConnected) { pop.classList.add('scm-pop'); return; }
        dropPop();
        if (view === 'chat' && findCam(true)) show('list'); // nichts ausgewaehlt; sonst ist jetzt der neue Chat offen
        return;
      }
      if (view !== 'list' || performance.now() - headAt > 4000) return;
      const n = [...chat.children].flatMap(c => [c, ...c.children]).find(c => getComputedStyle(c).position === 'fixed' && c.querySelector('input'));
      if (!n) return;
      pop = n; popBtn = headBtn;
      n.classList.add('scm-pop');
      popX.classList.remove('scm-off');
      show('chat');
      note('Fenster gezeigt');
    }
    // Nur Groessen und Klassen, keine Namen oder Nachrichten.
    function copyLayout() {
      const o = [`fenster ${innerWidth}x${innerHeight} screen ${screen.width} kamera ${D.scmInfo} modus ${MODES[mode]}`];
      (function w(e, d) {
        if (d > 14 || o.length > 200) return;
        const b = e.getBoundingClientRect();
        if (b.width) o.push(' '.repeat(d) + e.tagName + '.' + [...e.classList].join('.') +
          ` ${[b.left, b.top, b.width, b.height].map(Math.round)}` + (e.videoWidth ? ` video ${e.videoWidth}x${e.videoHeight}` : ''));
        [...e.children].slice(0, 5).forEach(k => w(k, d + 1));
      })(shell, 0);
      navigator.clipboard.writeText(o.join('\n')).then(() => alert('Layout-Info kopiert.'), () => alert('Kopieren ging nicht.'));
    }

    new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(check, 200); })
      .observe(document.body, { childList: true, subtree: true });
    addEventListener('resize', fit);
    if (window.visualViewport) visualViewport.addEventListener('resize', fit);
    check();
  }
  }
})();
