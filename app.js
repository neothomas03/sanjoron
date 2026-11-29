/* app.js - v6: Clean Modern UI + Explanatory Economics Tutor "이코(Eco)" */

const state = {
  worker: null,
  reqId: 0,
  pending: new Map(),
  selectedDatasetBtn: null,
  dataset: null,
  sectors: [],
  currentCode: '',
  currentProfile: null,
  shocks: [],
  lastShockResult: null,
  shockView: 'prod',
  lastSubResult: null,
  lastPriceResult: null,
  lastPolicyResult: null,
  policyBasis: 'total',
  priceMode: 'fx_all',
  linkageData: null,
  quadFilter: 'ALL',
  fdData: null,
  sheetTimer: null,
  ready: false, loading: false, epoch: 0, revisions: {},
  rowOffset: 0, colOffset: 0, linkagePage: 0,
};

const $ = (id) => document.getElementById(id);

function setStatus(text, mode = 'loading') {
  $('engine-status').className = `status-badge ${mode}`;
  $('status-text').textContent = text;
}

function fmtNum(val, digits = 0) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return 'N/A';
  const number = Number(val);
  const shown = Math.abs(number) < 0.5 * 10 ** (-digits) ? 0 : number;
  return shown.toLocaleString('ko-KR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtManwon(val) {
  return fmtNum(Math.round(val), 0) + '만 원';
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setTutor() {}

// Requests are versioned by dataset and function. Stale responses never render.
function ticket(kind) {
  const rev = (state.revisions[kind] || 0) + 1;
  state.revisions[kind] = rev;
  const epoch = state.epoch;
  return () => state.ready && !state.loading && epoch === state.epoch && rev === state.revisions[kind];
}
function invalidate(kind) { state.revisions[kind] = (state.revisions[kind] || 0) + 1; }
function setLoadControls() {
  const disabled = !state.ready || state.loading;
  ['btn-load-excel','btn-quick-start','local-file-input'].forEach(id => $(id).disabled = disabled);
  $('workspace').inert = state.loading || !state.ready;
  $('btn-retry-engine').classList.toggle('hidden', state.ready || state.loading);
}
function failWorker(message) {
  const worker = state.worker;
  state.worker = null;
  if (worker) worker.terminate();
  state.ready = false; state.loading = false; state.epoch++;
  for (const h of state.pending.values()) { clearTimeout(h.timer); h.reject(new Error(message)); }
  state.pending.clear();
  state.dataset = null; state.currentCode = ''; state.currentProfile = null;
  state.lastShockResult = null; state.lastPriceResult = null; state.linkageData = null;
  $('workspace').classList.add('hidden'); $('empty-state').classList.remove('hidden');
  setLoadControls(); setStatus(message, 'error');
  setTutor('alert', '분석 엔진 연결 오류', '분석 엔진을 다시 시작한 뒤 자료를 불러와 주세요. 인터넷 연결 및 CDN 접근 여부도 확인해 주세요.');
}
function callWorker(action, payload = {}) {
  return new Promise((resolve, reject) => {
    if (!state.worker) { reject(new Error('분석 엔진이 준비되지 않았습니다.')); return; }
    const id = ++state.reqId;
    const timer = setTimeout(() => failWorker('분석 요청 시간 초과'), 300000);
    state.pending.set(id, { resolve, reject, timer });
    try { state.worker.postMessage({ id, action, payload }); }
    catch (err) { clearTimeout(timer); state.pending.delete(id); reject(err); }
  });
}
async function initWorker() {
  if (state.worker) return;
  state.loading = true; setLoadControls(); setStatus('엔진 초기화 중...', 'loading');
  try {
    const worker = new Worker('./worker.js?v=6');
    state.worker = worker;
    worker.onmessage = (e) => {
      if (worker !== state.worker) return;
      const msg = e.data;
      if (msg.type === 'status') { setStatus(msg.message, 'loading'); return; }
      const h = state.pending.get(msg.id);
      if (!h) return;
      clearTimeout(h.timer); state.pending.delete(msg.id);
      if (msg.ok) h.resolve(msg.data); else h.reject(new Error(msg.error || '오류 발생'));
    };
    worker.onerror = () => { if (worker === state.worker) failWorker('워커 오류'); };
    worker.onmessageerror = () => { if (worker === state.worker) failWorker('워커 메시지 오류'); };
    await callWorker('init');
    if (worker !== state.worker) return;
    state.ready = true; state.loading = false; setLoadControls(); setStatus('준비됨', 'ready');
  } catch (err) { failWorker('초기화 실패: ' + err.message); }
}
async function loadDataset(action, payload, label) {
  if (!state.ready || state.loading) return;
  state.loading = true; state.epoch++; clearTimeout(state.sheetTimer); setLoadControls();
  setTutor('guide', '자료 불러오는 중', `<strong>${escHtml(label)}</strong> 투입산출표를 검증하고 있어요.`);
  try {
    const info = await callWorker(action, await payload());
    state.loading = false; setLoadControls(); onDatasetLoaded(info);
  } catch (err) {
    if (!state.ready) return;
    state.loading = false; setLoadControls();
    if (state.dataset) {
      // Python validates a candidate before replacing the active analyzer.
      selectIndustry(state.currentCode); loadSheetPreview();
      if ($('ex-linkage').classList.contains('active')) ensureLinkageLoaded();
    }
    setStatus('파일 오류 · 기존 자료 유지', 'error');
    alert('엑셀 로딩 실패:\n' + err.message);
  } finally { $('local-file-input').value = ''; }
}
function loadSelectedExcel() {
  const btn = state.selectedDatasetBtn || document.querySelector('#dataset-seg .seg-btn.active');
  return loadDataset('load_url', async () => ({url: btn.dataset.url, label: btn.dataset.label}), btn.dataset.label);
}
function loadLocalExcel(file) {
  if (!file) return;
  if (!/\.xlsx$/i.test(file.name) || file.size > 50_000_000) { alert('50MB 이하 .xlsx 파일을 선택해 주세요.'); $('local-file-input').value = ''; return; }
  return loadDataset('load_buffer', async () => ({buffer: await file.arrayBuffer(), label: file.name}), file.name);
}

function onDatasetLoaded(info) {
  state.dataset = info;
  state.sectors = info.sectors || [];
  state.shocks = [];
  state.lastShockResult = null;
  state.lastPriceResult = null;
  state.lastPolicyResult = null;
  state.linkageData = null;
  state.fdData = null;
  state.currentProfile = null; state.currentCode = '';
  state.rowOffset = state.colOffset = state.linkagePage = 0;
  ['sheet-table','linkage-table','linkage-chart-wrap','sheet-info-line','linkage-page-note'].forEach(id => $(id).innerHTML = '');
  $('row-search').value = $('col-search').value = '';
  $('empty-state').classList.add('hidden');
  $('workspace').classList.remove('hidden');
  $('dataset-summary').textContent = `${info.label} · ${info.year} ${info.price_basis} · ${info.sector_count}개 산업`;
  setStatus(`${info.label} 완료`, 'ready');

  $('sheet-select').innerHTML = info.sheetnames
    .map((s) => `<option value="${escHtml(s)}">${escHtml(s)}</option>`)
    .join('');

  $('price-item-select').innerHTML = state.sectors
    .map((s) => `<option value="${escHtml(s.code)}">[${escHtml(s.code)}] ${escHtml(s.name)}</option>`)
    .join('');

  ['shock-note','sub-note','price-note'].forEach(id => $(id).textContent = '');
  $('shock-queue').classList.add('hidden');
  $('shock-result').classList.add('hidden');
  $('sub-result').classList.add('hidden');
  $('price-result').classList.add('hidden');
  $('policy-result')?.classList.add('hidden');
  $('industry-search').value = '';

  if (state.sectors.length > 0) {
    const def = state.sectors.find((s) => s.code === 'C09' || s.name.includes('반도체')) || state.sectors[0];
    selectIndustry(def.code);
  }
  loadSheetPreview();
  if ($('tab-price').classList.contains('active')) runPriceShock();
  if ($('tab-policy')?.classList.contains('active')) runPolicyComp();
  if ($('ex-linkage').classList.contains('active')) ensureLinkageLoaded();
}

/* Autocomplete Industry Selector */
function renderIndustryDropdown(query = '') {
  const q = query.trim().toLowerCase();
  const list = state.sectors
    .filter((s) => !q || s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
    .slice(0, 40);

  const dd = $('industry-dropdown');
  if (list.length === 0) {
    dd.innerHTML = '<div class="combo-item" style="color:#64748b;">일치하는 산업이 없습니다</div>';
  } else {
    dd.innerHTML = list
      .map(
        (s) => `
        <div class="combo-item ${s.code === state.currentCode ? 'active' : ''}" data-code="${escHtml(s.code)}">
          <span class="combo-code">${escHtml(s.code)}</span>
          <span>${escHtml(s.name)}</span>
        </div>`
      )
      .join('');
    dd.querySelectorAll('.combo-item[data-code]').forEach((el) => {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        selectIndustry(el.dataset.code);
        dd.classList.add('hidden');
      });
    });
  }
  dd.classList.remove('hidden');
}

async function selectIndustry(code) {
  const sec = state.sectors.find((s) => s.code === code);
  if (!sec || !state.ready || state.loading) return;
  const current = ticket('profile');
  invalidate('shock'); invalidate('sub');
  state.lastShockResult = null; state.currentProfile = null;
  ['kpi-strip','leak-meter','shock-result','sub-result'].forEach(id => $(id).classList.add('hidden'));
  ['top-induced-imports','direct-imp-inputs','top-inputs-list','top-outputs-list','fd-sector-wrap','fd-total-table'].forEach(id => $(id).innerHTML = '');
  $('fd-sector-title').textContent = '분석 중...';
  $('sub-note').textContent = sec.domestic_available ? '' : '국내 생산이 없는 품목은 국산화 실험 대상이 아닙니다.';
  $('shock-note').textContent = sec.domestic_available ? '' : '국내 생산이 없는 품목은 국산품 최종수요 충격을 적용할 수 없습니다.';
  $('btn-add-shock').disabled = !sec.domestic_available;
  $('btn-run-sub').disabled = !sec.domestic_available;
  state.currentCode = code;
  const tagText = `[${sec.code}] ${sec.name}`;
  $('selected-industry-tag').textContent = tagText;
  $('sub-target-tag').textContent = `대상 산업: ${tagText}`;
  $('industry-search').value = '';

  try {
    setStatus('분석 중...', 'loading');
    const [profile, fd] = await Promise.all([
      callWorker('sector_profile', { sectorCode: code }),
      callWorker('final_demand', { sectorCode: code }),
    ]);
    if (!current()) return;
    state.currentProfile = profile;
    state.fdData = fd;
    renderProfile(profile);
    renderFinalDemand(fd);
    await runShockSim(false);
    if (!current()) return;
    if ($('tab-sub').classList.contains('active') && sec.domestic_available) runImportSub();
    setStatus(`${state.dataset.label} 준비`, 'ready');
  } catch (err) {
    if (!current()) return;
    setStatus('분석 오류', 'error');
    alert(err.message);
  }
}

function renderProfile(res) {
  const k = res.kpi;
  const secName = res.sector.name;
  const topImp = res.top_induced_imports && res.top_induced_imports.length > 0 ? res.top_induced_imports[0] : null;
  const prod100 = Math.round(k.prod_multiplier * 100);
  const dom100 = Math.round(k.dom_retain_pct);
  const imp100 = Math.round(k.imp_leak_pct);

  // Easy-to-understand 100만원 analogy explanation
  let impDetail = topImp
    ? ` 특히 <strong>${escHtml(topImp.name)}</strong> 품목이 전체 수입유발의 <strong>${topImp.share_pct}%</strong>를 차지해 가장 큰 해외 지출 요인이에요.`
    : '';

  if (k.total_output <= 0 || (k.va_multiplier + k.imp_multiplier) < 0.01) {
    setTutor(
      'guide',
      `쉬운 해설 · ${secName} (전량 수입 품목)`,
      `<strong>${escHtml(secName)}</strong>은 2023년 투입산출표 기준 <strong>국내 생산이 없는 전량 수입 품목</strong>이에요. 국산품 최종수요를 적용할 수 없으므로 분석용 유발계수와 잔존율은 N/A로 표시해요. 원본 생산유발계수는 원본 시트에서 확인할 수 있으며, 이 품목의 가격 변동 영향은 <strong>[3. 환율·수입물가 파급]</strong>에서 특정 수입 품목 충격으로 분석할 수 있습니다.`
    );
  } else if (k.imp_leak_pct >= 35) {
    setTutor(
      'alert',
      `쉬운 해설 · ${secName}`,
      `쉽게 말해 <strong>${escHtml(secName)}</strong> 국산품에 <strong>100만 원</strong>어치 수요가 생기면 국내에서 총 <strong>${fmtManwon(prod100)}</strong>의 생산이 일어나지만, 최종 소득은 국내에 <strong>${dom100}만 원</strong>만 남고 <strong>${imp100}만 원</strong>은 원재료 수입 등으로 해외로 빠져나가요.${impDetail} <strong>[2. 소부장 국산화 실험실]</strong>에서 수입을 줄이면 어떻게 바뀌는지 실험해 보세요.`
    );
  } else {
    setTutor(
      'insight',
      `쉬운 해설 · ${secName}`,
      `쉽게 말해 <strong>${escHtml(secName)}</strong> 국산품에 <strong>100만 원</strong>어치 수요가 생기면, 협력업체까지 합쳐 한국 경제에 총 <strong>${fmtManwon(prod100)}</strong>의 생산이 일어나요. 총생산에는 중간재가 포함되므로 GDP 증가와는 달라요. 그중 <strong>${dom100}만 원</strong>이 국내 임금·이윤(부가가치)으로 남고, 해외 수입으로 빠져나가는 돈은 <strong>${imp100}만 원</strong> 수준으로 국내 잔존 비중이 높은 편이에요.${impDetail}`
    );
  }

  $('kpi-strip').innerHTML = `
    <div class="kpi-box">
      <div class="kpi-k">총산출 (부가가치율)</div>
      <div class="kpi-v">${fmtNum(k.total_output, 0)} <small style="font-weight:500">(${k.va_rate_pct}%)</small></div>
      <div class="kpi-u">백만원 · 수입의존도 ${k.imp_dep_rate_pct}%</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">생산유발계수</div>
      <div class="kpi-v" style="color:#1d4ed8;">${fmtNum(k.prod_multiplier, 4)}</div>
      <div class="kpi-u">원/원 (최종수요 1원당)</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">부가가치 / 수입유발계수</div>
      <div class="kpi-v">${fmtNum(k.va_multiplier, 4)} / <span style="color:#ea580c;">${fmtNum(k.imp_multiplier, 4)}</span></div>
      <div class="kpi-u">원/원 (국내 생산품 기준 합계 1.0)</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">영향력 / 감응도계수</div>
      <div class="kpi-v">${fmtNum(k.power_dispersion, 4)} / ${fmtNum(k.sensitivity_dispersion, 4)}</div>
      <div class="kpi-u">지수 (전산업 평균 = 1.0)</div>
    </div>
  `;
  $('kpi-strip').classList.remove('hidden');

  $('leak-dom-bar').style.width = `${Math.max(0, Math.min(100, k.dom_retain_pct))}%`;
  $('leak-imp-bar').style.width = `${Math.max(0, Math.min(100, k.imp_leak_pct))}%`;
  $('leak-summary-text').innerHTML =
    `<span style="color:#1d4ed8;font-weight:700;">국내 부가가치 잔존 ${k.dom_retain_pct}%</span> · ` +
    `<span style="color:#ea580c;font-weight:700;">해외 수입 누출 ${k.imp_leak_pct}%</span>`;
  if (k.total_output > 0) $('leak-meter').classList.remove('hidden');

  renderMiniBars(
    $('top-induced-imports'),
    res.top_induced_imports.map((x) => ({ code: x.code, name: x.name, value: x.per_1trillion, share_pct: x.share_pct })),
    'imp'
  );
  renderMiniBars($('direct-imp-inputs'), res.direct_imp_inputs, 'imp');
  renderMiniBars($('top-inputs-list'), res.top_inputs, '');
  renderMiniBars($('top-outputs-list'), res.top_outputs, 'alt');
}

function renderMiniBars(el, items, colorCls = '') {
  if (!items || items.length === 0) {
    el.innerHTML = '<div class="micro-note">해당 거래 내역이 없습니다.</div>';
    return;
  }
  const maxV = Math.max(...items.map((x) => Math.abs(x.value)), 1);
  el.innerHTML = items
    .map((it) => {
      const w = Math.min(100, (Math.abs(it.value) / maxV) * 100).toFixed(1);
      const valText = it.share_pct !== undefined
        ? `${fmtNum(it.value, 0)} (${it.share_pct}%)`
        : `${fmtNum(it.value, 0)} 백만원`;
      return `
        <div class="bar-row">
          <div class="bar-label" title="[${escHtml(it.code)}] ${escHtml(it.name)}">[${escHtml(it.code)}] ${escHtml(it.name)}</div>
          <div class="bar-track"><div class="bar-fill ${colorCls}" style="width:${w}%"></div></div>
          <div class="bar-val">${valText}</div>
        </div>`;
    })
    .join('');
}

/* Shock Simulator */
function renderShockQueue() {
  const qEl = $('shock-queue');
  if (state.shocks.length === 0) {
    qEl.classList.add('hidden');
    return;
  }
  qEl.classList.remove('hidden');
  qEl.innerHTML =
    `<span class="micro-note" style="font-weight:700;">복수 시나리오:</span>` +
    state.shocks
      .map(
        (s, i) => `
      <span class="shock-chip">
        [${escHtml(s.code)}] ${escHtml(s.name)} ${fmtNum(s.amount, 0)}
        <button data-i="${i}">&times;</button>
      </span>`
      )
      .join('') +
    `<button id="btn-clear-q" class="btn btn-xs btn-ghost" style="margin-left:auto;">비우기</button>`;

  qEl.querySelectorAll('button[data-i]').forEach((b) => {
    b.addEventListener('click', () => {
      state.shocks.splice(Number(b.dataset.i), 1);
      renderShockQueue();
      runShockSim(true);
    });
  });
  $('btn-clear-q').addEventListener('click', () => {
    state.shocks = [];
    renderShockQueue();
    runShockSim(true);
  });
}

function addCurrentShock() {
  const amt = Number($('shock-amount').value);
  if (!state.currentCode || !state.ready || state.loading || !Number.isFinite(amt) || amt === 0 || Math.abs(amt)>1e15) { alert('유효한 0이 아닌 충격 금액을 입력해 주세요.'); return; }
  const sec = state.sectors.find((s) => s.code === state.currentCode);
  if (!sec?.domestic_available) return;
  const existing = state.shocks.find((x) => x.code === state.currentCode);
  if (existing) {
    if (Math.abs(existing.amount + amt)>1e15) { alert('누적 충격 금액이 너무 큽니다.'); return; }
    existing.amount += amt;
  }
  else state.shocks.push({ code: state.currentCode, name: sec ? sec.name : state.currentCode, amount: amt });
  renderShockQueue();
  runShockSim(true);
}

function clearShockResult() {
  invalidate('shock'); state.lastShockResult = null; $('shock-result').classList.add('hidden');
}
function signed(v, digits=0) { return (v > 0 ? '+' : '') + fmtNum(v, digits); }
function pctText(v, digits=2) { return v == null ? 'N/A' : fmtNum(v,digits) + '%'; }
async function runShockSim(updateTutor = true) {
  if (!state.currentCode || !state.ready || state.loading) return;
  clearShockResult();
  const current = ticket('shock');
  let shocks = state.shocks.map(x => ({...x}));
  if (!shocks.length) {
    const amt = Number($('shock-amount').value);
    const sec = state.sectors.find(s => s.code === state.currentCode);
    if (!sec?.domestic_available) { $('shock-note').textContent = '국내 생산이 없는 품목은 국산품 수요충격을 적용할 수 없습니다.'; return; }
    if (!Number.isFinite(amt) || amt === 0 || Math.abs(amt)>1e15) { $('shock-note').textContent = '유효한 0이 아닌 충격 금액을 입력해 주세요.'; return; }
    shocks = [{ code: state.currentCode, amount: amt }];
  }
  if (shocks.every(x => x.amount === 0)) { $('shock-note').textContent = '모든 순충격이 0입니다.'; return; }
  $('shock-note').textContent = '계산 중...';
  try {
    const res = await callWorker('shock_sim', { shocks });
    if (!current()) return;
    state.lastShockResult = res; renderShockResult(res);
    $('shock-note').textContent = res.summary.mixed ? '증가·감소 혼합 충격: 잔존율 및 산업별 순효과 비중은 N/A로 표시합니다.' : '';
    if (updateTutor) {
      const s = res.summary;
      const item = res.top_effects.find(e => e.direct_shock === 0);
      const detail = item ? ` 직접 주문 변화가 없는 ${escHtml(item.name)}의 생산 변화는 ${signed(item.prod_effect)} 백만원이에요.` : '';
      setTutor('guide', '수요충격 시뮬레이션 해설', `국산품 최종수요 순변화는 <strong>${signed(s.total_shock)} 백만원</strong>, 총생산 변화는 <strong>${signed(s.total_prod)} 백만원</strong>이에요. 간접 생산 ${signed(s.indirect_prod)}, 국내 부가가치 ${signed(s.total_va)}, 수입 ${signed(s.total_imp)} 백만원이 계산됐어요.${detail} 총생산은 중간재를 포함하므로 GDP와 다릅니다.${s.net_zero ? ' 순수요가 0이므로 승수는 정의되지 않아요.' : ''}`);
    }
  } catch (err) { if (current()) $('shock-note').textContent = err.message; }
}

function renderShockResult(res) {
  const s = res.summary;
  $('shock-summary').innerHTML = `
    <div class="kpi-box">
      <div class="kpi-k">투입 충격 (ΔY)</div>
      <div class="kpi-v">${fmtNum(s.total_shock, 0)}</div>
      <div class="kpi-u">백만원</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">총 생산유발 (ΔX)</div>
      <div class="kpi-v" style="color:#1d4ed8;">${fmtNum(s.total_prod, 0)}</div>
      <div class="kpi-u">백만원 · 승수 ${fmtNum(s.prod_multiplier, 4)}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">국내 부가가치유발 (ΔV)</div>
      <div class="kpi-v" style="color:#15803d;">${fmtNum(s.total_va, 0)}</div>
      <div class="kpi-u">백만원 · 잔존율 ${pctText(s.dom_retain_pct)}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">해외 수입유발 (ΔM)</div>
      <div class="kpi-v" style="color:#ea580c;">${fmtNum(s.total_imp, 0)}</div>
      <div class="kpi-u">백만원 · 누출률 ${pctText(s.imp_leak_pct)}</div>
    </div>
  `;

  $('shock-identity').textContent =
    `항등식 ${s.identity_ok ? "통과" : "불일치"}: ΔV+ΔM = ${fmtNum(s.va_plus_imp, 2)}, ΔY = ${fmtNum(s.total_shock, 2)} 백만원 (오차 ${fmtNum(s.identity_error, 6)})`;

  const vb = s.va_breakdown;
  const vbEl = $('va-breakdown-strip');
  if (vb && vbEl) {
    const sh = (p) => (p === null || p === undefined ? '' : ` (${p}%)`);
    vbEl.innerHTML = `
      <span class="va-breakdown-title">부가가치 분배 구조 (백만원):</span>
      <span class="va-breakdown-items">
        <span class="va-item">피용자보수(임금) <strong>${fmtNum(vb.wage, 0)}</strong>${sh(vb.wage_share_pct)}</span>
        <span class="va-item">영업잉여(이윤) <strong>${fmtNum(vb.profit, 0)}</strong>${sh(vb.profit_share_pct)}</span>
        <span class="va-item">고정자본소모 <strong>${fmtNum(vb.depr, 0)}</strong>${sh(vb.depr_share_pct)}</span>
        <span class="va-item">생산세(순) <strong>${fmtNum(vb.tax, 0)}</strong>${sh(vb.tax_share_pct)}</span>
      </span>`;
    vbEl.classList.remove('hidden');
  }

  renderShockTable();
  $('shock-result').classList.remove('hidden');
}

function renderShockTable() {
  const res = state.lastShockResult;
  if (!res) return;

  if (state.shockView === 'imp') {
    const top = res.top_imp_effects || [];
    const maxV = Math.max(...top.map((e) => Math.abs(e.imp_effect)), 1);
    let html = `
      <thead>
        <tr>
          <th>순위</th><th>코드</th><th>수입유발 품목명</th>
          <th>수입유발액 (백만원)</th><th>수입유발 비중</th><th>동일부문 생산유발 (백만원)</th>
        </tr>
      </thead><tbody>`;
    top.forEach((e, i) => {
      const pctW = Math.min(100, (Math.abs(e.imp_effect) / maxV) * 100).toFixed(1);
      html += `
        <tr>
          <td class="num">${i + 1}</td>
          <td class="code-cell">${escHtml(e.code)}</td>
          <td>${escHtml(e.name)}</td>
          <td class="num"><strong style="color:#ea580c;">${fmtNum(e.imp_effect, 1)}</strong></td>
          <td class="num">
            <span class="inline-bar-wrap">
              <span class="inline-bar"><span style="width:${pctW}%;background:#ea580c;"></span></span>
              ${pctText(e.imp_share_pct, 1)}
            </span>
          </td>
          <td class="num">${fmtNum(e.prod_effect, 1)}</td>
        </tr>`;
    });
    html += '</tbody>';
    $('shock-table').innerHTML = html;
    return;
  }

  const top = res.top_effects || [];
  const maxP = Math.max(...top.map((e) => Math.abs(e.prod_effect)), 1);
  let html = `
    <thead>
      <tr>
        <th>순위</th><th>코드</th><th>산업명</th>
        <th>생산유발 (백만원)</th><th>간접유발 (백만원)</th>
        <th>부가가치 (백만원)</th><th>수입유발 (백만원)</th><th>생산비중</th>
      </tr>
    </thead><tbody>`;
  top.forEach((e, i) => {
    const pctW = Math.min(100, (Math.abs(e.prod_effect) / maxP) * 100).toFixed(1);
    html += `
      <tr>
        <td class="num">${i + 1}</td>
        <td class="code-cell">${escHtml(e.code)}</td>
        <td>${escHtml(e.name)}</td>
        <td class="num"><strong>${fmtNum(e.prod_effect, 1)}</strong></td>
        <td class="num">${fmtNum(e.indirect_effect, 1)}</td>
        <td class="num">${fmtNum(e.va_effect, 1)}</td>
        <td class="num" style="color:#ea580c;">${fmtNum(e.imp_effect, 1)}</td>
        <td class="num">
          <span class="inline-bar-wrap">
            <span class="inline-bar"><span style="width:${pctW}%"></span></span>
            ${pctText(e.prod_share_pct, 1)}
          </span>
        </td>
      </tr>`;
  });
  html += '</tbody>';
  $('shock-table').innerHTML = html;
}

function exportShockCsv() {
  if (!state.lastShockResult) return;
  const rows = [['코드', '산업명', '직접충격(백만원)', '생산유발(백만원)', '간접유발(백만원)', '부가가치유발(백만원)', '수입유발(백만원)', '생산비중(%)', '수입비중(%)']];
  for (const e of state.lastShockResult.all_effects) {
    rows.push([e.code, e.name, e.direct_shock, e.prod_effect, e.indirect_effect, e.va_effect, e.imp_effect, e.prod_share_pct, e.imp_share_pct]);
  }
  downloadCsv(rows, 'io-2023-shock-and-import.csv');
}

function downloadCsv(rows, filename) {
  // Excel auto-converts numeric codes; use a controlled constant text formula for digit-only codes.
  const cell = (v, i, row) => {
    if (v == null) return '';
    if (typeof v === 'number') return String(v);
    let t = String(v);
    if (row > 0 && i === 0 && /^\d+$/.test(t)) t = `="${t}"`;
    else if (/^[\s]*[=+@-]/.test(t) || /^[\t\r\n]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  };
  const csv = '\uFEFF' + rows.map((r,j) => r.map((v,i)=>cell(v,i,j)).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* TAB 2: Import Substitution Lab */
async function runImportSub() {
  if (!state.currentCode || !state.ready || state.loading) return;
  const current = ticket('sub');
  $('sub-result').classList.add('hidden');
  if (!state.sectors.find(s => s.code === state.currentCode)?.domestic_available) return;
  $('sub-note').textContent = '계산 중...';
  const rate = Number($('sub-rate-slider').value);
  try {
    setStatus('국산화 계산 중...', 'loading');
    const res = await callWorker('import_sub', {
      sectorCode: state.currentCode,
      subRatePct: rate,
      demandAmount: Math.max(1, Number($('sub-demand-amount')?.value) || 1000000.0),
    });
    if (!current()) return;
    renderImportSub(res);

    const d = res.diff;
    setTutor('insight', `국산화 해설 · ${res.sector.name}`, `기존 국내 생산이 있는 수입 중간재의 ${res.sub_rate_pct}%만 대체했어요. 전체 양의 수입 중간투입 기준 실제 대체율은 ${res.effective_rate_pct}%입니다. 총생산 변화 <strong>${signed(d.prod_gain)} 백만원</strong>, 국내 부가가치 변화 ${signed(d.va_gain)} 백만원, 수입 절감 ${signed(d.imp_saving)} 백만원이에요. 신규 투자·가격·공급 제약은 반영하지 않았어요.`);
    setStatus(`${state.dataset.label} 완료`, 'ready');
  } catch (err) {
    if (!current()) return;
    setStatus('계산 오류', 'error'); $('sub-note').textContent = err.message;
  }
}

function renderImportSub(res) {
  state.lastSubResult = res;
  $('btn-export-sub-csv')?.classList.remove('hidden');
  const b = res.before, a = res.after, d = res.diff;
  $('sub-note').textContent = `실제 대체율 ${res.effective_rate_pct}% · 국내 생산 없음으로 제외된 수입투입 비중 ${res.excluded_share_pct}%${res.excluded_items.length ? ' (' + res.excluded_items.join(', ') + ')' : ''} · 항등식 검증 ${res.identity_ok ? '통과' : '실패'} (전후 ΔV+ΔM=ΔY)`;
  $('sub-kpis').innerHTML = `
    <div class="kpi-box">
      <div class="kpi-k">생산유발계수 변화</div>
      <div class="kpi-v">${fmtNum(b.prod_mult, 4)} → <span style="color:#1d4ed8;">${fmtNum(a.prod_mult, 4)}</span></div>
      <div class="kpi-u">${signed(d.prod_mult, 4)} (1조원당 ${signed(d.prod_gain, 0)} 백만원)</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">부가가치유발계수 변화</div>
      <div class="kpi-v">${fmtNum(b.va_mult, 4)} → <span style="color:#15803d;">${fmtNum(a.va_mult, 4)}</span></div>
      <div class="kpi-u">국내 부가가치 변화 ${signed(d.va_gain, 0)} 백만원</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">수입유발계수 변화</div>
      <div class="kpi-v">${fmtNum(b.imp_mult, 4)} → <span style="color:#ea580c;">${fmtNum(a.imp_mult, 4)}</span></div>
      <div class="kpi-u">해외 수입 누출 변화 ${signed(d.imp_mult, 4)}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">수입 절감액 (1조원 기준)</div>
      <div class="kpi-v" style="color:#15803d;">${signed(d.imp_saving, 0)}</div>
      <div class="kpi-u">백만원 (수출·기타 조건 일정 시)</div>
    </div>
  `;

  renderMiniBars(
    $('sub-gains-bars'),
    res.top_prod_gains.map((x) => ({ code: x.code, name: x.name, value: x.gain })),
    'gain'
  );
  renderMiniBars(
    $('sub-savings-bars'),
    res.top_imp_savings.map((x) => ({ code: x.code, name: x.name, value: x.saving })),
    'imp'
  );
  $('sub-result').classList.remove('hidden');
}

/* TAB 3: FX & Price Shock */
async function runPriceShock() {
  if (!state.dataset || !state.ready || state.loading) return;
  const current = ticket('price');
  state.lastPriceResult = null; $('price-result').classList.add('hidden');
  $('policy-result')?.classList.add('hidden');
  const pct = Number($('price-shock-pct').value);
  if ($('price-shock-pct').value.trim() === '' || !Number.isFinite(pct) || pct < -100 || pct > 1e6) {
    $('price-note').textContent = '변동률은 -100% 이상, 1,000,000% 이하로 입력해 주세요.';
    return;
  }
  $('price-note').textContent = '계산 중...';
  const targetCode = state.priceMode === 'single_item' ? $('price-item-select').value : '';
  try {
    setStatus('가격모형 계산 중...', 'loading');
    const res = await callWorker('price_shock', { mode: state.priceMode, shockPct: pct, targetCode });
    if (!current()) return;
    state.lastPriceResult = res; $('price-note').textContent = '';
    renderPriceResult(res);

    const mx = res.summary.max_sector;
    if (pct > 0) {
      setTutor(
        'alert',
        '환율·물가 파급 해설',
        `<strong>${escHtml(res.scenario_label)}</strong>이 발생하면 수입 원재료를 직접 쓰는 비용뿐 아니라, 그 제품을 사 쓰는 다른 산업의 원가까지 연쇄적으로 올라 국내 생산 산업의 단순평균 물가가 <strong>+${fmtNum(res.summary.mean_pct, 2)}%</strong> 상승해요. 가장 민감한 <strong>${escHtml(mx ? mx.name : '-')}</strong>은 직접 원가(+${fmtNum(mx ? mx.direct_pct : 0, 2)}%)와 간접 파급(+${fmtNum(mx ? mx.indirect_pct : 0, 2)}%)이 합쳐져 총 <strong>+${fmtNum(mx ? mx.total_pct : 0, 2)}%</strong>의 상승 압력을 받습니다.`
      );
    } else if (pct < 0) {
      setTutor(
        'insight',
        '환율·물가 파급 해설',
        `<strong>${escHtml(res.scenario_label)}</strong> 시 수입 원재료 부담이 연쇄적으로 줄어들어 국내 생산 산업의 단순평균 물가가 <strong>${fmtNum(res.summary.mean_pct, 2)}%</strong> 낮아집니다. 수입 비중이 큰 <strong>${escHtml(mx ? mx.name : '-')}</strong>에서 원가 하락 폭(<strong>${fmtNum(mx ? mx.total_pct : 0, 2)}%</strong>)이 가장 크게 나타나요.`
      );
    }
    if (pct === 0) setTutor('guide','환율·물가 파급 해설','가격 충격이 0%이므로 모든 파급 효과가 0입니다.');
    setStatus(`${state.dataset.label} 완료`, 'ready');
  } catch (err) {
    if (!current()) return;
    setStatus('계산 오류', 'error'); $('price-note').textContent = err.message;
  }
}

function renderPriceResult(res) {
  const s = res.summary;
  const mx = s.max_sector || { name: '-', total_pct: 0 };
  const mn = s.min_sector || { name: '-', total_pct: 0 };

  $('price-kpis').innerHTML = `
    <div class="kpi-box">
      <div class="kpi-k">총산출 가중평균 물가변동</div>
      <div class="kpi-v" style="color:#ea580c;">${s.weighted_mean_pct >= 0 ? '+' : ''}${fmtNum(s.weighted_mean_pct, 2)}%</div>
      <div class="kpi-u">단순평균 ${s.mean_pct >= 0 ? '+' : ''}${fmtNum(s.mean_pct, 2)}% · 전가율 100% 가정</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">최고 민감 산업</div>
      <div class="kpi-v">${mx.total_pct >= 0 ? '+' : ''}${fmtNum(mx.total_pct, 2)}%</div>
      <div class="kpi-u">${escHtml(mx.name)}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">최저 민감 산업</div>
      <div class="kpi-v">${mn.total_pct >= 0 ? '+' : ''}${fmtNum(mn.total_pct, 2)}%</div>
      <div class="kpi-u">${escHtml(mn.name)}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">분석 시나리오</div>
      <div class="kpi-v" style="font-size:0.86rem;">${escHtml(res.scenario_label)}</div>
      <div class="kpi-u">Leontief 가격모형 (직접+간접)</div>
    </div>
  `;

  $('price-scenario-note').textContent = `국내 생산 산업 ${s.domestic_sector_count}개 중 상위 20개 · 총 변동률(%) = 직접 원가(%) + 간접 파급(%) · 민감도는 절댓값 기준`;

  const top = res.top_items || [];
  const maxAbs = Math.max(...top.map((x) => Math.abs(x.total_pct)), 0.1);
  let html = `
    <thead>
      <tr>
        <th>순위</th><th>코드</th><th>산업명</th>
        <th>총 물가변동 (%)</th><th>직접 원가 (%)</th><th>간접 파급 (%)</th><th>수입유발계수</th><th>강도</th>
      </tr>
    </thead><tbody>`;

  top.forEach((it, idx) => {
    const w = Math.min(100, (Math.abs(it.total_pct) / maxAbs) * 100).toFixed(1);
    const sign = it.total_pct >= 0 ? '+' : '';
    html += `
      <tr>
        <td class="num">${idx + 1}</td>
        <td class="code-cell">${escHtml(it.code)}</td>
        <td>${escHtml(it.name)}</td>
        <td class="num"><strong style="color:#ea580c;">${sign}${fmtNum(it.total_pct, 3)}%</strong></td>
        <td class="num">${it.direct_pct >= 0 ? '+' : ''}${fmtNum(it.direct_pct, 3)}%</td>
        <td class="num">${it.indirect_pct >= 0 ? '+' : ''}${fmtNum(it.indirect_pct, 3)}%</td>
        <td class="num">${fmtNum(it.imp_mult, 4)}</td>
        <td class="num"><span class="inline-bar"><span style="width:${w}%;background:#ea580c;"></span></span></td>
      </tr>`;
  });
  html += '</tbody>';
  $('price-table').innerHTML = html;
  $('price-result').classList.remove('hidden');
}


/* TAB 4: Final Demand Policy Efficiency Comparison */
async function runPolicyComp() {
  if (!state.dataset || !state.ready || state.loading) return;
  const budget = Number($('policy-budget')?.value);
  if (!Number.isFinite(budget) || budget <= 0) {
    alert('비교 예산은 0보다 큰 숫자로 입력해 주세요.');
    return;
  }
  const current = ticket('policy');
  try {
    setStatus('정책 효율 비교 계산 중...', 'loading');
    const res = await callWorker('policy_comp', { budget, basis: state.policyBasis });
    if (current !== state.tickets.policy) return;
    state.lastPolicyResult = res;
    renderPolicyComp(res);
    setStatus(`${state.dataset.label} 준비`, 'ready');
  } catch (err) {
    if (current !== state.tickets.policy) return;
    setStatus('계산 오류', 'error');
    alert(err.message);
  }
}

function renderPolicyComp(res) {
  const h = res.highlights || {};
  const bp = h.best_prod || { name: '-', prod_coeff: 0, prod_amt: 0 };
  const bv = h.best_va || { name: '-', dom_retain_pct: 0, va_amt: 0 };
  const hi = h.highest_imp || { name: '-', imp_leak_pct: 0, imp_amt: 0 };

  $('policy-highlights').innerHTML = `
    <div class="kpi-box">
      <div class="kpi-k">최고 생산유발 경로</div>
      <div class="kpi-v" style="color:#1d4ed8;">${escHtml(bp.name)}</div>
      <div class="kpi-u">계수 ${fmtNum(bp.prod_coeff, 4)} · ${fmtNum(bp.prod_amt, 0)} 백만원</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">최고 국내 부가가치(잔존율)</div>
      <div class="kpi-v" style="color:#15803d;">${escHtml(bv.name)}</div>
      <div class="kpi-u">잔존 ${bv.dom_retain_pct}% · ${fmtNum(bv.va_amt, 0)} 백만원</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">최고 해외 수입 누출</div>
      <div class="kpi-v" style="color:#ea580c;">${escHtml(hi.name)}</div>
      <div class="kpi-u">누출 ${hi.imp_leak_pct}% · ${fmtNum(hi.imp_amt, 0)} 백만원</div>
    </div>
  `;

  // Stacked bars (excluding benchmark or showing all cleanly)
  $('policy-bars').innerHTML = res.channels
    .map((c) => `
      <div class="policy-bar-row">
        <div class="policy-bar-name" title="${escHtml(c.name)}">${c.is_benchmark ? '· ' : ''}${escHtml(c.name)}</div>
        <div class="policy-track">
          <div class="policy-dom" style="width:${Math.max(0, Math.min(100, c.dom_retain_pct))}%"></div>
          <div class="policy-imp" style="width:${Math.max(0, Math.min(100, c.imp_leak_pct))}%"></div>
        </div>
        <div class="policy-bar-nums">
          <span style="color:#1d4ed8;font-weight:700;">${c.dom_retain_pct}%</span> /
          <span style="color:#ea580c;font-weight:700;">${c.imp_leak_pct}%</span>
        </div>
      </div>`)
    .join('');

  const isTotal = res.basis === 'total';
  let html = `
    <thead>
      <tr>
        <th>최종수요 경로</th>
        <th>생산유발액 (백만원)</th>
        <th>생산유발계수</th>
        <th>국내 부가가치 (백만원)</th>
        <th>잔존율 (%)</th>
        <th>수입유발액 (백만원)</th>
        <th>수입누출률 (%)</th>
        ${isTotal ? '<th>직접수입 최종재 (%)</th>' : ''}
      </tr>
    </thead><tbody>`;

  for (const c of res.channels) {
    const cls = c.is_benchmark ? ' class="summary-row"' : '';
    html += `
      <tr${cls}>
        <td><strong>${escHtml(c.name)}</strong></td>
        <td class="num"><strong>${fmtNum(c.prod_amt, 0)}</strong></td>
        <td class="num">${fmtNum(c.prod_coeff, 4)}</td>
        <td class="num" style="color:#15803d;"><strong>${fmtNum(c.va_amt, 0)}</strong></td>
        <td class="num">${fmtNum(c.dom_retain_pct, 2)}%</td>
        <td class="num" style="color:#ea580c;"><strong>${fmtNum(c.imp_amt, 0)}</strong></td>
        <td class="num">${fmtNum(c.imp_leak_pct, 2)}%</td>
        ${isTotal ? `<td class="num">${fmtNum(c.direct_imp_share_pct, 2)}%</td>` : ''}
      </tr>`;
  }
  html += '</tbody>';
  $('policy-table').innerHTML = html;

  // Populate channel drill-down selector
  const sel = $('policy-channel-select');
  const prevCode = sel.value;
  sel.innerHTML = res.channels
    .filter((c) => !c.is_benchmark)
    .map((c) => `<option value="${escHtml(c.code)}">${escHtml(c.name)}</option>`)
    .join('');
  if (res.channels.some((c) => c.code === prevCode)) sel.value = prevCode;
  renderPolicyTopSectors();

  $('policy-result').classList.remove('hidden');
}

function renderPolicyTopSectors() {
  const res = state.lastPolicyResult;
  if (!res) return;
  const code = $('policy-channel-select').value;
  const ch = res.channels.find((c) => c.code === code) || res.channels[0];
  if (!ch) return;
  $('policy-top-note').textContent = `${ch.name} ${fmtNum(res.budget, 0)} 백만원 투입 시 산업별 생산유발액 (백만원, 비중 %)`;
  renderMiniBars(
    $('policy-top-sectors'),
    ch.top_sectors.map((x) => ({ code: x.code, name: x.name, value: x.prod_amt, share_pct: x.share_pct })),
    ''
  );
}

function exportPolicyCsv() {
  const res = state.lastPolicyResult;
  if (!res) return;
  const rows = [
    ['기준예산(백만원)', res.budget, '분모기준', res.basis === 'total' ? '총최종수요(국산+수입)' : '국산최종수요(BOK표준)'],
    ['코드', '최종수요경로', '생산유발액(백만원)', '생산유발계수', '부가가치유발액(백만원)', '국내잔존율(%)', '수입유발액(백만원)', '수입누출률(%)', '직접수입최종재(%)'],
  ];
  for (const c of res.channels) {
    rows.push([c.code, c.name, c.prod_amt, c.prod_coeff, c.va_amt, c.dom_retain_pct, c.imp_amt, c.imp_leak_pct, c.direct_imp_share_pct]);
  }
  downloadCsv(rows, `io-2023-policy-comparison-${res.basis}.csv`);
}

function exportPriceCsv() {
  if (!state.lastPriceResult) return;
  const rows = [['코드', '산업명', '총물가변동(%)', '직접원가(%)', '간접파급(%)', '수입유발계수']];
  for (const it of state.lastPriceResult.all_items) {
    rows.push([it.code, it.name, it.total_pct, it.direct_pct, it.indirect_pct, it.imp_mult]);
  }
  downloadCsv(rows, 'io-2023-price-shock.csv');
}

/* Final Demand */
function renderFinalDemand(d) {
  if (!d) return;
  if (d.sector_detail) {
    const sd = d.sector_detail;
    $('fd-sector-title').textContent = `[${sd.sector.code}] ${sd.sector.name} · 최종수요 항목별 유발액 (백만원)`;
    let h = '<table class="data-table"><thead><tr><th>구분 (백만원)</th>';
    d.categories.forEach((c) => { h += `<th>${escHtml(c.name)}</th>`; });
    h += '</tr></thead><tbody>';
    [['생산유발액', sd.prod], ['부가가치유발액', sd.va], ['수입유발액', sd.imp]].forEach(([lbl, arr]) => {
      h += `<tr><td><strong>${lbl}</strong></td>`;
      arr.forEach((v) => { h += `<td class="num">${fmtNum(v, 0)}</td>`; });
      h += '</tr>';
    });
    h += '</tbody></table>';
    $('fd-sector-wrap').innerHTML = h;
  }

  let th = '<thead><tr><th>전 산업 항목 (단위)</th>';
  d.categories.forEach((c) => { th += `<th>${escHtml(c.name)}</th>`; });
  th += '</tr></thead><tbody>';
  [
    ['생산유발액 (백만원)', d.prod.total, 0],
    ['생산유발계수 (원/원)', d.prod.coeff, 4],
    ['부가가치유발액 (백만원)', d.va.total, 0],
    ['부가가치유발계수 (원/원)', d.va.coeff, 4],
    ['수입유발액 (백만원)', d.imp.total, 0],
    ['수입유발계수 (원/원)', d.imp.coeff, 4],
  ].forEach(([lbl, arr, dg]) => {
    const cls = lbl.includes('계수') ? ' class="summary-row"' : '';
    th += `<tr${cls}><td>${lbl}</td>`;
    arr.forEach((v) => { th += `<td class="num">${fmtNum(v, dg)}</td>`; });
    th += '</tr>';
  });
  th += '</tbody>';
  $('fd-total-table').innerHTML = th;
}

/* TAB 4: Sheets & Linkage */
async function loadSheetPreview() {
  if (!state.dataset || !state.ready || state.loading) return;
  const current = ticket('sheet');
  const sheetName = $('sheet-select').value;
  try {
    const res = await callWorker('sheet_preview', {
      sheetName,
      rowQuery: $('row-search').value,
      colQuery: $('col-search').value,
      maxRows: 60,
      maxCols: 16, rowOffset: state.rowOffset, colOffset: state.colOffset,
    });
    if (!current()) return;
    state.rowOffset = res.row_offset; state.colOffset = res.col_offset;
    $('sheet-row-prev').disabled = res.row_offset === 0; $('sheet-row-next').disabled = res.row_offset + res.rows.length >= res.matched_rows;
    $('sheet-col-prev').disabled = res.col_offset === 0; $('sheet-col-next').disabled = res.col_offset + res.headers.length >= res.matched_cols;
    $('sheet-unit-badge').textContent = `${res.unit}`;
    $('sheet-info-line').textContent =
      `${res.title} · 일치 ${res.matched_rows}행 × ${res.matched_cols}열 (행 ${res.rows.length ? res.row_offset+1 : 0}–${res.row_offset+res.rows.length}, 열 ${res.headers.length ? res.col_offset+1 : 0}–${res.col_offset+res.headers.length} 표시)`;

    const digits = res.sheet_name.includes('계수') ? 4 : 0;
    let html = '<thead><tr><th>코드</th><th>산업/항목명</th>';
    res.headers.forEach((h) => {
      html += `<th title="${escHtml(h.name)}">${escHtml(h.code)}<br/><small>${escHtml(h.name.slice(0, 10))}</small></th>`;
    });
    html += '</tr></thead><tbody>';
    res.rows.forEach((r) => {
      html += `<tr${r.is_summary ? ' class="summary-row"' : ''}><td class="code-cell">${escHtml(r.code)}</td><td>${escHtml(r.name)}</td>`;
      r.values.forEach((v) => { html += `<td class="num">${fmtNum(v, digits)}</td>`; });
      html += '</tr>';
    });
    html += '</tbody>';
    $('sheet-table').innerHTML = html;
  } catch (err) {
    if (current()) { $('sheet-table').innerHTML = ''; $('sheet-info-line').textContent = err.message; }
  }
}

async function ensureLinkageLoaded() {
  if (state.linkageData || !state.dataset || !state.ready || state.loading) return;
  const current = ticket('linkage');
  try {
    setStatus('연쇄효과 계산 중...', 'loading');
    const data = await callWorker('linkage');
    if (!current()) return;
    state.linkageData = data;
    renderLinkageScatter(state.linkageData.items);
    renderLinkageTable();
    const qc = state.linkageData.quad_counts;
    setTutor(
      'guide',
      '연쇄효과 4사분면 읽는 법',
      `오른쪽 위 <strong>Q1(핵심 기간산업, ${qc.Q1}개)</strong>은 부품도 많이 사 쓰고(영향력≥1) 다른 산업에 재료로도 많이 공급하는(감응도≥1) 한국 경제의 중추 산업들이에요. 표의 정렬 기준을 바꾸면 <strong>수입유발계수가 가장 높은 산업</strong> 순위도 한눈에 비교할 수 있습니다.`
    );
    setStatus(`${state.dataset.label} 준비`, 'ready');
  } catch (err) {
    if (!current()) return;
    setStatus('오류', 'error');
    alert(err.message);
  }
}

function renderLinkageScatter(items) {
  const W = 400, H = 340, padL = 42, padR = 16, padT = 18, padB = 34;
  const maxX = Math.max(1.5, ...items.map((i) => i.power)) * 1.05;
  const minX = Math.min(0.45, ...items.map((i) => i.power)) * 0.92;
  const maxY = Math.max(1.6, ...items.map((i) => i.sensitivity)) * 1.05;
  const minY = Math.min(0.35, ...items.map((i) => i.sensitivity)) * 0.9;
  const sx = (x) => padL + ((x - minX) / (maxX - minX)) * (W - padL - padR);
  const sy = (y) => H - padB - ((y - minY) / (maxY - minY)) * (H - padT - padB);
  const x1 = sx(1.0), y1 = sy(1.0);
  const colors = { Q1: '#2563eb', Q2: '#16a34a', Q3: '#d97706', Q4: '#64748b' };

  let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">`;
  svg += `<rect x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}" fill="#fafcff" stroke="#e2e8f0"/>`;
  svg += `<line x1="${x1}" y1="${padT}" x2="${x1}" y2="${H - padB}" stroke="#94a3b8" stroke-dasharray="4,3"/>`;
  svg += `<line x1="${padL}" y1="${y1}" x2="${W - padR}" y2="${y1}" stroke="#94a3b8" stroke-dasharray="4,3"/>`;
  svg += `<text x="${W - padR - 4}" y="${padT + 13}" text-anchor="end" font-size="10" fill="#2563eb" font-weight="700">Q1 핵심</text>`;
  svg += `<text x="${W - padR - 4}" y="${H - padB - 5}" text-anchor="end" font-size="10" fill="#16a34a" font-weight="700">Q2 후방</text>`;
  svg += `<text x="${padL + 4}" y="${padT + 13}" text-anchor="start" font-size="10" fill="#d97706" font-weight="700">Q3 전방</text>`;
  svg += `<text x="${padL + 4}" y="${H - padB - 5}" text-anchor="start" font-size="10" fill="#64748b" font-weight="700">Q4 독립</text>`;
  svg += `<text x="${(padL + W - padR) / 2}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="#475569">영향력계수 (평균=1.0)</text>`;
  svg += `<text x="12" y="${(padT + H - padB) / 2}" text-anchor="middle" font-size="10.5" fill="#475569" transform="rotate(-90 12 ${(padT + H - padB) / 2})">감응도계수</text>`;

  const r = items.length > 120 ? 2.8 : 4.2;
  for (const it of items) {
    const tip = `[${it.code}] ${it.name} | 영향력 ${it.power}, 감응도 ${it.sensitivity}, 수입유발 ${it.imp_mult}`;
    svg += `<circle cx="${sx(it.power).toFixed(1)}" cy="${sy(it.sensitivity).toFixed(1)}" r="${r}" fill="${colors[it.quadrant]}" fill-opacity="0.78" stroke="#fff" stroke-width="0.6"><title>${escHtml(tip)}</title></circle>`;
  }
  svg += '</svg>';
  $('linkage-chart-wrap').innerHTML = svg;
}

function renderLinkageTable() {
  if (!state.linkageData) return;
  const q = $('linkage-search').value.trim().toLowerCase();
  const sortKey = $('linkage-sort').value;
  const items = state.linkageData.items
    .filter((it) => {
      if (state.quadFilter !== 'ALL' && it.quadrant !== state.quadFilter) return false;
      if (q && !it.code.toLowerCase().includes(q) && !it.name.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => b[sortKey] - a[sortKey]);

  let html = `
    <thead>
      <tr>
        <th>순위</th><th>코드</th><th>산업명</th><th>유형</th>
        <th>수입유발</th><th>영향력</th><th>감응도</th><th>생산유발</th><th>부가가치</th>
      </tr>
    </thead><tbody>`;

  state.linkagePage = Math.max(0, Math.min(state.linkagePage, Math.ceil(items.length/120)-1));
  const offset = state.linkagePage * 120;
  $('linkage-page-note').textContent = `${items.length}개 중 ${items.length ? offset+1 : 0}–${Math.min(offset+120, items.length)} 표시`;
  $('linkage-prev').disabled = offset === 0; $('linkage-next').disabled = offset+120 >= items.length;
  items.slice(offset, offset+120).forEach((it, idx) => {
    html += `
      <tr>
        <td class="num">${offset + idx + 1}</td>
        <td class="code-cell">${escHtml(it.code)}</td>
        <td>${escHtml(it.name)}</td>
        <td><span class="qtag q-${it.quadrant}">${it.quadrant}</span></td>
        <td class="num"><strong style="color:#ea580c;">${fmtNum(it.imp_mult, 4)}</strong></td>
        <td class="num">${fmtNum(it.power, 4)}</td>
        <td class="num">${fmtNum(it.sensitivity, 4)}</td>
        <td class="num">${fmtNum(it.prod_mult, 4)}</td>
        <td class="num">${fmtNum(it.va_mult, 4)}</td>
      </tr>`;
  });
  html += '</tbody>';
  $('linkage-table').innerHTML = html;
}

/* Bindings */
document.addEventListener('DOMContentLoaded', () => {
  initWorker();

  document.querySelectorAll('#dataset-seg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#dataset-seg .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.selectedDatasetBtn = btn;
    });
  });

  $('btn-load-excel').addEventListener('click', loadSelectedExcel);
  $('btn-quick-start').addEventListener('click', () => { document.querySelector('#dataset-seg .seg-btn').click(); loadSelectedExcel(); });
  $('btn-retry-engine').addEventListener('click', initWorker);
  $('local-file-input').addEventListener('change', (e) => loadLocalExcel(e.target.files[0]));

  // Main Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.dataset.tab;
      $(target).classList.add('active');
      if (target === 'tab-sub') {
        if ($('sub-result').classList.contains('hidden')) runImportSub();
      } else if (target === 'tab-policy') {
        if (!state.lastPolicyResult) runPolicyComp();
      } else if (target === 'tab-price') {
        if (!state.lastPriceResult) runPriceShock();
      } else if (target === 'tab-explore') {
        if ($('ex-linkage').classList.contains('active')) ensureLinkageLoaded();
        setTutor('guide', '원본 시트 탐색 안내', '투입산출표의 <strong>행(가로)</strong>은 “어디로 팔려 나갔는가(수요)”, <strong>열(세로)</strong>은 “무엇을 사서 만들었는가(투입)”를 뜻해요. 검색창에 산업명이나 코드를 입력하면 원하는 행·열만 골라 볼 수 있습니다.');
      }
    });
  });

  // Tab 1 subtabs
  document.querySelectorAll('[data-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-sub]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.sub-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.sub).classList.add('active');
    });
  });

  // Tab 4 subtabs
  document.querySelectorAll('[data-ex]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-ex]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.ex-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.ex).classList.add('active');
      if (btn.dataset.ex === 'ex-linkage') ensureLinkageLoaded();
    });
  });

  // Autocomplete
  const sInput = $('industry-search');
  sInput.addEventListener('focus', () => renderIndustryDropdown(sInput.value));
  sInput.addEventListener('input', () => renderIndustryDropdown(sInput.value));
  sInput.addEventListener('blur', () => setTimeout(() => $('industry-dropdown').classList.add('hidden'), 140));
  sInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = $('industry-dropdown').querySelector('.combo-item[data-code]');
      if (first) {
        selectIndustry(first.dataset.code);
        $('industry-dropdown').classList.add('hidden');
        sInput.blur();
      }
    }
  });

  // Shock simulator
  $('btn-run-shock').addEventListener('click', () => runShockSim(true));
  $('btn-add-shock').addEventListener('click', addCurrentShock);
  $('shock-amount').addEventListener('input', () => { if (!state.shocks.length) { clearShockResult(); $('shock-note').textContent = '입력 변경 · 다시 계산해 주세요.'; } });
  $('shock-amount').addEventListener('keydown', (e) => { if (e.key === 'Enter') runShockSim(true); });
  document.querySelectorAll('.chip-btn[data-amt]').forEach((b) => {
    b.addEventListener('click', () => {
      $('shock-amount').value = b.dataset.amt;
      runShockSim(true);
    });
  });
  document.querySelectorAll('#shock-view-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#shock-view-seg .seg-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.shockView = b.dataset.view;
      renderShockTable();
    });
  });
  $('btn-export-csv').addEventListener('click', exportShockCsv);

  // Import Substitution
  $('sub-rate-slider').addEventListener('input', (e) => {
    $('sub-rate-label').textContent = `${e.target.value}%`;
    invalidate('sub'); $('sub-result').classList.add('hidden'); $('sub-note').textContent = '국산화율 변경 · 다시 계산해 주세요.';
  });
  $('btn-run-sub').addEventListener('click', runImportSub);

  // Price Shock
  document.querySelectorAll('#price-mode-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#price-mode-seg .seg-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.priceMode = b.dataset.mode;
      clearPriceResult();
      $('price-item-select').classList.toggle('hidden', state.priceMode !== 'single_item');
    });
  });
  function clearPriceResult() { invalidate('price'); state.lastPriceResult = null; $('price-result').classList.add('hidden');
  $('policy-result')?.classList.add('hidden'); $('price-note').textContent = '입력 변경 · 다시 계산해 주세요.'; }
  $('price-shock-pct').addEventListener('input', clearPriceResult);
  $('price-item-select').addEventListener('change', clearPriceResult);
  $('btn-run-price').addEventListener('click', runPriceShock);
  document.querySelectorAll('.price-preset').forEach((b) => {
    b.addEventListener('click', () => {
      $('price-shock-pct').value = b.dataset.pct;
      runPriceShock();
    });
  });
  $('btn-export-price-csv').addEventListener('click', exportPriceCsv);

  // v8: Tab 4 Policy Efficiency Comparison bindings
  $('btn-run-policy')?.addEventListener('click', runPolicyComp);
  $('policy-budget')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') runPolicyComp(); });
  document.querySelectorAll('.policy-preset').forEach((b) => {
    b.addEventListener('click', () => {
      $('policy-budget').value = b.dataset.amt;
      runPolicyComp();
    });
  });
  document.querySelectorAll('#policy-basis-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#policy-basis-seg .seg-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.policyBasis = b.dataset.basis;
      runPolicyComp();
    });
  });
  $('policy-channel-select')?.addEventListener('change', renderPolicyTopSectors);
  $('btn-export-policy-csv')?.addEventListener('click', exportPolicyCsv);

  // v7: Tab 2 & Tab 4 CSV export
  $('btn-export-sub-csv')?.addEventListener('click', () => {
    const r = state.lastSubResult;
    if (!r) return;
    const rows = [
      ['구분', '코드', '산업/품목명', '금액(백만원)'],
      ['요약', r.sector.code, r.sector.name + ' (생산증가)', r.diff.prod_gain],
      ['요약', r.sector.code, r.sector.name + ' (부가가치증가)', r.diff.va_gain],
      ['요약', r.sector.code, r.sector.name + ' (수입절감)', r.diff.imp_saving],
    ];
    (r.top_prod_gains || []).forEach((x) => rows.push(['국내생산증가', x.code, x.name, x.gain]));
    (r.top_imp_savings || []).forEach((x) => rows.push(['해외수입절감', x.code, x.name, x.saving]));
    downloadCsv(rows, 'io-2023-import-substitution.csv');
  });

  $('btn-export-linkage-csv')?.addEventListener('click', () => {
    if (!state.linkageData) return;
    const rows = [['코드', '산업명', '유형', '수입유발계수', '영향력계수', '감응도계수', '생산유발계수', '부가가치유발계수']];
    for (const it of state.linkageData.items) {
      rows.push([it.code, it.name, it.quadrant, it.imp_mult, it.power, it.sensitivity, it.prod_mult, it.va_mult]);
    }
    downloadCsv(rows, 'io-2023-linkage-ranking.csv');
  });

  // Final demand toggle
  $('chk-fd-total').addEventListener('change', (e) => {
    $('fd-total-wrap').classList.toggle('hidden', !e.target.checked);
  });

  // Tab 4 sheet search
  const triggerSheet = () => {
    clearTimeout(state.sheetTimer); invalidate('sheet'); state.rowOffset = state.colOffset = 0;
    $('sheet-table').innerHTML = '';
    state.sheetTimer = setTimeout(loadSheetPreview, 180);
  };
  $('sheet-select').addEventListener('change', triggerSheet);
  for (const [id,key,delta] of [['sheet-row-prev','rowOffset',-60],['sheet-row-next','rowOffset',60],['sheet-col-prev','colOffset',-16],['sheet-col-next','colOffset',16]]) {
    $(id).addEventListener('click', () => { clearTimeout(state.sheetTimer); state[key] = Math.max(0,state[key]+delta); loadSheetPreview(); });
  }
  $('row-search').addEventListener('input', triggerSheet);
  $('col-search').addEventListener('input', triggerSheet);

  // Linkage filters
  document.querySelectorAll('#quad-filter-seg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#quad-filter-seg .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.quadFilter = btn.dataset.q; state.linkagePage = 0;
      renderLinkageTable();
    });
  });
  $('linkage-search').addEventListener('input', () => { state.linkagePage=0; renderLinkageTable(); });
  $('linkage-sort').addEventListener('change', () => { state.linkagePage=0; renderLinkageTable(); });
  $('linkage-prev').addEventListener('click', () => { state.linkagePage--; renderLinkageTable(); });
  $('linkage-next').addEventListener('click', () => { state.linkagePage++; renderLinkageTable(); });
});
