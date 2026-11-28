/* app.js - v5: Clean Modern UI + Explanatory Economics Tutor "이코(Eco)" */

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
  lastPriceResult: null,
  priceMode: 'fx_all',
  linkageData: null,
  quadFilter: 'ALL',
  fdData: null,
  sheetTimer: null,
};

const $ = (id) => document.getElementById(id);

function setStatus(text, mode = 'loading') {
  $('engine-status').className = `status-badge ${mode}`;
  $('status-text').textContent = text;
}

function fmtNum(val, digits = 0) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
  return Number(val).toLocaleString('ko-KR', {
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

/* Tutor Character Controller: clear, intuitive, everyday-language explanations */
function setTutor(mood, topic, htmlText) {
  document.querySelectorAll('#tutor-svg .mood').forEach((g) => g.classList.add('hidden'));
  const el = document.querySelector(`#tutor-svg .mood-${mood}`) || document.querySelector('#tutor-svg .mood-guide');
  if (el) el.classList.remove('hidden');
  if (topic) $('tutor-topic').textContent = topic;
  if (htmlText) $('tutor-speech').innerHTML = htmlText;
  document.querySelectorAll('.concept-chip').forEach((c) => c.classList.remove('active'));
}

function explainConcept(key) {
  const sec = state.currentProfile ? state.currentProfile.sector.name : '반도체·자동차 같은 제조업';
  const pm = state.currentProfile ? fmtNum(state.currentProfile.kpi.prod_multiplier, 2) : '1.90';
  const vm = state.currentProfile ? Math.round(state.currentProfile.kpi.dom_retain_pct) : 65;
  const im = state.currentProfile ? Math.round(state.currentProfile.kpi.imp_leak_pct) : 35;

  const guides = {
    prod: {
      mood: 'insight',
      topic: '개념 해설 · 생산유발계수',
      html: `<strong>생산유발계수</strong>는 “어떤 산업에 <strong>100만 원</strong>어치 주문이 들어오면, 협력업체들까지 합쳐 한국 경제 전체에서 총 얼마의 일감이 만들어지는가?”를 뜻해요. 예를 들어 현재 <strong>${escHtml(sec)}</strong>의 계수가 <strong>${pm}</strong>이라면, 100만 원 주문이 부품·운송·전력 등으로 연쇄적으로 퍼져 총 <strong>${fmtNum(Number(pm.replace(/,/g,'')) * 100, 0)}만 원</strong>의 생산이 일어난다는 의미입니다.`,
    },
    identity: {
      mood: 'insight',
      topic: '개념 해설 · 부가가치 + 수입 = 1.0',
      html: `소비자나 해외 바이어가 <strong>100만 원</strong>을 쓰면, 그 돈은 생산 과정을 거쳐 결국 <strong>① 국내에 남는 소득(임금·이윤·세금 = 부가가치)</strong>과 <strong>② 해외 원재료·부품값으로 빠져나가는 돈(수입)</strong> 딱 두 곳으로 나뉘어요. 그래서 현재 <strong>${escHtml(sec)}</strong>처럼 국내 잔존 <strong>${vm}%</strong>와 해외 누출 <strong>${im}%</strong>를 더하면 항상 정확히 <strong>100%(1.0)</strong>가 됩니다.`,
    },
    sub: {
      mood: 'insight',
      topic: '개념 해설 · 국산화(수입대체) 원리',
      html: `해외에서 사 오던 부품을 국내 공장에서 대신 만들면(국산화), 단순히 수입액만 줄어드는 게 아니에요. 그 국내 부품 공장이 또 다른 국내 철강·전력·물류 업체의 물건을 사 쓰면서 <strong>꼬리에 꼬리를 무는 연쇄 생산</strong>이 새로 생깁니다. 그래서 국산화 시뮬레이션에서는 국내 총생산 증가폭이 수입 절감액보다 더 크게 나타나요.`,
    },
    price: {
      mood: 'guide',
      topic: '개념 해설 · 환율과 가격모형',
      html: `환율이 10% 오르면 수입 원유나 부품을 <strong>직접 사 오는 공장(직접 원가)</strong>만 비싸지는 게 아니에요. 그 공장에서 만든 전기·화학소재를 사 쓰는 다른 국내 산업들의 원가도 <strong>줄줄이 따라 오르게(간접 파급)</strong> 됩니다. <strong>[3. 환율·수입물가 파급]</strong> 탭의 가격모형은 이 직접+간접 연쇄 원가 상승률을 전 산업별로 정확히 계산해 줘요.`,
    },
    linkage: {
      mood: 'guide',
      topic: '개념 해설 · 영향력계수 vs 감응도계수',
      html: `둘 다 전 산업 평균을 <strong>1.0</strong>으로 두고 비교하는 지표예요. <strong>영향력계수(후방연쇄)</strong>가 1보다 크면 “내가 잘 팔릴 때 부품을 대는 협력업체들을 크게 먹여 살리는 산업(예: 자동차·건설)”, <strong>감응도계수(전방연쇄)</strong>가 1보다 크면 “경기가 좋아질 때 다른 산업들이 재료로 꼭 사 가야 하는 산업(예: 전력·화학·금융)”이라고 이해하면 쉽습니다.`,
    },
  };

  const g = guides[key];
  if (!g) return;
  setTutor(g.mood, g.topic, g.html);
  const chip = document.querySelector(`.concept-chip[data-concept="${key}"]`);
  if (chip) chip.classList.add('active');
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
    const h = state.pending.get(msg.id);
    if (!h) return;
    state.pending.delete(msg.id);
    if (msg.ok) h.resolve(msg.data);
    else h.reject(new Error(msg.error || '오류 발생'));
  };
  state.worker.onerror = () => setStatus('워커 오류', 'error');

  callWorker('init')
    .then(() => {
      setStatus('준비됨', 'ready');
      $('btn-load-excel').disabled = false;
      $('btn-quick-start').disabled = false;
    })
    .catch((err) => setStatus('초기화 실패: ' + err.message, 'error'));
}

/* Dataset Loading */
async function loadSelectedExcel() {
  const btn = state.selectedDatasetBtn || document.querySelector('#dataset-seg .seg-btn.active');
  $('btn-load-excel').disabled = true;
  $('btn-quick-start').disabled = true;
  setTutor('guide', '자료 불러오는 중', `<strong>${escHtml(btn.dataset.label)}</strong> 투입산출표를 읽고 있어요. 파일이 크더라도 브라우저 안에서 안전하게 처리됩니다.`);
  try {
    const info = await callWorker('load_url', { url: btn.dataset.url, label: btn.dataset.label });
    onDatasetLoaded(info);
  } catch (err) {
    setStatus('로딩 오류', 'error');
    setTutor('alert', '불러오기 오류', '엑셀 파일을 읽는 중 문제가 생겼어요. 저장소에 <code>data/</code> 폴더와 엑셀 파일이 함께 올라가 있는지 확인해 주세요.');
    alert('엑셀 로딩 실패:\n' + err.message);
  } finally {
    $('btn-load-excel').disabled = false;
    $('btn-quick-start').disabled = false;
  }
}

async function loadLocalExcel(file) {
  if (!file) return;
  $('btn-load-excel').disabled = true;
  try {
    const buffer = await file.arrayBuffer();
    const info = await callWorker('load_buffer', { buffer, label: file.name });
    onDatasetLoaded(info);
  } catch (err) {
    setStatus('파일 오류', 'error');
    alert('로컬 파일 오류:\n' + err.message);
  } finally {
    $('btn-load-excel').disabled = false;
    $('local-file-input').value = '';
  }
}

function onDatasetLoaded(info) {
  state.dataset = info;
  state.sectors = info.sectors || [];
  state.shocks = [];
  state.lastShockResult = null;
  state.lastPriceResult = null;
  state.linkageData = null;
  state.fdData = null;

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

  $('shock-queue').classList.add('hidden');
  $('shock-result').classList.add('hidden');
  $('sub-result').classList.add('hidden');
  $('price-result').classList.add('hidden');
  $('industry-search').value = '';

  if (state.sectors.length > 0) {
    const def = state.sectors.find((s) => s.code === 'C09' || s.name.includes('반도체')) || state.sectors[0];
    selectIndustry(def.code);
  }
  loadSheetPreview();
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
  if (!sec) return;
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
    state.currentProfile = profile;
    state.fdData = fd;
    renderProfile(profile);
    renderFinalDemand(fd);
    await runShockSim(false);
    setStatus(`${state.dataset.label} 준비`, 'ready');
  } catch (err) {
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

  if (k.imp_leak_pct >= 35) {
    setTutor(
      'alert',
      `쉬운 해설 · ${secName}`,
      `쉽게 말해 <strong>${escHtml(secName)}</strong>에 <strong>100만 원</strong>을 쓰면 국내에서 총 <strong>${fmtManwon(prod100)}</strong>의 일감이 돌지만, 최종 소득은 국내에 <strong>${dom100}만 원</strong>만 남고 <strong>${imp100}만 원</strong>은 원재료 수입 등으로 해외로 빠져나가요.${impDetail} <strong>[2. 소부장 국산화 실험실]</strong>에서 수입을 줄이면 어떻게 바뀌는지 실험해 보세요.`
    );
  } else {
    setTutor(
      'insight',
      `쉬운 해설 · ${secName}`,
      `쉽게 말해 <strong>${escHtml(secName)}</strong>에 <strong>100만 원</strong>어치 수요가 생기면, 협력업체까지 합쳐 한국 경제에 총 <strong>${fmtManwon(prod100)}</strong>의 생산이 일어나요. 그중 <strong>${dom100}만 원</strong>이 국내 임금·이윤(부가가치)으로 남고, 해외 수입으로 빠져나가는 돈은 <strong>${imp100}만 원</strong> 수준으로 국내 잔존 비중이 높은 편이에요.${impDetail}`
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
      <div class="kpi-u">원/원 (국내잔존 + 수입누출 = 1.0)</div>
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
  $('leak-meter').classList.remove('hidden');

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
  if (!state.currentCode || !Number.isFinite(amt) || amt === 0) return;
  const sec = state.sectors.find((s) => s.code === state.currentCode);
  const existing = state.shocks.find((x) => x.code === state.currentCode);
  if (existing) existing.amount += amt;
  else state.shocks.push({ code: state.currentCode, name: sec ? sec.name : state.currentCode, amount: amt });
  renderShockQueue();
  runShockSim(true);
}

async function runShockSim(updateTutor = true) {
  if (!state.currentCode) return;
  let shocks = state.shocks;
  if (shocks.length === 0) {
    const amt = Number($('shock-amount').value);
    if (!Number.isFinite(amt) || amt === 0) return;
    shocks = [{ code: state.currentCode, amount: amt }];
  }
  try {
    const res = await callWorker('shock_sim', { shocks });
    state.lastShockResult = res;
    renderShockResult(res);

    if (updateTutor) {
      const s = res.summary;
      const indirectBeneficiary = (res.top_effects || []).find((e) => e.direct_shock === 0);
      const topImp = (res.top_imp_effects || [])[0];
      const benText = indirectBeneficiary
        ? ` 직접 주문이 없던 협력 산업 중에서는 <strong>${escHtml(indirectBeneficiary.name)}</strong>이 <strong>${fmtNum(indirectBeneficiary.prod_effect, 0)} 백만원</strong>으로 가장 큰 간접 수혜를 봐요.`
        : '';
      const impText = topImp
        ? ` 동시에 해외에서는 <strong>${escHtml(topImp.name)}</strong> 수입이 <strong>${fmtNum(topImp.imp_effect, 0)} 백만원</strong> 늘어납니다.`
        : '';
      setTutor(
        'guide',
        '수요충격 시뮬레이션 해설',
        `<strong>${fmtNum(s.total_shock, 0)} 백만원</strong>을 투입하면 직접 생산 외에 협력업체로 번지는 <strong>간접 파급효과만 ${fmtNum(s.indirect_prod, 0)} 백만원</strong>이 추가로 생겨요.${benText}${impText}`
      );
    }
  } catch (err) {
    alert(err.message);
  }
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
      <div class="kpi-u">백만원 · 잔존율 ${s.dom_retain_pct}%</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">해외 수입유발 (ΔM)</div>
      <div class="kpi-v" style="color:#ea580c;">${fmtNum(s.total_imp, 0)}</div>
      <div class="kpi-u">백만원 · 누출률 ${s.imp_leak_pct}%</div>
    </div>
  `;

  $('shock-identity').textContent =
    `항등식 검증: ΔV(${fmtNum(s.total_va, 1)}) + ΔM(${fmtNum(s.total_imp, 1)}) = ${fmtNum(s.va_plus_imp, 1)} 백만원`;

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
              ${fmtNum(e.imp_share_pct, 1)}%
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
            ${fmtNum(e.prod_share_pct, 1)}%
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
    rows.push([e.code, `"${String(e.name).replace(/"/g, '""')}"`, e.direct_shock, e.prod_effect, e.indirect_effect, e.va_effect, e.imp_effect, e.prod_share_pct, e.imp_share_pct]);
  }
  downloadCsv(rows, 'io-2023-shock-and-import.csv');
}

function downloadCsv(rows, filename) {
  const csv = '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* TAB 2: Import Substitution Lab */
async function runImportSub() {
  if (!state.currentCode) return;
  const rate = Number($('sub-rate-slider').value);
  try {
    setStatus('국산화 계산 중...', 'loading');
    const res = await callWorker('import_sub', {
      sectorCode: state.currentCode,
      subRatePct: rate,
      demandAmount: 1000000.0,
    });
    renderImportSub(res);

    const topGain = (res.top_prod_gains || [])[0];
    const gainNote = topGain ? ` 특히 국내 <strong>${escHtml(topGain.name)}</strong> 산업의 생산이 <strong>+${fmtNum(topGain.gain, 0)} 백만원</strong> 늘며 가장 큰 수혜를 입습니다.` : '';
    setTutor(
      'insight',
      `국산화 해설 · ${res.sector.name} (${res.sub_rate_pct}% 대체)`,
      `해외에서 사 오던 중간재의 <strong>${res.sub_rate_pct}%</strong>를 국내에서 조달하면, 수입이 <strong>${fmtNum(res.diff.imp_saving, 0)} 백만원</strong> 줄어드는 동시에 국내 공장이 다른 국내 원재료를 사 쓰는 연쇄효과까지 더해져 <strong>총생산이 +${fmtNum(res.diff.prod_gain, 0)} 백만원</strong> 늘어납니다.${gainNote}`
    );
    setStatus(`${state.dataset.label} 완료`, 'ready');
  } catch (err) {
    setStatus('계산 오류', 'error');
    alert(err.message);
  }
}

function renderImportSub(res) {
  const b = res.before, a = res.after, d = res.diff;
  $('sub-kpis').innerHTML = `
    <div class="kpi-box">
      <div class="kpi-k">생산유발계수 변화</div>
      <div class="kpi-v">${fmtNum(b.prod_mult, 4)} → <span style="color:#1d4ed8;">${fmtNum(a.prod_mult, 4)}</span></div>
      <div class="kpi-u">+${fmtNum(d.prod_mult, 4)} (1조원당 +${fmtNum(d.prod_gain, 0)} 백만원)</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">부가가치유발계수 변화</div>
      <div class="kpi-v">${fmtNum(b.va_mult, 4)} → <span style="color:#15803d;">${fmtNum(a.va_mult, 4)}</span></div>
      <div class="kpi-u">국내 부가가치 +${fmtNum(d.va_gain, 0)} 백만원 추가</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">수입유발계수 감소</div>
      <div class="kpi-v">${fmtNum(b.imp_mult, 4)} → <span style="color:#ea580c;">${fmtNum(a.imp_mult, 4)}</span></div>
      <div class="kpi-u">해외 수입 누출 ${fmtNum(d.imp_mult, 4)} 축소</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-k">수입 절감액 (1조원 기준)</div>
      <div class="kpi-v" style="color:#15803d;">-${fmtNum(d.imp_saving, 0)}</div>
      <div class="kpi-u">백만원 (무역수지 개선 효과)</div>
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
  if (!state.dataset) return;
  const pct = Number($('price-shock-pct').value);
  if (!Number.isFinite(pct) || pct === 0) {
    alert('0이 아닌 변동률(%)을 입력해 주세요.');
    return;
  }
  const targetCode = state.priceMode === 'single_item' ? $('price-item-select').value : '';
  try {
    setStatus('가격모형 계산 중...', 'loading');
    const res = await callWorker('price_shock', { mode: state.priceMode, shockPct: pct, targetCode });
    state.lastPriceResult = res;
    renderPriceResult(res);

    const mx = res.summary.max_sector;
    if (pct > 0) {
      setTutor(
        'alert',
        '환율·물가 파급 해설',
        `<strong>${escHtml(res.scenario_label)}</strong>이 발생하면 수입 원재료를 직접 쓰는 비용뿐 아니라, 그 제품을 사 쓰는 다른 산업의 원가까지 연쇄적으로 올라 전 산업 평균 생산자물가가 <strong>+${fmtNum(res.summary.mean_pct, 2)}%</strong> 상승해요. 가장 민감한 <strong>${escHtml(mx ? mx.name : '-')}</strong>은 직접 원가(+${fmtNum(mx ? mx.direct_pct : 0, 2)}%)와 간접 파급(+${fmtNum(mx ? mx.indirect_pct : 0, 2)}%)이 합쳐져 총 <strong>+${fmtNum(mx ? mx.total_pct : 0, 2)}%</strong>의 상승 압력을 받습니다.`
      );
    } else {
      setTutor(
        'insight',
        '환율·물가 파급 해설',
        `<strong>${escHtml(res.scenario_label)}</strong> 시 수입 원재료 부담이 연쇄적으로 줄어들어 전 산업 평균 생산자물가가 <strong>${fmtNum(res.summary.mean_pct, 2)}%</strong> 낮아집니다. 수입 비중이 큰 <strong>${escHtml(mx ? mx.name : '-')}</strong>에서 원가 하락 폭(<strong>${fmtNum(mx ? mx.total_pct : 0, 2)}%</strong>)이 가장 크게 나타나요.`
      );
    }
    setStatus(`${state.dataset.label} 완료`, 'ready');
  } catch (err) {
    setStatus('계산 오류', 'error');
    alert(err.message);
  }
}

function renderPriceResult(res) {
  const s = res.summary;
  const mx = s.max_sector || { name: '-', total_pct: 0 };
  const mn = s.min_sector || { name: '-', total_pct: 0 };

  $('price-kpis').innerHTML = `
    <div class="kpi-box">
      <div class="kpi-k">전 산업 평균 물가 변동</div>
      <div class="kpi-v" style="color:#ea580c;">${s.mean_pct >= 0 ? '+' : ''}${fmtNum(s.mean_pct, 2)}%</div>
      <div class="kpi-u">생산자물가 변동 압력</div>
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

  $('price-scenario-note').textContent = `물가 영향 상위 20개 산업 · 총 변동률(%) = 직접 원가(%) + 간접 파급(%)`;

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

function exportPriceCsv() {
  if (!state.lastPriceResult) return;
  const rows = [['코드', '산업명', '총물가변동(%)', '직접원가(%)', '간접파급(%)', '수입유발계수']];
  for (const it of state.lastPriceResult.all_items) {
    rows.push([it.code, `"${String(it.name).replace(/"/g, '""')}"`, it.total_pct, it.direct_pct, it.indirect_pct, it.imp_mult]);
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
  if (!state.dataset) return;
  const sheetName = $('sheet-select').value;
  try {
    const res = await callWorker('sheet_preview', {
      sheetName,
      rowQuery: $('row-search').value,
      colQuery: $('col-search').value,
      maxRows: 60,
      maxCols: 16,
    });
    $('sheet-unit-badge').textContent = `${res.unit}`;
    $('sheet-info-line').textContent =
      `${res.title} · 일치 ${res.matched_rows}행 × ${res.matched_cols}열 (최대 ${res.rows.length}×${res.headers.length} 표시)`;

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
    alert(err.message);
  }
}

async function ensureLinkageLoaded() {
  if (state.linkageData || !state.dataset) return;
  try {
    setStatus('연쇄효과 계산 중...', 'loading');
    state.linkageData = await callWorker('linkage');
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

  items.slice(0, 120).forEach((it, idx) => {
    html += `
      <tr>
        <td class="num">${idx + 1}</td>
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

  document.querySelectorAll('.concept-chip').forEach((btn) => {
    btn.addEventListener('click', () => explainConcept(btn.dataset.concept));
  });

  document.querySelectorAll('#dataset-seg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#dataset-seg .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.selectedDatasetBtn = btn;
    });
  });

  $('btn-load-excel').addEventListener('click', loadSelectedExcel);
  $('btn-quick-start').addEventListener('click', loadSelectedExcel);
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
      } else if (target === 'tab-price') {
        if (!state.lastPriceResult) runPriceShock();
      } else if (target === 'tab-explore') {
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
  });
  $('btn-run-sub').addEventListener('click', runImportSub);

  // Price Shock
  document.querySelectorAll('#price-mode-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#price-mode-seg .seg-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.priceMode = b.dataset.mode;
      $('price-item-select').classList.toggle('hidden', state.priceMode !== 'single_item');
    });
  });
  $('btn-run-price').addEventListener('click', runPriceShock);
  document.querySelectorAll('.price-preset').forEach((b) => {
    b.addEventListener('click', () => {
      $('price-shock-pct').value = b.dataset.pct;
      runPriceShock();
    });
  });
  $('btn-export-price-csv').addEventListener('click', exportPriceCsv);

  // Final demand toggle
  $('chk-fd-total').addEventListener('change', (e) => {
    $('fd-total-wrap').classList.toggle('hidden', !e.target.checked);
  });

  // Tab 4 sheet search
  const triggerSheet = () => {
    clearTimeout(state.sheetTimer);
    state.sheetTimer = setTimeout(loadSheetPreview, 180);
  };
  $('sheet-select').addEventListener('change', loadSheetPreview);
  $('row-search').addEventListener('input', triggerSheet);
  $('col-search').addEventListener('input', triggerSheet);

  // Linkage filters
  document.querySelectorAll('#quad-filter-seg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#quad-filter-seg .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.quadFilter = btn.dataset.q;
      renderLinkageTable();
    });
  });
  $('linkage-search').addEventListener('input', renderLinkageTable);
  $('linkage-sort').addEventListener('change', renderLinkageTable);
});
