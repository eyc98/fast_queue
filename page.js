// Runs on the supported sites, but only acts in the tab the queue opened.
// It presses the page's own free download button and waits out the site's own
// countdowns and limits. It never touches a captcha: it waits for it to pass,
// and asks for the person if it doesn't.
(async () => {
  const CAPTCHA_GRACE = 10000, MAX_CLICKS = 6;
  const site = siteOf(location.href);
  const send = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch(() => null);

  const hello = site && await send('page-ready');
  if (!hello?.work) return;

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const visible = el => !!el && el.getClientRects().length > 0;
  const ready = el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const label = el => (el.getAttribute('aria-label') || el.value || el.textContent || '').replace(/\s+/g, ' ').trim();
  const bodyText = () => document.body?.innerText || '';
  const BUTTONS = 'button,a,input[type=submit],input[type=button],[role=button]';

  const captchaPending = () => {
    if (/^just a moment/i.test(document.title)) return true;
    const turnstile = $$('[name="cf-turnstile-response"]');
    if (turnstile.length && turnstile.every(f => !f.value)) return true;
    const box = $$('.g-recaptcha,.h-captcha').filter(b => b.dataset.size !== 'invisible' && visible(b));
    return box.length > 0 && $$('[name="g-recaptcha-response"],[name="h-captcha-response"]').every(f => !f.value);
  };

  // "You have to wait 12 minutes, 5 seconds till next download" and similar.
  function siteLimit() {
    const m = bodyText().match(/you have to wait[^.\n]*|(?:you have )?reached (?:the|your) (?:daily )?download[- ]limit[^.\n]*|download[- ]limit (?:reached|exceeded)[^.\n]*/i);
    if (!m) return null;
    let seconds = 0;
    for (const [, n, unit] of m[0].matchAll(/(\d+)\s*(second|sec|minute|min|hour|day)/gi)) {
      seconds += n * { s: 1, m: 60, h: 3600, d: 86400 }[unit[0].toLowerCase()];
    }
    return { limit: seconds || 900 };
  }
  const premiumPage = () => /^\/premium/.test(location.pathname) && { retry: 'The site opened its Premium page' };

  // DataNodes and FileKeeper: "Continue", then a countdown and a check, then "Free download".
  // Only those exact buttons are pressed, because the Premium ones also say "Download".
  function twoStep() {
    const early = premiumPage() || siteLimit();
    if (early) return early;
    const info = $('#download-countdown');
    if (info?.dataset.hasPassword === 'true') return { ask: 'This file needs a password' };
    const free = $$('[data-dl-free],' + BUTTONS).find(b => ready(b) && !b.closest('a[href*="premium"]') &&
      (b.hasAttribute('data-dl-free') || /^(start )?free download/i.test(label(b))) && b.name !== 'method_free');
    if (free) return { click: free, gap: 25000 };
    const first = $$('[name=method_free],#method_free').find(ready);
    return first ? { click: first, gap: 4000 } : null;
  }

  // Each returns what to do next: click, go, open, folder, progress, saved, terms, ask, limit, retry or dead. Null means keep waiting.
  const STEPS = {
    fuckingfast() {
      const direct = $$('[hx-post*="/go"],[hx-get*="/go"],form[action*="/go"],.link-button').find(ready);
      const inForm = direct?.matches('form') && (direct.querySelector('button:not([type=button]),input[type=submit]') || direct.querySelector('button'));
      const button = inForm || direct || $$(BUTTONS).find(el => ready(el) &&
        /^\W*(free\s+|start\s+)?download\b/i.test(el.value || el.textContent) && (!el.href || siteOf(el.href) === site));
      return button ? { click: button, gap: 2500 } : null;
    },
    mediafire() {
      const code = new URLSearchParams(location.search).get('errno');
      if (code) return { dead: 'MediaFire says this file is not available' };
      if ($('form[name=form_password],.passwordPrompt,[name=downloadp]')) return { ask: 'This file needs a password' };
      const button = $$('#downloadButton,a[aria-label="Download file"]').find(ready);
      if (!button) return null;
      // Its button also opens an ad, and Chrome then blocks the page from starting the file.
      // The extension opens the button's own address instead.
      return isFileUrl(button.href) ? { open: button.href, gap: 15000 } : { click: button, gap: 4000 };
    },
    async pixeldrain() {
      const [, kind, id] = location.pathname.split('/');
      if (kind === 'api') return { retry: 'Pixeldrain refused the download' };
      const api = path => fetch(`/api/${path}`).then(async r => ({ status: r.status, ...(await r.json()) }));
      if (kind === 'l') {
        const list = await api(`list/${id}`);
        if (!list.files) return { dead: 'List not found' };
        if (!list.files.length) return { dead: 'This list is empty' };
        return { title: list.title, folder: list.files.map(f => ({ id: f.id, name: f.name, url: `https://pixeldrain.com/u/${f.id}` })) };
      }
      const info = await api(`file/${id}/info`);
      if (info.status === 404) return { dead: 'File not found' };
      if (info.status === 451) return { dead: 'Removed by Pixeldrain' };
      if (info.status !== 200) return { retry: info.message || `Pixeldrain returned ${info.status}` };
      const state = info.availability || '';
      if (/captcha/.test(state)) return { ask: 'Pixeldrain wants you to complete a check. Press Download on the page' };
      if (/limit|concurrent/.test(state)) return { limit: 1800 };
      if (state) return { dead: info.availability_message || 'Pixeldrain will not serve this file' };
      // The address the page's own Download button uses.
      return { go: `/api/file/${id}?download`, gap: 15000 };
    },
    gofile() {
      const main = $('main') || document.body;
      const text = main.innerText;
      if (/content does not exist|could not be found/i.test(text)) return { dead: 'Folder not found' };
      if (/password/i.test(text) && main.querySelector('input[type=password]')) return { ask: 'This folder needs a password' };
      const files = [...main.querySelectorAll(BUTTONS)].filter(b => visible(b) && /^download$/i.test(label(b))).map(button => {
        // Each file's row also has an "Actions for <name>" button.
        let row = button, actions;
        while ((row = row.parentElement) && row !== main && !actions) {
          const found = [...row.querySelectorAll('[aria-label^="Actions for "]')];
          if (found.length > 1) break;
          actions = found[0];
        }
        return { button, name: actions ? label(actions).slice(12) : '' };
      });
      if (!files.length) return null;
      const pick = hello.pick;
      if (!pick && files.length > 1) return { title: document.title.replace(/\s*·\s*Gofile$/i, ''), folder: files.map((f, index) => ({ id: `${location.pathname.split('/')[2]}/${index}`, name: f.name, url: location.href, pick: { name: f.name, index } })) };
      const file = pick ? files.find(f => pick.name && f.name === pick.name) || (!pick.name && files[pick.index]) : files[0];
      if (!file) return { dead: 'File is no longer in the folder' };
      return ready(file.button) ? { click: file.button, gap: 15000 } : null;
    },
    wetransfer() {
      if (visible($$('input[type=password]')[0])) return { ask: 'This transfer needs a password' };
      const buttons = $$(BUTTONS).filter(ready);
      // Agreeing to terms is the person's decision: they press Accept in the popup, or agreed
      // beforehand in the settings. WeTransfer remembers it afterwards.
      const agree = buttons.find(b => /^i agree$/i.test(label(b)));
      if (agree) return { terms: agree };
      if ($$('h1,h2').some(h => /expired|deleted|no longer available|(can.?t|couldn.?t) find/i.test(h.textContent))) return { dead: 'This transfer has expired or was deleted' };
      const button = buttons.find(b => /^download all\b/i.test(label(b))) || buttons.find(b => /^download$/i.test(label(b)));
      return button ? { click: button, gap: 20000 } : null;
    },
    mega() {
      const text = s => $$(s).filter(visible).map(e => e.textContent.trim()).find(Boolean) || '';
      const name = text('.dl-header-container .filename') || text('.dl-widget-container .filename');
      const status = $$('.dl-widget-container .status').find(visible), said = status?.textContent.trim() || '';
      if (visible($('.limited-bandwidth-dialog')) || /transfer quota/i.test(said)) return { limit: 3600 };
      if (/\bapp\b/i.test(said)) return { ask: 'MEGA is using its desktop app for this file. Remove it from this list if the app has it' };
      if (status?.classList.contains('error')) return { retry: said || 'MEGA could not download the file' };
      // Large files are written straight to disk by MEGA, so Chrome never reports them.
      if (status?.classList.contains('complete')) return { saved: name };
      if (status) return { progress: Number(said.match(/(\d+)\s*%/)?.[1] || 0), name };
      if (visible($('.dl-access-box'))) return { dead: 'MEGA says this link is not available' };
      if (location.pathname.startsWith('/folder/')) return { ask: 'Choose what to download on the MEGA page' };
      const [, n, unit] = text('.dl-header-container .size').match(/([\d.,]+)\s*([KMGT]?)B/i) || [];
      const mb = parseFloat((n || '0').replace(',', '.')) * ({ G: 1024, T: 1048576, M: 1 }[(unit || '').toUpperCase()] || 0);
      if (mb >= 960) return { ask: 'This is a large MEGA file. Press Download on the page and choose where to save it' };
      const button = $$('.dl-header-container button,.info-block button').find(b => ready(b) && !b.matches('.disabled,.loading') &&
        (/^download$/i.test(label(b)) || b.querySelector('[class*="icon-arrow-down-circle"]')));
      return button ? { click: button, gap: 4000 } : null;
    },
    datanodes: twoStep,
    filekeeper: twoStep,
  };
  // How long to look for a button before asking for help.
  const PATIENCE = { datanodes: 45000, filekeeper: 90000, gofile: 30000, wetransfer: 30000, mega: 60000 }[site] || 12000;

  const status = performance.getEntriesByType('navigation')[0]?.responseStatus || 200;
  if (status === 404 || status === 410) return send('page-dead', { reason: 'File not found' });
  if (status === 429 || status >= 500) return send('page-retry', { reason: `Site returned ${status}` });

  const started = Date.now();
  let clicks = 0, nextClick = 0, captchaSince = 0, savedSince = 0, asked = false, busy = false;
  const ask = reason => { if (!asked) { asked = true; send('page-attention', { reason }); } };
  const stop = (type, extra) => { clearInterval(timer); return send(type, extra); };

  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(); } catch (e) { console.warn('Fast Queue:', e); } finally { busy = false; }
  }, 500);

  async function tick() {
    const now = Date.now();
    if (captchaPending()) {
      captchaSince ||= now;
      if (now - captchaSince > CAPTCHA_GRACE) ask('Complete the check on the page');
      return;
    }
    captchaSince = 0;
    if (now < nextClick) return;

    const next = await STEPS[site]();
    if (!next) {
      if (/file (was |has been )?(not found|deleted|removed)|no longer available|no such file/i.test(bodyText())) return stop('page-dead', { reason: 'File not found' });
      if (!clicks && now - started > PATIENCE) ask('Download button not found. Press it yourself');
      return;
    }
    if (next.dead) return stop('page-dead', { reason: next.dead });
    if (next.retry) return stop('page-retry', { reason: next.retry });
    if (next.limit) return stop('page-limit', { seconds: next.limit });
    if (next.folder) return stop('page-folder', { files: next.folder, title: next.title });
    if (next.saved !== undefined) {
      // A smaller file turns into a normal Chrome download here, which ends this script's work.
      savedSince ||= now;
      if (now - savedSince > 10000) stop('page-saved', { name: next.saved });
      return;
    }
    if (next.progress !== undefined) {
      nextClick = now + 1500;
      const go = await send('page-progress', { part: next.progress, name: next.name });
      if (go && !go.work) clearInterval(timer);
      return;
    }
    if (next.terms) {
      nextClick = now + 1500;
      const go = await send('page-terms');
      if (go && !go.work) return clearInterval(timer);
      if (go?.accept) { asked = false; next.terms.click(); }
      return;
    }
    if (next.ask) { nextClick = now + 3000; return ask(next.ask); }
    if (clicks >= MAX_CLICKS) return ask('Press Download on the page');
    clicks++;
    nextClick = now + next.gap;
    // On some sites the first click only triggers an ad; a later one starts the file.
    const go = await send('page-click');
    if (!go?.work) return clearInterval(timer);
    if (next.open) return send('page-open', { url: next.open });
    if (next.go) location.href = next.go; else next.click.click();
  }
})();
