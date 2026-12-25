/* Client handover page. The link token stays after "#" (never sent to the web
   host). The passcode, session and passwords live only in memory: nothing is
   written to storage, URLs or the console. All text is set with textContent. */
(function () {
  'use strict';
  var API = 'https://nextos-sentinel.nextafricaai.workers.dev/handover/';
  var KINDS = [['supabase', 'Supabase'], ['github', 'GitHub'], ['hosting', 'Hosting'], ['domain', 'Domains'], ['other', 'Other services'], ['link', 'Useful links'], ['note', 'Notes']];
  var ACCESS = { transferred: 'You own this account', invited: 'You have been invited with your own login', password: 'Sign in with the details below' };
  var HIDE_AFTER = 30000;
  var preview = location.hash === '#preview' && window.parent !== window;
  var session = '', lockTimer = 0;
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(text, fn) { var b = el('button', '', text); b.type = 'button'; b.addEventListener('click', fn); return b; }

  async function call(route, body) {
    var res, out;
    try {
      res = await fetch(API + route, { method: 'POST', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      out = await res.json();
    } catch (e) { throw new Error('Could not connect. Check your internet and try again.'); }
    if (!res.ok || out.ok !== true) { var err = new Error(out.error || 'Something went wrong. Please try again.'); err.state = out.state; err.until = out.until; throw err; }
    return out;
  }

  function lock(message, final) {
    session = ''; clearTimeout(lockTimer);
    $('sections').replaceChildren();
    ['title', 'client', 'note'].forEach(function (id) { $(id).textContent = ''; });
    $('page').hidden = true; $('lock').hidden = false;
    $('lock-form').hidden = !!final;
    $('lock-error').textContent = message || '';
    if (!final) $('passcode').focus();
  }

  // Clipboard access must start inside the tap itself (Safari), so the
  // password is handed over as a promise where that is supported.
  async function copy(getText) {
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': getText().then(function (t) { return new Blob([t], { type: 'text/plain' }); }) })]);
        return;
      } catch (e) { if (e && e.state) throw e; }
    }
    await navigator.clipboard.writeText(await getText());
  }
  function copyButton(label, getText, onError) {
    var b = button(label, async function () {
      b.disabled = true;
      try { await copy(getText); b.textContent = 'Copied'; }
      catch (e) { onError(e); }
      b.disabled = false;
      setTimeout(function () { b.textContent = label; }, 2500);
    });
    return b;
  }

  function secretField(item) {
    var wrap = el('div', 'secret'), value = el('div', 'value', '••••••••••'), row = el('div', 'row'), error = el('p', 'error');
    var known = null, waiting = null, timer = 0;
    error.setAttribute('role', 'alert');
    function fail(e) {
      if (e.state === 'signed-out') return lock(e.message);
      if (e.state === 'unavailable') return lock(e.message, true);
      error.textContent = e.name === 'NotAllowedError' ? 'Copying is blocked here. Tap Reveal and copy it by hand.' : e.message;
    }
    function get() {
      error.textContent = '';
      if (preview) return Promise.reject(new Error('Passwords are not shown in the preview.'));
      if (known !== null) return Promise.resolve(known);
      if (!waiting) waiting = call('reveal', { session: session, item: item.id }).then(function (r) { waiting = null; known = r.secret; forget(); return known; }, function (e) { waiting = null; e.state = e.state || 'failed'; throw e; });
      return waiting;
    }
    function hide() { value.textContent = '••••••••••'; show.textContent = 'Reveal'; show.setAttribute('aria-pressed', 'false'); known = null; clearTimeout(timer); }
    function forget() { clearTimeout(timer); timer = setTimeout(hide, HIDE_AFTER); }
    var show = button('Reveal', async function () {
      if (show.getAttribute('aria-pressed') === 'true') return hide();
      show.disabled = true;
      try { value.textContent = await get(); show.textContent = 'Hide'; show.setAttribute('aria-pressed', 'true'); forget(); } catch (e) { fail(e); }
      show.disabled = false;
    });
    show.setAttribute('aria-pressed', 'false');
    row.append(show, copyButton('Copy password', get, fail));
    wrap.append(value, row, error);
    return wrap;
  }

  function card(item) {
    var c = el('article', 'card'), dl = el('dl');
    function field(name, node) { var dd = el('dd'); dd.append(node); dl.append(el('dt', '', name), dd); }
    c.append(el('h3', '', item.label));
    if (ACCESS[item.access]) c.append(el('div', 'tag ' + item.access, ACCESS[item.access]));
    if (/^https?:\/\//i.test(item.url || '')) {
      var a = el('a', '', item.url); a.href = item.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; field('Link', a);
    }
    if (item.username) {
      var box = el('div'), row = el('div', 'row'), msg = el('p', 'error');
      row.append(copyButton('Copy username', function () { return Promise.resolve(item.username); }, function () { msg.textContent = 'Copying is blocked here. Select it and copy by hand.'; }));
      box.append(el('div', 'value', item.username), row, msg); field('Username', box);
    }
    if (item.has_secret) field('Password', secretField(item));
    if (dl.children.length) c.append(dl);
    if (item.note) c.append(el('p', 'pre soft', item.note));
    return c;
  }

  function show(data) {
    $('title').textContent = data.details.title || 'Your handover page';
    $('client').textContent = 'Prepared by NEXT for ' + (data.details.client_name || 'you') + (data.updated_at ? '. Last updated ' + new Date(data.updated_at).toLocaleDateString([], { dateStyle: 'long' }) : '') + '.';
    $('note').textContent = data.details.note || '';
    var out = [];
    KINDS.forEach(function (k) {
      var items = data.items.filter(function (i) { return i.kind === k[0]; });
      if (items.length) out.push(el('h2', '', k[1]));
      items.forEach(function (i) { out.push(card(i)); });
    });
    if (!out.length) out.push(el('p', 'soft', 'Nothing has been added here yet. Please check again later.'));
    $('sections').replaceChildren.apply($('sections'), out);
    $('lock').hidden = true; $('page').hidden = false; window.scrollTo(0, 0);
  }

  if (preview) {
    $('lock').hidden = true; $('lock-now').disabled = true;
    window.addEventListener('message', function (e) {
      if (e.origin === location.origin && e.source === window.parent && e.data && e.data.handoverPreview) show(e.data.handoverPreview);
    });
    window.parent.postMessage('handover-preview-ready', location.origin);
    return;
  }

  $('form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var code = $('passcode').value;
    $('open').disabled = true; $('open').textContent = 'Opening…'; $('lock-error').textContent = '';
    try {
      var data = await call('open', { token: location.hash.slice(1), passcode: code });
      session = data.session; $('passcode').value = '';
      lockTimer = setTimeout(function () { lock('For your safety this page has locked again. Please enter your passcode.'); }, Math.max(0, data.until - Date.now()));
      show(data);
    } catch (err) {
      if (err.state === 'unavailable' || err.state === 'frozen') lock(err.message, true);
      else {
        var at = err.state === 'locked' && err.until ? ' You can try again at ' + new Date(err.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '.' : '';
        $('lock-error').textContent = err.message + at;
      }
    }
    $('open').disabled = false; $('open').textContent = 'Open my page';
  });
  $('lock-now').addEventListener('click', function () { lock(''); });
  window.addEventListener('hashchange', function () { location.reload(); });
  // Never bring back an unlocked page from the browser's back/forward memory.
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
  if (!/^#[A-Za-z0-9_-]{43}$/.test(location.hash)) lock('This link is incomplete. Please open the full link NEXT sent you.', true);
  else $('passcode').focus();
})();
