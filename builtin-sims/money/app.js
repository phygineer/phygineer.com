// Money UI & MCP command handler (offline personal-finance ledger).
(function () {
  'use strict';

  const M = window.MoneyRuntime;
  const STORE_KEY = 'money-ledger-v2';

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props, ...kids) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k in node && typeof v !== 'string') node[k] = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
    return node;
  };

  const TABS = [
    { id: 'overview', label: 'Overview' },
    { id: 'transactions', label: 'Transactions' },
    { id: 'budgets', label: 'Budgets' },
    { id: 'recurring', label: 'Recurring' },
    { id: 'splits', label: 'Shared' },
    { id: 'accounts', label: 'Accounts' },
    { id: 'currencies', label: 'Currencies' },
  ];

  let ledger = M.createStarterState('USD');
  const ui = {
    tab: 'overview',
    month: M.currentMonth(),
    currency: 'USD',
    showAllRates: false,
    filters: { search: '', account_id: '', kind: '', category: '', sort: 'date_desc' },
  };

  const navEl = $('#nav-tabs');
  const sideEl = $('#sidebar');
  const stageEl = $('#main-stage');
  const monthIn = $('#month-picker');
  const curSel = $('#currency-picker');
  const modalBg = $('#modal-backdrop');
  const modalCard = $('#modal-card');

  async function saveLedger() {
    try {
      if (window.Phy?.store?.set) {
        await window.Phy.store.set(STORE_KEY, JSON.stringify(ledger));
      }
    } catch { /* ignore storage errors */ }
  }

  async function loadLedger() {
    try {
      if (window.Phy?.store?.get) {
        const raw = await window.Phy.store.get(STORE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.accounts) && Array.isArray(parsed.transactions)) {
            ledger = { ...M.createEmptyState(), ...parsed };
            const base = ledger.baseCurrency || 'USD';
            const activeCors = [...new Set(ledger.accounts.filter((a) => !a.archived).map((a) => a.currency))];
            if (activeCors.length === 0) ui.currency = base;
            else if (activeCors.length === 1 && activeCors[0] === base) ui.currency = base;
            else ui.currency = 'ALL';
          }
        }
      }
    } catch { /* start with starter ledger */ }
  }

  function mutate(fn) {
    const out = fn();
    void saveLedger();
    renderAll();
    return out;
  }

  function applyDefaultCurrency(currency) {
    mutate(() => {
      M.setBaseCurrency(ledger, currency);
      const activeCors = [...new Set(ledger.accounts.filter((a) => !a.archived).map((a) => a.currency))];
      if (activeCors.length === 0 || (activeCors.length === 1 && activeCors[0] === currency)) {
        ui.currency = currency;
      } else {
        ui.currency = 'ALL';
      }
    });
  }

  function openModal(contentNodes) {
    modalCard.innerHTML = '';
    for (const n of contentNodes.flat().filter(Boolean)) modalCard.append(n);
    modalBg.hidden = false;
  }
  function closeModal() { modalBg.hidden = true; modalCard.innerHTML = ''; }
  modalBg.addEventListener('click', (e) => { if (e.target === modalBg) closeModal(); });

  function field(labelTxt, control) {
    return el('div', { class: 'field' }, el('label', { text: labelTxt }), control);
  }

  // ── New / Edit Entry Modal ─────────────────────────────────────────────────

  function showEntryModal() {
    const activeAccounts = ledger.accounts.filter((a) => !a.archived);
    if (!activeAccounts.length) {
      ui.tab = 'accounts';
      renderAll();
      return;
    }
    const kindSel = el('select', { class: 'input' }, [
      el('option', { value: 'expense', text: 'Expense' }),
      el('option', { value: 'income', text: 'Income' }),
      el('option', { value: 'transfer', text: 'Transfer' }),
    ]);
    const defaultAcc = activeAccounts.find((a) => a.currency === ui.currency) || activeAccounts[0];
    const accSel = el('select', { class: 'input' }, activeAccounts.map((a) =>
      el('option', { value: a.id, text: `${a.name} (${a.currency})`, selected: a.id === defaultAcc.id }),
    ));
    const defaultTo = activeAccounts.find((a) => a.id !== defaultAcc.id) || activeAccounts[0];
    const toSel = el('select', { class: 'input' }, activeAccounts.map((a) =>
      el('option', { value: a.id, text: `${a.name} (${a.currency})`, selected: a.id === defaultTo.id }),
    ));
    const toWrap = field('To account', toSel);
    toWrap.hidden = true;

    const amtIn = el('input', { class: 'input', placeholder: '0.00', inputmode: 'decimal' });
    const amtLabel = el('label', { text: `Amount (${defaultAcc.currency})` });
    const amtField = el('div', { class: 'field' }, amtLabel, amtIn);

    const toAmtIn = el('input', { class: 'input', placeholder: '0.00', inputmode: 'decimal' });
    const toAmtLabel = el('label', { text: 'Received amount' });
    const fxHint = el('div', { class: 'fx-hint' });
    const fxWrap = el('div', { class: 'field', hidden: true }, toAmtLabel, toAmtIn, fxHint);
    let userEditedToAmt = false;

    const dateIn = el('input', { class: 'input', type: 'date', value: M.todayIso() });
    const descIn = el('input', { class: 'input', placeholder: 'Description (e.g. Groceries)' });
    const merchIn = el('input', { class: 'input', placeholder: 'Merchant (optional)' });
    const catSel = el('select', { class: 'input' }, M.CATEGORIES.map((c) => el('option', { value: c, text: c })));
    const notesIn = el('input', { class: 'input', placeholder: 'Notes (optional)' });
    const splitPerson = el('input', { class: 'input', placeholder: 'Split with (name, optional)' });
    const splitAmt = el('input', { class: 'input', placeholder: 'Their share (optional)' });
    const splitWrap = el('div', { class: 'row-2' }, field('Split person', splitPerson), field('Their share', splitAmt));
    const errBox = el('div', { class: 'err-box', hidden: true });

    const syncCurrencyFields = () => {
      const fromAcc = activeAccounts.find((a) => a.id === accSel.value) || activeAccounts[0];
      const toAcc = activeAccounts.find((a) => a.id === toSel.value) || activeAccounts[0];
      const isTransfer = kindSel.value === 'transfer';
      const isCross = isTransfer && fromAcc.currency !== toAcc.currency;
      amtLabel.textContent = isCross ? `Amount sent (${fromAcc.currency})` : `Amount (${fromAcc.currency})`;
      toWrap.hidden = !isTransfer;
      splitWrap.hidden = kindSel.value !== 'expense';
      fxWrap.hidden = !isCross;
      if (isCross) {
        toAmtLabel.textContent = `Amount received (${toAcc.currency})`;
        const rate = M.getExchangeRate(ledger, fromAcc.currency, toAcc.currency);
        if (!userEditedToAmt && amtIn.value.trim()) {
          try {
            const srcMinor = M.parseMinor(amtIn.value, fromAcc.currency);
            const dstMinor = M.convertMinor(ledger, srcMinor, fromAcc.currency, toAcc.currency);
            toAmtIn.value = M.minorToDecimal(dstMinor, toAcc.currency);
          } catch { /* ignore partial input */ }
        }
        let effRate = rate;
        if (amtIn.value.trim() && toAmtIn.value.trim()) {
          const sNum = Number(amtIn.value);
          const dNum = Number(toAmtIn.value);
          if (Number.isFinite(sNum) && sNum > 0 && Number.isFinite(dNum) && dNum > 0) effRate = dNum / sNum;
        }
        fxHint.textContent = `Rate: 1 ${fromAcc.currency} = ${effRate.toFixed(4)} ${toAcc.currency}`;
      }
    };

    kindSel.addEventListener('change', () => { userEditedToAmt = false; syncCurrencyFields(); });
    accSel.addEventListener('change', () => { userEditedToAmt = false; syncCurrencyFields(); });
    toSel.addEventListener('change', () => { userEditedToAmt = false; syncCurrencyFields(); });
    amtIn.addEventListener('input', () => { syncCurrencyFields(); });
    toAmtIn.addEventListener('input', () => { userEditedToAmt = true; syncCurrencyFields(); });

    const submit = () => {
      try {
        const acc = activeAccounts.find((a) => a.id === accSel.value);
        const toAcc = activeAccounts.find((a) => a.id === toSel.value);
        const amount_minor = M.parseMinor(amtIn.value, acc.currency);
        let to_amount_minor = null;
        if (kindSel.value === 'transfer' && toAcc && toAcc.currency !== acc.currency) {
          to_amount_minor = M.parseMinor(toAmtIn.value, toAcc.currency);
        }
        const splits = [];
        if (kindSel.value === 'expense' && splitPerson.value.trim() && splitAmt.value.trim()) {
          splits.push({ person: splitPerson.value.trim(), amount_minor: M.parseMinor(splitAmt.value, acc.currency) });
        }
        mutate(() => M.createTransaction(ledger, {
          account_id: acc.id,
          to_account_id: kindSel.value === 'transfer' ? toSel.value : null,
          to_amount_minor,
          kind: kindSel.value,
          amount_minor,
          date: dateIn.value,
          description: descIn.value,
          merchant: merchIn.value,
          category: catSel.value,
          notes: notesIn.value,
          splits,
        }));
        closeModal();
      } catch (e) {
        errBox.textContent = e.message;
        errBox.hidden = false;
      }
    };

    openModal([
      el('h2', { text: 'New entry', style: 'margin:0;font-size:16px' }),
      el('div', { class: 'row-2' }, field('Type', kindSel), field('Date', dateIn)),
      el('div', { class: 'row-2' }, field('Account', accSel), amtField),
      toWrap,
      fxWrap,
      field('Description', descIn),
      el('div', { class: 'row-2' }, field('Category', catSel), field('Merchant', merchIn)),
      splitWrap,
      field('Notes', notesIn),
      errBox,
      el('div', { class: 'modal-actions' },
        el('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: closeModal }),
        el('button', { type: 'button', class: 'btn-primary', text: 'Save entry', onclick: submit }),
      ),
    ]);
  }

  // ── Trend Canvas Renderer ──────────────────────────────────────────────────

  function drawTrendChart(canvas, trend) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width || 440));
    const h = Math.max(180, Math.round(rect.height || 220));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cs = getComputedStyle(document.documentElement);
    const muted = cs.getPropertyValue('--ink-2').trim() || '#64748b';
    const grid = 'rgba(148,163,184,0.22)';

    const pad = { l: 14, r: 14, t: 16, b: 28 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const maxV = Math.max(1, ...trend.flatMap((t) => [t.income_minor, t.expense_minor]));

    ctx.strokeStyle = grid;
    ctx.beginPath(); ctx.moveTo(pad.l, pad.t + ph); ctx.lineTo(pad.l + pw, pad.t + ph); ctx.stroke();

    const groupW = pw / Math.max(1, trend.length);
    const barW = Math.min(22, groupW * 0.32);
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';

    trend.forEach((t, i) => {
      const cx = pad.l + groupW * (i + 0.5);
      const ih = (t.income_minor / maxV) * (ph - 8);
      const eh = (t.expense_minor / maxV) * (ph - 8);
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(cx - barW - 2, pad.t + ph - ih, barW, ih);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(cx + 2, pad.t + ph - eh, barW, eh);
      ctx.fillStyle = muted;
      ctx.fillText(t.month.slice(5), cx, pad.t + ph + 16);
    });
  }

  // ── Sidebar & Header ───────────────────────────────────────────────────────

  function renderHeader() {
    navEl.innerHTML = '';
    for (const t of TABS) {
      navEl.append(el('button', {
        type: 'button', role: 'tab', 'aria-selected': String(ui.tab === t.id),
        class: `nav-tab${ui.tab === t.id ? ' active' : ''}`,
        text: t.label,
        onclick: () => { ui.tab = t.id; renderAll(); },
      }));
    }
    monthIn.value = ui.month;
    const baseCur = ledger.baseCurrency || 'USD';
    const activeSet = new Set(ledger.accounts.filter((a) => !a.archived).map((a) => a.currency));
    const allCurs = Object.keys(M.CURRENCIES);
    const activeCurs = allCurs.filter((c) => activeSet.has(c));
    const otherCurs = allCurs.filter((c) => !activeSet.has(c));

    curSel.innerHTML = '';
    curSel.append(el('option', {
      value: 'ALL',
      text: `All currencies (→ ${baseCur})`,
      selected: ui.currency === 'ALL',
    }));
    if (activeCurs.length) {
      curSel.append(el('optgroup', { label: 'Your accounts' },
        activeCurs.map((c) => el('option', { value: c, text: c, selected: c === ui.currency })),
      ));
    }
    if (otherCurs.length) {
      curSel.append(el('optgroup', { label: 'Other currencies' },
        otherCurs.map((c) => el('option', { value: c, text: c, selected: c === ui.currency })),
      ));
    }
  }

  function renderSidebar() {
    const accounts = M.computeAccountBalances(ledger).filter((a) => !a.archived);
    const baseCur = ledger.baseCurrency || 'USD';
    const targetCur = ui.currency === 'ALL' ? baseCur : ui.currency;
    const defaultCurSel = el('select', {
      class: 'input',
      'aria-label': 'Default currency',
      style: 'width:100%',
      onchange: (e) => applyDefaultCurrency(e.target.value),
    }, Object.keys(M.CURRENCIES).map((c) => el('option', { value: c, text: c, selected: c === baseCur })));

    sideEl.innerHTML = '';
    sideEl.append(
      el('div', { class: 'side-sec' },
        el('h3', { text: 'Default currency' }),
        defaultCurSel,
      ),
      el('div', { class: 'side-sec' },
        el('h3', { text: 'Accounts' }),
        accounts.length
          ? accounts.map((a) => {
              const converted = a.currency !== targetCur;
              const displayMinor = converted
                ? M.convertMinor(ledger, a.balance_minor, a.currency, targetCur)
                : a.balance_minor;
              return el('div', {
                class: `acc-row${ui.tab === 'transactions' && ui.filters.account_id === a.id ? ' active' : ''}`,
                onclick: () => {
                  ui.tab = 'transactions';
                  const togglingOff = ui.filters.account_id === a.id;
                  ui.filters.account_id = togglingOff ? '' : a.id;
                  if (!togglingOff && ui.currency !== 'ALL' && ui.currency !== a.currency) {
                    ui.currency = a.currency;
                  }
                  renderAll();
                },
              },
              el('span', { class: 'acc-name' },
                a.name,
                converted ? el('span', { class: 'cur-pill', text: a.currency }) : null,
              ),
              el('span', { class: 'acc-bal-wrap' },
                el('span', { class: `acc-bal ${displayMinor < 0 ? 'neg' : 'pos'}`, text: M.formatMoney(displayMinor, targetCur) }),
                converted ? el('span', { class: 'acc-bal-sub', text: M.formatMoney(a.balance_minor, a.currency) }) : null,
              ));
            })
          : el('div', { style: 'font-size:12px;color:var(--ink-2)', text: 'No active accounts.' }),
      ),
      el('div', { class: 'side-sec' },
        el('h3', { text: 'Quick views' }),
        [
          { label: 'All this month', apply: () => { ui.tab = 'transactions'; ui.filters = { search: '', account_id: '', kind: '', category: '', sort: 'date_desc' }; } },
          { label: 'Expenses only', apply: () => { ui.tab = 'transactions'; ui.filters = { ...ui.filters, kind: 'expense' }; } },
          { label: 'Income only', apply: () => { ui.tab = 'transactions'; ui.filters = { ...ui.filters, kind: 'income' }; } },
          { label: 'Uncategorized', apply: () => { ui.tab = 'transactions'; ui.filters = { ...ui.filters, category: 'Other' }; } },
          { label: 'Exchange rates', apply: () => { ui.tab = 'currencies'; } },
        ].map((q) => el('div', { class: 'acc-row', onclick: () => { q.apply(); renderAll(); } }, el('span', { text: q.label }))),
      ),
    );
  }

  // ── Main Views ─────────────────────────────────────────────────────────────

  function renderOverview() {
    const ov = M.getOverview(ledger, ui.month, ui.currency);
    const dispCur = ov.display_currency || ov.currency;
    const isApprox = Boolean(ov.converted && ov.by_currency && ov.by_currency.length > 1);
    const fmt = (minor) => `${isApprox ? '≈ ' : ''}${M.formatMoney(minor, dispCur)}`;
    const ins = M.findInsights(ledger);
    const trendCanvas = el('canvas', { class: 'trend-canvas' });

    const catList = ov.categories.length
      ? ov.categories.map((c) => {
          const pct = ov.expense_minor ? Math.round((c.amount_minor / ov.expense_minor) * 100) : 0;
          return el('div', {},
            el('div', { style: 'display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px' },
              el('span', { text: c.category }),
              el('span', { text: `${fmt(c.amount_minor)} (${pct}%)` }),
            ),
            el('div', { class: 'prog-track' }, el('div', { class: 'prog-fill', style: `width:${pct}%` })),
          );
        })
      : [el('div', { style: 'font-size:13px;color:var(--ink-2)', text: 'No expenses recorded for this month.' })];

    const byCurCard = ov.converted && ov.by_currency && ov.by_currency.length > 1
      ? el('section', { class: 'card' },
          el('div', { class: 'card-head' },
            el('h2', { text: `Balances by currency (combined in ${dispCur})` }),
            el('button', { type: 'button', class: 'btn', text: 'Edit rates', onclick: () => { ui.tab = 'currencies'; renderAll(); } }),
          ),
          el('table', { class: 'tbl' },
            el('thead', {}, el('tr', {},
              el('th', { text: 'Currency' }),
              el('th', { style: 'text-align:right', text: 'Balance' }),
              el('th', { style: 'text-align:right', text: 'Income' }),
              el('th', { style: 'text-align:right', text: 'Spent' }),
              el('th', { style: 'text-align:right', text: `In ${dispCur}` }),
            )),
            el('tbody', {}, ov.by_currency.map((row) => el('tr', {
              style: 'cursor:pointer',
              title: `Filter to ${row.currency}`,
              onclick: () => { ui.currency = row.currency; renderAll(); },
            },
              el('td', {}, el('span', { class: 'badge', text: row.currency })),
              el('td', { class: 'amt', text: M.formatMoney(row.balance_minor, row.currency) }),
              el('td', { class: 'amt income', text: M.formatMoney(row.income_minor, row.currency) }),
              el('td', { class: 'amt expense', text: M.formatMoney(row.expense_minor, row.currency) }),
              el('td', { class: 'amt', text: M.formatMoney(M.convertMinor(ledger, row.balance_minor, row.currency, dispCur), dispCur) }),
            ))),
          ),
        )
      : null;

    const insightCards = [];
    for (const tm of ins.transfer_matches) {
      insightCards.push(el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px' },
        el('span', { text: `Possible transfer pair: ${M.formatMoney(tm.amount_minor, tm.currency)} on ${tm.expense_date}` }),
        el('button', { type: 'button', class: 'btn', text: 'Merge transfer', onclick: () => mutate(() => M.mergeTransfer(ledger, tm.expense_id, tm.income_id)) }),
      ));
    }
    if (ins.duplicates.length) {
      insightCards.push(el('div', { style: 'font-size:12.5px', text: `${ins.duplicates.length} likely duplicate transaction group(s) detected.` }));
    }
    if (ins.subscriptions.length) {
      insightCards.push(el('div', { style: 'font-size:12.5px', text: `${ins.subscriptions.length} repeating charge(s): ${ins.subscriptions.slice(0, 3).map((s) => s.description).join(', ')}.` }));
    }

    stageEl.innerHTML = '';
    stageEl.append(...[
      el('div', { class: 'kpi-grid' },
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Recorded balance' }), el('div', { class: 'kpi-val', text: fmt(ov.balance_minor) })),
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Income' }), el('div', { class: 'kpi-val', style: 'color:#16a34a', text: fmt(ov.income_minor) })),
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Spent' }), el('div', { class: 'kpi-val', style: 'color:#ef4444', text: fmt(ov.expense_minor) })),
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Net cash flow' }), el('div', { class: 'kpi-val', text: fmt(ov.net_minor) })),
      ),
      byCurCard,
      insightCards.length ? el('section', { class: 'card' }, el('h2', { text: 'Insights' }), ...insightCards) : null,
      el('div', { class: 'two-col' },
        el('section', { class: 'card' }, el('h2', { text: 'Spending by category' }), ...catList),
        el('section', { class: 'card' }, el('h2', { text: `6-month income vs spending (${dispCur})` }), trendCanvas),
      ),
    ].filter(Boolean));
    requestAnimationFrame(() => drawTrendChart(trendCanvas, ov.trend));
  }

  function renderTransactions() {
    const res = M.listTransactions(ledger, {
      ...ui.filters,
      month: ui.month,
      currency: ui.currency,
    });
    const accMap = new Map(ledger.accounts.map((a) => [a.id, a.name]));

    const searchIn = el('input', {
      class: 'input search-in', value: ui.filters.search, placeholder: 'Search description, merchant, notes...',
      oninput: (e) => { ui.filters.search = e.target.value; renderTransactions(); },
    });
    const kindSel = el('select', { class: 'input', onchange: (e) => { ui.filters.kind = e.target.value; renderTransactions(); } }, [
      el('option', { value: '', text: 'All types', selected: !ui.filters.kind }),
      el('option', { value: 'expense', text: 'Expense', selected: ui.filters.kind === 'expense' }),
      el('option', { value: 'income', text: 'Income', selected: ui.filters.kind === 'income' }),
      el('option', { value: 'transfer', text: 'Transfer', selected: ui.filters.kind === 'transfer' }),
    ]);
    const catSel = el('select', { class: 'input', onchange: (e) => { ui.filters.category = e.target.value; renderTransactions(); } }, [
      el('option', { value: '', text: 'All categories', selected: !ui.filters.category }),
      ...M.CATEGORIES.map((c) => el('option', { value: c, text: c, selected: ui.filters.category === c })),
    ]);

    const rows = res.items.map((tx) => {
      const sign = tx.kind === 'expense' ? '-' : tx.kind === 'income' ? '+' : '';
      const isCrossTransfer = tx.kind === 'transfer' && tx.to_currency && tx.to_currency !== tx.currency && tx.to_amount_minor != null;
      const amtText = isCrossTransfer
        ? `${M.formatMoney(tx.amount_minor, tx.currency)} → ${M.formatMoney(tx.to_amount_minor, tx.to_currency)}`
        : `${sign}${M.formatMoney(tx.amount_minor, tx.currency)}`;
      const accText = tx.kind === 'transfer' && tx.to_account_id
        ? `${accMap.get(tx.account_id) || ''} → ${accMap.get(tx.to_account_id) || ''}`
        : (accMap.get(tx.account_id) || '');
      return el('tr', {},
        el('td', { text: tx.date }),
        el('td', {}, el('strong', { text: tx.description }), tx.merchant ? el('div', { style: 'font-size:11.5px;color:var(--ink-2)', text: tx.merchant }) : null),
        el('td', {}, el('span', { class: 'badge', text: tx.category })),
        el('td', { text: accText }),
        el('td', { class: `amt ${tx.kind}`, text: amtText }),
        el('td', {}, el('button', { type: 'button', class: 'btn-danger', text: 'Delete', onclick: () => { try { mutate(() => M.deleteTransaction(ledger, tx.id)); } catch (e) { alert(e.message); } } })),
      );
    });

    const totalLine = res.totals.map((t) =>
      `${t.currency}: +${M.formatMoney(t.income_minor, t.currency)} / -${M.formatMoney(t.expense_minor, t.currency)} (${t.count} entries)`,
    ).join(' · ') || '0 matching entries';

    stageEl.innerHTML = '';
    stageEl.append(
      el('section', { class: 'card' },
        el('div', { class: 'filter-bar' }, searchIn, kindSel, catSel,
          el('button', {
            type: 'button', class: 'btn', text: 'Export CSV',
            onclick: () => {
              const csv = M.exportCsv(ledger, { ...ui.filters, month: ui.month, currency: ui.currency });
              const blob = new Blob([csv], { type: 'text/csv' });
              const url = URL.createObjectURL(blob);
              el('a', { href: url, download: `money-${ui.month}.csv` }).click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            },
          }),
        ),
        el('div', { style: 'font-size:12px;color:var(--ink-2)', text: totalLine }),
        el('table', { class: 'tbl' },
          el('thead', {}, el('tr', {}, el('th', { text: 'Date' }), el('th', { text: 'Description' }), el('th', { text: 'Category' }), el('th', { text: 'Account' }), el('th', { style: 'text-align:right', text: 'Amount' }), el('th', { text: '' }))),
          el('tbody', {}, rows.length ? rows : [el('tr', {}, el('td', { colspan: 6, style: 'text-align:center;color:var(--ink-2);padding:20px', text: 'No matching transactions.' }))]),
        ),
      ),
    );
  }

  function renderBudgets() {
    const ov = M.getOverview(ledger, ui.month, ui.currency);
    const defaultBudgetCur = ui.currency === 'ALL' ? (ledger.baseCurrency || 'USD') : ui.currency;
    const catSel = el('select', { class: 'input' }, M.CATEGORIES.map((c) => el('option', { value: c, text: c })));
    const curPick = el('select', { class: 'input' }, Object.keys(M.CURRENCIES).map((c) => el('option', { value: c, text: c, selected: c === defaultBudgetCur })));
    const amtIn = el('input', { class: 'input', placeholder: 'Monthly limit' });
    const addBtn = el('button', {
      type: 'button', class: 'btn-primary', text: 'Set budget',
      onclick: () => {
        try {
          const targetCur = ui.currency === 'ALL' ? curPick.value : ui.currency;
          const amt = M.parseMinor(amtIn.value, targetCur);
          mutate(() => M.setBudget(ledger, { month: ui.month, currency: targetCur, category: catSel.value, amount_minor: amt }));
        } catch (e) { alert(e.message); }
      },
    });

    stageEl.innerHTML = '';
    stageEl.append(
      el('section', { class: 'card' },
        el('h2', { text: `Set budget (${ui.month}${ui.currency === 'ALL' ? '' : ` · ${ui.currency}`})` }),
        el('div', { class: 'filter-bar' }, catSel, ui.currency === 'ALL' ? curPick : null, amtIn, addBtn),
      ),
      el('section', { class: 'card' },
        el('h2', { text: 'Category limits' }),
        ov.budgets.length
          ? ov.budgets.map((b) => {
              const pct = Math.min(100, Math.round((b.spent_minor / b.amount_minor) * 100));
              const over = b.spent_minor > b.amount_minor;
              return el('div', {},
                el('div', { style: 'display:flex;justify-content:space-between;align-items:center;font-size:13px;margin-bottom:5px' },
                  el('span', { style: 'display:flex;align-items:center;gap:6px' },
                    el('strong', { text: b.category }),
                    ui.currency === 'ALL' ? el('span', { class: 'badge', text: b.currency }) : null,
                  ),
                  el('div', { style: 'display:flex;align-items:center;gap:10px' },
                    el('span', { text: `${M.formatMoney(b.spent_minor, b.currency)} / ${M.formatMoney(b.amount_minor, b.currency)}` }),
                    el('button', { type: 'button', class: 'btn-danger', text: 'Remove', onclick: () => mutate(() => M.deleteBudget(ledger, b.id)) }),
                  ),
                ),
                el('div', { class: 'prog-track' }, el('div', { class: `prog-fill${over ? ' over' : ''}`, style: `width:${pct}%` })),
              );
            })
          : el('div', { style: 'font-size:13px;color:var(--ink-2)', text: 'No budgets set for this month.' }),
      ),
    );
  }

  function renderRecurring() {
    const activeAccounts = ledger.accounts.filter((a) => !a.archived && (ui.currency === 'ALL' || a.currency === ui.currency));
    const accSel = el('select', { class: 'input' }, activeAccounts.map((a) => el('option', { value: a.id, text: `${a.name} (${a.currency})` })));
    const descIn = el('input', { class: 'input', placeholder: 'Bill or subscription name' });
    const amtIn = el('input', { class: 'input', placeholder: 'Amount' });
    const freqSel = el('select', { class: 'input' }, M.FREQUENCIES.map((f) => el('option', { value: f, text: f })));
    const dateIn = el('input', { class: 'input', type: 'date', value: M.todayIso() });

    const list = ui.currency === 'ALL' ? ledger.recurring : ledger.recurring.filter((r) => r.currency === ui.currency);
    stageEl.innerHTML = '';
    stageEl.append(
      el('section', { class: 'card' },
        el('h2', { text: 'Add recurring schedule' }),
        el('div', { class: 'filter-bar' }, descIn, amtIn, accSel, freqSel, dateIn,
          el('button', {
            type: 'button', class: 'btn-primary', text: 'Add',
            onclick: () => {
              try {
                if (!activeAccounts.length) throw new Error('Create an account in this currency first.');
                const acc = activeAccounts.find((a) => a.id === accSel.value);
                const amt = M.parseMinor(amtIn.value, acc.currency);
                mutate(() => M.createRecurring(ledger, { account_id: acc.id, description: descIn.value, amount_minor: amt, frequency: freqSel.value, next_date: dateIn.value }));
              } catch (e) { alert(e.message); }
            },
          }),
        ),
      ),
      el('section', { class: 'card' },
        el('h2', { text: 'Scheduled bills & income' }),
        list.length
          ? el('table', { class: 'tbl' },
              el('thead', {}, el('tr', {}, el('th', { text: 'Description' }), el('th', { text: 'Frequency' }), el('th', { text: 'Next date' }), el('th', { style: 'text-align:right', text: 'Amount' }), el('th', { text: '' }))),
              el('tbody', {}, list.map((r) => el('tr', {},
                el('td', { text: r.description }),
                el('td', { text: r.frequency }),
                el('td', { text: r.next_date }),
                el('td', { class: `amt ${r.kind}`, text: M.formatMoney(r.amount_minor, r.currency) }),
                el('td', { style: 'display:flex;gap:6px;justify-content:flex-end' },
                  el('button', { type: 'button', class: 'btn', text: 'Record now', onclick: () => mutate(() => M.recordRecurring(ledger, r.id)) }),
                  el('button', { type: 'button', class: 'btn-danger', text: 'Delete', onclick: () => mutate(() => M.deleteRecurring(ledger, r.id)) }),
                ),
              ))),
            )
          : el('div', { style: 'font-size:13px;color:var(--ink-2)', text: 'No recurring schedules yet.' }),
      ),
    );
  }

  function renderSplits() {
    const list = ui.currency === 'ALL' ? ledger.splits : ledger.splits.filter((s) => s.currency === ui.currency);
    stageEl.innerHTML = '';
    stageEl.append(
      el('section', { class: 'card' },
        el('h2', { text: 'Shared expenses & repayments' }),
        list.length
          ? el('table', { class: 'tbl' },
              el('thead', {}, el('tr', {}, el('th', { text: 'Person' }), el('th', { text: 'Expense' }), el('th', { text: 'Status' }), el('th', { style: 'text-align:right', text: 'Share' }), el('th', { text: '' }))),
              el('tbody', {}, list.map((sp) => el('tr', {},
                el('td', { text: sp.person }),
                el('td', { text: sp.description }),
                el('td', {}, el('span', { class: 'badge', text: sp.settled ? 'Settled' : 'Owed' })),
                el('td', { class: 'amt', text: M.formatMoney(sp.amount_minor, sp.currency) }),
                el('td', { style: 'text-align:right' },
                  sp.settled
                    ? el('button', { type: 'button', class: 'btn', text: 'Undo', onclick: () => mutate(() => M.undoSettlement(ledger, sp.id)) })
                    : el('button', {
                        type: 'button', class: 'btn-primary', text: 'Record repayment',
                        onclick: () => {
                          const matchAcc = ledger.accounts.find((a) => !a.archived && a.currency === sp.currency);
                          if (!matchAcc) { alert(`Create an active ${sp.currency} account first.`); return; }
                          mutate(() => M.settleSplit(ledger, sp.id, matchAcc.id));
                        },
                      }),
                ),
              ))),
            )
          : el('div', { style: 'font-size:13px;color:var(--ink-2)', text: 'No shared expenses yet. Add a split when creating an expense.' }),
      ),
    );
  }

  function renderAccounts() {
    const accounts = M.computeAccountBalances(ledger);
    const nameIn = el('input', { class: 'input', placeholder: 'Account name' });
    const defaultAccCur = ledger.baseCurrency || 'USD';
    const curIn = el('select', { class: 'input' }, Object.keys(M.CURRENCIES).map((c) => el('option', { value: c, text: c, selected: c === defaultAccCur })));
    const kindIn = el('select', { class: 'input' }, M.ACCOUNT_KINDS.map((k) => el('option', { value: k, text: k })));
    const openIn = el('input', { class: 'input', placeholder: 'Opening balance (0)' });

    const impAccSel = el('select', { class: 'input' }, accounts.filter((a) => !a.archived).map((a) => el('option', { value: a.id, text: `${a.name} (${a.currency})` })));
    const csvFileIn = el('input', { type: 'file', accept: '.csv,.tsv,text/csv,text/tab-separated-values', hidden: true });
    const jsonFileIn = el('input', { type: 'file', accept: '.json,application/json', hidden: true });

    csvFileIn.addEventListener('change', async () => {
      const f = csvFileIn.files?.[0];
      if (!f || !impAccSel.value) return;
      try {
        const text = await f.text();
        const preview = M.previewCsvImport(ledger, { account_id: impAccSel.value, csv_text: text });
        const { imported } = mutate(() => M.commitCsvImport(ledger, { account_id: impAccSel.value, rows: preview.rows }));
        alert(`Imported ${imported} entries (${preview.duplicates} duplicate(s) skipped, ${preview.errors} error(s)).`);
      } catch (e) { alert(e.message); }
      csvFileIn.value = '';
    });

    jsonFileIn.addEventListener('change', async () => {
      const f = jsonFileIn.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        if (!Array.isArray(parsed.accounts) || !Array.isArray(parsed.transactions)) throw new Error('Invalid backup JSON.');
        mutate(() => { ledger = { ...M.createEmptyState(), ...parsed }; });
        alert('Backup restored.');
      } catch (e) { alert(e.message); }
      jsonFileIn.value = '';
    });

    stageEl.innerHTML = '';
    stageEl.append(
      el('section', { class: 'card' },
        el('h2', { text: 'Add account' }),
        el('div', { class: 'filter-bar' }, nameIn, curIn, kindIn, openIn,
          el('button', {
            type: 'button', class: 'btn-primary', text: 'Create',
            onclick: () => {
              try {
                const ob = openIn.value.trim() ? M.parseMinor(openIn.value, curIn.value, { signed: true, allowZero: true }) : 0;
                mutate(() => M.createAccount(ledger, { name: nameIn.value, currency: curIn.value, kind: kindIn.value, opening_balance_minor: ob }));
                const activeCurs = new Set(ledger.accounts.filter((a) => !a.archived).map((a) => a.currency));
                ui.currency = activeCurs.size > 1 ? 'ALL' : curIn.value;
                renderAll();
              } catch (e) { alert(e.message); }
            },
          }),
        ),
      ),
      el('section', { class: 'card' },
        el('h2', { text: 'All accounts' }),
        el('table', { class: 'tbl' },
          el('thead', {}, el('tr', {}, el('th', { text: 'Name' }), el('th', { text: 'Kind' }), el('th', { text: 'Currency' }), el('th', { style: 'text-align:right', text: 'Balance' }), el('th', { text: '' }))),
          el('tbody', {}, accounts.map((a) => el('tr', {},
            el('td', { text: a.name + (a.archived ? ' (archived)' : '') }),
            el('td', { text: a.kind }),
            el('td', { text: a.currency }),
            el('td', { class: 'amt', text: M.formatMoney(a.balance_minor, a.currency) }),
            el('td', { style: 'text-align:right' }, el('button', {
              type: 'button', class: 'btn', text: a.archived ? 'Unarchive' : 'Archive',
              onclick: () => mutate(() => M.updateAccount(ledger, a.id, { archived: !a.archived })),
            })),
          ))),
        ),
      ),
      el('section', { class: 'card' },
        el('h2', { text: 'Import CSV & Backup' }),
        el('div', { class: 'filter-bar' },
          impAccSel,
          el('button', { type: 'button', class: 'btn', text: 'Import CSV statement', onclick: () => csvFileIn.click() }),
          el('button', {
            type: 'button', class: 'btn', text: 'Download JSON backup',
            onclick: () => {
              const blob = new Blob([JSON.stringify(ledger, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              el('a', { href: url, download: `money-backup-${M.todayIso()}.json` }).click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            },
          }),
          el('button', { type: 'button', class: 'btn', text: 'Restore JSON backup', onclick: () => jsonFileIn.click() }),
          csvFileIn, jsonFileIn,
        ),
      ),
    );
  }

  function renderCurrencies() {
    const baseCur = ledger.baseCurrency || 'USD';
    const allCurs = Object.keys(M.CURRENCIES);
    const activeSet = new Set(ledger.accounts.map((a) => a.currency));
    const { rates, custom } = M.getExchangeRates(ledger, baseCur);

    const baseSel = el('select', {
      class: 'input',
      onchange: (e) => applyDefaultCurrency(e.target.value),
    }, allCurs.map((c) => el('option', { value: c, text: c, selected: c === baseCur })));

    // Quick offline converter
    const convAmt = el('input', { class: 'input', value: '100', inputmode: 'decimal', style: 'width:110px' });
    const convFrom = el('select', { class: 'input' }, allCurs.map((c) => el('option', { value: c, text: c, selected: c === baseCur })));
    const convToDefault = allCurs.find((c) => c !== baseCur && activeSet.has(c)) || (baseCur === 'USD' ? 'EUR' : 'USD');
    const convTo = el('select', { class: 'input' }, allCurs.map((c) => el('option', { value: c, text: c, selected: c === convToDefault })));
    const convOut = el('div', { class: 'conv-result' });
    const updateConv = () => {
      try {
        const src = M.parseMinor(convAmt.value || '0', convFrom.value, { signed: true, allowZero: true });
        const dst = M.convertMinor(ledger, src, convFrom.value, convTo.value);
        const r = M.getExchangeRate(ledger, convFrom.value, convTo.value);
        convOut.textContent = `${M.formatMoney(src, convFrom.value)} = ${M.formatMoney(dst, convTo.value)}  (1 ${convFrom.value} = ${r.toFixed(4)} ${convTo.value})`;
      } catch (e) {
        convOut.textContent = e.message;
      }
    };
    convAmt.addEventListener('input', updateConv);
    convFrom.addEventListener('change', updateConv);
    convTo.addEventListener('change', updateConv);
    updateConv();

    const visibleCurs = ui.showAllRates
      ? allCurs.filter((c) => c !== baseCur)
      : allCurs.filter((c) => c !== baseCur && (activeSet.has(c) || custom[c] != null || ['USD', 'EUR', 'GBP', 'INR', 'JPY', 'CAD', 'AUD'].includes(c)));

    stageEl.innerHTML = '';
    stageEl.append(
      el('section', { class: 'card' },
        el('div', { class: 'card-head' },
          el('h2', { text: 'Default currency' }),
          el('div', { style: 'display:flex;gap:8px' },
            el('button', { type: 'button', class: 'btn', text: 'View all currencies', onclick: () => { ui.currency = 'ALL'; ui.tab = 'overview'; renderAll(); } }),
            el('button', {
              type: 'button', class: 'btn', text: `Start fresh in ${baseCur}`,
              onclick: () => {
                if (!confirm(`Replace your current ledger with starter accounts in ${baseCur}?`)) return;
                mutate(() => {
                  ledger = M.createStarterState(baseCur);
                  ui.currency = baseCur;
                });
              },
            }),
          ),
        ),
        el('div', { class: 'filter-bar' },
          el('span', { style: 'font-size:13px;color:var(--ink-2)', text: 'Used for new accounts, budgets, and combined totals in All currencies mode:' }),
          baseSel,
        ),
      ),
      el('section', { class: 'card' },
        el('h2', { text: 'Quick currency converter' }),
        el('div', { class: 'filter-bar' }, convAmt, convFrom, el('span', { text: '→', style: 'color:var(--ink-2)' }), convTo),
        convOut,
      ),
      el('section', { class: 'card' },
        el('div', { class: 'card-head' },
          el('h2', { text: `Exchange rates (1 ${baseCur} = ...)` }),
          el('div', { style: 'display:flex;gap:8px' },
            el('button', {
              type: 'button', class: 'btn',
              text: ui.showAllRates ? 'Show common' : `Show all ${allCurs.length}`,
              onclick: () => { ui.showAllRates = !ui.showAllRates; renderAll(); },
            }),
            el('button', {
              type: 'button', class: 'btn', text: 'Reset defaults',
              onclick: () => mutate(() => M.resetExchangeRates(ledger)),
            }),
          ),
        ),
        el('div', { style: 'font-size:12px;color:var(--ink-2)', text: 'Offline rates are stored locally in your ledger. Edit any rate to match your bank or card rate.' }),
        el('table', { class: 'tbl' },
          el('thead', {}, el('tr', {},
            el('th', { text: 'Currency' }),
            el('th', { text: 'Status' }),
            el('th', { style: 'text-align:right', text: `Rate per 1 ${baseCur}` }),
            el('th', { text: '' }),
          )),
          el('tbody', {}, visibleCurs.map((c) => {
            const rateIn = el('input', {
              class: 'input rate-input',
              type: 'number',
              step: 'any',
              min: '0.000001',
              value: Number(rates[c].toFixed(4)),
              'aria-label': `Rate for ${c} per 1 ${baseCur}`,
            });
            const saveRate = () => {
              try {
                mutate(() => M.setExchangeRate(ledger, c, rateIn.value, baseCur));
              } catch (e) { alert(e.message); }
            };
            rateIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveRate(); });
            return el('tr', {},
              el('td', {}, el('strong', { text: c }), activeSet.has(c) ? el('span', { class: 'cur-pill', text: 'In use' }) : null),
              el('td', {}, el('span', { class: 'badge', text: custom[c] != null ? 'Custom' : 'Default' })),
              el('td', { style: 'text-align:right' }, rateIn),
              el('td', { style: 'text-align:right' }, el('button', { type: 'button', class: 'btn', text: 'Save', onclick: saveRate })),
            );
          })),
        ),
      ),
    );
  }

  function renderAll() {
    renderHeader();
    renderSidebar();
    if (ui.tab === 'overview') renderOverview();
    else if (ui.tab === 'transactions') renderTransactions();
    else if (ui.tab === 'budgets') renderBudgets();
    else if (ui.tab === 'recurring') renderRecurring();
    else if (ui.tab === 'splits') renderSplits();
    else if (ui.tab === 'currencies') renderCurrencies();
    else renderAccounts();
  }

  monthIn.addEventListener('change', () => { ui.month = monthIn.value || M.currentMonth(); renderAll(); });
  curSel.addEventListener('change', () => { ui.currency = curSel.value; renderAll(); });
  $('#btn-new-entry').addEventListener('click', showEntryModal);

  // ── MCP Agent Commands ─────────────────────────────────────────────────────

  if (window.Phy?.commands?.register) {
    const reg = (name, fn) => window.Phy.commands.register(name, fn);
    reg('overview', (a = {}) => M.getOverview(ledger, a.month || ui.month, a.currency || ui.currency));
    reg('list_accounts', () => M.computeAccountBalances(ledger));
    reg('create_account', (a = {}) => mutate(() => M.createAccount(ledger, a)));
    reg('list_transactions', (a = {}) => M.listTransactions(ledger, a));
    reg('create_transaction', (a = {}) => mutate(() => M.createTransaction(ledger, a)));
    reg('delete_transaction', ({ id } = {}) => mutate(() => M.deleteTransaction(ledger, id)));
    reg('set_budget', (a = {}) => mutate(() => M.setBudget(ledger, a)));
    reg('settle_split', ({ split_id, account_id, date } = {}) => mutate(() => M.settleSplit(ledger, split_id, account_id, date)));
    reg('find_insights', () => M.findInsights(ledger));
    reg('export_csv', (a = {}) => ({ csv: M.exportCsv(ledger, a) }));
    reg('get_exchange_rates', (a = {}) => M.getExchangeRates(ledger, a.base));
    reg('set_exchange_rate', ({ currency, rate, base } = {}) => mutate(() => ({ currency, rate_per_usd: M.setExchangeRate(ledger, currency, rate, base || ledger.baseCurrency) })));
    reg('set_base_currency', ({ currency } = {}) => mutate(() => ({ base_currency: M.setBaseCurrency(ledger, currency) })));
  }

  loadLedger().then(renderAll);
})();
