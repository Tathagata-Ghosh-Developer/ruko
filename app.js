// Ruko demo: scripted phone scenarios + a live, explainable risk score.
// Motion uses closed-form damped springs evaluated at time t (no CSS easing).

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------------ */
/* Springs                                                             */
/* ------------------------------------------------------------------ */
// x(t) = g + e^(-ζωt) (A cos ω_d t + B sin ω_d t),  A = x0 - g,  B = (v0 + ζωA) / ω_d
function springAt(t, x0, g, v0, zeta, omega) {
  const A = x0 - g;
  if (zeta >= 1) {
    const B = v0 + omega * A;
    return { x: g + Math.exp(-omega * t) * (A + B * t), env: Math.exp(-omega * t) * (Math.abs(A) + Math.abs(B) * t) };
  }
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  const B = (v0 + zeta * omega * A) / wd;
  const e = Math.exp(-zeta * omega * t);
  return { x: g + e * (A * Math.cos(wd * t) + B * Math.sin(wd * t)), env: e * (Math.abs(A) + Math.abs(B)) };
}

const SPRINGS = {
  snappy: { zeta: 0.86, omega: 24 },
  bouncy: { zeta: 0.74, omega: 18 },
  soft: { zeta: 1, omega: 11 },
};

let runId = 0; // bumps on every scenario switch; stale animations stop themselves

function spring(from, to, preset, onUpdate, { delay = 0, v0 = 0 } = {}) {
  const id = runId;
  return new Promise((resolve) => {
    if (reduceMotion) { onUpdate(to); resolve(); return; }
    const { zeta, omega } = SPRINGS[preset];
    const range = Math.max(Math.abs(to - from), 1e-6);
    let t0 = null;
    const tick = (now) => {
      if (id !== runId) { resolve(); return; }
      if (t0 === null) t0 = now + delay;
      const t = Math.max(0, (now - t0) / 1000);
      const { x, env } = springAt(t, from, to, v0, zeta, omega);
      onUpdate(x);
      if (t > 0 && env / range < 0.002) { onUpdate(to); resolve(); }
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function sleep(ms) {
  const id = runId;
  return new Promise((resolve, reject) => setTimeout(() => (id === runId ? resolve() : reject(new Error('cancelled'))), reduceMotion ? Math.min(ms, 250) : ms));
}

/* ------------------------------------------------------------------ */
/* Risk model (illustrative logistic scorer, explainable by design)    */
/* ------------------------------------------------------------------ */
const FEATURES = [
  { key: 'onCall', label: 'On a call with an unknown number', w: 2.2, fmt: (v) => (v ? 'yes' : 'no') },
  { key: 'screenShare', label: 'Screen-share or remote-access app active', w: 2.6, fmt: (v) => (v ? 'yes' : 'no') },
  { key: 'lureSms', label: 'Scam-pattern SMS in last 30 min', w: 1.6, fmt: (v) => (v ? 'yes' : 'no') },
  { key: 'nameMismatch', label: 'QR payee name ≠ shop sign', w: 3.4, fmt: (v) => (v ? 'mismatch' : '—') },
  { key: 'pinToReceive', label: '"Enter PIN to receive" request', w: 3.2, fmt: (v) => (v ? 'yes' : 'no') },
  { key: 'newPayee', label: 'First payment to this payee', w: 1.1, fmt: (v) => (v ? 'yes' : 'no') },
  { key: 'amountRatio', label: 'Amount vs your usual', w: 0.6, transform: (r) => Math.min(4, Math.max(0, Math.log2(r))), fmt: (r) => `${r < 1 ? r.toFixed(2) : r.toFixed(1)}×` },
];
const BIAS = -4.2;

function score(ctx) {
  let z = BIAS;
  const parts = FEATURES.map((f) => {
    const raw = ctx[f.key] ?? 0;
    const x = f.transform ? f.transform(raw) : raw ? 1 : 0;
    const c = f.w * x;
    z += c;
    return { ...f, raw, contrib: c };
  });
  const p = 1 / (1 + Math.exp(-z));
  return { score: Math.round(p * 100), parts };
}

function band(s) {
  if (s >= 75) return 'hold';
  if (s >= 40) return 'warn';
  return 'pass';
}

/* ------------------------------------------------------------------ */
/* DOM                                                                 */
/* ------------------------------------------------------------------ */
const $ = (s) => document.querySelector(s);
const app = $('#app');
const notif = $('#notif');
const sheet = $('#sheet');
const toast = $('#toast');
const callPill = $('#callPill');
const callText = $('#callText');
const guardian = $('#guardian');
const gBody = $('#gBody');
const signalsEl = $('#signals');
const scoreNum = $('#scoreNum');
const scoreBar = $('#scoreBar');
const verdict = $('#verdict');

const ICON_BACK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
const LOGO = '<span class="s-logo" aria-hidden="true"><i></i><i></i></span>';

let callTimer = null;
let currentScore = 0;

function renderSignals(result, active) {
  signalsEl.innerHTML = result.parts
    .map((p) => {
      const on = p.contrib > 0.01;
      return `<li class="${on ? 'on' : ''}"><span class="lbl">${p.label}</span><span class="val">${active ? p.fmt(p.raw) : '—'}</span><span class="contrib"><i data-w="${on && active ? Math.min(100, (p.contrib / 3.4) * 100) : 0}"></i></span></li>`;
    })
    .join('');
  signalsEl.querySelectorAll('.contrib i').forEach((el, i) => {
    const w = +el.dataset.w;
    spring(0, w, 'soft', (x) => (el.style.width = `${Math.max(0, x)}%`), { delay: 60 * i });
  });
}

function setGauge(target) {
  const from = currentScore;
  currentScore = target;
  const b = band(target);
  scoreBar.style.background = b === 'hold' ? 'var(--danger)' : b === 'warn' ? 'var(--saffron)' : 'var(--safe)';
  return spring(from, target, 'snappy', (x) => {
    const v = Math.max(0, Math.min(100, x));
    scoreNum.textContent = Math.round(v);
    scoreBar.style.width = `${v}%`;
  });
}

function setVerdict(text, cls) {
  verdict.textContent = text;
  verdict.className = `verdict ${cls || ''}`;
}

function resetPhone() {
  clearInterval(callTimer);
  callPill.hidden = true;
  document.getElementById('sbTime').hidden = false;
  notif.style.transform = 'translateY(-180px)';
  notif.innerHTML = '';
  sheet.hidden = true;
  sheet.style.transform = 'translateY(105%)';
  sheet.innerHTML = '';
  toast.style.transform = 'translateY(220px)';
  toast.innerHTML = '';
  guardian.hidden = true;
  guardian.style.transform = '';
  app.innerHTML = '';
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

function startCall(label) {
  let s = 4 * 60 + 12;
  const draw = () => {
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    callText.textContent = `${label} ${m}:${ss}`;
  };
  draw();
  callPill.hidden = false;
  document.getElementById('sbTime').hidden = true;
  clearInterval(callTimer);
  callTimer = setInterval(() => { s += 1; draw(); }, 1000);
}

async function showNotif(html, hold = 2600) {
  notif.innerHTML = html;
  await spring(-180, 0, 'bouncy', (y) => (notif.style.transform = `translateY(${y}px)`));
  await sleep(hold);
  await spring(0, -180, 'snappy', (y) => (notif.style.transform = `translateY(${y}px)`));
}

async function countAmount(el, to) {
  const fmt = new Intl.NumberFormat('en-IN');
  await spring(0, to, 'soft', (x) => (el.textContent = `₹${fmt.format(Math.max(0, Math.round(x)))}`));
}

function payScreen({ title, sub, name, vpa, initials, color, badge, amountNote, btn = 'Pay' }) {
  app.innerHTML = `
    <div class="u-head"><span class="back">${ICON_BACK}</span><div><b>${title}</b><small>${sub}</small></div></div>
    <div class="u-body">
      <div class="payee">
        <span class="avatar" style="background:${color}">${initials}</span>
        <div><b>${name}</b><small>${vpa}</small><br>${badge}</div>
      </div>
      <p class="amount" id="amt">₹0</p>
      <p class="amount-note">${amountNote}</p>
    </div>
    <div class="u-foot"><button class="paybtn" id="payBtn" tabindex="-1">${btn}</button></div>`;
}

async function pressPay() {
  const b = $('#payBtn');
  if (!b) return;
  b.classList.add('pressed');
  await spring(1, 0.96, 'snappy', (s) => (b.style.transform = `scale(${s})`));
  await spring(0.96, 1, 'bouncy', (s) => (b.style.transform = `scale(${s})`));
  b.classList.remove('pressed');
}

/* ------------------------------------------------------------------ */
/* Voice (Web Speech API; falls back to on-screen text)                */
/* ------------------------------------------------------------------ */
function speak(text, lang) {
  if (!('speechSynthesis' in window)) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const v = speechSynthesis.getVoices().find((x) => x.lang && x.lang.toLowerCase().startsWith(lang.slice(0, 2)));
  if (v) u.voice = v;
  u.rate = 0.95;
  speechSynthesis.speak(u);
  return !!v || lang.startsWith('en');
}

/* ------------------------------------------------------------------ */
/* Ruko sheet                                                          */
/* ------------------------------------------------------------------ */
async function showSheet({ result, title, msg, reasons, voice, actions }) {
  const b = band(result.score);
  sheet.innerHTML = `
    <div class="s-top">${LOGO}<div class="s-title" id="sheetTitle">${title}</div><span class="s-score ${b}">${result.score}/100</span></div>
    <p class="s-msg">${msg}</p>
    <ul class="s-why">${reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
    <div class="s-lang" role="group" aria-label="Hear this warning">
      ${voice.map((v, i) => `<button type="button" data-i="${i}" aria-pressed="false">▶ ${v.label}</button>`).join('')}
    </div>
    <p class="s-said" id="said" hidden></p>
    <div class="s-actions">${actions.map((a, i) => `<button type="button" class="s-btn ${a.primary ? 'primary' : ''}" data-a="${i}">${a.label}</button>`).join('')}</div>`;
  sheet.hidden = false;

  sheet.querySelectorAll('.s-lang button').forEach((btn) => {
    btn.addEventListener('click', () => {
      sheet.querySelectorAll('.s-lang button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      const v = voice[+btn.dataset.i];
      const said = $('#said');
      said.hidden = false;
      said.textContent = v.text;
      const ok = speak(v.text, v.lang);
      if (!ok) said.textContent = `${v.text}  (no ${v.label} voice installed in this browser; the app uses Android text-to-speech)`;
    });
  });
  sheet.querySelectorAll('.s-actions button').forEach((btn) => {
    btn.addEventListener('click', () => actions[+btn.dataset.a].run(btn));
  });

  await spring(105, 0, 'bouncy', (y) => (sheet.style.transform = `translateY(${y}%)`));
  const items = sheet.querySelectorAll('.s-why li');
  items.forEach((li, i) =>
    spring(0, 1, 'snappy', (o) => {
      li.style.opacity = Math.min(1, Math.max(0, o));
      li.style.transform = `translateX(${(1 - o) * 10}px)`;
    }, { delay: 90 * i })
  );
}

async function hideSheet() {
  await spring(0, 105, 'snappy', (y) => (sheet.style.transform = `translateY(${y}%)`));
  sheet.hidden = true;
}

async function showToast(html) {
  toast.innerHTML = html;
  await spring(220, 0, 'bouncy', (y) => (toast.style.transform = `translateY(${y}px)`));
}

function doneScreen({ ok, title, text }) {
  const col = ok ? 'var(--safe)' : 'var(--danger)';
  const bg = ok ? 'var(--safe-soft)' : 'var(--danger-soft)';
  const path = ok ? '<path d="M6 12.5l4 4 8-9" />' : '<path d="M7 7l10 10M17 7L7 17" />';
  app.innerHTML = `<div class="done"><span class="tick" id="tick" style="background:${bg}"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${col}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg></span><h3>${title}</h3><p>${text}</p></div>`;
  const t = $('#tick');
  spring(0.4, 1, 'bouncy', (s) => (t.style.transform = `scale(${s})`));
}

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */
const SCENARIOS = {
  async arrest() {
    const ctx = { onCall: 1, screenShare: 0, lureSms: 1, nameMismatch: 0, pinToReceive: 0, newPayee: 1, amountRatio: 9.6 };
    const result = score(ctx);
    setVerdict('Ma opens a UPI app during a call…', '');
    startCall('Call');
    await sleep(700);
    await showNotif(`<div class="n-app"><span>Messages · VM-CBIGOV</span><span>2m</span></div><b>Case registered against your Aadhaar</b>Your Aadhaar is linked to a money-laundering case. Pay the verification deposit today to avoid arrest.`, 2400);
    payScreen({ title: 'Send money', sub: 'UPI · any app', name: 'RBI Safe Verification A/c', vpa: 'safe.verify2291@upi', initials: 'RS', color: '#6a5d4d', badge: '<span class="badge new">New payee</span>', amountNote: 'Usually you send about ₹5,000' });
    await countAmount($('#amt'), 48000);
    await sleep(500);
    await pressPay();
    renderSignals(result, true);
    setGauge(result.score);
    setVerdict('Pause and ask a guardian', 'hold');
    await showSheet({
      result,
      title: 'Ruko paused this payment',
      msg: 'Real police and RBI never ask you to pay on a call. You are on a call with an unknown number and sending ₹48,000 to someone new.',
      reasons: ['Live call with a number not in your contacts', 'SMS 2 minutes ago matches the "digital arrest" script', 'First payment to this payee', 'About 10× what you usually send'],
      voice: [
        { label: 'বাংলা', lang: 'bn-IN', text: 'থামুন। আসল পুলিশ বা আরবিআই কখনও ফোনে টাকা চায় না। আপনি একটি অচেনা নম্বরের সঙ্গে কলে আছেন, আর নতুন একজনকে আটচল্লিশ হাজার টাকা পাঠাচ্ছেন।' },
        { label: 'हिन्दी', lang: 'hi-IN', text: 'रुकिए। असली पुलिस या आरबीआई कभी फ़ोन पर पैसे नहीं माँगती। आप एक अनजान नंबर से कॉल पर हैं और किसी नए व्यक्ति को अड़तालीस हज़ार रुपये भेज रहे हैं।' },
        { label: 'English', lang: 'en-IN', text: 'Wait. Real police and RBI never ask for money on a call. You are on a call with an unknown number, and sending forty-eight thousand rupees to someone new.' },
      ],
      actions: [
        { label: 'Ask Arjun to check', primary: true, run: (btn) => askGuardian(btn, result) },
        { label: 'Hang up and cancel', run: () => cancelled('You hung up. Nothing was sent.') },
        { label: 'Pay anyway (wait 60 s)', run: (btn) => coolOff(btn) },
      ],
    });
  },

  async qr() {
    const ctx = { onCall: 0, screenShare: 0, lureSms: 0, nameMismatch: 1, pinToReceive: 0, newPayee: 1, amountRatio: 1.3 };
    const result = score(ctx);
    setVerdict('Scanning a QR at a shop…', '');
    app.innerHTML = `<div class="cam" aria-label="Camera view of a shop counter">
      <svg viewBox="0 0 318 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect width="318" height="640" fill="#3a332a"/>
        <rect x="18" y="58" width="282" height="96" rx="6" fill="#f1e6cf"/>
        <text x="159" y="98" text-anchor="middle" font-family="IBM Plex Sans" font-weight="700" font-size="22" fill="#7a2410">SHARMA GENERAL</text>
        <text x="159" y="126" text-anchor="middle" font-family="IBM Plex Sans" font-weight="700" font-size="22" fill="#7a2410">STORE</text>
        <text x="159" y="145" text-anchor="middle" font-family="IBM Plex Mono" font-size="10" fill="#7a2410">Kirana · Since 1998</text>
        <rect x="58" y="210" width="202" height="250" rx="10" fill="#fff"/>
        <g id="qr" transform="translate(84 236)"></g>
        <rect x="84" y="404" width="150" height="34" rx="4" fill="#fffbe9" stroke="#d6cfae"/>
        <text x="159" y="426" text-anchor="middle" font-family="IBM Plex Sans" font-size="11" fill="#333">Scan &amp; pay with any UPI app</text>
        <rect x="70" y="232" width="178" height="178" fill="none" stroke="#f2a93b" stroke-width="3" stroke-dasharray="26 126" stroke-dashoffset="13"/>
      </svg>
      <div class="scanline" id="scanline"></div>
      <div class="cam-label">Point at the QR. Ruko also reads the shop sign.</div>
    </div>`;
    drawQR($('#qr'));
    const line = $('#scanline');
    await spring(232, 404, 'soft', (y) => (line.style.top = `${y}px`));
    await spring(404, 300, 'soft', (y) => (line.style.top = `${y}px`));
    await sleep(250);
    payScreen({ title: 'Pay', sub: 'Scanned QR', name: 'RAHUL KUMAR', vpa: 'rk.8821@upi', initials: 'RK', color: '#5b6b7a', badge: '<span class="badge new">New payee</span>', amountNote: 'Groceries · about what you usually spend here' });
    await countAmount($('#amt'), 640);
    await sleep(400);
    await pressPay();
    renderSignals(result, true);
    setGauge(result.score);
    setVerdict('Warn before paying', 'warn');
    await showSheet({
      result,
      title: 'This QR pays a person, not the shop',
      msg: 'The sign says Sharma General Store. The QR pays "RAHUL KUMAR". Stickers like this are pasted over a shop\'s real QR.',
      reasons: ['Payee name does not match the shop sign the camera read', 'You have never paid this UPI ID'],
      voice: [
        { label: 'বাংলা', lang: 'bn-IN', text: 'এই কিউআর দোকানের নামে নয়। দোকানদারকে তাঁর ফোনে নাম দেখাতে বলুন।' },
        { label: 'हिन्दी', lang: 'hi-IN', text: 'यह क्यूआर दुकान के नाम पर नहीं है। दुकानदार से उनके फ़ोन पर नाम दिखाने को कहिए।' },
        { label: 'English', lang: 'en-IN', text: 'This QR is not in the shop\'s name. Ask the shopkeeper to show their name on their own phone.' },
      ],
      actions: [
        { label: 'Ask shopkeeper to confirm', primary: true, run: () => cancelled('Payment held. The shopkeeper\'s real QR is on their phone.') },
        { label: 'Pay anyway', run: () => paid('₹640 paid', 'Ruko noted this payee. It will ask again if the name still looks wrong.') },
      ],
    });
  },

  async refund() {
    const ctx = { onCall: 0, screenShare: 0, lureSms: 1, nameMismatch: 0, pinToReceive: 1, newPayee: 1, amountRatio: 6 };
    const result = score(ctx);
    setVerdict('A "refund" request arrives…', '');
    await showNotif(`<div class="n-app"><span>UPI · Payment request</span><span>now</span></div><b>Refund Desk requests ₹2,999</b>Approve to receive your refund for the cancelled order.`, 2200);
    app.innerHTML = `
      <div class="u-head"><span class="back">${ICON_BACK}</span><div><b>Payment request</b><small>From a merchant account</small></div></div>
      <div class="u-body">
        <div class="payee"><span class="avatar" style="background:#7a5a8a">RD</span><div><b>Refund Desk</b><small>refunddesk.help@upi</small><br><span class="badge new">New payee</span></div></div>
        <div class="req"><b>₹2,999</b><div class="note">Note from sender: "Approve and enter UPI PIN to RECEIVE refund"</div></div>
        <div class="pinpad" aria-hidden="true">${[1,2,3,4,5,6,7,8,9,'',0,'⌫'].map((k) => `<span>${k}</span>`).join('')}</div>
      </div>
      <div class="u-foot"><button class="paybtn" id="payBtn" tabindex="-1">Approve</button></div>`;
    await sleep(900);
    await pressPay();
    renderSignals(result, true);
    setGauge(result.score);
    setVerdict('Block: PIN never receives money', 'hold');
    await showSheet({
      result,
      title: 'Your PIN sends money. It never receives it.',
      msg: 'This request would take ₹2,999 out of your account. Real refunds arrive on their own, with no PIN.',
      reasons: ['Request note asks for a PIN to "receive" money', 'Sender is a new merchant account', 'Matches a known fake-refund pattern'],
      voice: [
        { label: 'বাংলা', lang: 'bn-IN', text: 'ইউপিআই পিন দিলে টাকা যায়, আসে না। এই অনুরোধ বাতিল করুন।' },
        { label: 'हिन्दी', lang: 'hi-IN', text: 'यूपीआई पिन डालने से पैसे जाते हैं, आते नहीं। यह अनुरोध रद्द कीजिए।' },
        { label: 'English', lang: 'en-IN', text: 'Entering your UPI PIN sends money. It never receives it. Decline this request.' },
      ],
      actions: [
        { label: 'Decline and report', primary: true, run: () => cancelled('Request declined and reported to your UPI app.') },
        { label: 'Approve anyway (wait 60 s)', run: (btn) => coolOff(btn) },
      ],
    });
  },

  async chai() {
    const ctx = { onCall: 0, screenShare: 0, lureSms: 0, nameMismatch: 0, pinToReceive: 0, newPayee: 0, amountRatio: 0.09 };
    const result = score(ctx);
    setVerdict('An everyday payment…', '');
    payScreen({ title: 'Pay', sub: 'Scanned QR', name: 'Raju Tea Stall', vpa: 'rajutea@upi', initials: 'RT', color: '#2f6b4f', badge: '<span class="badge known">Paid 43 times</span>', amountNote: 'Morning tea' });
    await countAmount($('#amt'), 40);
    await sleep(400);
    await pressPay();
    renderSignals(result, true);
    setGauge(result.score);
    setVerdict('Pass silently', 'pass');
    await showToast(`${LOGO}<span>Checked on this phone. Low risk, nothing to show.</span>`);
    await sleep(1300);
    await spring(0, 220, 'snappy', (y) => (toast.style.transform = `translateY(${y}px)`));
    paid('₹40 paid', 'No pop-up. Most payments never see Ruko.');
  },
};

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */
async function askGuardian(btn, result) {
  btn.disabled = true;
  btn.textContent = 'Waiting for Arjun…';
  gBody.innerHTML = `
    <p><b>Ma is about to send ₹48,000</b> to a new payee while on a call with an unknown number. Ruko risk ${result.score}/100.</p>
    <div class="g-row"><button class="g-btn block" id="gBlock" type="button">Block</button><button class="g-btn" id="gOk" type="button">Allow</button></div>`;
  guardian.hidden = false;
  await spring(40, 0, 'bouncy', (x) => {
    guardian.style.transform = `translateY(${x}px)`;
    guardian.style.opacity = String(Math.min(1, Math.max(0, 1 - x / 40)));
  });
  $('#gBlock').addEventListener('click', async () => {
    gBody.innerHTML = '<p><b>Blocked.</b> Calling Ma now…</p>';
    await hideSheet();
    cancelled('Arjun blocked this payment and is calling you.');
    setVerdict('Blocked by guardian', 'hold');
  });
  $('#gOk').addEventListener('click', async () => {
    gBody.innerHTML = '<p><b>Allowed.</b> Ma can continue.</p>';
    await hideSheet();
    paid('₹48,000 sent', 'Arjun allowed this payment.');
  });
}

async function coolOff(btn) {
  btn.disabled = true;
  let s = reduceMotion ? 3 : 60;
  const id = runId;
  const t = setInterval(() => {
    if (id !== runId) { clearInterval(t); return; }
    s -= 1;
    btn.textContent = s > 0 ? `Hold on… ${s} s (scammers rarely wait)` : 'Continue to PIN';
    if (s <= 0) { clearInterval(t); btn.disabled = false; btn.onclick = () => paid('Payment sent', 'You chose to pay after the pause.'); }
  }, 1000);
  btn.textContent = `Hold on… ${s} s (scammers rarely wait)`;
}

async function cancelled(text) {
  clearInterval(callTimer);
  callPill.hidden = true;
  document.getElementById('sbTime').hidden = false;
  if (!sheet.hidden) await hideSheet();
  doneScreen({ ok: false, title: 'Payment stopped', text });
}

async function paid(title, text) {
  if (!sheet.hidden) await hideSheet();
  doneScreen({ ok: true, title, text });
}

/* ------------------------------------------------------------------ */
/* Fake QR (deterministic pattern, decorative)                         */
/* ------------------------------------------------------------------ */
function drawQR(g) {
  const n = 25, cell = 6;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const finder = (x, y) => x < 7 && y < 7 || x >= n - 7 && y < 7 || x < 7 && y >= n - 7;
  let out = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let on;
      if (finder(x, y)) {
        const fx = x >= n - 7 ? x - (n - 7) : x, fy = y >= n - 7 ? y - (n - 7) : y;
        on = fx === 0 || fy === 0 || fx === 6 || fy === 6 || (fx >= 2 && fx <= 4 && fy >= 2 && fy <= 4);
      } else on = rnd() > 0.52;
      if (on) out += `<rect x="${x * cell}" y="${y * cell}" width="${cell}" height="${cell}" fill="#111"/>`;
    }
  }
  g.innerHTML = out;
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */
const buttons = document.querySelectorAll('.scn');

async function play(key) {
  runId += 1;
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scn === key)));
  resetPhone();
  renderSignals(score({}), false);
  setGauge(0);
  try {
    await SCENARIOS[key]();
  } catch (e) {
    if (e.message !== 'cancelled') console.error(e);
  }
}

buttons.forEach((b) => b.addEventListener('click', () => play(b.dataset.scn)));
if ('speechSynthesis' in window) speechSynthesis.getVoices();

// Start the first scenario when the phone scrolls into view (or right away).
const io = new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting)) { io.disconnect(); play('arrest'); }
}, { threshold: 0.35 });
io.observe(document.querySelector('#phone'));
