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
  ];

  let ledger = M.createStarterState('USD');
  const ui = {
    tab: 'overview',
    month: M.currentMonth(),
    currency: 'USD',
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
            if (ledger.accounts[0]?.currency) ui.currency = ledger.accounts[0].currency;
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
    const accSel = el('select', { class: 'input' }, activeAccounts.map((a) => el('option', { value: a.id, text: `${a.name} (${a.currency})` })));
    const toSel = el('select', { class: 'input' }, activeAccounts.map((a) => el('option', { value: a.id, text: `${a.name} (${a.currency})` })));
    const toWrap = field('To account', toSel);
    toWrap.hidden = true;

    const amtIn = el('input', { class: 'input', placeholder: '0.00', inputmode: 'decimal' });
    const dateIn = el('input', { class: 'input', type: 'date', value: M.todayIso() });
    const descIn = el('input', { class: 'input', placeholder: 'Description (e.g. Groceries)' });
    const merchIn = el('input', { class: 'input', placeholder: 'Merchant (optional)' });
    const catSel = el('select', { class: 'input' }, M.CATEGORIES.map((c) => el('option', { value: c, text: c })));
    const notesIn = el('input', { class: 'input', placeholder: 'Notes (optional)' });
    const splitPerson = el('input', { class: 'input', placeholder: 'Split with (name, optional)' });
    const splitAmt = el('input', { class: 'input', placeholder: 'Their share (optional)' });
    const splitWrap = el('div', { class: 'row-2' }, field('Split person', splitPerson), field('Their share', splitAmt));
    const errBox = el('div', { class: 'err-box', hidden: true });

    kindSel.addEventListener('change', () => {
      toWrap.hidden = kindSel.value !== 'transfer';
      splitWrap.hidden = kindSel.value !== 'expense';
    });

    const submit = () => {
      try {
        const acc = activeAccounts.find((a) => a.id === accSel.value);
        const amount_minor = M.parseMinor(amtIn.value, acc.currency);
        const splits = [];
        if (kindSel.value === 'expense' && splitPerson.value.trim() && splitAmt.value.trim()) {
          splits.push({ person: splitPerson.value.trim(), amount_minor: M.parseMinor(splitAmt.value, acc.currency) });
        }
        mutate(() => M.createTransaction(ledger, {
          account_id: acc.id,
          to_account_id: kindSel.value === 'transfer' ? toSel.value : null,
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
      el('div', { class: 'row-2' }, field('Account', accSel), field('Amount', amtIn)),
      toWrap,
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
    const usedCurrencies = [...new Set([...ledger.accounts.map((a) => a.currency), ui.currency])];
    curSel.innerHTML = '';
    for (const c of usedCurrencies) {
      curSel.append(el('option', { value: c, text: c, selected: c === ui.currency }));
    }
  }

  function renderSidebar() {
    const accounts = M.computeAccountBalances(ledger).filter((a) => !a.archived);
    sideEl.innerHTML = '';
    sideEl.append(
      el('div', { class: 'side-sec' },
        el('h3', { text: 'Accounts' }),
        accounts.length
          ? accounts.map((a) => el('div', {
              class: `acc-row${ui.tab === 'transactions' && ui.filters.account_id === a.id ? ' active' : ''}`,
              onclick: () => { ui.tab = 'transactions'; ui.filters.account_id = ui.filters.account_id === a.id ? '' : a.id; renderAll(); },
            },
            el('span', { text: a.name }),
            el('span', { class: `acc-bal ${a.balance_minor < 0 ? 'neg' : 'pos'}`, text: M.formatMoney(a.balance_minor, a.currency) }),
          ))
          : el('div', { style: 'font-size:12px;color:var(--ink-2)', text: 'No active accounts.' }),
      ),
      el('div', { class: 'side-sec' },
        el('h3', { text: 'Quick views' }),
        [
          { label: 'All this month', apply: () => { ui.tab = 'transactions'; ui.filters = { search: '', account_id: '', kind: '', category: '', sort: 'date_desc' }; } },
          { label: 'Expenses only', apply: () => { ui.tab = 'transactions'; ui.filters = { ...ui.filters, kind: 'expense' }; } },
          { label: 'Income only', apply: () => { ui.tab = 'transactions'; ui.filters = { ...ui.filters, kind: 'income' }; } },
          { label: 'Uncategorized', apply: () => { ui.tab = 'transactions'; ui.filters = { ...ui.filters, category: 'Other' }; } },
        ].map((q) => el('div', { class: 'acc-row', onclick: () => { q.apply(); renderAll(); } }, el('span', { text: q.label }))),
      ),
    );
  }

  // ── Main Views ─────────────────────────────────────────────────────────────

  function renderOverview() {
    const ov = M.getOverview(ledger, ui.month, ui.currency);
    const ins = M.findInsights(ledger);
    const trendCanvas = el('canvas', { class: 'trend-canvas' });

    const catList = ov.categories.length
      ? ov.categories.map((c) => {
          const pct = ov.expense_minor ? Math.round((c.amount_minor / ov.expense_minor) * 100) : 0;
          return el('div', {},
            el('div', { style: 'display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px' },
              el('span', { text: c.category }),
              el('span', { text: `${M.formatMoney(c.amount_minor, ov.currency)} (${pct}%)` }),
            ),
            el('div', { class: 'prog-track' }, el('div', { class: 'prog-fill', style: `width:${pct}%` })),
          );
        })
      : [el('div', { style: 'font-size:13px;color:var(--ink-2)', text: 'No expenses recorded for this month.' })];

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
    stageEl.append(
      el('div', { class: 'kpi-grid' },
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Recorded balance' }), el('div', { class: 'kpi-val', text: M.formatMoney(ov.balance_minor, ov.currency) })),
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Income' }), el('div', { class: 'kpi-val', style: 'color:#16a34a', text: M.formatMoney(ov.income_minor, ov.currency) })),
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Spent' }), el('div', { class: 'kpi-val', style: 'color:#ef4444', text: M.formatMoney(ov.expense_minor, ov.currency) })),
        el('div', { class: 'kpi-card' }, el('div', { class: 'kpi-lbl', text: 'Net cash flow' }), el('div', { class: 'kpi-val', text: M.formatMoney(ov.net_minor, ov.currency) })),
      ),
      insightCards.length ? el('section', { class: 'card' }, el('h2', { text: 'Insights' }), ...insightCards) : null,
      el('div', { class: 'two-col' },
        el('section', { class: 'card' }, el('h2', { text: 'Spending by category' }), ...catList),
        el('section', { class: 'card' }, el('h2', { text: '6-month income vs spending' }), trendCanvas),
      ),
    );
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
      return el('tr', {},
        el('td', { text: tx.date }),
        el('td', {}, el('strong', { text: tx.description }), tx.merchant ? el('div', { style: 'font-size:11.5px;color:var(--ink-2)', text: tx.merchant }) : null),
        el('td', {}, el('span', { class: 'badge', text: tx.category })),
        el('td', { text: accMap.get(tx.account_id) || '' }),
        el('td', { class: `amt ${tx.kind}`, text: `${sign}${M.formatMoney(tx.amount_minor, tx.currency)}` }),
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
    const catSel = el('select', { class: 'input' }, M.CATEGORIES.map((c) => el('option', { value: c, text: c })));
    const amtIn = el('input', { class: 'input', placeholder: 'Monthly limit' });
    const addBtn = el('button', {
      type: 'button', class: 'btn-primary', text: 'Set budget',
      onclick: () => {
        try {
          const amt = M.parseMinor(amtIn.value, ui.currency);
          mutate(() => M.setBudget(ledger, { month: ui.month, currency: ui.currency, category: catSel.value, amount_minor: amt }));
        } catch (e) { alert(e.message); }
      },
    });

    stageEl.innerHTML = '';
    stageEl.append(
      el('section', { class: 'card' },
        el('h2', { text: `Set budget (${ui.month} · ${ui.currency})` }),
        el('div', { class: 'filter-bar' }, catSel, amtIn, addBtn),
      ),
      el('section', { class: 'card' },
        el('h2', { text: 'Category limits' }),
        ov.budgets.length
          ? ov.budgets.map((b) => {
              const pct = Math.min(100, Math.round((b.spent_minor / b.amount_minor) * 100));
              const over = b.spent_minor > b.amount_minor;
              return el('div', {},
                el('div', { style: 'display:flex;justify-content:space-between;align-items:center;font-size:13px;margin-bottom:5px' },
                  el('strong', { text: b.category }),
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
    const activeAccounts = ledger.accounts.filter((a) => !a.archived && a.currency === ui.currency);
    const accSel = el('select', { class: 'input' }, activeAccounts.map((a) => el('option', { value: a.id, text: a.name })));
    const descIn = el('input', { class: 'input', placeholder: 'Bill or subscription name' });
    const amtIn = el('input', { class: 'input', placeholder: 'Amount' });
    const freqSel = el('select', { class: 'input' }, M.FREQUENCIES.map((f) => el('option', { value: f, text: f })));
    const dateIn = el('input', { class: 'input', type: 'date', value: M.todayIso() });

    const list = ledger.recurring.filter((r) => r.currency === ui.currency);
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
                const amt = M.parseMinor(amtIn.value, ui.currency);
                mutate(() => M.createRecurring(ledger, { account_id: accSel.value, description: descIn.value, amount_minor: amt, frequency: freqSel.value, next_date: dateIn.value }));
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
    const activeAccounts = ledger.accounts.filter((a) => !a.archived && a.currency === ui.currency);
    const list = ledger.splits.filter((s) => s.currency === ui.currency);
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
                          if (!activeAccounts.length) { alert('Create an active account in this currency first.'); return; }
                          mutate(() => M.settleSplit(ledger, sp.id, activeAccounts[0].id));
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
    const curIn = el('select', { class: 'input' }, Object.keys(M.CURRENCIES).map((c) => el('option', { value: c, text: c, selected: c === ui.currency })));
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
                ui.currency = curIn.value;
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

  function renderAll() {
    renderHeader();
    renderSidebar();
    if (ui.tab === 'overview') renderOverview();
    else if (ui.tab === 'transactions') renderTransactions();
    else if (ui.tab === 'budgets') renderBudgets();
    else if (ui.tab === 'recurring') renderRecurring();
    else if (ui.tab === 'splits') renderSplits();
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
  }

  loadLedger().then(renderAll);
})();
