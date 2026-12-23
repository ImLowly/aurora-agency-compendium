(() => {
  const $ = id => document.getElementById(id);
  const words = JSON.parse($('words').textContent);
  const questions = words.questions, W = words.stage;
  const MINUTE = 60, LIMIT = 120;

  /* ---------- the question ---------- */
  const ask = $('ask'), qEl = $('question');
  let q = 0;
  const hash = /^#q(\d+)$/.exec(location.hash);
  if (hash && questions[hash[1] - 1]) q = hash[1] - 1;

  function paint() {
    qEl.textContent = questions[q];
    ask.style.setProperty('--h', (q * 47) % 360 + 'deg');
  }
  function show(n) {
    q = n;
    ask.classList.add('turning');
    setTimeout(() => { paint(); ask.classList.remove('turning'); }, 220);
  }
  paint();
  if (hash) addEventListener('load', () => ask.scrollIntoView({ behavior: 'instant' }));

  // Deal through every question once before any repeats.
  let deck = [];
  $('another').onclick = () => {
    if (!deck.length) deck = questions.map((_, i) => i).filter(i => i !== q).sort(() => Math.random() - .5);
    let n = deck.pop();
    if (n === q) n = deck.length ? deck.pop() : (q + 1) % questions.length;
    show(n);
  };
  document.querySelectorAll('.answer').forEach(b => b.onclick = () => {
    show(+b.dataset.q);
    ask.scrollIntoView();
    qEl.focus({ preventScroll: true });
  });

  const toastEl = document.querySelector('.toast');
  let toastTimer;
  function toast(t) {
    toastEl.textContent = t;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }
  const touch = matchMedia('(pointer: coarse)').matches;
  document.querySelectorAll('.send').forEach(b => b.onclick = async () => {
    const url = location.origin + location.pathname + '#q' + (q + 1);
    const text = words.share_text + '\n' + questions[q];
    if (touch && navigator.share) {
      try { await navigator.share({ text, url }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast(words.copied); }
    catch { prompt(words.send, url); }
  });

  /* ---------- recording: everything below stays in this browser tab ---------- */
  const stage = $('stage'), live = $('live'), say = $('say'), orb = $('orb');
  let stream, recorder, take, began, tick, audioCtx, raf, session = 0, saved = true, armed = false;

  function state(s, text) { stage.dataset.s = s; say.textContent = text || ''; armed = false; }
  function dropStream() {
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach(t => t.stop());
    stream = live.srcObject = null;
    audioCtx?.close().catch(() => {});
    audioCtx = null;
    orb.style.setProperty('--v', 0);
  }
  function dropTake() {
    for (const p of [$('playVideo'), $('playAudio')]) { p.pause(); p.removeAttribute('src'); p.load(); }
    if (take) URL.revokeObjectURL(take.url);
    take = null; saved = true;
  }

  async function open(kind) {
    const mine = ++session;
    stage.dataset.k = kind;
    stage.style.setProperty('--p', 0);
    $('stageQ').textContent = questions[q];
    state('asking');
    $('start').disabled = true;
    if (!stage.open) { stage.showModal(); $('stageQ').focus(); }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return state('unsupported', W.unsupported);
    let got;
    try {
      got = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: kind === 'video' && { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
      });
    } catch (e) {
      if (mine !== session) return;
      return e.name === 'NotAllowedError' || e.name === 'NotReadableError' ? state('blocked', W.blocked) : state('unsupported', W.unsupported);
    }
    // They closed the window while the browser was still asking.
    if (mine !== session) return got.getTracks().forEach(t => t.stop());
    stream = got;
    if (kind === 'video') { live.srcObject = stream; live.play().catch(() => {}); } else listen();
    $('start').disabled = false;
    state('ready', kind === 'video' ? W.ready : W.ready_voice);
    $('start').focus();
  }

  function listen() {
    try {
      audioCtx = new AudioContext();
      const meter = audioCtx.createAnalyser(), data = new Uint8Array(512);
      meter.fftSize = 512;
      audioCtx.createMediaStreamSource(stream).connect(meter);
      const loop = () => {
        meter.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += (v - 128) ** 2;
        orb.style.setProperty('--v', Math.min(1, Math.sqrt(sum / data.length) / 26).toFixed(3));
        raf = requestAnimationFrame(loop);
      };
      loop();
    } catch { /* the circle just stays still */ }
  }

  const TYPES = {
    video: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'],
    audio: ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
  };

  $('start').onclick = () => {
    const kind = stage.dataset.k, chunks = [];
    const mimeType = TYPES[kind].find(t => MediaRecorder.isTypeSupported(t));
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        clearInterval(tick);
        const type = (recorder.mimeType || mimeType || kind + '/mp4').split(';')[0];
        dropStream();
        const blob = new Blob(chunks, { type });
        take = { kind, blob, type, url: URL.createObjectURL(blob) };
        saved = false;
        review();
      };
      recorder.start(1000);
    } catch { dropStream(); return state('unsupported', W.unsupported); }
    dropTake();
    stream.getTracks().forEach(t => t.onended = stop);
    began = performance.now();
    $('clock').textContent = '0:00';
    state('recording');
    $('stop').focus();
    tick = setInterval(() => {
      const s = (performance.now() - began) / 1000;
      $('clock').textContent = Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
      stage.style.setProperty('--p', Math.min(1, s / MINUTE).toFixed(3));
      if (s >= MINUTE && !say.textContent) say.textContent = W.minute;
      if (s >= LIMIT) stop();
    }, 250);
  };
  function stop() { if (recorder?.state === 'recording') recorder.stop(); }
  $('stop').onclick = stop;

  function review() {
    stage.dataset.k = take.kind;
    const player = $(take.kind === 'video' ? 'playVideo' : 'playAudio');
    if (player.src !== take.url) player.src = take.url;
    state('review', saved ? W.saved : W.unsaved);
    $('save').focus();
  }

  $('save').onclick = async () => {
    const ext = take.type.includes('mp4') ? (take.kind === 'video' ? 'mp4' : 'm4a') : 'webm';
    const file = new File([take.blob], 'my-story.' + ext, { type: take.type });
    if (touch && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); }
      catch (e) { if (e.name === 'AbortError') return; return download(file.name); }
      return done();
    }
    download(file.name);
  };
  function download(name) {
    const a = document.createElement('a');
    a.href = take.url; a.download = name;
    a.click();
    done();
  }
  function done() { saved = true; say.textContent = W.saved; armed = false; }

  // The old take is kept until a new one actually starts.
  $('again').onclick = () => { $('playVideo').pause(); $('playAudio').pause(); open(stage.dataset.k); };
  $('discard').onclick = () => {
    if (!saved && !armed) { armed = true; say.textContent = W.discard_confirm; return; }
    dropTake(); leave();
  };
  function leave() { session++; dropStream(); stage.close(); stage.dataset.s = ''; }
  function close() {
    const s = stage.dataset.s;
    if (s === 'recording') return stop();
    if (s === 'review') {
      if (saved) { dropTake(); return leave(); }
      $('discard').focus();
      say.textContent = W.discard_confirm; armed = true;
      return;
    }
    if (take) { session++; dropStream(); return review(); }
    leave();
  }
  $('close').onclick = close;
  stage.addEventListener('cancel', e => { e.preventDefault(); close(); });
  stage.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  addEventListener('beforeunload', e => { if (!saved || recorder?.state === 'recording') e.preventDefault(); });

  $('record').onclick = () => open('video');
  $('voice').onclick = () => open('audio');
})();
