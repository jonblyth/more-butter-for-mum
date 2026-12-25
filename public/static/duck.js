'use strict';
/* The duck in the corner of Mum's app: speech bubbles, quacks and idle antics. */

const Duck = (() => {
  const SVG = `
  <svg viewBox="0 0 150 120" aria-hidden="true">
    <!-- loaf (only shown while eating) -->
    <g class="d-bread">
      <path d="M4 111 L4 99 Q4 88 20 88 Q36 88 36 99 L36 111 Z" fill="#e3a557"/>
      <path d="M4 99 Q4 88 20 88 Q36 88 36 99 Q20 94 4 99 Z" fill="#c98a3e"/>
      <path d="M12 93 l4 -3 M20 92 l4 -3 M28 93 l3 -2" stroke="#a8692a" stroke-width="2.4" stroke-linecap="round"/>
    </g>
    <g class="d-crumbs" fill="#d59a4f">
      <circle cx="30" cy="104" r="2"/><circle cx="40" cy="108" r="1.6"/><circle cx="36" cy="100" r="1.4"/>
    </g>
    <g class="d-body">
      <!-- feet -->
      <ellipse cx="82" cy="111" rx="9" ry="4" fill="#ff8c1a"/>
      <ellipse cx="100" cy="112" rx="9" ry="4" fill="#ff8c1a"/>
      <!-- body -->
      <path d="M52 86 C50 68 70 62 92 66 C108 68 122 60 134 50 C136 72 130 94 112 104 C94 114 60 112 52 86 Z" fill="#ffd23f"/>
      <path d="M60 92 C66 104 92 108 108 100" stroke="#ffe680" stroke-width="5" fill="none" stroke-linecap="round" opacity=".8"/>
      <!-- head -->
      <g class="d-head">
        <circle cx="66" cy="50" r="22" fill="#ffd23f"/>
        <path d="M64 29 q2 -9 10 -6 q-6 1 -5 7" fill="#ffd23f" stroke="#f2b705" stroke-width="1.5"/>
        <circle cx="66" cy="58" r="4.5" fill="#ff8fab" opacity=".55"/>
        <g class="d-eye-open">
          <circle cx="58" cy="46" r="4" fill="#2b2118"/>
          <circle cx="59.4" cy="44.6" r="1.4" fill="#fff"/>
        </g>
        <path class="d-eye-shut" d="M53.5 47 Q58 51 62.5 47" stroke="#2b2118" stroke-width="2.4" fill="none" stroke-linecap="round"/>
        <path class="d-beak-low" d="M46 55 Q38 56 31 56 Q35 62 46 60 Z" fill="#e8700c"/>
        <path class="d-beak-up" d="M47 49 Q34 48 30 54.5 Q38 57 47 55.5 Z" fill="#ff8c1a"/>
      </g>
      <!-- wing (drawn over the head so she can tuck her beak under it) -->
      <path class="d-wing" d="M80 80 C88 67 114 67 122 80 C116 95 94 99 82 92 Z" fill="#f2b705"/>
    </g>
    <g class="d-zzz" fill="#6d5d4b" font-family="ui-rounded, system-ui, sans-serif" font-weight="800">
      <text class="z1" x="86" y="34" font-size="12">z</text>
      <text class="z2" x="96" y="24" font-size="15">z</text>
      <text class="z3" x="108" y="12" font-size="19">Z</text>
    </g>
  </svg>`;

  const wrap = document.createElement('div');
  wrap.className = 'duck-wrap';
  wrap.innerHTML = `
    <div class="bubble" role="status" aria-live="polite" hidden>
      <span class="b-text"></span>
      <button type="button" class="b-undo" hidden>Undo</button>
    </div>
    <button type="button" class="duck" aria-label="The duck — tap me!">${SVG}</button>`;
  document.body.appendChild(wrap);

  const duck = wrap.querySelector('.duck');
  const bubble = wrap.querySelector('.bubble');
  const bText = wrap.querySelector('.b-text');
  const bUndo = wrap.querySelector('.b-undo');

  let mode = 'awake';          // awake | wing | eat | sleep
  let bubbleTimer, talkTimer, idleTimer, actTimer;
  let added = 0;
  let nextQuack = 4 + Math.floor(Math.random() * 3);
  let lastActivity = Date.now();
  let holdUntil = 0;           // after a fright, other messages wait until the duck has had its say

  /* ---------- sound ---------- */
  let audio;
  function quackSound({ startled = false } = {}) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      const t0 = audio.currentTime + 0.01;
      const quacks = startled ? [0, 0.16] : [0];
      for (const d of quacks) {
        const base = startled ? 640 : 520;
        const o = audio.createOscillator();
        const o2 = audio.createOscillator();
        const f = audio.createBiquadFilter();
        const g = audio.createGain();
        o.type = 'sawtooth'; o2.type = 'square';
        o.frequency.setValueAtTime(base, t0 + d);
        o.frequency.exponentialRampToValueAtTime(base * 0.58, t0 + d + 0.17);
        o2.frequency.setValueAtTime(base * 1.5, t0 + d);
        o2.frequency.exponentialRampToValueAtTime(base * 0.9, t0 + d + 0.17);
        f.type = 'bandpass'; f.Q.value = 3.5;
        f.frequency.setValueAtTime(1500, t0 + d);
        f.frequency.exponentialRampToValueAtTime(850, t0 + d + 0.17);
        g.gain.setValueAtTime(0.0001, t0 + d);
        g.gain.exponentialRampToValueAtTime(0.32, t0 + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.2);
        o.connect(f); o2.connect(f); f.connect(g); g.connect(audio.destination);
        o.start(t0 + d); o2.start(t0 + d);
        o.stop(t0 + d + 0.22); o2.stop(t0 + d + 0.22);
      }
    } catch { /* no sound available — the animation still plays */ }
  }

  /* ---------- poses ---------- */
  function flash(cls, ms) {
    duck.classList.remove(cls);
    void duck.offsetWidth;
    duck.classList.add(cls);
    setTimeout(() => duck.classList.remove(cls), ms);
  }

  function talk(ms) {
    clearTimeout(talkTimer);
    duck.classList.add('talk');
    talkTimer = setTimeout(() => duck.classList.remove('talk'), ms);
  }

  function quack({ startled = false } = {}) {
    quackSound({ startled });
    flash(startled ? 'startle' : 'quack', startled ? 900 : 600);
  }

  function setMode(m) {
    duck.classList.remove('wing', 'eat', 'sleep');
    mode = m;
    if (m !== 'awake') duck.classList.add(m);
  }

  /* ---------- speech bubble ---------- */
  function say(text, opts = {}) {
    const wait = holdUntil - Date.now();
    if (wait > 0 && !opts.force) { setTimeout(() => say(text, opts), wait); return; }
    const { undo, kind = '', quack: doQuack = false, ms } = opts;
    wake(false);
    clearTimeout(bubbleTimer);
    bubble.className = `bubble ${kind}`;
    bText.innerHTML = (doQuack ? '<strong class="b-quack">Quack! 🦆</strong>' : '') + esc(text);
    bUndo.hidden = !undo;
    bUndo.onclick = undo ? () => { hideBubble(); undo(); } : null;
    bubble.hidden = false;
    bubble.classList.remove('pop');
    void bubble.offsetWidth;
    bubble.classList.add('pop');
    if (doQuack) quack();
    talk(Math.min(2200, 500 + text.length * 45));
    bubbleTimer = setTimeout(hideBubble, ms || (kind === 'error' ? 6000 : undo ? 5000 : 3200));
  }

  function hideBubble() {
    clearTimeout(bubbleTimer);
    bubble.hidden = true;
  }

  /* ---------- counting additions: a quack every five or so ---------- */
  function countAdd() {
    added++;
    if (added >= nextQuack) {
      added = 0;
      nextQuack = 4 + Math.floor(Math.random() * 3);
      return true;
    }
    return false;
  }

  /* ---------- idle antics ---------- */
  function scheduleIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(doIdle, 9000 + Math.random() * 9000);
  }

  function doIdle() {
    if (mode !== 'awake' || !bubble.hidden || document.visibilityState !== 'visible') return scheduleIdle();
    const quietFor = Date.now() - lastActivity;
    const r = Math.random();
    if (quietFor > 40000 && r < 0.5) return setMode('sleep'); // stays asleep until she taps
    act(r < 0.5 ? 'wing' : 'eat');
  }

  function act(name) {
    clearTimeout(idleTimer);
    if (name === 'sleep') return setMode('sleep');
    setMode(name);
    clearTimeout(actTimer);
    actTimer = setTimeout(() => { setMode('awake'); scheduleIdle(); }, name === 'wing' ? 3200 : 4200);
  }

  function wake(startled) {
    clearTimeout(actTimer);
    if (mode === 'sleep' && startled) {
      setMode('awake');
      quack({ startled: true });
      say('QUACK! Oh! I was having a little nap 😳', { ms: 1600, force: true });
      holdUntil = Date.now() + 1500;
    } else if (mode !== 'awake') {
      setMode('awake');
    }
    scheduleIdle();
  }

  // Any tap counts as activity; a tap while asleep gives the duck a fright.
  let wokeOnThisTap = false;
  document.addEventListener('pointerdown', () => {
    lastActivity = Date.now();
    wokeOnThisTap = mode === 'sleep';
    wake(true);
  }, true);
  document.addEventListener('keydown', () => { lastActivity = Date.now(); wake(true); }, true);

  // Tapping the duck itself
  const CHAT = [
    'Hello Mum! 💛', 'Quack quack! 🦆', "You're doing brilliantly!", 'Fancy a cup of tea? ☕',
    "Don't forget something nice for yourself 🍫", 'I love bread. Just saying. 🍞', 'Have a lovely day! 🌷',
  ];
  duck.addEventListener('click', () => {
    if (wokeOnThisTap) { wokeOnThisTap = false; return; }
    quack();
    say(CHAT[Math.floor(Math.random() * CHAT.length)]);
  });

  // Blink now and then
  (function blink() {
    if (mode === 'awake' || mode === 'eat') flash('blink', 160);
    setTimeout(blink, 2500 + Math.random() * 4000);
  })();

  scheduleIdle();

  return { say, hideBubble, countAdd, quack, act };
})();
