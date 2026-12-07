(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  let api = null;
  let hasMaster = false;

  // ---------- helpers ----------
  let toastTimer;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
  }
  function setMsg(el, text, ok) {
    el.textContent = text || '';
    el.className = 'msg' + (text ? (ok ? ' ok' : ' err') : '');
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = document.createElement('textarea');
      t.value = text; document.body.appendChild(t); t.select();
      document.execCommand('copy'); t.remove();
    }
    toast('Copied to clipboard');
  }

  // ---------- lock screen ----------
  async function setupLock() {
    const s = await api.status();
    hasMaster = s.has_master;
    $('#lock-title').textContent = hasMaster ? 'Unlock your vault' : 'Create your master password';
    $('#lock-sub').textContent = hasMaster
      ? 'Enter your master password to continue.'
      : 'This one password protects everything. There is no way to reset it, so write it down.';
    $('#confirm-field').hidden = hasMaster;
    $('#master2').required = !hasMaster;
    $('#lock-submit').textContent = hasMaster ? 'Unlock' : 'Create vault';
    $('#master').focus();
  }

  $$('.toggle').forEach(btn => btn.addEventListener('click', () => {
    const input = $('#' + btn.dataset.target);
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    btn.textContent = hidden ? 'Hide' : 'Show';
  }));

  $('#lock-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#lock-msg');
    const pw = $('#master').value;
    if (!hasMaster && pw !== $('#master2').value) {
      return setMsg(msg, 'The two passwords do not match.');
    }
    const btn = $('#lock-submit');
    btn.disabled = true;
    setMsg(msg, hasMaster ? 'Checking...' : 'Creating your vault...', true);
    const res = hasMaster ? await api.login(pw) : await api.create_master(pw);
    btn.disabled = false;
    if (!res.ok) return setMsg(msg, res.msg);
    setMsg(msg, '');
    $('#master').value = $('#master2').value = '';
    $('#lock-view').hidden = true;
    $('#app-view').hidden = false;
    show('generate');
  });

  $('#btn-lock').addEventListener('click', async () => {
    await api.lock();
    $('#app-view').hidden = true;
    $('#lock-view').hidden = false;
    $('#gen-out').hidden = $('#upd-out').hidden = true;
    $('#search-results').innerHTML = '';
    await setupLock();
  });
  $('#btn-exit').addEventListener('click', () => api.quit());

  // ---------- navigation ----------
  function show(view) {
    $$('.view').forEach(v => v.hidden = v.id !== 'view-' + view);
    $$('.nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    if (view === 'history') loadHistory();
    if (view === 'update') loadUpdateList();
  }
  $$('.nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));

  // ---------- generate ----------
  $('#gen-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#gen-msg');
    const res = await api.generate(
      $('#gen-usecase').value.trim(),
      $('#gen-length').value,
      $('input[name=mode]:checked').value,
      $('#gen-save').checked
    );
    if (!res.ok) { $('#gen-out').hidden = true; return setMsg(msg, res.msg); }
    $('#gen-pass').textContent = res.password;
    $('#gen-out').hidden = false;
    setMsg(msg, res.msg, true);
  });
  $('#gen-copy').addEventListener('click', () => copy($('#gen-pass').textContent));

  // ---------- search ----------
  $('#search-form').addEventListener('submit', async e => {
    e.preventDefault();
    const list = $('#search-results');
    const msg = $('#search-msg');
    list.innerHTML = '';
    const q = $('#search-q').value.trim();
    if (!q) return setMsg(msg, 'Type a name to search for.');
    const res = await api.search(q);
    if (!res.ok) return setMsg(msg, res.msg);
    setMsg(msg, '');
    res.matches.forEach(m => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      const code = document.createElement('code');
      const showBtn = document.createElement('button');
      const copyBtn = document.createElement('button');
      name.className = 'name'; name.textContent = m.usecase;
      code.textContent = '\u2022'.repeat(10);
      showBtn.className = copyBtn.className = 'secondary';
      showBtn.type = copyBtn.type = 'button';
      showBtn.textContent = 'Show'; copyBtn.textContent = 'Copy';
      showBtn.onclick = () => {
        const reveal = !code.classList.contains('shown');
        code.classList.toggle('shown', reveal);
        code.textContent = reveal ? m.password : '\u2022'.repeat(10);
        showBtn.textContent = reveal ? 'Hide' : 'Show';
      };
      copyBtn.onclick = () => copy(m.password);
      li.append(name, code, showBtn, copyBtn);
      list.appendChild(li);
    });
  });

  // ---------- update ----------
  async function loadUpdateList() {
    const res = await api.entries();
    const sel = $('#upd-select');
    sel.innerHTML = '';
    $('#upd-out').hidden = true;
    if (!res.entries.length) {
      sel.innerHTML = '<option value="">Nothing saved yet</option>';
      return;
    }
    res.entries.forEach(en => {
      const o = document.createElement('option');
      o.value = en.id; o.textContent = en.usecase;
      sel.appendChild(o);
    });
  }
  $('#upd-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#upd-msg');
    const id = $('#upd-select').value;
    if (id === '') return setMsg(msg, 'Save a password first, then you can update it here.');
    const res = await api.update(Number(id), $('input[name=kind]:checked').value);
    if (!res.ok) { $('#upd-out').hidden = true; return setMsg(msg, res.msg); }
    $('#upd-pass').textContent = res.password;
    $('#upd-out').hidden = false;
    setMsg(msg, res.msg, true);
  });
  $('#upd-copy').addEventListener('click', () => copy($('#upd-pass').textContent));

  // ---------- saved list ----------
  async function loadHistory() {
    const res = await api.entries();
    const list = $('#history-list');
    list.innerHTML = '';
    if (!res.entries.length) {
      list.innerHTML = '<li class="empty">Nothing saved yet. Generate a password and tick \u201cSave to vault\u201d.</li>';
      return;
    }
    res.entries.forEach(en => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="name"></span>';
      li.firstChild.textContent = en.usecase;
      list.appendChild(li);
    });
  }

  // ---------- first-run agreement ----------
  function askAgreement() {
    return new Promise(resolve => {
      const dlg = $('#agreement');
      dlg.addEventListener('cancel', e => e.preventDefault());
      $('#agree-yes').onclick = async () => { await api.accept_agreement(); dlg.close(); resolve(); };
      $('#agree-no').onclick = () => api.quit();
      dlg.showModal();
    });
  }

  // ---------- browser preview (no Python): open index.html?preview ----------
  function mockApi() {
    const vault = [{ id: 0, usecase: 'Gmail', password: 'q7Vx2mPz9LrA' }, { id: 1, usecase: 'Roblox', password: 'Kd83nB1s' }];
    const rnd = (n, set) => Array.from({ length: n }, () => set[Math.floor(Math.random() * set.length)]).join('');
    const AN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    return {
      status: async () => ({ has_master: true, agreed: true }),
      accept_agreement: async () => ({ ok: true }),
      create_master: async () => ({ ok: true }),
      login: async pw => pw === 'demo1234' ? { ok: true } : { ok: false, msg: 'Wrong password. 2 attempts left.' },
      lock: async () => ({ ok: true }),
      quit: async () => toast('Exit works inside the real app'),
      entries: async () => ({ ok: true, entries: vault.map(({ id, usecase }) => ({ id, usecase })) }),
      generate: async (usecase, length, mode, save) => {
        if (!usecase) return { ok: false, msg: 'Enter what this password is for.' };
        const n = parseInt(length, 10);
        if (!(n >= 1 && n <= 100)) return { ok: false, msg: 'Length must be a number from 1 to 100.' };
        const password = rnd(n, AN + (mode === 'complex' ? '!@#$%^&*()-_=+[]{};:,.?' : ''));
        if (save) vault.push({ id: vault.length, usecase, password });
        return { ok: true, password, msg: save ? 'Password generated and saved.' : 'Password generated. Not saved.' };
      },
      search: async q => {
        const m = vault.filter(v => v.usecase.toLowerCase().includes(q.toLowerCase()));
        return m.length ? { ok: true, matches: m } : { ok: false, msg: 'No saved password matches that name.' };
      },
      update: async (id, kind) => {
        vault[id].password += kind === 'length' ? rnd(4, AN) : rnd(3, 'ABCDEF!@#$');
        return { ok: true, password: vault[id].password, msg: 'Password updated and saved.' };
      },
    };
  }

  // ---------- start ----------
  async function start(a) {
    api = a;
    const s = await api.status();
    if (!s.agreed) await askAgreement();
    await setupLock();
  }
  if (location.search.includes('preview')) {
    start(mockApi());
  } else if (window.pywebview && window.pywebview.api) {
    start(window.pywebview.api);
  } else {
    window.addEventListener('pywebviewready', () => start(window.pywebview.api));
  }
})();
