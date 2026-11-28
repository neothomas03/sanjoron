/* worker.js - Pyodide Web Worker for 2023 Korea Input-Output Table Analyzer */
importScripts('https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js');

let pyodideReadyPromise = null;
let pyodide = null;

async function initPyodide() {
  if (!pyodideReadyPromise) {
    pyodideReadyPromise = (async () => {
      self.postMessage({ type: 'status', message: 'Python 초기화 중...' });
      pyodide = await loadPyodide({
        indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/'
      });
      self.postMessage({ type: 'status', message: 'NumPy 로딩 중...' });
      await pyodide.loadPackage(['numpy']);

      const resp = await fetch('./model.py?v=' + Date.now());
      if (!resp.ok) throw new Error('model.py 로딩 실패 (HTTP ' + resp.status + ')');
      await pyodide.runPythonAsync(await resp.text());
      self.postMessage({ type: 'status', message: '준비됨' });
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
      self.postMessage({ type: 'status', message: `${payload.label} 다운로드 중...` });
      const resp = await fetch(payload.url);
      if (!resp.ok) throw new Error(`파일 로딩 실패 (${payload.url}, HTTP ${resp.status})`);
      const buf = await resp.arrayBuffer();
      self.postMessage({ type: 'status', message: `${payload.label} 파싱 중...` });
      const pyBytes = py.toPy(new Uint8Array(buf));
      const fn = py.globals.get('load_excel');
      const res = fn(pyBytes, payload.label);
      pyBytes.destroy(); fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'load_buffer') {
      self.postMessage({ type: 'status', message: `${payload.label} 파싱 중...` });
      const pyBytes = py.toPy(new Uint8Array(payload.buffer));
      const fn = py.globals.get('load_excel');
      const res = fn(pyBytes, payload.label);
      pyBytes.destroy(); fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'sheet_preview') {
      const fn = py.globals.get('get_sheet_preview');
      const res = fn(payload.sheetName, payload.rowQuery || '', payload.colQuery || '', payload.maxRows || 60, payload.maxCols || 16);
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'sector_profile') {
      const fn = py.globals.get('get_sector_profile');
      const res = fn(payload.sectorCode);
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'shock_sim') {
      const fn = py.globals.get('run_shock_simulation');
      const res = fn(JSON.stringify(payload.shocks));
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'import_sub') {
      const fn = py.globals.get('run_import_substitution');
      const res = fn(payload.sectorCode, payload.subRatePct, payload.demandAmount);
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'price_shock') {
      const fn = py.globals.get('run_price_shock');
      const res = fn(payload.mode, payload.shockPct, payload.targetCode || '');
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'linkage') {
      const fn = py.globals.get('get_linkage_analysis');
      const res = fn();
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    if (action === 'final_demand') {
      const fn = py.globals.get('get_final_demand_analysis');
      const res = fn(payload.sectorCode || '');
      fn.destroy();
      self.postMessage({ id, ok: true, data: JSON.parse(res) });
      return;
    }

    throw new Error('알 수 없는 요청: ' + action);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message || String(err) });
  }
};
