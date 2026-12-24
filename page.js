// Runs on fuckingfast.co pages, but only acts in the tab the queue opened.
// It presses the page's own Download button. It never touches a captcha:
// it waits for it to pass, and asks for the person if it doesn't.
(async () => {
  const CLICK_GAP = 2500, MAX_CLICKS = 6, CAPTCHA_GRACE = 10000;
  const send = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch(() => null);

  const hello = await send('page-ready');
  if (!hello?.work) return;

  const visible = el => el.getClientRects().length > 0 && !el.disabled;
  function findButton() {
    const direct = [...document.querySelectorAll('[hx-post*="/go"],[hx-get*="/go"],form[action*="/go"],.link-button')]
      .find(visible);
    if (direct) {
      return direct.matches('form')
        ? direct.querySelector('button:not([type=button]),input[type=submit]') || direct.querySelector('button')
        : direct;
    }
    return [...document.querySelectorAll('button,a,input[type=submit],input[type=button],[role=button]')].find(el => {
      if (!visible(el) || !/^\W*(free\s+|start\s+)?download\b/i.test(el.value || el.textContent)) return false;
      return !el.href || new URL(el.href).hostname.endsWith('fuckingfast.co');
    });
  }
  const captchaPending = () => {
    if (/^just a moment/i.test(document.title)) return true;
    const fields = [...document.querySelectorAll('[name="cf-turnstile-response"]')];
    return fields.length > 0 && fields.every(f => !f.value);
  };

  const status = performance.getEntriesByType('navigation')[0]?.responseStatus || 200;
  if (status === 404 || status === 410) return send('page-dead', { reason: 'File not found' });
  if (status === 429 || status >= 500) return send('page-retry', { reason: `Site returned ${status}` });

  const started = Date.now();
  let clicks = 0, lastClick = 0, captchaSince = 0, asked = false;
  const ask = reason => { if (!asked) { asked = true; send('page-attention', { reason }); } };

  const timer = setInterval(async () => {
    const now = Date.now();
    if (captchaPending()) {
      captchaSince ||= now;
      if (now - captchaSince > CAPTCHA_GRACE) ask('Complete the check on the page');
      return;
    }
    captchaSince = 0;
    if (now - lastClick < CLICK_GAP) return;

    const button = findButton();
    if (!button) {
      if (/file (was |has been )?(not found|deleted|removed)|no longer available/i.test(document.body?.innerText || '')) {
        clearInterval(timer);
        return send('page-dead', { reason: 'File not found' });
      }
      if (now - started > 12000) ask('Download button not found. Press it yourself');
      return;
    }
    if (clicks >= MAX_CLICKS) return ask('Press Download on the page');
    lastClick = now;
    clicks++;
    // First click usually only triggers the ad; a later one starts the file.
    const go = await send('page-click');
    if (go?.work) button.click(); else clearInterval(timer);
  }, 500);
})();
