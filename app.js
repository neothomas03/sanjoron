/* app.js - UI controller for 2023 Korea Input-Output Table Analyzer */

const state = {
  worker: null,
  reqId: 0,
  pending: new Map(),
  dataset: null,
  sectors: [],
  shocks: [],
  lastShockResult: null,
  linkageData: null,
  fdData: null,
};

const $ = (id) => document.getElementById(id);

function setStatus(text, mode = 'loading') {
  const pill = $('engine-status');
  pill.className = `status-pill status-${mode}`;
  $('status-text').textContent = text;
}

function fmtNum(val, digits = 0) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
  return Number(val).toLocaleString('ko-KR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function callWorker(action, payload = {}) {
  return new Promise((resolve, reject) => {
    const id = ++state.reqId;
    state.pending.set(id, { resolve, reject });
    state.worker.postMessage({ id, action, payload });
  });
}

function initWorker() {
  state.worker = new Worker('./worker.js');
  state.worker.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === 'status') {
      setStatus(msg.message, 'loading');
      return;
    }
    const handler = state.pending.get(msg.id);
    if (!handler) return;
    state.pending.delete(msg.id);
    if (msg.ok) handler.resolve(msg.data);
    else handler.reject(new Error(msg.error || '알 수 없는 오류'));
  };
  state.worker.onerror = (err) => {
    setStatus('워커 오류: ' + err.message, 'error');
  };

  callWorker('init')
    .then(() => {
      setStatus('분석 엔진 준비 완료', 'ready');
      $('btn-load-excel').disabled = false;
    })
    .catch((err) => {
      setStatus('초기화 실패: ' + err.message, 'error');
    });
}

function populateSectorSelect(selectEl, filterText = '') {
  const q = filterText.trim().toLowerCase();
  const prev = selectEl.value;
  const filtered = state.sectors.filter(
    (s) => !q || s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
  );
  selectEl.innerHTML = filtered
    .map((s) => `<option value="${escHtml(s.code)}">[${escHtml(s.code)}] ${escHtml(s.name)}</option>`)
    .join('');
  if (filtered.some((s) => s.code === prev)) {
    selectEl.value = prev;
  }
}

function onDatasetLoaded(info) {
  state.dataset = info;
  state.sectors = info.sectors || [];
  state.shocks = [];
  state.lastShockResult = null;
  state.linkageData = null;
  state.fdData = null;

  $('meta-label').textContent = info.label;
  $('meta-basis').textContent = `${info.year} · ${info.price_basis}`;
  $('meta-sectors').textContent = fmtNum(info.sector_count);
  $('meta-sheets').textContent = fmtNum(info.sheetnames.length);
  $('dataset-meta').classList.remove('hidden');
  $('empty-state').classList.add('hidden');
  $('workspace').classList.remove('hidden');

  // Populate sheet select
  const sheetSel = $('sheet-select');
  sheetSel.innerHTML = info.sheetnames
    .map((s) => `<option value="${escHtml(s)}">${escHtml(s)}</option>`)
    .join('');

  // Populate sector selects
  ['profile-select', 'shock-sector-select', 'fd-sector-select'].forEach((id) => {
    populateSectorSelect($(id), '');
  });
  $('profile-search').value = '';
  $('shock-sector-search').value = '';
  $('fd-sector-search').value = '';
  renderShockChips();
  $('shock-result').classList.add('hidden');
  $('profile-content').classList.add('hidden');

  setStatus(`${info.label} 로딩 완료 (${info.sector_count}개 산업)`, 'ready');

  // Load initial views
  loadSheetPreview();
  loadSectorProfile();
}

async function loadSelectedExcel() {
  const sel = $('dataset-select');
  const opt = sel.options[sel.selectedIndex];
  const url = opt.dataset.url;
  const label = opt.textContent;
  $('btn-load-excel').disabled = true;
  try {
    const info = await callWorker('load_url', { url, label });
    onDatasetLoaded(info);
  } catch (err) {
    setStatus('로딩 오류: ' + err.message, 'error');
    alert('엑셀 자료를 불러오는 중 오류가 발생했습니다:\n' + err.message);
  } finally {
    $('btn-load-excel').disabled = false;
  }
}

async function loadLocalExcel(file) {
  if (!file) return;
  $('btn-load-excel').disabled = true;
  try {
    const buffer = await file.arrayBuffer();
    const info = await callWorker('load_buffer', { buffer, label: `로컬 파일 (${file.name})` });
    onDatasetLoaded(info);
  } catch (err) {
    setStatus('파일 파싱 오류: ' + err.message, 'error');
    alert('로컬 엑셀 파일을 읽는 중 오류가 발생했습니다:\n' + err.message);
  } finally {
    $('btn-load-excel').disabled = false;
    $('local-file-input').value = '';
  }
}

/* TAB 1: Sheet Explorer */
async function loadSheetPreview() {
  if (!state.dataset) return;
  const sheetName = $('sheet-select').value;
  const rowQuery = $('row-search').value;
  const colQuery = $('col-search').value;
  try {
    setStatus(`시트 조회 중: ${sheetName}`, 'loading');
    const res = await callWorker('sheet_preview', {
      sheetName,
      rowQuery,
      colQuery,
      maxRows: 60,
      maxCols: 18,
    });
    renderSheetTable(res);
    setStatus(`${state.dataset.label} 준비 완료`, 'ready');
  } catch (err) {
    setStatus('시트 조회 오류', 'error');
    alert(err.message);
  }
}

function renderSheetTable(res) {
  $('sheet-unit-badge').textContent = `${res.unit} (${res.unit_desc})`;
  $('sheet-info-line').textContent =
    `[${res.title}] 전체 ${res.total_rows}행 × ${res.total_cols}열 중 검색 일치 ${res.matched_rows}행 × ${res.matched_cols}열 ` +
    `(화면 표시: 최대 ${res.rows.length}행 × ${res.headers.length}열 · 좁혀 보려면 행/열 검색어를 입력하세요)`;

  const isCoeff = res.sheet_name.includes('계수');
  const digits = isCoeff ? 4 : 0;

  let html = '<thead><tr><th>코드</th><th>산업/항목명</th>';
  for (const h of res.headers) {
    html += `<th title="${escHtml(h.name)}">${escHtml(h.code)}<br/><small>${escHtml(h.name.slice(0, 14))}</small></th>`;
  }
  html += '</tr></thead><tbody>';

  for (const r of res.rows) {
    const cls = r.is_summary ? ' class="summary-row"' : '';
    html += `<tr${cls}><td class="code-cell">${escHtml(r.code)}</td><td>${escHtml(r.name)}</td>`;
    for (const v of r.values) {
      html += `<td class="num">${fmtNum(v, digits)}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody>';
  $('sheet-table').innerHTML = html;
}

/* TAB 2: Sector Profile */
async function loadSectorProfile() {
  if (!state.dataset) return;
  const sectorCode = $('profile-select').value;
  if (!sectorCode) return;
  try {
    setStatus('산업 프로파일 계산 중...', 'loading');
    const res = await callWorker('sector_profile', { sectorCode });
    renderSectorProfile(res);
    setStatus(`${state.dataset.label} 준비 완료`, 'ready');
  } catch (err) {
    setStatus('프로파일 오류', 'error');
    alert(err.message);
  }
}

function renderBarList(containerEl, items, altColor = false) {
  if (!items || items.length === 0) {
    containerEl.innerHTML = '<p class="muted">해당 거래 내역이 없습니다.</p>';
    return;
  }
  const maxVal = Math.max(...items.map((x) => Math.abs(x.value)), 1);
  containerEl.innerHTML = items
    .map((it) => {
      const pct = Math.min(100, (Math.abs(it.value) / maxVal) * 100);
      return `
        <div class="bar-item">
          <div class="bar-name" title="[${escHtml(it.code)}] ${escHtml(it.name)}">[${escHtml(it.code)}] ${escHtml(it.name)}</div>
          <div class="bar-track"><div class="bar-fill ${altColor ? 'alt' : ''}" style="width:${pct.toFixed(1)}%"></div></div>
          <div class="bar-val">${fmtNum(it.value, 0)} (${fmtNum(it.share_pct, 1)}%)</div>
        </div>
      `;
    })
    .join('');
}

function renderSectorProfile(res) {
  const k = res.kpi;
  const cards = [
    { label: '총산출액', val: fmtNum(k.total_output, 0), unit: '백만원' },
    { label: '부가가치계 (부가가치율)', val: `${fmtNum(k.va_total, 0)} (${k.va_rate_pct}%)`, unit: '백만원 (%)' },
    { label: '중간투입계 (중간투입률)', val: `${fmtNum(k.inter_input, 0)} (${k.inter_rate_pct}%)`, unit: '백만원 (%)' },
    { label: '중간투입 수입의존도', val: `${k.imp_dep_rate_pct}%`, unit: '수입중간투입 / 총중간투입' },
    { label: '수출액 / 수입계', val: `${fmtNum(k.export_val, 0)} / ${fmtNum(k.import_val, 0)}`, unit: '백만원' },
    { label: '생산유발계수', val: fmtNum(k.prod_multiplier, 4), unit: '원/원 (최종수요 1원당)' },
    { label: '부가가치 / 수입유발계수', val: `${fmtNum(k.va_multiplier, 4)} / ${fmtNum(k.imp_multiplier, 4)}`, unit: '원/원 (합계 ≈ 1.0)' },
    { label: '영향력 / 감응도계수', val: `${fmtNum(k.power_dispersion, 4)} / ${fmtNum(k.sensitivity_dispersion, 4)}`, unit: '지수 (평균 = 1.0)' },
  ];

  $('profile-kpis').innerHTML = cards
    .map(
      (c) => `
      <div class="kpi-card">
        <div class="kpi-label">${c.label}</div>
        <div class="kpi-value">${c.val}</div>
        <div class="kpi-unit">${c.unit}</div>
      </div>`
    )
    .join('');

  renderBarList($('top-inputs-bars'), res.top_inputs, false);
  renderBarList($('top-outputs-bars'), res.top_outputs, true);
  $('profile-content').classList.remove('hidden');
}

/* TAB 3: Shock Simulator */
function renderShockChips() {
  const box = $('shock-list');
  if (state.shocks.length === 0) {
    box.innerHTML = '<span class="muted">충격 산업을 추가하거나, 위에서 선택한 산업으로 바로 [시뮬레이션 실행]을 누르세요.</span>';
    return;
  }
  box.innerHTML = state.shocks
    .map(
      (s, i) => `
      <span class="shock-chip">
        [${escHtml(s.code)}] ${escHtml(s.name)} : ${fmtNum(s.amount, 0)} 백만원
        <button data-idx="${i}" title="삭제">&times;</button>
      </span>`
    )
    .join('');

  box.querySelectorAll('button[data-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.shocks.splice(Number(btn.dataset.idx), 1);
      renderShockChips();
    });
  });
}

function addCurrentShock() {
  const code = $('shock-sector-select').value;
  const amount = Number($('shock-amount').value);
  if (!code || !Number.isFinite(amount) || amount === 0) {
    alert('유효한 산업과 0이 아닌 충격 금액(백만원)을 입력해 주세요.');
    return;
  }
  const sec = state.sectors.find((s) => s.code === code);
  const existing = state.shocks.find((x) => x.code === code);
  if (existing) existing.amount += amount;
  else state.shocks.push({ code, name: sec ? sec.name : code, amount });
  renderShockChips();
}

async function runShockSim() {
  let shocksToRun = state.shocks;
  if (shocksToRun.length === 0) {
    const code = $('shock-sector-select').value;
    const amount = Number($('shock-amount').value);
    if (!code || !Number.isFinite(amount) || amount === 0) {
      alert('충격 대상 산업과 금액(백만원)을 입력해 주세요.');
      return;
    }
    const sec = state.sectors.find((s) => s.code === code);
    shocksToRun = [{ code, name: sec ? sec.name : code, amount }];
  }

  try {
    setStatus('최종수요 충격 파급효과 계산 중...', 'loading');
    const res = await callWorker('shock_sim', { shocks: shocksToRun });
    state.lastShockResult = res;
    renderShockResult(res);
    setStatus(`${state.dataset.label} 시뮬레이션 완료`, 'ready');
  } catch (err) {
    setStatus('시뮬레이션 오류', 'error');
    alert(err.message);
  }
}

function renderShockResult(res) {
  const s = res.summary;
  const cards = [
    { label: '투입 최종수요 충격 (ΔY)', val: fmtNum(s.total_shock, 0), unit: '백만원' },
    { label: '총 생산유발액 (ΔX)', val: fmtNum(s.total_prod, 0), unit: `백만원 (승수 ${fmtNum(s.prod_multiplier, 4)})` },
    { label: '직접 / 간접 생산유발액', val: `${fmtNum(s.direct_prod, 0)} / ${fmtNum(s.indirect_prod, 0)}`, unit: '백만원' },
    { label: '총 부가가치유발액 (ΔV)', val: fmtNum(s.total_va, 0), unit: `백만원 (계수 ${fmtNum(s.va_multiplier, 4)})` },
    { label: '총 수입유발액 (ΔM)', val: fmtNum(s.total_imp, 0), unit: `백만원 (계수 ${fmtNum(s.imp_multiplier, 4)})` },
  ];

  $('shock-kpis').innerHTML = cards
    .map(
      (c) => `
      <div class="kpi-card">
        <div class="kpi-label">${c.label}</div>
        <div class="kpi-value">${c.val}</div>
        <div class="kpi-unit">${c.unit}</div>
      </div>`
    )
    .join('');

  $('shock-identity-note').innerHTML =
    `<strong>국민소득 항등식 검증:</strong> 부가가치유발액(${fmtNum(s.total_va, 2)}) + 수입유발액(${fmtNum(s.total_imp, 2)}) = ` +
    `<strong>${fmtNum(s.va_plus_imp, 2)} 백만원</strong> (투입 최종수요 충격 ${fmtNum(s.total_shock, 2)} 백만원과 일치)`;

  const barItems = res.top_effects.map((e) => ({
    code: e.code,
    name: e.name,
    value: e.prod_effect,
    share_pct: e.prod_share_pct,
  }));
  renderBarList($('shock-bars'), barItems, false);

  let html = `
    <thead>
      <tr>
        <th>순위</th><th>코드</th><th>산업명</th>
        <th>직접충격 (백만원)</th><th>생산유발액 (백만원)</th><th>간접유발액 (백만원)</th>
        <th>부가가치유발 (백만원)</th><th>수입유발 (백만원)</th><th>생산비중 (%)</th>
      </tr>
    </thead><tbody>`;

  res.top_effects.forEach((e, idx) => {
    html += `
      <tr>
        <td class="num">${idx + 1}</td>
        <td class="code-cell">${escHtml(e.code)}</td>
        <td>${escHtml(e.name)}</td>
        <td class="num">${fmtNum(e.direct_shock, 1)}</td>
        <td class="num"><strong>${fmtNum(e.prod_effect, 1)}</strong></td>
        <td class="num">${fmtNum(e.indirect_effect, 1)}</td>
        <td class="num">${fmtNum(e.va_effect, 1)}</td>
        <td class="num">${fmtNum(e.imp_effect, 1)}</td>
        <td class="num">${fmtNum(e.prod_share_pct, 2)}%</td>
      </tr>`;
  });
  html += '</tbody>';
  $('shock-table').innerHTML = html;
  $('shock-result').classList.remove('hidden');
}

function exportShockCsv() {
  if (!state.lastShockResult) return;
  const rows = [
    ['코드', '산업명', '직접충격(백만원)', '생산유발액(백만원)', '간접유발액(백만원)', '부가가치유발액(백만원)', '수입유발액(백만원)', '생산유발비중(%)'],
  ];
  for (const e of state.lastShockResult.all_effects) {
    rows.push([
      e.code,
      `"${String(e.name).replace(/"/g, '""')}"`,
      e.direct_shock,
      e.prod_effect,
      e.indirect_effect,
      e.va_effect,
      e.imp_effect,
      e.prod_share_pct,
    ]);
  }
  const csv = '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'io-2023-shock-simulation.csv';
  a.click();
  URL.revokeObjectURL(url);
}

/* TAB 4: Linkage Analysis */
async function ensureLinkageLoaded() {
  if (state.linkageData || !state.dataset) return;
  try {
    setStatus('전·후방 연쇄효과 분석 중...', 'loading');
    state.linkageData = await callWorker('linkage');
    renderLinkage();
    setStatus(`${state.dataset.label} 준비 완료`, 'ready');
  } catch (err) {
    setStatus('연쇄효과 오류', 'error');
    alert(err.message);
  }
}

function renderLinkage() {
  const d = state.linkageData;
  if (!d) return;
  const q = d.quad_counts;
  $('linkage-quad-cards').innerHTML = [
    { label: 'Q1. 중간수요적 제조형 (핵심 기간산업)', val: `${q.Q1}개`, unit: '영향력 ≥ 1.0 & 감응도 ≥ 1.0' },
    { label: 'Q2. 최종수요적 제조형 (후방연쇄 강함)', val: `${q.Q2}개`, unit: '영향력 ≥ 1.0 & 감응도 < 1.0' },
    { label: 'Q3. 중간수요적 원시산업형 (전방연쇄 강함)', val: `${q.Q3}개`, unit: '영향력 < 1.0 & 감응도 ≥ 1.0' },
    { label: 'Q4. 최종수요적 원시산업형 (독립형)', val: `${q.Q4}개`, unit: '영향력 < 1.0 & 감응도 < 1.0' },
  ]
    .map(
      (c) => `
      <div class="kpi-card">
        <div class="kpi-label">${c.label}</div>
        <div class="kpi-value">${c.val}</div>
        <div class="kpi-unit">${c.unit}</div>
      </div>`
    )
    .join('');

  renderLinkageScatter(d.items);
  renderLinkageTable();
}

function renderLinkageScatter(items) {
  const W = 760, H = 380, padL = 54, padR = 24, padT = 24, padB = 42;
  const maxX = Math.max(1.6, ...items.map((i) => i.power)) * 1.06;
  const minX = Math.min(0.4, ...items.map((i) => i.power)) * 0.92;
  const maxY = Math.max(1.8, ...items.map((i) => i.sensitivity)) * 1.06;
  const minY = Math.min(0.3, ...items.map((i) => i.sensitivity)) * 0.9;

  const sx = (x) => padL + ((x - minX) / (maxX - minX)) * (W - padL - padR);
  const sy = (y) => H - padB - ((y - minY) / (maxY - minY)) * (H - padT - padB);

  const x1 = sx(1.0);
  const y1 = sy(1.0);
  const colors = { Q1: '#1d4ed8', Q2: '#16a34a', Q3: '#d97706', Q4: '#64748b' };

  let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px;height:auto;display:block;margin:0 auto;">`;
  svg += `<rect x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}" fill="#fafcff" stroke="#cbd5e1"/>`;
  // Reference lines at 1.0
  svg += `<line x1="${x1}" y1="${padT}" x2="${x1}" y2="${H - padB}" stroke="#94a3b8" stroke-dasharray="5,4" stroke-width="1.4"/>`;
  svg += `<line x1="${padL}" y1="${y1}" x2="${W - padR}" y2="${y1}" stroke="#94a3b8" stroke-dasharray="5,4" stroke-width="1.4"/>`;
  // Quadrant labels
  svg += `<text x="${W - padR - 6}" y="${padT + 16}" text-anchor="end" font-size="11" fill="#1d4ed8" font-weight="700">Q1 핵심 기간산업</text>`;
  svg += `<text x="${W - padR - 6}" y="${H - padB - 8}" text-anchor="end" font-size="11" fill="#15803d" font-weight="700">Q2 후방연쇄 강함</text>`;
  svg += `<text x="${padL + 6}" y="${padT + 16}" text-anchor="start" font-size="11" fill="#b45309" font-weight="700">Q3 전방연쇄 강함</text>`;
  svg += `<text x="${padL + 6}" y="${H - padB - 8}" text-anchor="start" font-size="11" fill="#475569" font-weight="700">Q4 독립형</text>`;

  // Axis labels
  svg += `<text x="${(padL + W - padR) / 2}" y="${H - 10}" text-anchor="middle" font-size="12" fill="#334155" font-weight="600">영향력계수 (후방연쇄효과, 평균=1.0)</text>`;
  svg += `<text x="16" y="${(padT + H - padB) / 2}" text-anchor="middle" font-size="12" fill="#334155" font-weight="600" transform="rotate(-90 16 ${(padT + H - padB) / 2})">감응도계수 (전방연쇄효과, 평균=1.0)</text>`;

  const r = items.length > 120 ? 3.2 : 4.8;
  for (const it of items) {
    const cx = sx(it.power).toFixed(1);
    const cy = sy(it.sensitivity).toFixed(1);
    const tip = `[${it.code}] ${it.name} | 영향력: ${it.power}, 감응도: ${it.sensitivity} (${it.quadrant})`;
    svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${colors[it.quadrant]}" fill-opacity="0.78" stroke="#fff" stroke-width="0.7"><title>${escHtml(tip)}</title></circle>`;
  }
  svg += '</svg>';
  $('linkage-chart-wrap').innerHTML = svg;
}

function renderLinkageTable() {
  if (!state.linkageData) return;
  const q = $('linkage-search').value.trim().toLowerCase();
  const qf = $('linkage-quad-filter').value;
  const sortKey = $('linkage-sort').value;

  const filtered = state.linkageData.items
    .filter((it) => {
      if (qf !== 'ALL' && it.quadrant !== qf) return false;
      if (q && !it.code.toLowerCase().includes(q) && !it.name.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => b[sortKey] - a[sortKey]);

  let html = `
    <thead>
      <tr>
        <th>순위</th><th>코드</th><th>산업명</th><th>유형</th>
        <th>영향력계수 (지수)</th><th>감응도계수 (지수)</th>
        <th>생산유발계수 (원/원)</th><th>부가가치유발계수 (원/원)</th><th>수입유발계수 (원/원)</th>
      </tr>
    </thead><tbody>`;

  filtered.slice(0, 150).forEach((it, idx) => {
    html += `
      <tr>
        <td class="num">${idx + 1}</td>
        <td class="code-cell">${escHtml(it.code)}</td>
        <td>${escHtml(it.name)}</td>
        <td><span class="quad-tag quad-${it.quadrant}">${it.quadrant}</span> ${escHtml(it.quad_label)}</td>
        <td class="num"><strong>${fmtNum(it.power, 4)}</strong></td>
        <td class="num"><strong>${fmtNum(it.sensitivity, 4)}</strong></td>
        <td class="num">${fmtNum(it.prod_mult, 4)}</td>
        <td class="num">${fmtNum(it.va_mult, 4)}</td>
        <td class="num">${fmtNum(it.imp_mult, 4)}</td>
      </tr>`;
  });
  html += '</tbody>';
  $('linkage-table').innerHTML = html;
}

/* TAB 5: Final Demand Analysis */
async function ensureFinalDemandLoaded(sectorCode = '') {
  if (!state.dataset) return;
  try {
    setStatus('최종수요 항목별 유발효과 분석 중...', 'loading');
    state.fdData = await callWorker('final_demand', { sectorCode });
    renderFinalDemand(state.fdData);
    setStatus(`${state.dataset.label} 준비 완료`, 'ready');
  } catch (err) {
    setStatus('최종수요 분석 오류', 'error');
    alert(err.message);
  }
}

function renderFinalDemand(d) {
  let html = '<thead><tr><th>구분 (단위)</th>';
  for (const c of d.categories) {
    html += `<th>${escHtml(c.name)}<br/><small>${escHtml(c.code)}</small></th>`;
  }
  html += '</tr></thead><tbody>';

  const rows = [
    ['생산유발액 (백만원)', d.prod.total, 0],
    ['생산유발 구성비 (%)', d.prod.share_pct, 2],
    ['생산유발계수 (원/원)', d.prod.coeff, 4],
    ['부가가치유발액 (백만원)', d.va.total, 0],
    ['부가가치유발 구성비 (%)', d.va.share_pct, 2],
    ['부가가치유발계수 (원/원)', d.va.coeff, 4],
    ['수입유발액 (백만원)', d.imp.total, 0],
    ['수입유발 구성비 (%)', d.imp.share_pct, 2],
    ['수입유발계수 (원/원)', d.imp.coeff, 4],
  ];

  for (const [label, vals, digits] of rows) {
    const cls = label.includes('유발계수') ? ' class="summary-row"' : '';
    html += `<tr${cls}><td><strong>${label}</strong></td>`;
    for (const v of vals) {
      html += `<td class="num">${fmtNum(v, digits)}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody>';
  $('fd-summary-table').innerHTML = html;

  if (d.sector_detail) {
    const sd = d.sector_detail;
    let shtml = `<table class="data-table"><thead><tr><th>[${escHtml(sd.sector.code)}] ${escHtml(sd.sector.name)} (단위: 백만원)</th>`;
    for (const c of d.categories) {
      shtml += `<th>${escHtml(c.name)}</th>`;
    }
    shtml += '</tr></thead><tbody>';
    [
      ['생산유발액 (백만원)', sd.prod],
      ['부가가치유발액 (백만원)', sd.va],
      ['수입유발액 (백만원)', sd.imp],
    ].forEach(([lbl, arr]) => {
      shtml += `<tr><td><strong>${lbl}</strong></td>`;
      arr.forEach((v) => { shtml += `<td class="num">${fmtNum(v, 0)}</td>`; });
      shtml += '</tr>';
    });
    shtml += '</tbody></table>';
    $('fd-sector-result').innerHTML = shtml;
  }
}

/* Event Bindings */
document.addEventListener('DOMContentLoaded', () => {
  initWorker();

  $('btn-load-excel').addEventListener('click', loadSelectedExcel);
  $('local-file-input').addEventListener('change', (e) => loadLocalExcel(e.target.files[0]));

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.dataset.tab;
      $(target).classList.add('active');
      if (target === 'tab-linkage') ensureLinkageLoaded();
      if (target === 'tab-final-demand' && !state.fdData) {
        ensureFinalDemandLoaded($('fd-sector-select').value);
      }
    });
  });

  // Tab 1
  $('btn-search-sheet').addEventListener('click', loadSheetPreview);
  $('sheet-select').addEventListener('change', loadSheetPreview);
  $('row-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadSheetPreview(); });
  $('col-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadSheetPreview(); });

  // Tab 2
  $('profile-search').addEventListener('input', (e) => populateSectorSelect($('profile-select'), e.target.value));
  $('btn-run-profile').addEventListener('click', loadSectorProfile);
  $('profile-select').addEventListener('change', loadSectorProfile);

  // Tab 3
  $('shock-sector-search').addEventListener('input', (e) => populateSectorSelect($('shock-sector-select'), e.target.value));
  $('btn-add-shock').addEventListener('click', addCurrentShock);
  $('btn-clear-shocks').addEventListener('click', () => { state.shocks = []; renderShockChips(); });
  $('btn-run-shock').addEventListener('click', runShockSim);
  $('btn-export-shock-csv').addEventListener('click', exportShockCsv);

  // Tab 4
  $('linkage-search').addEventListener('input', renderLinkageTable);
  $('linkage-quad-filter').addEventListener('change', renderLinkageTable);
  $('linkage-sort').addEventListener('change', renderLinkageTable);

  // Tab 5
  $('fd-sector-search').addEventListener('input', (e) => populateSectorSelect($('fd-sector-select'), e.target.value));
  $('btn-run-fd-sector').addEventListener('click', () => ensureFinalDemandLoaded($('fd-sector-select').value));
});
