// Layout audit: drives every screen and sheet of the built app under Android-like conditions (phone sizes,
// cutout and nav-bar insets, large text, landscape, tablet, stress data) and reports overflow, clipping,
// overlap, safe-area and reachability problems. Exit code 1 when any hard problem is found.
//
//   npm run build && npm i --no-save playwright && npx playwright install chromium
//   node qa/layout-audit.js                 # everything (a few minutes)
//   node qa/layout-audit.js --quick         # text scale 1 and 1.25 only
//   ONLY=phone360,land780 FZ=1 node qa/layout-audit.js --shots     # chosen profiles, keep screenshots in qa/out/
//
// Not checked here: the real keyboard, system bars and WebView of a device. Use it to catch regressions, not instead of a phone.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const APP = 'file://' + path.resolve(process.env.APP || path.join(__dirname, '..', 'www', 'index.html'));
const OUT = process.env.OUT || path.join(__dirname, 'out');
const SHOTS = process.argv.includes('--shots'), QUICK = process.argv.includes('--quick');
fs.mkdirSync(OUT, { recursive: true });

// w/h in CSS px; inset = what Capacitor's SystemBars would inject (status bar / cutout, gesture or 3-button bar, landscape cutout).
const PROFILES = [
  { id: 'fold280', w: 280, h: 653, dpr: 2.75, inset: { t: 28, b: 0, l: 0, r: 0 } },
  { id: 'small320', w: 320, h: 568, dpr: 2, inset: { t: 24, b: 48, l: 0, r: 0 } },
  { id: 'phone360', w: 360, h: 780, dpr: 3, inset: { t: 36, b: 24, l: 0, r: 0 } },
  { id: 'pixel412', w: 412, h: 915, dpr: 2.625, inset: { t: 48, b: 24, l: 0, r: 0 } },
  { id: 'land780', w: 780, h: 360, dpr: 2.625, inset: { t: 0, b: 24, l: 48, r: 48 } },
  { id: 'tablet800', w: 800, h: 1232, dpr: 2, inset: { t: 24, b: 24, l: 0, r: 0 } }
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const FZS = process.env.FZ ? process.env.FZ.split(',') : QUICK ? ['1', '1.25'] : ['1', '1.25', '1.5'];
const SCENARIOS = ['sample', 'stress'];

const STRESS = () => {
  const s = clone(S);
  s.sample = false;
  s.me.name = 'Venkata Subramanian Raghavendra';
  const longCat = { id: 'lc', name: 'Very long category name that must wrap or truncate gracefully', type: 'want', limit: 12345678 };
  s.cats.push(longCat);
  s.goals = [
    { id: 'g1', name: 'Emergency fund for unexpected medical and family expenses abroad', link: 'emergency', date: addMonthsTo(today(), 36), opening: 99999999, monthly: 4500000 },
    { id: 'g2', name: 'Travel: Iceland, Norway & the Faroe Islands in winter', target: 98765432, date: addMonthsTo(today(), 12), opening: 1234567, monthly: 2500000 },
    { id: 'g3', name: 'Home', link: 'home', opening: 0, monthly: 1000 },
    { id: 'g4', name: 'X', target: 1000, date: addMonthsTo(today(), 2), opening: 0, monthly: 100 }
  ];
  s.loans = [1, 2, 3].map(i => ({ id: 'l' + i, name: 'Education loan from the State Bank of India, branch ' + i, lender: 'State Bank of India, Electronic City Phase ' + i, principal: 99999999, rate: .0975, emi: 1234567, day: 5 + i, monthsLeft: 240 }));
  s.cards = [1, 2].map(i => ({ id: 'c' + i, name: 'HDFC Bank Regalia Gold Credit Card ' + i, bank: 'HDFC Bank', limit: 9999999, outstanding: 8888888, stmtDay: 25, dueDay: 12 }));
  s.pols = [1, 2].map(i => ({ id: 'p' + i, name: 'Star Health Family Floater Optima Secure policy ' + i, insurer: 'Star Health and Allied Insurance Co. Ltd.', cover: 99999999, premium: 123456, renewal: addMonthsTo(today(), 2 + i), nominee: 'Someone With A Rather Long Name' }));
  s.assets = [['Savings account at a bank with a long name', 999999999], ['EPF', 20000], ['Mutual funds', 1234567], ['Gold', 54321]].map((a, i) => ({ id: 'a' + i, name: a[0], value: a[1] }));
  const notes = ['Payment to Bharat Sanchar Nigam Limited broadband annual renewal plus installation charges', 'Lunch', 'Reimbursement from the office for the client dinner in Koramangala', '₹ test'];
  s.tx = [];
  const m = mk(today());
  for (let i = 0; i < 70; i++) {
    const mm = addM(m, -(i % 3)), d = ((i * 7) % 27) + 1;
    const exp = i % 9 !== 0;
    s.tx.push({ id: 'x' + i, d: mm + '-' + pad(d), kind: exp ? 'exp' : 'sav', amt: [12345678, 450, 99, 1850, 777777][i % 5], cat: exp ? s.cats[i % s.cats.length].id : '', note: notes[i % notes.length], mode: 'UPI', goal: exp ? undefined : 'g1' });
  }
  S = normalize(s); render();
};

const AUDIT = ({ inset, mode }) => {
  const vw = innerWidth, vh = innerHeight, out = [];
  const nm = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '') + ' "' + (el.textContent || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 26) + '"';
  const add = (type, el, msg, el2) => out.push({ type, el: nm(el), el2: el2 ? nm(el2) : undefined, msg });
  const cs = el => getComputedStyle(el);
  const visible = el => { const c = cs(el); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const hScroller = el => { for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) { const c = cs(p); if (/(auto|scroll)/.test(c.overflowX) && p.scrollWidth > p.clientWidth + 1) return true; } return false; };
  const clip = (el, r) => {
    let x1 = r.left, y1 = r.top, x2 = r.right, y2 = r.bottom;
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      const c = cs(p);
      if (p !== el || el.tagName === 'INPUT') { /* element's own box */ }
      if (c.overflowX !== 'visible' || c.overflowY !== 'visible') {
        const pr = p.getBoundingClientRect();
        if (c.overflowX !== 'visible') { x1 = Math.max(x1, pr.left); x2 = Math.min(x2, pr.right); }
        if (c.overflowY !== 'visible') { y1 = Math.max(y1, pr.top); y2 = Math.min(y2, pr.bottom); }
      }
    }
    return x2 > x1 && y2 > y1 ? { left: x1, top: y1, right: x2, bottom: y2 } : null;
  };
  const layerOf = el => el.closest('.ov') ? 'sheet' : el.closest('.appbar') ? 'appbar' : el.closest('.nav') ? 'nav' : el.closest('.fab') ? 'fab' : el.closest('.toast') ? 'toast' : 'content';
  const sheetOpen = !!document.querySelector('.ov:not([hidden]) .sheet');
  if (sheetOpen && mode !== 'kb') { const sh0 = document.querySelector('.ov:not([hidden]) .sheet'); sh0.scrollTop = sh0.scrollHeight; }

  if (document.documentElement.scrollWidth > vw + 1) add('doc-overflow-x', document.documentElement, `scrollWidth ${document.documentElement.scrollWidth} > ${vw}`);

  const els = [...document.querySelectorAll('body *')].filter(e => !/^(SCRIPT|STYLE|LINK|META|TITLE|OPTION|PATH|LINE|CIRCLE|RECT|G|DEFS|POLYLINE|POLYGON)$/i.test(e.tagName) && visible(e));
  const atoms = [];
  for (const el of els) {
    const layer = layerOf(el);
    if (sheetOpen && layer !== 'sheet') continue;
    if (!sheetOpen && layer === 'sheet') continue;
    const c = cs(el);
    // text boxes (per line), clipped to ancestors that hide overflow
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) {
        const k = clip(el, r); if (!k) continue;
        atoms.push({ el, layer, kind: 'text', ...k, fs: parseFloat(c.fontSize) });
      }
    }
    if (el.matches('button,a,input,select,textarea,[data-act],[data-go],[data-seg],[data-edit-tx],[role=button]') && !(el.tagName === 'INPUT' && /checkbox|radio|hidden|file/.test(el.type))) {
      const r = el.getBoundingClientRect(), k = clip(el.parentElement || el, r);
      if (k) atoms.push({ el, layer, kind: 'ui', ...k, w: r.width, h: r.height });
    }
  }

  // horizontal bounds (outside scrollers) and safe-area bounds
  const seen = new Set();
  for (const a of atoms) {
    if (a.kind === 'text' || a.kind === 'ui') {
      if (hScroller(a.el)) continue;
      const r = a.el.getBoundingClientRect();
      const L = Math.max(inset.l, 0), R = vw - Math.max(inset.r, 0);
      if (a.layer === 'content' || a.layer === 'sheet' || a.layer === 'appbar') {
        if ((a.right > R + 1 || a.left < L - 1) && !seen.has(a.el)) { seen.add(a.el); add('out-of-bounds-x', a.el, `box ${Math.round(a.left)}..${Math.round(a.right)} vs safe ${L}..${R}`); }
      }
      if (a.layer === 'appbar' && a.top < inset.t - 1 && !seen.has(a.el)) { seen.add(a.el); add('under-status-bar', a.el, `top ${Math.round(a.top)} < inset ${inset.t}`); }
      if (a.layer === 'nav' && a.bottom > vh - inset.b + 1 && !seen.has(a.el)) { seen.add(a.el); add('under-nav-bar', a.el, `bottom ${Math.round(a.bottom)} > ${vh - inset.b}`); }
    }
    if (a.kind === 'text' && a.fs < 10.5) add('tiny-text', a.el, `${a.fs}px`);
    if (a.kind === 'ui' && Math.min(a.w, a.h) < 36) add('small-target', a.el, `${Math.round(a.w)}x${Math.round(a.h)}`);
  }

  // clipped text / values
  for (const el of els) {
    if (sheetOpen && layerOf(el) !== 'sheet') continue;
    const c = cs(el);
    const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (el.tagName === 'INPUT' && el.id === 'f-amt' && el.scrollWidth > el.clientWidth + 1 && el.value) add('input-value-clipped', el, `${el.scrollWidth}>${el.clientWidth}`);
    if (!hasText) continue;
    const hidX = /(hidden|clip)/.test(c.overflowX), hidY = /(hidden|clip)/.test(c.overflowY);
    const clamp = c.webkitLineClamp && c.webkitLineClamp !== 'none';
    if (hidX && el.scrollWidth > el.clientWidth + 1) {
      if (c.textOverflow === 'ellipsis') { if (el.closest('.amt,.big,.h1,.n')) add('number-truncated', el, `${el.scrollWidth}>${el.clientWidth}`); else add('truncated', el, `${el.scrollWidth}>${el.clientWidth}`); }
      else add('text-clipped-x', el, `${el.scrollWidth}>${el.clientWidth}`);
    }
    if (hidY && !clamp && el.scrollHeight > el.clientHeight + 2) add('text-clipped-y', el, `${el.scrollHeight}>${el.clientHeight}`);
    if (clamp && el.scrollHeight > el.clientHeight + 2) add('truncated', el, 'line-clamp');
  }

  // overlap, per layer
  const byLayer = {};
  for (const a of atoms) (byLayer[a.layer] ||= []).push(a);
  const inter = (a, b) => { const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); return { w, h }; };
  const pairSeen = new Set();
  const overlapIn = list => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (mode === 'kb' && (a.el.closest('.acts') || b.el.closest('.acts'))) continue; // scrolled mid-way under the sticky bar is expected
      if (a.kind === 'ui' && b.kind === 'ui') { const { w, h } = inter(a, b); if (w > 3 && h > 3) { const k = a.el + '|' + b.el; if (!pairSeen.has(k)) { pairSeen.add(k); add('overlap-ui', a.el, `${Math.round(w)}x${Math.round(h)} px`, b.el); } } continue; }
      const { w, h } = inter(a, b);
      if (w > 2.5 && h > 3.5) { const k = a.el + '|' + b.el; if (!pairSeen.has(k)) { pairSeen.add(k); add('overlap', a.el, `${Math.round(w)}x${Math.round(h)} px`, b.el); } }
    }
  };
  for (const l of Object.keys(byLayer)) overlapIn(byLayer[l]);
  // fixed bars against each other (nav, fab, toast, appbar)
  if (!sheetOpen) {
    const fx = atoms.filter(a => a.layer !== 'content');
    overlapIn(fx);
  }

  // sheet geometry
  if (sheetOpen) {
    const sh = document.querySelector('.ov:not([hidden]) .sheet'), r = sh.getBoundingClientRect();
    if (r.top < inset.t - 1) add('sheet-under-status-bar', sh, `top ${Math.round(r.top)} < ${inset.t}`);
    if (r.bottom > vh + 1) add('sheet-below-screen', sh, `bottom ${Math.round(r.bottom)} > ${vh}`);
    const pri = sh.querySelector('.acts .btn.pri, .acts .btn'); if (pri) { const pr = pri.getBoundingClientRect(); if (pr.bottom > vh + 1 || pr.top < inset.t) add('sheet-action-unreachable', pri, `${Math.round(pr.top)}..${Math.round(pr.bottom)} of ${vh}`); if (pr.bottom > vh - inset.b + 1 && inset.b) add('sheet-action-under-nav-bar', pri, `bottom ${Math.round(pr.bottom)} > ${vh - inset.b}`); }
    // below 260px of height (landscape + keyboard) no form fits; Android shows a full-screen keyboard there
    const f = document.activeElement; if (f && /INPUT|TEXTAREA|SELECT/.test(f.tagName) && mode === 'kb' && vh >= 260) { const fr = f.getBoundingClientRect(); if (fr.bottom > vh || fr.top < inset.t) add('focused-input-offscreen', f, `${Math.round(fr.top)}..${Math.round(fr.bottom)} of ${vh}`); }
  }
  return out;
};

const AT_BOTTOM = ({ inset }) => {
  // content must clear the fixed nav and the FAB when scrolled to the end
  scrollTo(0, 1e7);
  const out = [], vh = innerHeight;
  const nav = document.querySelector('.nav'), fab = document.querySelector('.fab:not([hidden])');
  const boxes = [nav, fab].filter(e => e && getComputedStyle(e).display !== 'none').map(e => e.getBoundingClientRect());
  const main = document.querySelector('main');
  const targets = [...main.querySelectorAll('*')].filter(e => { const c = getComputedStyle(e); return c.display !== 'none' && e.getBoundingClientRect().height > 0 && ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || /BUTTON|INPUT|A/.test(e.tagName)); });
  for (const e of targets) {
    const r = e.getBoundingClientRect(); if (r.bottom <= 0 || r.top >= vh) continue;
    for (const b of boxes) { const w = Math.min(r.right, b.right) - Math.max(r.left, b.left), h = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top); if (w > 2 && h > 2) out.push({ type: 'content-behind-fixed', el: (e.className || e.tagName) + ' "' + (e.textContent || '').trim().slice(0, 24) + '"', msg: `${Math.round(w)}x${Math.round(h)} px at scroll end` }); }
  }
  return out;
};

const SCREENS = [
  { id: 'home', go: 'home' }, { id: 'activity', go: 'activity' }, { id: 'budget', go: 'budget' }, { id: 'goals', go: 'goals' }, { id: 'more', go: 'more' },
  { id: 'insights', go: 'insights' }, { id: 'debts', go: 'debts' }, { id: 'cover', go: 'cover' }, { id: 'wealth', go: 'wealth' }, { id: 'prefs', go: 'prefs' }
];
const SUBS = ['insights', 'debts', 'cover', 'wealth', 'prefs'];
// [screen, selector, label, keyboard?]
const SHEETS = [
  ['home', '#fab', 'add-tx', true], ['home', '.quick button >> nth=0', 'quick-1'], ['home', '[data-act=edithome]', 'edit-home'], ['home', '[data-act=report]', 'report'],
  ['activity', '[data-edit-tx] >> nth=0', 'edit-tx', true],
  ['budget', '[data-edit-cat] >> nth=0', 'edit-cat'], ['budget', '[data-act=addcat]', 'add-cat', true],
  ['goals', '[data-act=addgoal]', 'add-goal', true], ['goals', '[data-edit-goal] >> nth=0', 'edit-goal'],
  ['debts', '[data-act=addloan]', 'add-loan', true], ['debts', '[data-act=addcard]', 'add-card'], ['debts', '[data-act=addpol]', 'add-pol'], ['debts', '[data-edit-loan] >> nth=0', 'edit-loan'], ['debts', '[data-edit-card] >> nth=0', 'edit-card'], ['debts', '[data-edit-pol] >> nth=0', 'edit-pol'],
  ['wealth', '[data-act=addasset]', 'add-asset'], ['wealth', '[data-edit-asset] >> nth=0', 'edit-asset'],
  ['prefs', '[data-act=editme]', 'edit-me', true], ['prefs', '[data-act=editrules]', 'edit-rules'], ['prefs', '[data-act=signin]', 'signin', true], ['prefs', '[data-act=signup]', 'signup', true],
  ['prefs', '[data-act=setup]', 'setup'], ['prefs', '[data-act=wipe]', 'wipe'], ['prefs', '[data-act=imp-acct]', 'imp-acct']
];

const goScreen = async (page, id) => {
  if (id === 'more') return page.click('#nav [data-go="more"]', { timeout: 3000 });
  if (SUBS.includes(id)) { await page.click('#nav [data-go="more"]', { timeout: 3000 }); await page.click(`.tile[data-go="${id}"]`, { timeout: 3000 }); return; }
  return page.click(`#nav [data-go="${id}"]`, { timeout: 3000 });
};
const closeSheet = async page => {
  for (let k = 0; k < 3; k++) {
    if (!(await page.$('.ov:not([hidden])'))) return;
    const b = await page.$('.sheet [data-act="close"]');
    if (b) await b.click({ timeout: 1500, force: true }).catch(() => {}); else await page.mouse.click(3, 3);
    await page.waitForTimeout(150);
  }
  await page.keyboard.press('Escape');
};

(async () => {
  const browser = await chromium.launch();
  const all = [];
  let states = 0;
  for (const P of PROFILES.filter(p => !ONLY || ONLY.includes(p.id))) {
    const ctx = await browser.newContext({ viewport: { width: P.w, height: P.h }, deviceScaleFactor: P.dpr, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' });
    for (const fz of FZS) for (const sc of SCENARIOS) {
      const page = await ctx.newPage();
      const errs = []; page.on('pageerror', e => errs.push(e.message));
      await page.addInitScript(f => { try { localStorage.setItem('kharcha:fz', f); localStorage.setItem('kharcha:setup', '1'); localStorage.setItem('kharcha:setupdone', '1'); } catch (e) {} }, fz);
      await page.goto(APP, { waitUntil: 'load' });
      await page.waitForSelector('#main .card');
      await page.evaluate(i => { const s = document.documentElement.style; s.setProperty('--safe-area-inset-top', i.t + 'px'); s.setProperty('--safe-area-inset-bottom', i.b + 'px'); s.setProperty('--safe-area-inset-left', i.l + 'px'); s.setProperty('--safe-area-inset-right', i.r + 'px'); }, P.inset);
      const tag = `${P.id}|fz${fz}|${sc}`;
      const record = async (label, issues, shot) => {
        states++;
        for (const i of issues) all.push({ state: tag, screen: label, ...i });
        if (SHOTS || (issues.some(i => !/^(small-target|truncated|tiny-text)$/.test(i.type)) && shot)) { await page.screenshot({ path: path.join(OUT, `${P.id}_fz${fz}_${sc}_${label}.png`) }).catch(() => {}); }
      };
      // first-run setup opens by itself on a fresh install: audit it, then dismiss
      await page.waitForSelector('.ov:not([hidden]) .sheet', { timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(400);
      if (sc === 'sample' && await page.$('.ov:not([hidden]) .sheet')) await record('sheet-first-run', await page.evaluate(AUDIT, { inset: P.inset, mode: 'sheet' }), true);
      for (let i = 0; i < 2; i++) { if (await page.$('.ov:not([hidden])')) await closeSheet(page); }
      if (sc === 'stress') await page.evaluate(`(${STRESS.toString()})()`);
      await page.waitForTimeout(150);
      for (const s of SCREENS) {
        await closeSheet(page);
        try { await goScreen(page, s.go); } catch (e) {
          const why = String(e.message).match(/(<[^>]+>[^\n]*intercepts pointer events)/); all.push({ state: tag, screen: s.id, type: 'nav-blocked', el: s.go, msg: why ? why[1].slice(0, 160) : String(e.message).split('\n')[0] });
          await page.screenshot({ path: path.join(OUT, `${P.id}_fz${fz}_${sc}_NAVBLOCKED_${s.id}.png`) }).catch(() => {}); continue;
        }
        await page.waitForTimeout(120);
        await page.evaluate(() => scrollTo(0, 0));
        const issues = await page.evaluate(AUDIT, { inset: P.inset, mode: 'page' });
        await record(s.id, issues, true);
        const bot = await page.evaluate(AT_BOTTOM, { inset: P.inset });
        if (bot.length) await record(s.id + '-end', bot, true);
        await page.evaluate(() => scrollTo(0, 0));
        for (const [scr, sel, label, kb] of SHEETS.filter(x => x[0] === s.id)) {
          await closeSheet(page);
          const el = await page.$(sel); if (!el) continue;
          await el.scrollIntoViewIfNeeded().catch(() => {});
          await el.click({ timeout: 2000 }).catch(() => {});
          await page.waitForSelector('.ov:not([hidden]) .sheet', { timeout: 1500 }).catch(() => {});
          await page.waitForTimeout(380);
          const si = await page.evaluate(AUDIT, { inset: P.inset, mode: 'sheet' });
          await record('sheet-' + label, si, true);
          if (kb) {
            const inp = await page.$('.sheet input:not([type=checkbox]):not([type=hidden]), .sheet textarea');
            if (inp) {
              await page.setViewportSize({ width: P.w, height: Math.round(P.h * 0.52) });
              await page.evaluate(() => { const sh = document.querySelector('.sheet'); if (sh) sh.scrollTop = 0; });
              await inp.focus().catch(() => {});
              await page.waitForTimeout(1100);
              const ki = await page.evaluate(AUDIT, { inset: { ...P.inset, b: 0 }, mode: 'kb' });
              await record('sheet-' + label + '-kb', ki, true);
              await page.setViewportSize({ width: P.w, height: P.h });
              await page.waitForTimeout(120);
            }
          }
          await closeSheet(page);
        }
      }
      if (errs.length) all.push({ state: tag, screen: '*', type: 'js-error', el: '', msg: errs[0] });
      await page.close();
    }
    await ctx.close();
    process.stderr.write(`done ${P.id}\n`);
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'issues.json'), JSON.stringify(all, null, 1));

  // aggregate
  const groups = new Map();
  for (const i of all) {
    const key = [i.type, i.screen.replace(/-end$/, '-end'), i.el.replace(/"[^"]*"/, '').trim(), i.el2 ? i.el2.replace(/"[^"]*"/, '').trim() : ''].join(' | ');
    const g = groups.get(key) || { n: 0, states: new Set(), ex: i };
    g.n++; g.states.add(i.state); groups.set(key, g);
  }
  const rows = [...groups.entries()].sort((a, b) => b[1].states.size - a[1].states.size);
  console.log(`states audited: ${states}; raw issues: ${all.length}; unique: ${rows.length}`);
  const byType = {}; for (const i of all) byType[i.type] = (byType[i.type] || 0) + 1;
  console.log('by type:', JSON.stringify(byType));
  const SKIP = new Set(process.env.SKIP ? process.env.SKIP.split(',') : ['small-target', 'truncated', 'tiny-text']);
  for (const [k, g] of rows) { if (SKIP.has(g.ex.type)) continue; console.log(`${String(g.states.size).padStart(3)} states  ${k}\n        e.g. ${[...g.states][0]} :: ${g.ex.el}${g.ex.el2 ? '  x  ' + g.ex.el2 : ''} :: ${g.ex.msg}`); }
  const HARD = new Set(['doc-overflow-x', 'out-of-bounds-x', 'text-clipped-x', 'text-clipped-y', 'number-truncated', 'overlap', 'overlap-ui', 'nav-blocked', 'under-status-bar', 'under-nav-bar', 'sheet-under-status-bar', 'sheet-below-screen', 'sheet-action-unreachable', 'content-behind-fixed', 'js-error']);
  const hard = all.filter(i => HARD.has(i.type) && !(i.type === 'overlap' && /-kb$/.test(i.screen)));
  console.log(hard.length ? `\nFAIL: ${hard.length} hard layout problem(s)` : '\nPASS: no hard layout problems');
  process.exitCode = hard.length ? 1 : 0;
})();
