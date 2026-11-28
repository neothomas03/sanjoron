/* worker.js - Pyodide Web Worker for 2023 Input-Output Table Analysis */
importScripts('https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js');

let pyodideReadyPromise = null;
let pyodide = null;

async function initPyodide() {
  if (!pyodideReadyPromise) {
    pyodideReadyPromise = (async () => {
      self.postMessage({ type: 'status', message: 'Python(Pyodide) 런타임 초기화 중...' });
      pyodide = await loadPyodide({
        indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/'
      });
      self.postMessage({ type: 'status', message: 'NumPy 수치 연산 패키지 로딩 중...' });
      await pyodide.loadPackage(['numpy']);

      self.postMessage({ type: 'status', message: '분석 모듈(model.py) 불러오는 중...' });
      const resp = await fetch('./model.py?v=' + Date.now());
      if (!resp.ok) {
        throw new Error('model.py 파일을 불러올 수 없습니다 (HTTP ' + resp.status + ')');
      }
      const modelCode = await resp.text();
      await pyodide.runPythonAsync(modelCode);
      self.postMessage({ type: 'status', message: '분석 엔진 준비 완료' });
      return pyodide;
    })();
  }
  return pyodideReadyPromise;
}

self.onmessage = async (event) => {
  const { id, action, payload } = event.data;
  try {
    const py = await initPyodide();

    if (action === 'init') {
      self.postMessage({ id, ok: true, data: { ready: true } });
      return;
    }

    if (action === 'load_url') {
      self.postMessage({ type: 'status', message: `${payload.label} 엑셀 파일 다운로드 중...` });
      const resp = await fetch(payload.url);
      if (!resp.ok) {
        throw new Error(`엑셀 파일을 불러오지 못했습니다 (${payload.url}, HTTP ${resp.status})`);
      }
      const buf = await resp.arrayBuffer();
      self.postMessage({ type: 'status', message: `${payload.label} 파싱 및 산업 목록 추출 중...` });
      const pyBytes = py.toPy(new Uint8Array(buf));
      const fn = py.globals.get('load_excel');
      const resultJson = fn(pyBytes, payload.label);
      pyBytes.destroy();
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(resultJson) });
      return;
    }

    if (action === 'load_buffer') {
      self.postMessage({ type: 'status', message: `${payload.label} 파싱 중...` });
      const pyBytes = py.toPy(new Uint8Array(payload.buffer));
      const fn = py.globals.get('load_excel');
      const resultJson = fn(pyBytes, payload.label);
      pyBytes.destroy();
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(resultJson) });
      return;
    }

    if (action === 'sheet_preview') {
      const fn = py.globals.get('get_sheet_preview');
      const resultJson = fn(
        payload.sheetName,
        payload.rowQuery || '',
        payload.colQuery || '',
        payload.maxRows || 60,
        payload.maxCols || 18
      );
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(resultJson) });
      return;
    }

    if (action === 'sector_profile') {
      const fn = py.globals.get('get_sector_profile');
      const resultJson = fn(payload.sectorCode);
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(resultJson) });
      return;
    }

    if (action === 'shock_sim') {
      const fn = py.globals.get('run_shock_simulation');
      const resultJson = fn(JSON.stringify(payload.shocks));
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(resultJson) });
      return;
    }

    if (action === 'linkage') {
      const fn = py.globals.get('get_linkage_analysis');
      const resultJson = fn();
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(resultJson) });
      return;
    }

    if (action === 'final_demand') {
      const fn = py.globals.get('get_final_demand_analysis');
      const resultJson = fn(payload.sectorCode || '');
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(resultJson) });
      return;
    }

    throw new Error('알 수 없는 요청: ' + action);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message || String(err) });
  }
};
