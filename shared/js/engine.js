// Lesson runner. A lesson file sets window.LESSON = {id, week, day, title, steps:[...], reward:[...]}.
// Each step type renders into #stage and resolves with a report section {name, score:[right,total], lines:[]} or null.

const stage = document.getElementById('stage');
let pinyinOn = Store.get('pinyinOn', true);

function setPinyin(on) {
  pinyinOn = on; Store.set('pinyinOn', on);
  document.body.classList.toggle('hide-py', !on);
  const b = document.getElementById('pyToggle');
  if (b) b.textContent = on ? '拼音 ON' : '拼音 OFF';
}

function card(title, intro) {
  stage.innerHTML = '';
  const c = h('section', { class: 'card' }, h('h2', null, title), intro && h('p', { class: 'intro', html: intro }));
  stage.append(c);
  return c;
}

function counter(i, n) { return h('div', { class: 'counter' }, `${i + 1} / ${n}`); }

function nextBtn(parent, label = 'Next ▶') {
  return new Promise(res => {
    const b = h('button', { class: 'btn primary big', onclick: () => res() }, label);
    parent.append(h('div', { class: 'actions' }, b));
    b.focus();
  });
}

// Multiple choice. Resolves {correct, idk, chosen}.
function askChoice(parent, labels, correctIdx, { idk = true, grid = false, onReveal } = {}) {
  return new Promise(res => {
    const box = h('div', { class: 'choices' + (grid ? ' grid' : '') });
    const btns = labels.map((l, i) => h('button', { class: 'btn choice', onclick: () => pick(i) }, l));
    box.append(...btns);
    const fb = h('div', { class: 'feedback' });
    parent.append(box);
    let idkBtn = null;
    if (idk) { idkBtn = h('button', { class: 'btn ghost', onclick: () => pick(-1) }, "🤷 I don't know"); parent.append(h('div', { class: 'actions left' }, idkBtn)); }
    parent.append(fb);
    function pick(i) {
      btns.forEach(b => b.disabled = true); if (idkBtn) idkBtn.disabled = true;
      btns[correctIdx].classList.add('right');
      if (i >= 0 && i !== correctIdx) btns[i].classList.add('wrong');
      const correct = i === correctIdx;
      fb.append(h('div', { class: correct ? 'good' : 'oops' }, correct ? '✅ Correct!' : (i < 0 ? 'No problem — here it is:' : '❌ Not quite. Here it is:')));
      if (onReveal) fb.append(onReveal());
      const out = { correct, idk: i < 0, chosen: i };
      // Answer stays on screen until he clicks Next (or presses Enter), so he can study it.
      nextBtn(fb).then(() => res(out));
    }
  });
}

// Mic button + result area. Resolves with grade object when he has a result (or skip).
// Listen with a live mic: the button says "Get ready…" until Chrome is really listening, then "🔴 Speak now",
// and a green bar shows the mic level so he can see it hears him.
async function listenOn(btn, { long = false } = {}) {
  const label = btn.textContent;
  const bar = h('span', { class: 'micbar' }), meter = h('div', { class: 'micmeter' }, bar);
  btn.after(meter);
  btn.classList.add('on'); btn.textContent = '⏳ Get ready…';
  Voice.stop();
  const r = await Ear.listen(long ? 45000 : 12000, long, {
    onReady: () => { btn.textContent = long ? '🔴 Speak now… (click when you finish)' : '🔴 Speak now…'; },
    onLevel: v => { bar.style.width = Math.round(v * 100) + '%'; },
  });
  meter.remove();
  btn.classList.remove('on'); btn.textContent = label;
  return r;
}

function micButton(parent, { label = '🎤 Click and speak', onResult, long = false }) {
  const status = h('div', { class: 'micstatus' });
  const btn = h('button', { class: 'btn mic big' }, label);
  let listening = false;
  btn.onclick = async () => {
    if (listening) { Ear.stop(); return; }
    listening = true;
    status.textContent = '';
    const r = await listenOn(btn, { long });
    listening = false; btn.textContent = '🎤 Try again';
    onResult(r, status);
  };
  parent.append(h('div', { class: 'microw' }, btn), status);
  return btn;
}

// Errors where he did try (mic heard sound) count as an attempt, so he is never stuck repeating forever.
const triedAnyway = r => r.error === 'unclear' || (r.error === 'no-speech' && r.loud);

function playbackBtn(url) {
  if (!url) return null;
  const a = new Audio(url);
  return h('button', { class: 'btn small', onclick: () => a.play() }, '🎧 Hear myself');
}

const STEPS = {};

// ---------- story / intro ----------
STEPS.story = async (st) => {
  const c = card(st.title, st.intro);
  if (st.art) c.append(h('div', { class: 'art' }, st.art));
  for (const line of st.lines || []) {
    c.append(h('div', { class: 'line' }, speakBtns(zhText(line.zh), { who: line.v }), renderZh(line.zh), h('div', { class: 'en' }, line.en)));
  }
  if (st.outro) c.append(h('p', { class: 'intro', html: st.outro }));
  await nextBtn(c, st.next || "Let's go ▶");
  return null;
};

// ---------- read after me: listen, then read each line aloud N times (recorded + checked) ----------
STEPS['read-after'] = async (st) => {
  const need = st.times || 2;
  const c = card(st.title, (st.intro ? st.intro + '<br>' : '') +
    `<b>For each line:</b> 1) click 🔊 and listen &nbsp; 2) click 🎤 and read it aloud. ` +
    `Read every line <b>${need} times</b> to unlock Next. Red characters were not clear — try again.`);
  if (st.art) c.append(h('div', { class: 'art' }, st.art));
  const rows = [];
  let busy = false;
  const next = h('button', { class: 'btn primary big', disabled: true }, 'Next ▶');
  const nextNote = h('div', { class: 'muted' });
  const refresh = () => {
    const left = rows.filter(r => r.reads < need).length;
    next.disabled = left > 0;
    nextNote.textContent = left ? `${left} line${left > 1 ? 's' : ''} left to read.` : '';
  };
  for (const line of st.lines) {
    const text = zhText(line.zh);
    const row = { text, reads: 0, tries: 0, log: [], struggled: false };
    rows.push(row);
    const badge = h('span', { class: 'readcount' }, `Read 0/${need}`);
    const mic = h('button', { class: 'btn mic', disabled: true, title: 'Listen first' }, '🎤 Read');
    const status = h('div', { class: 'micstatus' });
    const speak = speakBtns(text, { who: line.v, onplay: () => { mic.disabled = false; mic.title = ''; } });
    if (!Ear.supported) { mic.hidden = true; status.append(h('div', { class: 'tip' }, EAR_ERRORS.unsupported)); row.reads = need; }
    mic.onclick = async () => {
      if (busy) { Ear.stop(); return; }
      busy = true;
      const r = await listenOn(mic);
      busy = false;
      status.innerHTML = '';
      if (r.error && !triedAnyway(r)) { status.append(h('div', { class: 'oops' }, EAR_ERRORS[r.error] || ('Problem: ' + r.error))); return; }
      row.tries++;
      const g = gradeSpeech(line.zh, r.alts);
      // A real attempt counts; after 3 tries we let him move on but note it.
      const counts = g.pass || g.sim >= 0.6 || row.tries >= 3;
      if (counts && row.reads < need) row.reads++;
      if (!g.pass && g.sim < 0.6 && row.tries >= 3) row.struggled = true;
      row.log.push(r.error ? '(not recognized)' : `"${g.heard}"${g.pass ? ' ✅' : ` 🟠${Math.round(g.sim * 100)}%`}`);
      if (r.error) status.append(h('div', { class: 'oops' }, EAR_ERRORS[r.error], ' ', playbackBtn(r.audioUrl)),
        counts && h('div', { class: 'muted' }, '🟠 Counted as a try. Keep going.'));
      else status.append(h('div', { class: 'heardrow' }, renderMarks(line.zh, g.marks), ' ', playbackBtn(r.audioUrl)),
        h('div', { class: g.pass ? 'good' : 'oops' }, g.pass ? '✅ Clear!' : counts ? '🟠 Counted — but listen again and fix the red ones.' : '❌ Not clear enough — listen and try again.'));
      badge.textContent = row.reads >= need ? `✅ ${need}/${need}` : `Read ${row.reads}/${need}`;
      badge.classList.toggle('done', row.reads >= need);
      refresh();
    };
    c.append(h('div', { class: 'line readrow' }, speak, renderZh(line.zh), h('div', { class: 'en' }, line.en),
      h('div', { class: 'rowctl' }, mic, badge), status));
  }
  if (st.outro) c.append(h('p', { class: 'intro', html: st.outro }));
  c.append(h('div', { class: 'actions' }, nextNote, next));
  refresh();
  await new Promise(res => next.onclick = res);
  const clear = rows.filter(r => r.log.some(x => x.includes('✅'))).length;
  return {
    name: st.title, score: [clear, rows.length],
    lines: ['(score = lines read clearly at least once)', ...rows.map(r => `${r.text} → ${r.log.join(' / ') || '(no mic)'}${r.struggled ? ' ⚠️ struggled' : ''}`)],
  };
};

// ---------- reading check: Chinese only, no pinyin, no sound until answered ----------
STEPS['read-check'] = async (st) => {
  let right = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i], text = zhText(it.zh);
    const c = card(st.title, st.intro);
    c.append(counter(i, st.items.length), h('div', { class: 'line big nopy' }, renderZh(it.zh, { speak: false })),
      it.q && h('p', { class: 'en big' }, '❓ ' + it.q));
    const opts = shuffle(it.opts.map((o, k) => ({ o, k })));
    const r = await askChoice(c, opts.map(x => x.o), opts.findIndex(x => x.k === 0), {
      onReveal: () => { Voice.speak(text); return h('div', { class: 'reveal' }, renderZh(it.zh), h('div', { class: 'en' }, it.opts[0])); },
    });
    if (r.correct) right++;
    lines.push(`${r.correct ? '✅' : r.idk ? '🤷' : '❌'} ${text}${r.correct || r.idk ? '' : ' → picked "' + opts[r.chosen].o + '"'}`);
  }
  return { name: st.title, score: [right, st.items.length], lines };
};

// ---------- setup: Mom's email (saved only on this computer) ----------
STEPS['email-setup'] = async (st) => {
  const c = card(st.title, "After each lesson, your farm report goes to Mom automatically. There's also a backup <b>Email Mom</b> button. Type Mom's email address once — it's saved only on this computer.");
  const inp = h('input', { type: 'email', class: 'text', placeholder: "Mom's email", value: Store.get('momEmail', '') });
  const msg = h('div', { class: 'feedback' });
  c.append(inp, msg);
  await new Promise(res => {
    const save = () => {
      const v = inp.value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { msg.innerHTML = '<div class="oops">That doesn\'t look like an email address. Ask Mom if you\'re not sure.</div>'; return; }
      Store.set('momEmail', v); res();
    };
    c.append(h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', onclick: res }, 'Skip for now'),
      h('button', { class: 'btn primary big', onclick: save }, 'Save ▶')));
  });
  return { name: 'Setup: Mom email', lines: [Store.get('momEmail', '') ? 'Saved' : 'Skipped'] };
};

// ---------- setup: sound ----------
STEPS['sound-test'] = async (st) => {
  const c = card(st.title, 'Turn your volume up. Click the speaker to hear Chinese.');
  c.append(h('div', { class: 'line' }, speakBtns('你好，海马！'), renderZh('你好|nǐ_hǎo ， 海马|Hǎimǎ ！')));
  const ans = await new Promise(res => {
    c.append(h('p', null, 'Did you hear a voice say “nǐ hǎo, Hǎimǎ”?'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => res('no') }, "❌ No, I didn't"),
        h('button', { class: 'btn primary big', onclick: () => res('yes') }, '✅ Yes, I heard it')));
  });
  if (ans === 'no') {
    c.append(h('div', { class: 'tip', html: 'Try this: (1) Turn volume up. (2) Make sure you are using <b>Google Chrome</b> and you are online. (3) Close Chrome and open it again. If it still does not work, tell Mom — but keep going for now.' }));
    await nextBtn(c, 'Continue anyway ▶');
  }
  return { name: 'Setup: sound', lines: [`Heard voice: ${ans} · voice: ${Voice.name()}`] };
};

// ---------- setup: microphone ----------
STEPS['mic-test'] = async (st) => {
  const c = card(st.title, 'Speaking practice uses the microphone. Click the mic and say <b>你好 nǐ hǎo</b>. If Chrome asks to use the microphone, click <b>Allow</b>.');
  c.append(h('div', { class: 'line big' }, renderZh('你好|nǐ_hǎo ！')));
  if (!Ear.supported) {
    c.append(h('div', { class: 'tip' }, EAR_ERRORS.unsupported));
    await nextBtn(c, 'Continue ▶');
    return { name: 'Setup: microphone', lines: ['Speech recognition NOT supported in this browser'] };
  }
  let tries = 0;
  const result = await new Promise(res => {
    micButton(c, {
      onResult(r, status) {
        tries++;
        status.innerHTML = '';
        if (r.error) {
          status.append(h('div', { class: 'oops' }, EAR_ERRORS[r.error] || ('Problem: ' + r.error)));
          if (tries >= 3) status.append(h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => res('failed: ' + r.error) }, 'Skip — tell Mom later')));
          return;
        }
        const g = gradeSpeech('你好', r.alts);
        status.append(h('div', null, 'I heard: ', h('b', { class: 'heard' }, g.heard)), playbackBtn(r.audioUrl));
        status.append(h('div', { class: 'good' }, g.pass ? '✅ The microphone works, and I understood you!' : '👍 The microphone works! (It heard something a little different — that\'s OK for now.)'));
        status.append(h('div', { class: 'actions' }, h('button', { class: 'btn primary big', onclick: () => res('ok, heard: ' + g.heard) }, 'Next ▶')));
      },
    });
  });
  return { name: 'Setup: microphone', lines: [result + ` (tries: ${tries})`] };
};

// ---------- setup: pinyin keyboard ----------
STEPS['keyboard-setup'] = async (st) => {
  const c = card(st.title, 'On the STAMP test you <b>type</b> Chinese using pinyin. Let’s add the Chinese keyboard. Pick your computer:');
  const guides = {
    'Chromebook': `<ol>
      <li>Click the <b>clock</b> in the bottom-right corner → click the <b>⚙️ Settings</b> gear.</li>
      <li>Search for <b>Inputs</b> at the top → open <b>Inputs and keyboards</b> (or Languages and inputs → Inputs).</li>
      <li>Click <b>Add input methods</b> → search <b>Pinyin</b> → check <b>Chinese — Pinyin</b> → <b>Add</b>.</li>
      <li>Now press <b>Ctrl + Space</b> to switch between English and Pinyin. You'll see “中” or “拼” near the clock.</li>
      <li>In the box below, switch to Pinyin, type <b>nihao</b>, then press <b>Space</b> (or 1) to choose <b>你好</b>.</li></ol>`,
    'Mac': `<ol>
      <li> → <b>System Settings</b> → <b>Keyboard</b> → Text Input → <b>Input Sources: Edit…</b></li>
      <li>Click <b>+</b> → <b>Chinese, Simplified</b> → <b>Pinyin – Simplified</b> → Add.</li>
      <li>Switch keyboards with <b>Ctrl + Space</b> (or the 🌐 key).</li>
      <li>Type <b>nihao</b> in the box below, then press <b>Space</b> to choose <b>你好</b>.</li></ol>`,
    'Windows': `<ol>
      <li>Settings → <b>Time & language</b> → <b>Language & region</b> → Add a language → <b>中文(中华人民共和国)</b>.</li>
      <li>Switch with <b>Windows key + Space</b>.</li>
      <li>Type <b>nihao</b> below and press <b>Space</b> to choose <b>你好</b>.</li></ol>`,
  };
  const guide = h('div', { class: 'guide' });
  const tabs = h('div', { class: 'tabs' });
  const isCros = /CrOS/.test(navigator.userAgent), isMac = /Mac/.test(navigator.userAgent);
  const show = k => { guide.innerHTML = guides[k]; [...tabs.children].forEach(b => b.classList.toggle('on', b.textContent === k)); };
  Object.keys(guides).forEach(k => tabs.append(h('button', { class: 'btn tab', onclick: () => show(k) }, k)));
  c.append(tabs, guide);
  show(isCros ? 'Chromebook' : isMac ? 'Mac' : 'Windows');
  const inp = h('input', { class: 'text zhinput', lang: 'zh-CN', placeholder: 'Type 你好 here' });
  const msg = h('div', { class: 'feedback' });
  c.append(h('p', null, 'Type 你好 here:'), inp, msg);
  const result = await new Promise(res => {
    const check = () => {
      if (cjkOnly(inp.value).includes('你好')) { msg.innerHTML = '<div class="good">🎉 You typed Chinese! That is exactly how the test works.</div>'; setTimeout(() => res('ok'), 1200); }
      else if (/nihao/i.test(inp.value)) msg.innerHTML = '<div class="oops">That is still English letters. Press Ctrl + Space to switch to Pinyin, then type nihao and press Space.</div>';
      else msg.innerHTML = '<div class="oops">Not 你好 yet — try again.</div>';
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) check(); });
    c.append(h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', onclick: () => res('could NOT add keyboard') }, "I can't add the keyboard"),
      h('button', { class: 'btn primary big', onclick: check }, 'Check ✔')));
  });
  if (result !== 'ok') {
    c.append(h('div', { class: 'tip' }, "That's OK — tell Mom. (If this is a school Chromebook, the school may block it.) Typing practice will wait until it works."));
    await nextBtn(c, 'Continue ▶');
  }
  return { name: 'Setup: pinyin keyboard', lines: [result] };
};

// ---------- check: character / word recognition ----------
// ask: 'meaning' (default) → choices are "pinyin · meaning" of other items.
// ask: 'pinyin' → choices are look-alike pinyin at mixed difficulty (5 easy / 15 medium / 10 hard per 30).
STEPS['char-check'] = async (st) => {
  const items = st.items.map(([hz, p, m, g]) => ({ hz, p, m, g: g || 'c' }));
  const byPinyin = st.ask === 'pinyin';
  const levels = byPinyin ? Pinyin.levels(items.length) : [];
  const capital = w => w.charAt(0).toUpperCase() + w.slice(1);
  let right = 0; const known = [], wrong = [], idk = [], perLevel = { e: [0, 0], m: [0, 0], h: [0, 0] }, errs = { tone: 0, sound: 0 };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let labels, correctIdx, pickedName;
    if (byPinyin) {
      const isCap = it.p[0] !== it.p[0].toLowerCase();
      let opts = Pinyin.choices(it.p, levels[i], items.filter(x => x !== it).map(x => x.p));
      if (isCap) opts = opts.map(capital);
      labels = shuffle([it.p, ...opts]);
      correctIdx = labels.indexOf(it.p);
      pickedName = k => labels[k];
    } else {
      const opts = shuffle([it, ...shuffle(items.filter(x => x !== it && x.g === it.g)).slice(0, 3)]);
      labels = opts.map(o => `${o.p} · ${o.m}`);
      correctIdx = opts.indexOf(it);
      pickedName = k => opts[k].hz;
    }
    const c = card(st.title, st.intro);
    c.append(counter(i, items.length), h('div', { class: 'bigchar' + (it.hz.length > 2 ? ' long' : '') }, it.hz));
    const r = await askChoice(c, labels, correctIdx, {
      grid: true,
      onReveal: () => { Voice.speak(it.hz); return h('div', { class: 'reveal' }, h('span', { class: 'bigish' }, it.hz), ` ${it.p} · ${it.m}`); },
    });
    if (byPinyin) { perLevel[levels[i]][1]++; if (r.correct) perLevel[levels[i]][0]++; }
    Memory.record(it.hz, r.correct);
    if (r.correct) { right++; known.push(it.hz); }
    else if (r.idk) idk.push(it.hz);
    else {
      const picked = pickedName(r.chosen);
      if (byPinyin) { const t = Pinyin.errorType(it.p, picked); errs[t]++; wrong.push(`${it.hz} ${it.p}(picked ${picked} · ${t})`); }
      else wrong.push(`${it.hz}(picked ${picked})`);
    }
  }
  const lines = ['Knew: ' + (known.join(' ') || '-'), 'Wrong: ' + (wrong.join(' ') || '-'), "Didn't know: " + (idk.join(' ') || '-')];
  if (byPinyin) lines.unshift(`By level: easy ${perLevel.e.join('/')} · medium ${perLevel.m.join('/')} · hard (tones) ${perLevel.h.join('/')} · wrong picks: ${errs.tone} tone, ${errs.sound} sound`);
  return { name: st.title, score: [right, items.length], lines };
};

// ---------- check: listening comprehension (audio only) ----------
STEPS['listen-check'] = async (st) => {
  let right = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i];
    const text = zhText(it.zh);
    const c = card(st.title, st.intro);
    let plays = 0;
    const play = rate => { plays++; Voice.speak(text, rate, it.v); };
    c.append(counter(i, st.items.length),
      h('div', { class: 'actions center' },
        h('button', { class: 'btn primary big', onclick: () => play(0.85) }, '🔊 Play'),
        h('button', { class: 'btn', onclick: () => play(0.6) }, '🐢 Slow')));
    play(0.85);
    const opts = shuffle(it.opts.map((o, k) => ({ o, k })));
    const r = await askChoice(c, opts.map(x => x.o), opts.findIndex(x => x.k === 0), {
      onReveal: () => h('div', { class: 'reveal' }, speakBtns(text), renderZh(it.zh), h('div', { class: 'en' }, it.opts[0])),
    });
    if (r.correct) right++;
    lines.push(`${r.correct ? '✅' : r.idk ? '🤷' : '❌'} ${text}${r.correct || r.idk ? '' : ' → picked "' + opts[r.chosen].o + '"'} (plays: ${plays})`);
  }
  return { name: st.title, score: [right, st.items.length], lines };
};

// ---------- check: pinyin spelling by ear ----------
STEPS['pinyin-check'] = async (st) => {
  let right = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i];
    const c = card(st.title, st.intro);
    c.append(counter(i, st.items.length),
      h('div', { class: 'actions center' },
        h('button', { class: 'btn primary big', onclick: () => Voice.speak(it.say) }, '🔊 Play'),
        h('button', { class: 'btn', onclick: () => Voice.speak(it.say, 0.55) }, '🐢 Slow')));
    Voice.speak(it.say);
    const opts = shuffle(it.opts.map((o, k) => ({ o, k })));
    const r = await askChoice(c, opts.map(x => x.o), opts.findIndex(x => x.k === 0), {
      grid: true,
      onReveal: () => h('div', { class: 'reveal' }, h('span', { class: 'bigish' }, it.say), ' ' + it.opts[0]),
    });
    if (r.correct) right++;
    lines.push(`${r.correct ? '✅' : r.idk ? '🤷' : '❌'} ${it.say} ${it.opts[0]}${r.correct || r.idk ? '' : ' → picked ' + opts[r.chosen].o}`);
  }
  return { name: st.title, score: [right, st.items.length], lines };
};

// ---------- check: tones ----------
STEPS['tone-check'] = async (st) => {
  // Mini lesson first.
  const t = card(st.title, 'Chinese has 4 tones. The same sound with a different tone is a different word! Click each one and listen.');
  const demo = [['妈', 'mā', '1 · high & flat  ˉ', 'mom'], ['麻', 'má', '2 · rising  ˊ', 'hemp'], ['马', 'mǎ', '3 · dips down & up  ˇ', 'horse — like in 海马!'], ['骂', 'mà', '4 · falling  ˋ', 'scold']];
  t.append(h('div', { class: 'tonedemo' }, demo.map(([hz, p, d, m]) =>
    h('button', { class: 'btn tonebtn', onclick: () => Voice.speak(hz, 0.7) }, h('div', { class: 'bigish' }, hz), h('div', null, p), h('small', null, d), h('small', { class: 'muted' }, m)))));
  await nextBtn(t, 'Start the tone check ▶');
  let right = 0; const lines = [], confusions = {};
  const labels = ['1  ˉ  flat', '2  ˊ  rising', '3  ˇ  dip', '4  ˋ  falling'];
  for (let i = 0; i < st.items.length; i++) {
    const [hz, p, tone] = st.items[i];
    const c = card(st.title, 'Listen. Which tone is it?');
    c.append(counter(i, st.items.length),
      h('div', { class: 'actions center' },
        h('button', { class: 'btn primary big', onclick: () => Voice.speak(hz, 0.7) }, '🔊 Play'),
        h('button', { class: 'btn', onclick: () => Voice.speak(hz, 0.45) }, '🐢 Slow')));
    Voice.speak(hz, 0.7);
    const r = await askChoice(c, labels, tone - 1, {
      idk: false, grid: true,
      onReveal: () => h('div', { class: 'reveal' }, h('span', { class: 'bigish' }, hz), ` ${p} — tone ${tone}`),
    });
    if (r.correct) right++;
    else { const k = `heard ${tone}→picked ${r.chosen + 1}`; confusions[k] = (confusions[k] || 0) + 1; }
    lines.push(`${r.correct ? '✅' : '❌'} ${hz} ${p}${r.correct ? '' : ' (picked tone ' + (r.chosen + 1) + ')'}`);
  }
  const conf = Object.entries(confusions).map(([k, v]) => `${k} ×${v}`).join(', ');
  return { name: st.title, score: [right, st.items.length], lines: [...lines, 'Tone confusions: ' + (conf || 'none')] };
};

// ---------- check / practice: read aloud ----------
// Diagnostic mode: first attempt without hearing the model, then may listen and try once more.
// peek: true → pinyin hidden; tapping a word shows its pinyin (no sound). Peeks are counted in the report.
STEPS['read-aloud'] = async (st) => {
  let right = 0; const lines = [], peekedAll = {};
  const peekLater = st.peek === 'after';
  for (let i = 0; i < st.items.length; i++) {
    const zh = st.items[i], text = zhText(zh);
    const c = card(st.title, st.intro);
    c.append(counter(i, st.items.length));
    const peeked = new Set(), attempts = [];
    const peekNote = h('div', { class: 'muted' }, peekLater ? '👀 Read it on your own first. After your first try, you can tap a word to see its pinyin.' : '👆 Stuck on a word? Tap it to see its pinyin.');
    const zhEl = renderZh(zh, { speak: false, cls: st.peek ? 'peekline' : '' });
    if (st.peek) zhEl.querySelectorAll('ruby.tok').forEach(r => r.addEventListener('click', () => {
      if (peekLater && !attempts.length) { peekNote.classList.add('oops'); return; }
      if (r.classList.contains('peeked')) return;
      r.classList.add('peeked');
      const w = r.firstChild.textContent;
      peeked.add(w); peekedAll[w] = (peekedAll[w] || 0) + 1;
    }));
    const line = h('div', { class: 'line big' }, zhEl);
    c.append(line);
    if (st.peek) c.append(peekNote);
    if (!Ear.supported) {
      c.append(h('div', { class: 'tip' }, EAR_ERRORS.unsupported));
      await nextBtn(c);
      lines.push(`⏭ ${text} (no speech recognition)`);
      continue;
    }
    let heardModel = false, fails = 0;
    const outcome = await new Promise(res => {
      const after = h('div', { class: 'actions' });
      micButton(c, {
        label: '🎤 Click and read it aloud',
        onResult(r, status) {
          status.innerHTML = '';
          if (r.error) {
            status.append(h('div', { class: 'oops' }, EAR_ERRORS[r.error] || ('Problem: ' + r.error)));
            if (++fails >= 2 || !['no-speech', 'unclear'].includes(r.error)) after.hidden = false;   // Skip appears
            return;
          }
          const g = gradeSpeech(zh, r.alts);
          attempts.push({ g, heardModel, peeks: peeked.size });
          if (peekLater && attempts.length === 1) { peekNote.classList.remove('oops'); peekNote.textContent = '👆 Now you can tap any word you were stuck on to see its pinyin.'; }
          status.append(h('div', { class: 'heardrow' }, 'Target: ', renderMarks(zh, g.marks)),
            h('div', { class: 'heardrow' }, 'I heard: ', h('b', { class: 'heard' }, g.heard || '—'), ' ', playbackBtn(r.audioUrl)),
            h('div', { class: g.pass ? 'good' : 'oops' }, g.pass ? '✅ Great reading!' : '🟠 Close — red characters were not clear.'));
          if (g.pass || attempts.length >= 2) { after.innerHTML = ''; after.append(h('button', { class: 'btn primary big', onclick: () => res('done') }, 'Next ▶')); }
          else {
            after.innerHTML = '';
            after.append(h('button', { class: 'btn', onclick: () => { heardModel = true; Voice.speak(text, 0.75); } }, '🔊 Hear how it sounds'),
              h('button', { class: 'btn ghost', onclick: () => res('done') }, 'Next ▶'));
            status.append(h('div', { class: 'muted' }, 'Listen to the model, then click the mic to try once more.'));
          }
          after.hidden = false;
        },
      });
      c.append(after);
      after.hidden = true;
      after.append(h('button', { class: 'btn ghost', onclick: () => res('skipped') }, 'Skip ▶'));
    });
    if (attempts[0] && attempts[0].g.pass) right++;
    const pk = st.peek ? ` [peeked: ${[...peeked].join(' ') || 'none'}]` : '';
    if (!attempts.length) lines.push(`⏭ ${text} (${outcome})${pk}`);
    else lines.push(attempts.map((a, k) => `${k === 0 ? '' : '   retry' + (a.heardModel ? ' after model' : '') + ': '}${a.g.pass ? '✅' : '❌'} ${k === 0 ? text + pk + ' → ' : ''}heard "${a.g.heard}" (${Math.round(a.g.sim * 100)}%)`).join('\n'));
  }
  const head = ['(score = correct on 1st try, before hearing the model)'];
  if (st.peek) head.push((peekLater ? 'Peeking allowed only after the 1st try. ' : '') + 'Words he tapped for pinyin: ' + (Object.keys(peekedAll).join(' ') || 'none'));
  return { name: st.title, score: [right, st.items.length], lines: [...head, ...lines] };
};

// ---------- free speaking: answer a question ----------
STEPS['free-speak'] = async (st) => {
  let answered = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i], q = zhText(it.q);
    const c = card(st.title, st.intro);
    c.append(counter(i, st.items.length),
      h('div', { class: 'line big' }, speakBtns(q), renderZh(it.q)), h('div', { class: 'en' }, it.en));
    if (it.hint) c.append(h('div', { class: 'hint' }, '💡 You can start with: ', renderZh(it.hint)));
    if (it.example) {
      const ex = h('div', { class: 'reveal', hidden: true }, speakBtns(zhText(it.example)), renderZh(it.example), it.exampleEn && h('div', { class: 'en' }, it.exampleEn));
      c.append(h('div', { class: 'actions left' }, h('button', { class: 'btn small', onclick: () => { ex.hidden = false; Voice.speak(zhText(it.example)); } }, '👂 Hear an example answer')), ex);
    }
    Voice.speak(q);
    if (!Ear.supported) { c.append(h('div', { class: 'tip' }, EAR_ERRORS.unsupported)); await nextBtn(c); lines.push(`⏭ ${q}`); continue; }
    const heard = [];
    await new Promise(res => {
      const after = h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: () => res() }, 'Skip ▶'));
      micButton(c, {
        long: (it.min || 4) >= 10,
        label: (it.min || 4) >= 10 ? '🎤 Click, say 2–3 sentences, then click again' : '🎤 Click and answer in Chinese',
        onResult(r, status) {
          status.innerHTML = '';
          if (r.error) { status.append(h('div', { class: 'oops' }, EAR_ERRORS[r.error] || ('Problem: ' + r.error))); return; }
          const best = r.alts.slice().sort((a, b) => cjkOnly(b).length - cjkOnly(a).length)[0] || '';
          heard.push(best);
          const ok = answerOk(it, best);
          status.append(h('div', { class: 'heardrow' }, 'I heard: ', h('b', { class: 'heard' }, best || '—'), ' ', playbackBtn(r.audioUrl)),
            h('div', { class: ok ? 'good' : 'oops' }, ok ? '✅ Nice — you answered in Chinese!'
              : it.need ? `Try a full sentence that uses ${it.need.join(' or ')} — look at the 💡 start above.` : 'Try to answer with a full Chinese sentence.'));
          after.innerHTML = '';
          after.append(h('button', { class: ok ? 'btn primary big' : 'btn ghost', onclick: () => res() }, 'Next ▶'));
        },
      });
      c.append(after);
    });
    const good = heard.some(x => answerOk(it, x));
    if (good) answered++;
    lines.push(`${good ? '✅' : '❌'} Q: ${q} → ${heard.length ? heard.map(x => '"' + x + '"').join(' / ') : '(no answer)'}`);
  }
  const rule = st.items.some(it => it.need) ? ' (✅ = a full Chinese sentence that uses the target word)' : '';
  return { name: st.title, score: [answered, st.items.length], lines: [`(score = answered in Chinese${rule})`, ...lines] };
};

// A real answer: Chinese, at least `min` characters (default 4), and uses one of the `need` words if given.
function answerOk(it, said) {
  const zh = normZh(said);
  return zh.length >= (it.min || 4) && (!it.need || it.need.some(w => zh.includes(normZh(w))));
}

// ---------- new words: learn 3 → recall those 3 → learn 3 more → recall all; misses come back until right ----------
// items: [hz, pinyin, meaning]. review:true = recall only (🌱 farm review / mid-lesson "remember these?").
// Why: Week 2 reports showed he forgot words seconds after seeing them (3/8 right after learning). Recalling in small
// sets, then again mixed, with misses repeated until right, is what makes them stick (retrieval practice).
async function learnWord(st, it, i, n) {
  const c = card(st.title, st.intro || 'Listen, look at the characters, and say the word. Then click Next.');
  c.append(counter(i, n),
    h('div', { class: 'newword' }, h('div', { class: 'bigchar' + (it.hz.length > 2 ? ' long' : '') }, it.hz),
      h('div', { class: 'py' }, it.p, ' ', speakBtns(it.hz)), h('div', { class: 'en' }, it.m)));
  if (it.hint) c.append(h('div', { class: 'story' }, '💡 ', it.hint));
  Voice.speak(it.hz);
  const next = h('button', { class: 'btn primary big', disabled: Ear.supported }, 'Next ▶');
  let tries = 0, ok = false;
  if (Ear.supported) {
    micButton(c, {
      label: '🎤 Say it',
      onResult(r, status) {
        status.innerHTML = '';
        if (r.error && !triedAnyway(r)) { status.append(h('div', { class: 'oops' }, EAR_ERRORS[r.error] || ('Problem: ' + r.error))); return; }
        tries++;
        if (r.error) { status.append(h('div', { class: 'oops' }, EAR_ERRORS[r.error])); if (tries >= 2) next.disabled = false; return; }
        const g = gradeSpeech(it.hz, r.alts);
        ok = ok || g.pass;
        status.append(h('div', { class: g.pass ? 'good' : 'oops' }, g.pass ? '✅ Clear!' : `🟠 I heard “${g.heard}”. Listen again and try once more.`));
        if (g.pass || tries >= 2) next.disabled = false;
      },
    });
  }
  c.append(h('div', { class: 'actions' }, next));
  await new Promise(res => next.onclick = res);
  return `${it.hz}${ok ? '✅' : tries ? '🟠' : ''}`;
}

// Meaning recall: characters only → pick the meaning. Missed words are asked again at the end (up to 2 more times).
// Distractor meanings come from `others` too, so the choices aren't only today's words.
async function recallRound(title, intro, items, others = [], { record = false } = {}) {
  let queue = shuffle(items), firstRight = 0, k = 0;
  const tries = new Map(), missed = [];
  const total = items.length;
  while (queue.length) {
    const it = queue.shift();
    const n = (tries.get(it) || 0) + 1; tries.set(it, n);
    const c = card(title, n > 1 ? '🔁 This one came back — do you remember it now?' : intro);
    c.append(h('div', { class: 'counter' }, n > 1 ? 'again' : `${++k} / ${total}`), h('div', { class: 'bigchar' + (it.hz.length > 2 ? ' long' : '') }, it.hz));
    const pool = [...items, ...others].filter(x => x.hz !== it.hz && x.m !== it.m);
    const opts = shuffle([it, ...shuffle(pool).slice(0, 3)]);
    const r = await askChoice(c, opts.map(o => o.m), opts.indexOf(it), {
      grid: true,
      onReveal: () => { Voice.speak(it.hz); return h('div', { class: 'reveal' }, h('span', { class: 'bigish' }, it.hz), ` ${it.p} · ${it.m}`); },
    });
    if (n === 1) {
      if (record) Memory.record(it.hz, r.correct);
      if (r.correct) firstRight++;
      else missed.push(r.idk ? `${it.hz}(?)` : `${it.hz}(picked “${opts[r.chosen].m}”)`);
    }
    if (!r.correct && n < 3) queue.splice(Math.min(queue.length, 2), 0, it);   // comes back soon, not right away
  }
  const again = [...tries].filter(([, n]) => n > 1).map(([it, n]) => `${it.hz}×${n}`);
  return { firstRight, missed, again };
}

STEPS['new-words'] = async (st) => {
  const items = st.items.map(([hz, p, m, hint]) => ({ hz, p, m, hint }));
  const others = (st.others || []).map(([hz, p, m]) => ({ hz, p, m }));
  const said = [];
  if (!st.review) {
    // Learn in sets of 3; after each set, recall that set (meanings).
    for (let s = 0; s < items.length; s += 3) {
      const set = items.slice(s, s + 3);
      for (let i = 0; i < set.length; i++) said.push(await learnWord(st, set[i], s + i, items.length));
      if (set.length > 1) await recallRound('⚡ Quick check', 'Just these words. No pinyin, no sound: what does it mean?', set);
    }
  }
  // Mixed recall of all the words (counts in the report and in his word memory).
  const r = await recallRound(st.review ? st.title : '⚡ All together now',
    st.review ? (st.intro || 'Words from before. No pinyin, no sound: what does it mean?') : 'All the new words, mixed up. What does each mean?',
    items, others, { record: true });
  return {
    name: st.title, score: [r.firstRight, items.length],
    lines: ['(score = knew the meaning from characters only, first try)', ...(st.review ? [] : ['Said: ' + said.join(' ')]),
      'Missed: ' + (r.missed.join(' ') || '-'), ...(r.again.length ? ['Needed again: ' + r.again.join(' ')] : [])],
  };
};

// ---------- smart review: the words his memory says are due (spaced repetition), 3 kinds of questions ----------
// pool: [[hz, py, en, startBox]] every word taught so far. Picks up to `count` due words (misses first).
// Each word gets one of: meaning (characters → meaning), sound (characters → exact pinyin), hear (sound → characters).
// Misses come back at the end of the round until right (max 3 tries).
STEPS['smart-review'] = async (st) => {
  const pool = st.pool.map(([hz, p, m, box]) => ({ hz, p, m, box }));
  const picked = Memory.due(st.pool, st.count || 10).map(([hz]) => pool.find(x => x.hz === hz));
  if (!picked.length) return { name: st.title, lines: ['Nothing due today 🎉'] };
  const kinds = ['meaning', 'sound', 'hear'];
  let queue = picked.map((it, i) => ({ it, kind: kinds[i % 3] })), firstRight = 0, k = 0;
  const tries = new Map(), missed = [];
  while (queue.length) {
    const q = queue.shift(), it = q.it;
    const n = (tries.get(it) || 0) + 1; tries.set(it, n);
    const c = card(st.title, n > 1 ? '🔁 This one came back — do you remember it now?' : (st.intro || 'Words from before — the ones you are about to forget. No peeking!'));
    c.append(h('div', { class: 'counter' }, n > 1 ? 'again' : `${++k} / ${picked.length}`));
    const sameLen = pool.filter(x => x.hz !== it.hz && x.m !== it.m && x.hz.length === it.hz.length);
    const reveal = () => { Voice.speak(it.hz); return h('div', { class: 'reveal' }, h('span', { class: 'bigish' }, it.hz), ` ${it.p} · ${it.m}`); };
    let r, label;
    if (q.kind === 'meaning') {
      c.append(h('div', { class: 'muted center' }, 'What does it mean?'), h('div', { class: 'bigchar' + (it.hz.length > 2 ? ' long' : '') }, it.hz));
      const opts = shuffle([it, ...shuffle(pool.filter(x => x.hz !== it.hz && x.m !== it.m)).slice(0, 3)]);
      r = await askChoice(c, opts.map(o => o.m), opts.indexOf(it), { grid: true, onReveal: reveal });
      label = k2 => opts[k2].m;
    } else if (q.kind === 'sound') {
      c.append(h('div', { class: 'muted center' }, 'How do you say it? Watch the tones!'), h('div', { class: 'bigchar' + (it.hz.length > 2 ? ' long' : '') }, it.hz));
      const opts = shuffle([it.p, ...Pinyin.choices(it.p, 'm', pool.filter(x => x !== it).map(x => x.p))]);
      r = await askChoice(c, opts, opts.indexOf(it.p), { grid: true, onReveal: reveal });
      label = k2 => opts[k2];
    } else {
      c.append(h('div', { class: 'muted center' }, 'Listen. Which word is it?'),
        h('div', { class: 'actions center' }, h('button', { class: 'btn primary big', onclick: () => Voice.speak(it.hz) }, '🔊 Play')));
      Voice.speak(it.hz);
      const opts = shuffle([it, ...shuffle(sameLen.length >= 3 ? sameLen : pool.filter(x => x.hz !== it.hz)).slice(0, 3)]);
      r = await askChoice(c, opts.map(o => h('span', { class: 'zhchoice' }, o.hz)), opts.indexOf(it), { grid: true, onReveal: reveal });
      label = k2 => opts[k2].hz;
    }
    if (n === 1) {
      Memory.record(it.hz, r.correct);
      if (r.correct) firstRight++;
      else missed.push(`${it.hz}[${q.kind}](${r.idk ? '?' : 'picked ' + label(r.chosen)})`);
    }
    if (!r.correct && n < 3) queue.splice(Math.min(queue.length, 2), 0, { it, kind: 'meaning' });
  }
  return {
    name: st.title, score: [firstRight, picked.length],
    lines: ['(score = right on the first try; words were picked by his word memory: due today, misses first)',
      `Asked: ${picked.map(x => x.hz).join(' ')}`, 'Missed: ' + (missed.join(' ') || '-')],
  };
};

// ---------- grammar / radical card: explanation + examples to hear (Next unlocks after hearing each) ----------
STEPS['grammar-card'] = async (st) => {
  const c = card(st.title, st.intro);
  c.classList.add('gcard');
  const exs = st.examples || [];
  const heard = new Set();
  const next = h('button', { class: 'btn primary big', disabled: exs.length > 0 }, st.next || 'Got it ▶');
  const note = h('div', { class: 'muted' }, exs.length ? 'Click 🔊 on each example to unlock Next.' : '');
  exs.forEach((ex, k) => {
    const row = h('div', { class: 'example' }, speakBtns(zhText(ex.zh), { onplay: () => {
      heard.add(k); row.classList.add('played');
      if (heard.size === exs.length) { next.disabled = false; note.textContent = ''; }
    } }), renderZh(ex.zh), ex.en && h('div', { class: 'en' }, ex.en), ex.note && h('div', { class: 'note', html: ex.note }));
    c.append(row);
  });
  if (st.outro) c.append(h('p', { class: 'intro', html: st.outro }));
  c.append(h('div', { class: 'actions' }, note, next));
  await new Promise(res => next.onclick = res);
  return null;
};

// ---------- word order: put the tiles in Chinese order ----------
// items: {zh (correct order, one tile per token), en, rule, alts: [other correct orders as plain text], check: [a, b] (a must come before b)}
STEPS.order = async (st) => {
  let right = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i];
    const toks = parseZh(it.zh), words = toks.filter(t => t.p), tail = toks.filter(t => !t.p).map(t => t.h).join('');
    const goal = words.map(t => t.h).join('');
    const okSet = new Set([goal, ...(it.alts || []).map(cjkOnly)]);
    const c = card(st.title, st.intro || 'Click the tiles to build the Chinese sentence. Click a tile again to take it back.');
    c.append(counter(i, st.items.length), h('div', { class: 'prompt' }, h('div', { class: 'en big' }, it.en)));
    const answer = h('div', { class: 'tilerow answer' }), bank = h('div', { class: 'tilerow bank' });
    let start;
    do start = shuffle(words); while (words.length > 1 && okSet.has(start.map(t => t.h).join('')));
    const tiles = start.map(t => {
      const b = h('button', { class: 'btn tile' }, h('ruby', null, t.h, h('rt', null, t.p)));
      b.tok = t;
      b.onclick = () => { if (b.locked) return; (b.parentNode === bank ? answer : bank).append(b); check.disabled = bank.children.length > 0; };
      return b;
    });
    bank.append(...tiles);
    const fb = h('div', { class: 'feedback' });
    const check = h('button', { class: 'btn primary big', disabled: true }, 'Check ✔');
    c.append(answer, bank, h('div', { class: 'actions' }, check), fb);
    const tries = [];
    const ok = await new Promise(res => {
      check.onclick = () => {
        const built = [...answer.children].map(b => b.tok.h);
        const s = built.join('');
        tries.push(s);
        fb.innerHTML = '';
        if (okSet.has(s)) {
          fb.append(h('div', { class: 'good' }, '✅ Correct! ', renderZh(it.zh)));
          done(true); return;
        }
        let why = it.rule || '';
        if (it.check) {
          const [a, b] = it.check, ia = built.indexOf(a), ib = built.indexOf(b);
          if (ia > ib) why = `That's English order! In Chinese, ${a} comes BEFORE ${b}. ` + why;
        }
        if (tries.length < 2) { fb.append(h('div', { class: 'oops' }, '❌ Not quite. ' + why), h('div', { class: 'muted' }, 'Move the tiles and check again.')); return; }
        fb.append(h('div', { class: 'oops' }, '❌ ' + why), h('div', { class: 'reveal' }, 'Correct: ', renderZh(it.zh)));
        done(false);
      };
      function done(good) {
        tiles.forEach(b => b.locked = true); check.disabled = true;
        Voice.speak(zhText(it.zh));
        fb.append(h('div', { class: 'actions left' }, speakBtns(zhText(it.zh))));
        nextBtn(fb).then(() => res(good));
      }
    });
    if (ok) right++;
    lines.push(`${ok ? (tries.length === 1 ? '✅' : '✅ (2nd try)') : '❌'} ${goal}${tail}${tries.length > 1 || !ok ? ' · built: ' + tries.join(' / ') : ''}`);
  }
  return { name: st.title, score: [right, st.items.length], lines };
};

// ---------- fill in the blank (measure words, connectors, 把/被 ...) ----------
// items: {zh (full sentence), blank (token index), opts: [wrong token strings], en, why}
STEPS.fill = async (st) => {
  let right = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i];
    const toks = parseZh(it.zh), ans = toks[it.blank];
    const c = card(st.title, st.intro || 'Pick the word that fits the blank.');
    const shown = toks.map((t, k) => k === it.blank ? '＿' : `${t.h}${t.p ? '|' + t.p.replace(/ /g, '_') : ''}`).join(' ');
    const sentence = renderZh(shown, { speak: false });
    sentence.querySelectorAll('.punct').forEach(p => { if (p.textContent === '＿') { p.className = 'blank'; p.textContent = '?'; } });
    c.append(counter(i, st.items.length), h('div', { class: 'line big' }, sentence), it.en && h('div', { class: 'en' }, it.en));
    const opts = shuffle([ans, ...it.opts.map(o => parseZh(o)[0])]);
    const r = await askChoice(c, opts.map(o => `${o.h}  ${o.p}`), opts.indexOf(ans), {
      grid: true, idk: false,
      onReveal: () => { Voice.speak(zhText(it.zh)); return h('div', { class: 'reveal' }, speakBtns(zhText(it.zh)), renderZh(it.zh), it.why && h('div', { class: 'muted', html: '💡 ' + it.why })); },
    });
    if (r.correct) right++;
    lines.push(`${r.correct ? '✅' : '❌'} ${zhText(it.zh)}${r.correct ? '' : ` (picked ${opts[r.chosen].h} for ${ans.h})`}`);
  }
  return { name: st.title, score: [right, st.items.length], lines };
};

// ---------- quiz: a character (or text) + question + choices (first = correct) ----------
STEPS.quiz = async (st) => {
  let right = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i];
    const c = card(st.title, st.intro);
    c.append(counter(i, st.items.length));
    if (it.show) c.append(h('div', { class: 'bigchar' + (it.show.length > 2 ? ' long' : '') }, it.show));
    c.append(h('p', { class: 'en big', html: it.q }));
    const opts = shuffle(it.opts.map((o, k) => ({ o, k })));
    const r = await askChoice(c, opts.map(x => x.o), opts.findIndex(x => x.k === 0), {
      grid: true,
      onReveal: () => { if (it.say) Voice.speak(it.say); return h('div', { class: 'reveal' }, it.say && speakBtns(it.say), h('span', { html: it.why || it.opts[0] })); },
    });
    if (r.correct) right++;
    lines.push(`${r.correct ? '✅' : r.idk ? '🤷' : '❌'} ${it.show || ''} ${it.q.replace(/<[^>]+>/g, '')}${r.correct || r.idk ? '' : ' → picked "' + opts[r.chosen].o + '"'}`);
  }
  return { name: st.title, score: [right, st.items.length], lines };
};

// ---------- free writing: type an answer with the pinyin keyboard (STAMP writing is typed) ----------
// items: {q, en, hint, need: [words], min (characters), example, exampleEn}
STEPS['free-write'] = async (st) => {
  let ok = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i], q = zhText(it.q), min = it.min || 6;
    const c = card(st.title, st.intro || 'Type your answer in Chinese (Ctrl + Space for the pinyin keyboard). Write full sentences.');
    c.append(counter(i, st.items.length), h('div', { class: 'line big' }, speakBtns(q), renderZh(it.q)), h('div', { class: 'en' }, it.en));
    if (it.hint) c.append(h('div', { class: 'hint' }, '💡 You can start with: ', renderZh(it.hint)));
    const box = h('textarea', { class: 'text zhinput', lang: 'zh-CN', rows: 4, placeholder: 'Type in Chinese…' });
    const count = h('div', { class: 'muted' }, `0 / ${min}+ characters`);
    box.addEventListener('input', () => { count.textContent = `${cjkOnly(box.value).length} / ${min}+ characters`; });
    const fb = h('div', { class: 'feedback' });
    c.append(box, count, fb);
    box.focus();
    const tries = [];
    const good = await new Promise(res => {
      const check = () => {
        const v = box.value.trim(), zh = cjkOnly(v);
        if (!zh) { fb.innerHTML = '<div class="oops">Type in Chinese first (Ctrl + Space switches the keyboard).</div>'; return; }
        tries.push(v);
        const pass = zh.length >= min && (!it.need || it.need.some(w => zh.includes(w)));
        fb.innerHTML = '';
        if (!pass && tries.length < 2) {
          fb.append(h('div', { class: 'oops' }, zh.length < min ? `Write a bit more — at least ${min} characters.` : `Use ${it.need.join(' or ')} in your answer.`));
          return;
        }
        fb.append(h('div', { class: pass ? 'good' : 'oops' }, pass ? '✅ Nice writing!' : 'Good try. Here is one way to say it:'));
        if (it.example) fb.append(h('div', { class: 'reveal' }, speakBtns(zhText(it.example)), renderZh(it.example), it.exampleEn && h('div', { class: 'en' }, it.exampleEn)));
        checkBtn.disabled = true; box.readOnly = true;
        nextBtn(fb).then(() => res(pass));
      };
      const checkBtn = h('button', { class: 'btn primary big', onclick: check }, 'Check ✔');
      c.append(h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: () => res(null) }, 'Skip ▶'), checkBtn));
    });
    if (good) ok++;
    lines.push(`${good ? '✅' : good === null && !tries.length ? '⏭' : '❌'} Q: ${q} → ${tries.length ? tries.map(t => '“' + t + '”').join(' / ') : '(skipped)'}`);
  }
  return { name: st.title, score: [ok, st.items.length], lines: ['(score = a real answer: enough characters and uses the target word)', ...lines] };
};

// ---------- typing with the pinyin keyboard ----------
STEPS['type-check'] = async (st) => {
  if (Store.get('keyboardOk', null) === false) { /* still try: maybe it was fixed */ }
  let right = 0; const lines = [];
  for (let i = 0; i < st.items.length; i++) {
    const it = st.items[i];
    const c = card(st.title, st.intro);
    c.append(counter(i, st.items.length));
    if (it.en) c.append(h('div', { class: 'prompt' }, h('div', { class: 'en big' }, it.en), it.py && h('div', { class: 'py' }, it.py)));
    if (it.see) c.append(h('div', { class: 'prompt' }, h('div', { class: 'muted' }, 'Type these characters:'), h('div', { class: 'bigish' }, it.see)));
    const inp = h('input', { class: 'text zhinput', lang: 'zh-CN', placeholder: 'Type in Chinese (Ctrl + Space to switch)' });
    const msg = h('div', { class: 'feedback' });
    c.append(inp, msg);
    inp.focus();
    const typed = [];
    const ok = await new Promise(res => {
      const check = () => {
        const v = cjkOnly(inp.value);
        if (!v) { msg.innerHTML = '<div class="oops">Type the Chinese characters first (switch with Ctrl + Space).</div>'; return; }
        typed.push(v);
        const good = it.ans.some(a => cjkOnly(a) === v);
        msg.innerHTML = '';
        if (good) { msg.append(h('div', { class: 'good' }, '✅ Correct!')); setTimeout(() => res(true), 800); return; }
        if (typed.length < 2) { msg.append(h('div', { class: 'oops' }, '❌ Not quite — check each character and try once more.')); return; }
        msg.append(h('div', { class: 'oops' }, 'The answer is: '), h('div', { class: 'reveal' }, h('span', { class: 'bigish' }, it.ans[0]), ' ', it.py || ''));
        nextBtn(msg).then(() => res(false));
      };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) check(); });
      c.append(h('div', { class: 'actions' },
        h('button', { class: 'btn ghost', onclick: () => res(null) }, "Skip ▶"),
        h('button', { class: 'btn primary big', onclick: check }, 'Check ✔')));
    });
    if (ok) right++;
    lines.push(`${ok ? '✅' : ok === null ? '⏭' : '❌'} ${it.ans[0]}${typed.length ? ' typed: ' + typed.join(' / ') : ''}`);
  }
  return { name: st.title, score: [right, st.items.length], lines };
};

// ---------- paper writing (always the last step) ----------
// Stroke-order animation via Hanzi Writer (loaded only when needed); falls back to a static character offline.
let hanziWriterLoading = null;
function loadHanziWriter() {
  if (window.HanziWriter) return Promise.resolve(true);
  if (!hanziWriterLoading) hanziWriterLoading = new Promise(res => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/hanzi-writer@3.7.2/dist/hanzi-writer.min.js';
    s.onload = () => res(true);
    s.onerror = () => res(false);
    document.head.append(s);
  });
  return hanziWriterLoading;
}

STEPS['paper-writing'] = async (st) => {
  const times = st.times || 5;
  const c = card(st.title || '✏️ Paper writing',
    `Get a pencil and paper. For each character: watch the stroke order, then <b>write it ${times} times</b> on your paper. Say it out loud each time you write it. Keep your paper so Mom can see it.`);
  const ok = await loadHanziWriter();
  const grid = h('div', { class: 'writegrid' });
  c.append(grid);
  for (const [hz, p, m, parts] of st.chars) {
    const box = h('div', { class: 'tianzige' });
    const cell = h('div', { class: 'writecell' }, box,
      h('div', { class: 'wpy' }, p, ' ', h('button', { class: 'btn icon', onclick: () => Voice.speak(hz) }, '🔊')),
      h('div', { class: 'muted' }, m), parts && h('div', { class: 'wparts' }, parts));
    grid.append(cell);
    if (ok) {
      const w = HanziWriter.create(box, hz, { width: 150, height: 150, padding: 8, strokeAnimationSpeed: 0.8, delayBetweenStrokes: 250, showOutline: true, onLoadCharDataError: () => { box.textContent = hz; box.classList.add('static'); } });
      cell.append(h('button', { class: 'btn small', onclick: () => w.animateCharacter() }, '▶ Show strokes'));
      w.animateCharacter();
    } else { box.textContent = hz; box.classList.add('static'); }
  }
  // Button unlocks after enough time to actually write (about 25 seconds per character: 5 neat copies).
  const minMs = st.chars.length * 25000, t0 = Date.now();
  const done = h('button', { class: 'btn primary big', disabled: true }, `✅ I wrote each one ${times} times`);
  const note = h('div', { class: 'muted' }, 'Take your time — write neatly.');
  c.append(h('div', { class: 'actions' }, done), note);
  setTimeout(() => { done.disabled = false; note.textContent = ''; }, minMs);
  await new Promise(res => done.onclick = res);
  const mins = ((Date.now() - t0) / 60000).toFixed(1);
  return { name: 'Paper writing', lines: [`${st.chars.map(x => x[0]).join(' ')} ×${times} — confirmed done after ${mins} min`] };
};

// ---------- write from memory (end of lesson): pinyin + meaning shown → he writes it on paper → checks himself ----------
// chars: [[hz, pinyin, meaning]]. Characters he misses are saved (haima.writeMiss) and added to the next lesson's
// write-from-memory (up to 3 extra) until he gets them.
STEPS['write-recall'] = async (st) => {
  const carried = Store.get('writeMiss', []).filter(([hz]) => !st.chars.some(c => c[0] === hz)).slice(0, 3);
  const list = [...st.chars.map(c => [...c, false]), ...carried.map(c => [...c.slice(0, 3), true])];
  const ok = await loadHanziWriter();
  const got = [], missed = [], again = [];
  for (let i = 0; i < list.length; i++) {
    const [hz, p, m, old] = list[i];
    const c = card(st.title || '✏️ Write from memory',
      'Get your paper. <b>Don\'t look back!</b> Write the character from memory, then click <b>Show me</b> to check.');
    c.append(counter(i, list.length), old && h('div', { class: 'muted center' }, '🔁 You missed this one last time'),
      h('div', { class: 'prompt' }, h('div', { class: 'py big' }, p, ' ', speakBtns(hz, { slow: false })), h('div', { class: 'en big' }, m)));
    const show = h('button', { class: 'btn primary big', disabled: true }, '👀 Show me');
    const area = h('div');
    c.append(h('div', { class: 'actions center' }, show), area);
    setTimeout(() => { show.disabled = false; }, 5000);   // time to actually write it first
    await new Promise(res => show.onclick = res);
    show.parentNode.remove();
    const box = h('div', { class: 'tianzige' });
    area.append(box);
    if (ok) HanziWriter.create(box, hz, { width: 150, height: 150, padding: 8, strokeAnimationSpeed: 1.2, delayBetweenStrokes: 120, showOutline: true,
      onLoadCharDataError: () => { box.textContent = hz; box.classList.add('static'); } }).animateCharacter();
    else { box.textContent = hz; box.classList.add('static'); }
    const right = await new Promise(res => area.append(h('div', { class: 'actions center' },
      h('button', { class: 'btn', onclick: () => res(false) }, '❌ I missed it'),
      h('button', { class: 'btn primary big', onclick: () => res(true) }, '✅ I got it right'))));
    (right ? got : missed).push(hz);
    if (old) again.push(`${hz}${right ? '✅' : '❌'}`);
  }
  // Remember misses for next time; drop the ones he now got.
  const keep = Store.get('writeMiss', []).filter(([hz]) => !got.includes(hz) && !missed.includes(hz));
  Store.set('writeMiss', [...keep, ...list.filter(([hz]) => missed.includes(hz)).map(([hz, p, m]) => [hz, p, m])]);
  return {
    name: st.title || '✏️ Write from memory', score: [got.length, list.length],
    lines: ['(score = he says he wrote it right from memory — check his paper)', 'Got: ' + (got.join(' ') || '-'),
      'Missed: ' + (missed.join(' ') || '-'), ...(again.length ? ['From last time: ' + again.join(' ')] : [])],
  };
};

// ---------- meet the characters: how each character is built, before he practices or writes it ----------
// spotOnly: true skips the cards (Saturday test / review).
// cards: {hz, py, en, kind, parts:[{c, role: meaning|sound|part, en, py, strokes:[i]}], story, looks:[3], words:[[hz,py,en]]}
// Each card: the character with its parts in color (表意 meaning part green, 表音 sound part blue), stroke order,
// a memory story, and words that use it. Then a "spot it" round: find each character among look-alikes.
const KIND_INFO = {
  picture: ['象形', 'A picture', 'This character started as a drawing of the thing.'],
  idea: ['会意', 'Ideas put together', 'Parts with meanings combine to make a new meaning.'],
  sound: ['形声', 'Meaning part + sound part', 'One part tells you the meaning (表意), the other gives a hint for the sound (表音).'],
  sign: ['指事', 'A sign', 'A picture plus a mark that points at the idea.'],
};
const ROLE_INFO = { meaning: ['表意', 'meaning'], sound: ['表音', 'sound'], part: ['', 'part'] };

function colorChar(card, data) {
  const role = {};
  for (const p of card.parts || []) for (const i of p.strokes || []) role[i] = p.role;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 1024 1024');
  svg.setAttribute('class', 'colorchar');
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('transform', 'translate(0, 900) scale(1, -1)');
  data.strokes.forEach((d, i) => {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'stroke ' + (role[i] || 'plain'));
    g.append(path);
  });
  svg.append(g);
  return svg;
}

STEPS['char-study'] = async (st) => {
  const ok = await loadHanziWriter();
  const cards = st.cards;
  for (let i = 0; i < (st.spotOnly ? 0 : cards.length); i++) {   // spotOnly: just the look-alike check (tests, review)
    const cd = cards[i];
    const c = card(st.title, st.intro || 'Before you practice and write, learn how each character is <b>built</b>. Look at the colored parts, read the story, and watch the strokes.');
    c.classList.add('charcard');
    const pic = h('div', { class: 'charpic' }, h('span', { class: 'bigchar' }, cd.hz));
    const kind = KIND_INFO[cd.kind];
    c.append(counter(i, cards.length),
      h('div', { class: 'charhead' }, pic,
        h('div', { class: 'charinfo' },
          h('div', { class: 'py big' }, cd.py, ' ', speakBtns(cd.hz, { slow: false })),
          h('div', { class: 'en big' }, cd.en),
          h('div', { class: 'kind' }, h('b', null, `${kind[0]} · ${kind[1]}`), h('div', { class: 'muted' }, kind[2])))));
    if (ok) HanziWriter.loadCharacterData(cd.hz).then(data => { pic.innerHTML = ''; pic.append(colorChar(cd, data)); }).catch(() => {});
    if (cd.parts && cd.parts.length) {
      c.append(h('div', { class: 'parts' }, cd.parts.flatMap((p, k) => [
        k ? h('span', { class: 'plus' }, '+') : null,
        h('div', { class: 'ptile ' + p.role },
          h('div', { class: 'pc' }, p.c),
          h('div', { class: 'prole' }, ROLE_INFO[p.role][0] ? `${ROLE_INFO[p.role][0]} ${ROLE_INFO[p.role][1]}` : ROLE_INFO[p.role][1]),
          h('div', { class: 'pmean' }, p.role === 'sound' ? p.py : p.en)),
      ])));
    }
    c.append(h('div', { class: 'story' }, '💡 ', cd.story));
    if (cd.words && cd.words.length) {
      c.append(h('div', { class: 'cwords' }, h('div', { class: 'muted' }, 'Words with ' + cd.hz + ':'),
        cd.words.map(([w, p, m]) => h('div', { class: 'cword' }, speakBtns(w, { slow: false }), h('span', { class: 'bigish' }, w), ` ${p} · ${m}`))));
    }
    // Stroke order (Hanzi Writer): animates once; he can replay or try writing it with the mouse / finger.
    const next = h('button', { class: 'btn primary big', disabled: ok }, 'Next ▶');
    if (ok) {
      const box = h('div', { class: 'tianzige' });
      const fb = h('div', { class: 'muted' });
      c.append(h('div', { class: 'strokerow' }, box, h('div', null,
        h('div', { class: 'muted' }, 'Stroke order'),
        h('button', { class: 'btn small', onclick: () => { fb.textContent = ''; w.animateCharacter(); } }, '▶ Watch again'),
        h('button', { class: 'btn small', onclick: () => { fb.textContent = 'Write it in the box, stroke by stroke.'; w.quiz({ onComplete: () => { fb.textContent = '✅ Nice writing!'; } }); } }, '✍️ Try writing it here'),
        fb)));
      const w = HanziWriter.create(box, cd.hz, { width: 150, height: 150, padding: 8, strokeAnimationSpeed: 0.9, delayBetweenStrokes: 200, showOutline: true,
        onLoadCharDataError: () => { box.textContent = cd.hz; box.classList.add('static'); next.disabled = false; } });
      Voice.speak(cd.hz);
      w.animateCharacter({ onComplete: () => { next.disabled = false; } });
      setTimeout(() => { next.disabled = false; }, 8000);
    }
    c.append(h('div', { class: 'actions' }, next));
    await new Promise(res => next.onclick = res);
  }
  // Spot it: sound + meaning given; pick the character from look-alikes (no pinyin on the choices).
  // Missed characters come back once more at the end of the round.
  let right = 0, k = 0; const missed = [], seen = new Map();
  const queue = shuffle(cards);
  while (queue.length) {
    const cd = queue.shift();
    const n = (seen.get(cd) || 0) + 1; seen.set(cd, n);
    const c = card(st.spotOnly ? st.title : '🔍 Spot it', n > 1 ? '🔁 This one came back — look at the parts!' : 'Look closely — the other choices look similar! Which character is it?');
    c.append(h('div', { class: 'counter' }, n > 1 ? 'again' : `${++k} / ${cards.length}`), h('div', { class: 'prompt' }, h('div', { class: 'py big' }, cd.py, ' ', speakBtns(cd.hz, { slow: false })), h('div', { class: 'en big' }, cd.en)));
    Voice.speak(cd.hz);
    const opts = shuffle([cd.hz, ...cd.looks]);
    const r = await askChoice(c, opts.map(o => h('span', { class: 'zhchoice' }, o)), opts.indexOf(cd.hz), {
      grid: true,
      onReveal: () => h('div', { class: 'reveal' }, h('span', { class: 'bigish' }, cd.hz), ' ', cd.story),
    });
    if (n === 1) {
      if (r.correct) right++;
      else missed.push(r.idk ? `${cd.hz}(?)` : `${cd.hz}(picked ${opts[r.chosen]})`);
    }
    if (!r.correct && n < 2) queue.push(cd);
  }
  return {
    name: st.title, score: [right, cards.length],
    lines: [st.spotOnly ? '(score = found the character among look-alikes, first try; misses came back once)' : '(score = found the character among look-alikes right after studying it)', `Studied: ${cards.map(x => x.hz).join(' ')}`, 'Missed: ' + (missed.join(' ') || '-')],
  };
};

// ---------- finish: report + reward ----------
function buildReport(L, sections, t0) {
  const mins = Math.round((Date.now() - t0) / 60000);
  const ua = navigator.userAgent;
  const dev = /CrOS/.test(ua) ? 'Chromebook' : /Android/.test(ua) ? 'Android' : /iPad|iPhone/.test(ua) ? 'iPad/iPhone' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'other';
  const out = [`🐴 ${APP.name} · ${L.id} · ${L.title}`, `${new Date().toLocaleString()} · ${mins} min · ${dev}${sections.resumed ? ' · (page was reloaded; continued where he left off)' : ''}`];
  const scored = sections.filter(s => s.score);
  if (scored.length) out.push('SCORES: ' + scored.map(s => `${s.name} ${s.score[0]}/${s.score[1]}`).join(' · '));
  for (const s of sections) {
    out.push('', `--- ${s.name}${s.score ? ` ${s.score[0]}/${s.score[1]}` : ''}${s.min != null ? ` [${s.min.toFixed(1)} min]` : ''}`);
    out.push(...(s.lines || []));
  }
  return out.join('\n');
}

async function finish(L, sections, t0) {
  const report = buildReport(L, sections, t0);
  const results = Store.get('results', {});
  const scored = sections.filter(s => s.score);
  const r = scored.reduce((a, s) => a + s.score[0], 0), n = scored.reduce((a, s) => a + s.score[1], 0);
  const first = !results[L.id];
  results[L.id] = { day: todayStr(), score: n ? Math.round(100 * r / n) : null, report };
  Store.set('results', results);
  if (first && L.reward) Farm.add(L.reward);
  const sent = await Outbox.add(report);

  const c = card('🎉 Lesson complete!', L.finishText || 'Great work today.');
  if (first && L.reward) c.append(h('div', { class: 'reward' }, h('div', null, 'New on your farm:'), h('div', { class: 'art' }, L.reward.map(x => x.e).join(' ')), h('div', { class: 'muted' }, L.reward.map(x => x.label).join(' · '))));
  c.append(h('table', { class: 'scores' }, scored.map(s => h('tr', null, h('td', null, s.name), h('td', null, `${s.score[0]} / ${s.score[1]}`)))));
  c.append(h('div', { class: sent ? 'good' : 'oops' }, sent ? '📨 Your report was sent to Mom.' : '⚠️ Report could not be sent (no internet?). It will send next time — or use Email Mom below.'));
  c.append(h('div', { class: 'actions' },
    h('button', { class: 'btn', onclick: () => emailMom(`Chinese lesson report: ${L.id} ${L.title}`, report) }, '📧 Email Mom'),
    h('a', { class: 'btn primary big', href: 'index.html' }, '🏠 Back to my farm')));
  c.append(h('details', null, h('summary', null, 'See full report'), h('pre', { class: 'report' }, report)));
}

// ---------- boot ----------
async function runLesson() {
  const L = window.LESSON;
  document.title = `${L.title} · ${APP.name}`;
  document.getElementById('ltitle').textContent = L.title;
  setPinyin(pinyinOn);
  document.getElementById('pyToggle').onclick = () => setPinyin(!pinyinOn);
  const bar = document.getElementById('bar');
  let sections = [], t0 = Date.now(), from = 0;
  // Preview (for Mom / testing): lesson.html?id=w1d3&step=4 starts at step 4 and sends no report.
  const startAt = parseInt(new URLSearchParams(location.search).get('step'), 10);
  const preview = startAt >= 0;
  // If the page closed or broke mid-lesson, offer to continue from the step he was on (saved after every step).
  const saved = !preview && (Store.get('progress', {})[L.id]);
  const keep = p => { const all = Store.get('progress', {}); if (p) all[L.id] = p; else delete all[L.id]; Store.set('progress', all); };
  if (saved && saved.i > 0 && saved.i < L.steps.length && saved.n === L.steps.length) {
    const c = card('👋 Welcome back!', `You stopped at part <b>${saved.i + 1} of ${L.steps.length}</b>. Your work so far is saved.`);
    const again = await new Promise(res => c.append(h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', onclick: () => res(true) }, '↺ Start over'),
      h('button', { class: 'btn primary big', onclick: () => res(false) }, 'Continue ▶'))));
    if (!again) { sections = saved.sections; from = saved.i; t0 = Date.now() - saved.ms; sections.resumed = true; }
    else keep(null);
  }
  for (let i = preview ? startAt : from; i < L.steps.length; i++) {
    bar.style.width = (100 * i / L.steps.length) + '%';
    const st = L.steps[i], ts = Date.now();
    const sec = await STEPS[st.type](st);
    if (sec) { sec.min = (Date.now() - ts) / 60000; sections.push(sec); }
    if (!preview) keep({ i: i + 1, n: L.steps.length, sections, ms: Date.now() - t0 });
    window.scrollTo(0, 0);
  }
  bar.style.width = '100%';
  if (preview) { card('Preview finished', 'Preview mode: no report was sent and nothing was saved.').append(h('pre', { class: 'report' }, buildReport(L, sections, t0))); return; }
  await finish(L, sections, t0);
  keep(null);
}

(function boot() {
  const id = new URLSearchParams(location.search).get('id');
  if (!id || !/^[a-z0-9-]+$/.test(id)) { location.href = 'index.html'; return; }
  const s = document.createElement('script');
  s.src = `lessons/${id}.js`;
  s.onload = runLesson;
  s.onerror = () => { stage.innerHTML = '<section class="card"><h2>Lesson not found</h2><p><a href="index.html">Back to the farm</a></p></section>'; };
  document.body.append(s);
})();
