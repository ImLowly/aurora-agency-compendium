(() => {
  // The copy on GitHub has no server behind it, so nothing could be sent from there.
  if (location.hostname.endsWith('github.io')) return location.replace('https://aurora.us.com/' + location.hash);
  const $ = id => document.getElementById(id);
  const words = JSON.parse($('words').textContent);
  const questions = words.questions, W = words.stage;
  const MINUTE = 60, LIMIT = 120;

  /* ---------- the question ---------- */
  const ask = $('ask'), qEl = $('question');
  let q = 0;
  const hash = /^#q(\d+)$/.exec(location.hash);
  if (hash && questions[hash[1] - 1]) q = hash[1] - 1;

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The question arrives a word at a time.
  function say1by1(el, text) {
    el.replaceChildren(...text.split(' ').flatMap((word, i) => {
      const w = document.createElement('span');
      w.className = 'w'; w.textContent = word; w.style.setProperty('--i', i);
      return i ? [' ', w] : [w];
    }));
  }
  function paint() {
    say1by1(qEl, questions[q]);
    ask.style.setProperty('--h', (q * 47) % 360 + 'deg');
  }
  function show(n) {
    q = n;
    ask.classList.add('turning');
    setTimeout(() => { paint(); ask.classList.remove('turning'); }, calm ? 0 : 180);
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

  // People and lines settle in as they are scrolled to.
  if (!calm && window.IntersectionObserver) {
    const seen = new IntersectionObserver(all => all.forEach(x => { if (x.isIntersecting) { x.target.classList.add('in'); seen.unobserve(x.target); } }), { threshold: .18, rootMargin: '0px 0px -6% 0px' });
    document.querySelectorAll('.person, .promise, .pass').forEach(x => { x.classList.add('wait'); seen.observe(x); });
  }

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

  /* ---------- recording: stays in this browser tab until the person presses Send ---------- */
  const stage = $('stage'), live = $('live'), say = $('say'), orb = $('orb');
  let vow = null, skipped = false; // the clip of them saying yes, kept here until they press the final yes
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
    if (take) {
      URL.revokeObjectURL(take.url); // a recording still being sent has its own hold on the data
    }
    take = null; saved = true;
  }

  async function open(kind) {
    const mine = ++session;
    clearTimeout(leaving); stage.classList.remove('out');
    stage.append(tray);
    stage.dataset.k = kind;
    stage.style.setProperty('--p', 0);
    $('stageQ').textContent = questions[q];
    step(vow || skipped ? 'answer' : 'consent');
    state('asking');
    $('start').disabled = $('sayIt').disabled = $('skipIt').disabled = true;
    if (!stage.open) stage.showModal();
    (stage.dataset.step === 'consent' ? $('consentHead') : $('stageQ')).focus();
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
    $('start').disabled = $('sayIt').disabled = $('skipIt').disabled = false;
    ready();
  }
  function step(name) { stage.dataset.step = name; }
  function ready(first) {
    const usual = stage.dataset.k === 'video' ? W.ready : W.ready_voice, consent = stage.dataset.step === 'consent';
    state('ready', consent ? '' : first || usual);
    $(consent ? 'sayIt' : 'start').focus();
    if (first) setTimeout(() => { if (stage.dataset.s === 'ready' && say.textContent === first) say.textContent = usual; }, 2600);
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

  function capture(done) {
    const kind = stage.dataset.k, chunks = [], mimeType = TYPES[kind].find(t => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(stream, { ...(mimeType && { mimeType }), ...(kind === 'video' && { videoBitsPerSecond: 2500000 }), audioBitsPerSecond: 128000 });
    r.ondataavailable = e => e.data.size && chunks.push(e.data);
    r.onstop = () => { const type = (r.mimeType || mimeType || kind + '/mp4').split(';')[0]; done(new Blob(chunks, { type }), type, kind); };
    r.start(1000);
    return r;
  }

  /* ---------- the yes, said out loud before the question ---------- */
  $('sayIt').onclick = () => {
    const mine = session, from = performance.now();
    let limit;
    try {
      recorder = capture((blob, type) => {
        clearTimeout(limit);
        if (mine !== session) return; // they closed it
        if (performance.now() - from < 1200) return ready(); // a slip of the thumb
        vow = { blob, type };
        step('answer'); $('stageQ').focus(); ready(words.share.consent.saved);
      });
    } catch { dropStream(); return state('unsupported', W.unsupported); }
    limit = setTimeout(stop, 20000);
    state('recording'); $('saidIt').focus();
  };
  $('saidIt').onclick = () => stop();
  $('skipIt').onclick = () => { skipped = true; step('answer'); ready(); };

  $('start').onclick = () => {
    try {
      recorder = capture((blob, type, kind) => {
        clearInterval(tick);
        dropStream();
        take = { kind, blob, type, url: URL.createObjectURL(blob), question: $('stageQ').textContent };
        saved = false;
        review();
      });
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
    showMini(false);
    stage.dataset.k = take.kind;
    const player = $(take.kind === 'video' ? 'playVideo' : 'playAudio');
    if (player.src !== take.url) player.src = take.url;
    state('review', vow ? W.review_yes : W.review_private);
    $('send').focus();
  }

  /* ---------- sending: in the background, several pieces at once, and it keeps going until it is done ---------- */
  const api = '/api/stories', UNIT = 524288, LANES = 6;
  const tray = $('tray'), T = words.tray, jobs = [];
  let line = Promise.resolve(), trayTimer, awake;

  // Wait a moment, or less if the signal comes back or they return to the page.
  const nap = ms => new Promise(ok => {
    const go = () => { clearTimeout(t); removeEventListener('online', go); document.removeEventListener('visibilitychange', go); ok(); };
    const t = setTimeout(go, ms);
    addEventListener('online', go); document.addEventListener('visibilitychange', go);
  });
  function post(job, method, path, data, type, moved) {
    return new Promise((ok, no) => {
      const x = new XMLHttpRequest(), end = f => v => { job.open.delete(x); f(v); };
      x.open(method, api + path); x.timeout = 90000;
      if (type) x.setRequestHeader('Content-Type', type);
      if (moved) x.upload.onprogress = e => moved(e.loaded);
      x.onload = end(() => ok({ status: x.status, ok: x.status < 300, json: () => JSON.parse(x.responseText) }));
      x.onerror = x.ontimeout = x.onabort = end(() => no(new Error('no answer')));
      job.open.add(x); x.send(data);
    });
  }
  async function keepTrying(job, ...what) {
    for (let n = 0; ; n++) {
      if (job.stopped) throw new Error('stopped');
      try {
        const got = await post(job, ...what);
        if (got.status < 500 || got.status === 507) { if (job.waiting) { job.waiting = false; draw(); } return got; }
      } catch { /* same as a bad answer: try again */ }
      if (job.stopped || n > 60) throw new Error('gave up');
      if (n > 1 && !job.waiting) { job.waiting = true; draw(); }
      await nap(Math.min(8000, 500 * 2 ** n));
    }
  }
  const fresh = f => ({ ...f, id: null, got: new Set(), part: new Map(), sent: false });
  // Sends one file: the recording itself, or the short clip of them saying yes.
  async function deliver(job, f, about, begun) {
    if (!f.id) {
      const got = await keepTrying(job, 'POST', '', JSON.stringify({ ...about, type: f.type, size: f.blob.size }), 'application/json');
      if (!got.ok) throw new Error(got.status === 507 || got.status === 429 ? 'full' : got.status);
      f.id = got.json().id; f.got = new Set();
      begun?.();
    }
    while (!f.sent) {
      const todo = Array.from({ length: Math.ceil(f.blob.size / UNIT) }, (_, i) => i).filter(i => !f.got.has(i));
      const lane = async () => {
        for (let i; (i = todo.shift()) !== undefined;) {
          const got = await keepTrying(job, 'POST', `/${f.id}?at=${i * UNIT}`, f.blob.slice(i * UNIT, (i + 1) * UNIT), 'application/octet-stream', n => { f.part.set(i, n); draw(); });
          if (!got.ok) { if (got.status === 404) f.id = null; throw new Error(got.status); }
          f.got.add(i); f.part.delete(i);
          if (got.json().done) f.sent = true;
          draw();
        }
      };
      await Promise.all(Array.from({ length: LANES }, lane));
      if (f.sent) break;
      const got = await keepTrying(job, 'GET', '/' + f.id);
      if (!got.ok) { f.id = null; throw new Error(got.status); }
      const { done, missing } = got.json();
      f.sent = done; f.got = new Set([...f.got].filter(i => !missing.includes(i)));
    }
  }
  async function run(job) {
    if (job.stopped) return;
    job.failed = ''; draw();
    navigator.wakeLock?.request('screen').then(l => { awake?.release(); awake = l; }, () => {});
    try {
      await deliver(job, job, { question: job.question }, () => { back.hidden = false; saveYes(job); });
      await saveYes(job);
    } catch (e) {
      job.open.forEach(x => x.abort()); job.part.clear(); job.yes?.clip.part.clear();
      if (!job.stopped) job.failed = e.message === 'full' ? W.send_full : T.failed;
    }
    job.waiting = false;
    if (!jobs.some(unfinished)) { awake?.release(); awake = null; }
    draw();
  }
  // The yes can be given before, during or after the sending.
  async function saveYes(job) {
    if (!job.yes || job.yes.saved || !job.id) return;
    if (job.yes.saving) return job.yes.saving;
    const yes = job.yes;
    return yes.saving = (async () => {
      let ok = false;
      try {
        await deliver(job, yes.clip, { question: job.question, statementFor: job.id });
        ok = (await keepTrying(job, 'POST', `/${job.id}/permission`, JSON.stringify({ name: yes.name, contact: yes.contact, statement: yes.clip.id, version: S.version }), 'application/json')).ok;
      } catch { /* below */ }
      yes.saving = null; yes.saved = ok;
      if (!ok && !job.stopped) { job.failed = S.failed; draw(); }
    })();
  }
  const unfinished = job => !job.stopped && (!job.sent || (job.yes && !job.yes.saved));
  function draw() {
    const going = jobs.filter(unfinished), bad = going.find(j => j.failed);
    clearTimeout(trayTimer);
    if (!going.length) {
      if (tray.hidden || tray.dataset.s === 'sent') return;
      if (!jobs.some(j => j.sent && !j.stopped)) return void (tray.hidden = true);
      tray.dataset.s = 'sent'; $('trayText').textContent = T.sent;
      trayTimer = setTimeout(() => { tray.dataset.s = ''; tray.hidden = true; }, 3200);
      return;
    }
    const files = going.flatMap(j => j.yes ? [j, j.yes.clip] : [j]), sum = list => list.reduce((a, b) => a + b, 0);
    const all = sum(files.map(f => f.blob.size));
    const here = sum(files.map(f => f.sent ? f.blob.size : Math.min(f.blob.size, sum([...f.got].map(i => Math.min(UNIT, f.blob.size - i * UNIT))) + sum([...f.part.values()]))));
    const n = Math.min(99, Math.floor(here / all * 100)), busy = !bad && !going.some(j => j.waiting);
    tray.hidden = false;
    tray.dataset.s = bad ? 'failed' : busy ? 'sending' : 'waiting';
    tray.style.setProperty('--n', n);
    $('trayText').setAttribute('aria-live', busy ? 'off' : 'polite');
    tray.querySelector('svg').setAttribute('aria-valuenow', n);
    const text = bad ? bad.failed : busy ? T.sending.replace('{n}', n) : T.waiting;
    if ($('trayText').textContent !== text) $('trayText').textContent = text;
  }
  $('trayRetry').onclick = () => jobs.filter(j => unfinished(j) && j.failed).forEach(j => { j.failed = ''; line = line.then(() => run(j)); });
  $('traySave').onclick = () => { const j = jobs.find(j => unfinished(j) && j.failed); if (j) keepFile(j); };

  // Take it back from Aurora, finished or not. The server may still be writing a piece, so ask again if it is.
  async function forget(job) {
    job.stopped = true; job.open.forEach(x => x.abort()); draw();
    for (let i = 0; job.id && i < 6; i++) {
      try { const got = await fetch(api + '/' + job.id, { method: 'DELETE', keepalive: true }); if (got.ok || got.status === 404) return true; } catch { /* again */ }
      await nap(700);
    }
    return !job.id;
  }

  /* ---------- sharing: a small question, asked while the recording is on its way ---------- */
  const S = words.share, mini = $('mini'), miniVideo = $('miniVideo');
  function showMini(on) {
    if (!on) { miniVideo.pause(); miniVideo.removeAttribute('src'); miniVideo.load(); return; }
    if (take.kind === 'video') { miniVideo.src = take.url; miniVideo.play().catch(() => {}); }
  }
  function card(name) {
    state(name);
    stage.scrollTop = 0;
    document.querySelector(`[data-card=${name}] h3`).focus({ preventScroll: true });
  }
  $('send').onclick = () => {
    const from = (take.kind === 'video' ? $('playVideo') : $('playAudio')).getBoundingClientRect();
    $('playVideo').pause(); $('playAudio').pause();
    const job = take.job = { ...fresh(take), url: null, open: new Set(), stopped: false, failed: '', yes: null };
    jobs.push(job); line = line.then(() => run(job));
    saved = true;
    $('nameForm').reset(); $('pSay').textContent = ''; // the phone may have been handed to someone else
    $('keepCopy').textContent = W.save;
    showMini(true);
    vow ? card('name') : thanks(S.kept_heading, S.kept_line);
    // The recording they just watched becomes the small one.
    const to = mini.getBoundingClientRect();
    if (!calm && to.width) mini.animate([
      { transform: `translate(${from.x + from.width / 2 - to.x - to.width / 2}px,${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${from.width / to.width})`, borderRadius: '10px' },
      { transform: 'none' }], { duration: 720, easing: 'cubic-bezier(.3,1.25,.4,1)' });
  };
  function thanks(head, text) { $('thanksHead').textContent = head; $('thanksLine').textContent = text; card('thanks'); }
  $('no').onclick = () => thanks(S.kept_heading, S.kept_line);
  $('nameForm').onsubmit = e => {
    e.preventDefault();
    const name = $('pName'), contact = $('pContact'), v = contact.value.trim();
    const wrong = (field, text) => { $('pSay').textContent = text; field.focus(); };
    $('pSay').textContent = '';
    if (!name.value.trim()) return wrong(name, S.missing_name);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && !(/^[+(\d][\d\s().-]+$/.test(v) && /^\d{10,15}$/.test(v.replace(/\D/g, '')))) return wrong(contact, S.missing_contact);
    document.activeElement.blur(); // puts the phone's keyboard away
    take.job.yes = { name: name.value.trim(), contact: v, clip: fresh(vow) };
    if (take.job.id) saveYes(take.job).then(draw);
    draw();
    thanks(S.thanks_heading.replace('{name}', name.value.trim().split(/\s+/)[0]), S.thanks_line);
    $('nameForm').reset();
  };
  $('done').onclick = () => leave();
  $('next').onclick = () => { leave(); $('another').click(); ask.scrollIntoView(); };
  $('unsend').onclick = async () => {
    const t = take, b = $('unsend');
    b.disabled = true;
    const gone = await forget(t.job);
    b.disabled = false;
    if (take !== t) return;
    if (!gone) return $('thanksLine').textContent = words.back.take_back_failed;
    t.job = null; saved = !!t.kept;
    review();
    say.textContent = W.sent_deleted;
    countSent();
  };

  /* ---------- deleting later, from the page ---------- */
  const back = $('takeBack');
  let backArmed;
  async function countSent() {
    try { const r = await fetch(api); if (r.ok) back.hidden = !(await r.json()).sent; } catch { /* stays as it is */ }
  }
  countSent();
  back.onclick = async () => {
    if (!backArmed) {
      back.textContent = words.back.take_back_confirm;
      backArmed = setTimeout(() => { backArmed = 0; back.textContent = words.back.take_back; }, 5000);
      return;
    }
    clearTimeout(backArmed); backArmed = 0;
    back.textContent = words.back.take_back;
    try {
      await Promise.all(jobs.filter(j => !j.sent).map(forget));
      const r = await fetch(api, { method: 'DELETE' });
      if (!r.ok) throw new Error(r.status);
      jobs.forEach(j => j.stopped = true); draw();
      back.hidden = true; toast(words.back.taken_back);
    } catch { toast(words.back.take_back_failed); }
  };

  async function keepFile(t) {
    const ext = t.type.includes('mp4') ? (t.kind === 'video' ? 'mp4' : 'm4a') : 'webm';
    const file = new File([t.blob], 'my-story.' + ext, { type: t.type });
    if (touch && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; }
      catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return true;
  }
  $('save').onclick = async () => { const t = take; if (await keepFile(t)) { t.kept = true; if (take === t) { saved = true; say.textContent = W.saved; armed = false; } } };
  $('keepCopy').onclick = async () => { const t = take; if (await keepFile(t)) { t.kept = true; $('keepCopy').textContent = W.saved; } };

  // The old take is kept until a new one actually starts.
  $('again').onclick = () => { $('playVideo').pause(); $('playAudio').pause(); open(stage.dataset.k); };
  $('discard').onclick = () => {
    if (!saved && !armed) { armed = true; say.textContent = W.discard_confirm; return; }
    leave();
  };
  let leaving;
  function leave() {
    session++; dropStream(); dropTake();
    vow = null; skipped = false;
    stage.classList.add('out');
    leaving = setTimeout(() => { showMini(false); stage.close(); stage.classList.remove('out'); stage.dataset.s = ''; document.body.append(tray); }, calm ? 0 : 260);
  }
  function close() {
    const s = stage.dataset.s;
    if (s === 'recording') return stage.dataset.step === 'consent' ? leave() : stop();
    if (take?.job) return leave(); // sent already, and private unless they said yes
    if (s === 'review') {
      if (saved) return leave();
      $('discard').focus();
      say.textContent = W.unsaved; armed = true;
      return;
    }
    if (take) { session++; dropStream(); return review(); }
    leave();
  }
  $('close').onclick = close;
  stage.addEventListener('cancel', e => { e.preventDefault(); close(); });
  stage.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  addEventListener('beforeunload', e => { if (!saved || recorder?.state === 'recording' || jobs.some(unfinished)) e.preventDefault(); });

  $('record').onclick = () => begin('video');
  $('voice').onclick = () => begin('audio');
  function begin(kind) { vow = null; skipped = false; open(kind); }
})();
