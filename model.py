import io
import json
import re
import zipfile
import xml.etree.ElementTree as ET
import numpy as np

CELL_REF_RE = re.compile(r'^([A-Z]+)(\d+)$')


def _col_letters_to_idx(letters: str) -> int:
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord('A') + 1)
    return idx - 1


def _clean_text(val) -> str:
    if val is None:
        return ''
    return str(val).replace('\u3000', ' ').replace('\n', ' ').strip()


def _to_float(val) -> float:
    if val is None or val == '':
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    try:
        return float(str(val).replace(',', '').strip())
    except (ValueError, TypeError) as exc:
        raise ValueError(f'숫자 셀에 유효하지 않은 값이 있습니다: {val!r}') from exc


class FastXlsx:
    """Zero-dependency, high-speed streaming XLSX parser for Pyodide."""

    def __init__(self, raw_bytes: bytes):
        self.zf = zipfile.ZipFile(io.BytesIO(raw_bytes), 'r')
        if sum(x.file_size for x in self.zf.infolist()) > 300_000_000:
            raise ValueError('압축 해제 데이터가 너무 큽니다.')
        self.shared_strings = self._load_shared_strings()
        self.sheet_map = self._load_sheet_map()
        self.sheetnames = list(self.sheet_map.keys())
        self._cache = {}

    def _load_shared_strings(self):
        if 'xl/sharedStrings.xml' not in self.zf.namelist():
            return []
        strings = []
        with self.zf.open('xl/sharedStrings.xml') as f:
            for _, elem in ET.iterparse(f, events=('end',)):
                if elem.tag.endswith('}si') or elem.tag == 'si':
                    texts = [
                        t.text for t in elem.iter()
                        if (t.tag.endswith('}t') or t.tag == 't') and t.text
                    ]
                    strings.append(''.join(texts))
                    elem.clear()
        return strings

    def _load_sheet_map(self):
        rels = {}
        with self.zf.open('xl/_rels/workbook.xml.rels') as f:
            tree = ET.parse(f)
            for rel in tree.getroot():
                rid = rel.attrib.get('Id')
                target = rel.attrib.get('Target', '')
                if target.startswith('/'):
                    target = target.lstrip('/')
                elif not target.startswith('xl/'):
                    target = 'xl/' + target
                rels[rid] = target

        sheet_map = {}
        with self.zf.open('xl/workbook.xml') as f:
            tree = ET.parse(f)
            for elem in tree.getroot().iter():
                if elem.tag.endswith('}sheet') or elem.tag == 'sheet':
                    name = elem.attrib.get('name')
                    rid = None
                    for k, v in elem.attrib.items():
                        if k.endswith('}id') or k == 'r:id':
                            rid = v
                            break
                    if name and rid in rels:
                        sheet_map[name] = rels[rid]
        return sheet_map

    def read_sheet(self, sheet_name: str):
        if sheet_name in self._cache:
            return self._cache[sheet_name]
        if sheet_name not in self.sheet_map:
            raise KeyError(f'시트를 찾을 수 없습니다: {sheet_name}')

        target = self.sheet_map[sheet_name]
        rows_dict = {}
        max_col = 0
        max_row = 0
        ss = self.shared_strings

        with self.zf.open(target) as f:
            for _, elem in ET.iterparse(f, events=('end',)):
                tag = elem.tag
                if tag.endswith('}row') or tag == 'row':
                    r_idx = int(elem.attrib.get('r', max_row + 1)) - 1
                    if not 0 <= r_idx < 2000:
                        raise ValueError('지원 범위를 벗어난 시트 행입니다.')
                    if r_idx + 1 > max_row:
                        max_row = r_idx + 1
                    row_vals = {}
                    for c in elem:
                        ctag = c.tag
                        if not (ctag.endswith('}c') or ctag == 'c'):
                            continue
                        ref = c.attrib.get('r', '')
                        m = CELL_REF_RE.match(ref)
                        if not m:
                            continue
                        c_idx = _col_letters_to_idx(m.group(1))
                        if c_idx >= 2000:
                            raise ValueError('지원 범위를 벗어난 시트 열입니다.')
                        if c_idx + 1 > max_col:
                            max_col = c_idx + 1
                        ctype = c.attrib.get('t', '')
                        val = None
                        if ctype == 'inlineStr':
                            texts = [
                                t.text for t in c.iter()
                                if (t.tag.endswith('}t') or t.tag == 't') and t.text
                            ]
                            val = ''.join(texts)
                        else:
                            v_elem = None
                            for child in c:
                                if child.tag.endswith('}v') or child.tag == 'v':
                                    v_elem = child
                                    break
                            if v_elem is not None and v_elem.text is not None:
                                raw_v = v_elem.text
                                if ctype == 's':
                                    val = ss[int(raw_v)]
                                elif ctype in ('str', 'e'):
                                    val = raw_v
                                elif ctype == 'b':
                                    val = raw_v == '1'
                                else:
                                    try:
                                        val = float(raw_v)
                                    except ValueError:
                                        val = raw_v
                        if val is not None:
                            row_vals[c_idx] = val
                    rows_dict[r_idx] = row_vals
                    elem.clear()

        grid = []
        for r in range(max_row):
            rd = rows_dict.get(r, {})
            grid.append([rd.get(c, None) for c in range(max_col)])
        self._cache[sheet_name] = grid
        return grid


SHEET_UNIT_META = {
    'A표_총거래표(생산자)': ('백만원', '금액 (생산자가격 기준)'),
    'A표_수입거래표(생산자)': ('백만원', '금액 (생산자가격 기준)'),
    'A표_국산거래표(생산자)': ('백만원', '금액 (생산자가격 기준)'),
    '총투입계수(A)': ('무차원 (원/원)', '산출 1원당 총중간투입 비율'),
    '수입투입계수(Am)': ('무차원 (원/원)', '산출 1원당 수입중간투입 비율'),
    '국산투입계수(Ad)': ('무차원 (원/원)', '산출 1원당 국산중간투입 비율'),
    '생산유발계수': ('무차원 (원/원), 지수(평균=1.0)', '최종수요 1원당 생산유발액 및 영향력·감응도계수'),
    '수입유발계수': ('무차원 (원/원)', '최종수요 1원당 수입유발액'),
    '부가가치유발계수': ('무차원 (원/원)', '최종수요 1원당 부가가치유발액'),
    '최종수요 항목별 생산유발액': ('백만원 (구성비 %, 유발계수 원/원)', '최종수요 항목별 생산유발 규모'),
    '최종수요 항목별 수입유발액': ('백만원 (구성비 %, 유발계수 원/원)', '최종수요 항목별 수입유발 규모'),
    '최종수요 항목별 부가가치유발액': ('백만원 (구성비 %, 유발계수 원/원)', '최종수요 항목별 부가가치유발 규모'),
}


class IOAnalyzer:
    def __init__(self):
        self.wb = None
        self.dataset_label = ''
        self.sectors = []
        self.sector_index = {}
        self._parsed_sheets = {}
        self._matrices_ready = False
        self._tech_ready = False
        self.B_prod = None
        self.B_va = None
        self.B_imp = None
        self.Ad = None
        self.Am = None
        self.va_vec = None
        self.prod_col_sum = None
        self.va_col_sum = None
        self.imp_col_sum = None
        self.power_disp = None
        self.sens_disp = None

    def load_workbook_bytes(self, raw_bytes: bytes, label: str = ''):
        self.wb = FastXlsx(raw_bytes)
        self.dataset_label = label
        self._parsed_sheets = {}
        self._matrices_ready = False
        self._tech_ready = False

        missing = set(SHEET_UNIT_META) - set(self.wb.sheetnames)
        if missing:
            raise ValueError('필수 시트 누락: ' + ', '.join(sorted(missing)))
        main_sheet = 'A표_총거래표(생산자)'
        parsed = self._parse_sheet(main_sheet)

        sectors = []
        for idx, (code, name) in enumerate(zip(parsed['row_codes'], parsed['row_names'])):
            if not code or code.startswith('9'):
                break
            sectors.append({'idx': idx, 'code': code, 'name': name})

        self.sectors = sectors
        self.sector_index = {s['code']: s['idx'] for s in sectors}

        self._validate_workbook()
        return {
            'label': label,
            'sheetnames': self.wb.sheetnames,
            'sector_count': len(sectors),
            'sectors': sectors,
            'title': parsed['title'],
            'year': parsed['year'],
            'price_basis': parsed['price_basis'],
            'unit': parsed['unit'],
        }

    def _validate_workbook(self):
        codes = list(self.sector_index)
        n = len(self.sectors)
        if n not in (33, 83, 165, 380) or len(codes) != n or any(not s['name'] for s in self.sectors):
            raise ValueError('산업 분류 또는 코드가 올바르지 않습니다 (33/83/165/380개 지원).')
        fd_cols = None
        for name in SHEET_UNIT_META:
            p = self._parse_sheet(name)
            rows, cols = p['row_codes'], p['col_codes']
            a = np.asarray(p['data'], dtype=float)
            if rows[:n] != codes or a.shape != (len(rows), len(cols)) or not np.isfinite(a).all():
                raise ValueError(f'{name}: 산업 행 코드, 행렬 크기 또는 숫자가 올바르지 않습니다.')
            if name.startswith('최종수요 항목별'):
                if fd_cols is None:
                    fd_cols = cols
                if cols != fd_cols or len(cols) != 8 or not {'9819','9812','9811'} <= set(rows):
                    raise ValueError(f'{name}: 최종수요 항목 배열 또는 합계 행 오류')
            elif cols[:n] != codes:
                raise ValueError(f'{name}: 산업 열 코드가 일치하지 않습니다.')
            if name.startswith('A표_'):
                if not {'9590'} <= set(rows) or not {'9090','9190'} <= set(cols):
                    raise ValueError(f'{name}: 거래표 요약 행/열 누락')
        t = self._parse_sheet('A표_총거래표(생산자)')
        if not {'9690','9790'} <= set(t['row_codes']):
            raise ValueError('총거래표 산출액/부가가치 행 누락')
        self._ensure_tech_matrices()
        active = self.active_output
        if not active.any() or np.any(self.output_vec < 0):
            raise ValueError('총산출액이 올바르지 않습니다.')
        if not np.allclose((self.Ad + self.Am).sum(axis=0)[active] + self.va_vec[active], 1, atol=1e-6, rtol=0):
            raise ValueError('투입계수와 부가가치계수의 합이 1이 아닙니다.')
        if not np.allclose((np.eye(n)-self.Ad) @ self.B_prod, np.eye(n), atol=1e-6, rtol=0):
            raise ValueError('생산유발계수와 국산투입계수가 일치하지 않습니다.')
        if not np.allclose(self.B_va, self.va_vec[:,None]*self.B_prod, atol=1e-6, rtol=0) or not np.allclose(self.B_imp, self.Am @ self.B_prod, atol=1e-6, rtol=0):
            raise ValueError('부가가치/수입유발계수가 투입계수와 일치하지 않습니다.')
        if not np.allclose(self.Ad[~active,:], 0, atol=1e-8, rtol=0):
            raise ValueError('국내 생산이 없는 품목에 국산 중간투입이 기록되어 있습니다.')
        for sector, ok in zip(self.sectors, active):
            sector['domestic_available'] = bool(ok)

    def _parse_sheet(self, sheet_name: str):
        if sheet_name in self._parsed_sheets:
            return self._parsed_sheets[sheet_name]

        grid = self.wb.read_sheet(sheet_name)
        title = _clean_text(grid[0][0]) if len(grid) > 0 and len(grid[0]) > 0 else sheet_name
        year = _clean_text(grid[1][0]) if len(grid) > 1 and len(grid[1]) > 0 else '2023년'
        price_basis = _clean_text(grid[2][0]) if len(grid) > 2 and len(grid[2]) > 0 else '생산자가격'
        raw_unit = _clean_text(grid[3][0]) if len(grid) > 3 and len(grid[3]) > 0 else ''
        default_unit, unit_desc = SHEET_UNIT_META.get(sheet_name, ('무차원/금액', ''))
        unit = raw_unit if raw_unit else f'단위 : {default_unit}'

        col_codes = []
        col_names = []
        r5 = grid[4] if len(grid) > 4 else []
        r6 = grid[5] if len(grid) > 5 else []
        n_cols = max(len(r5), len(r6))
        valid_col_indices = []
        for c in range(2, n_cols):
            cc = _clean_text(r5[c]) if c < len(r5) else ''
            cn = _clean_text(r6[c]) if c < len(r6) else ''
            if cc or cn:
                valid_col_indices.append(c)
                col_codes.append(cc)
                col_names.append(cn)

        row_codes = []
        row_names = []
        data_rows = []
        for r in range(6, len(grid)):
            row = grid[r]
            rc = _clean_text(row[0]) if len(row) > 0 else ''
            rn = _clean_text(row[1]) if len(row) > 1 else ''
            if not rc and not rn:
                continue
            vals = [_to_float(row[c]) if c < len(row) else 0.0 for c in valid_col_indices]
            row_codes.append(rc)
            row_names.append(rn)
            data_rows.append(vals)

        parsed = {
            'sheet_name': sheet_name,
            'title': title,
            'year': year,
            'price_basis': price_basis,
            'unit': unit,
            'unit_short': default_unit,
            'unit_desc': unit_desc,
            'col_codes': col_codes,
            'col_names': col_names,
            'row_codes': row_codes,
            'row_names': row_names,
            'data': data_rows,
        }
        self._parsed_sheets[sheet_name] = parsed
        return parsed

    def _ensure_matrices(self):
        if self._matrices_ready:
            return
        n = len(self.sectors)
        p_sheet = self._parse_sheet('생산유발계수')
        v_sheet = self._parse_sheet('부가가치유발계수')
        m_sheet = self._parse_sheet('수입유발계수')

        self.B_prod = np.array([row[:n] for row in p_sheet['data'][:n]], dtype=np.float64)
        self.B_va = np.array([row[:n] for row in v_sheet['data'][:n]], dtype=np.float64)
        self.B_imp = np.array([row[:n] for row in m_sheet['data'][:n]], dtype=np.float64)

        self.prod_col_sum = self.B_prod.sum(axis=0)
        self.va_col_sum = self.B_va.sum(axis=0)
        self.imp_col_sum = self.B_imp.sum(axis=0)

        mean_col = float(np.mean(self.prod_col_sum)) if n > 0 else 1.0
        if '9801' in p_sheet['row_codes']:
            r_idx = p_sheet['row_codes'].index('9801')
            self.power_disp = np.array(p_sheet['data'][r_idx][:n], dtype=np.float64)
        else:
            self.power_disp = self.prod_col_sum / mean_col

        row_sum = self.B_prod.sum(axis=1)
        mean_row = float(np.mean(row_sum)) if n > 0 else 1.0
        if '9802' in p_sheet['col_codes']:
            c_idx = p_sheet['col_codes'].index('9802')
            self.sens_disp = np.array([p_sheet['data'][i][c_idx] for i in range(n)], dtype=np.float64)
        else:
            self.sens_disp = row_sum / mean_row

        self._matrices_ready = True

    def _ensure_tech_matrices(self):
        if self._tech_ready:
            return
        self._ensure_matrices()
        n = len(self.sectors)
        ad_sheet = self._parse_sheet('국산투입계수(Ad)')
        am_sheet = self._parse_sheet('수입투입계수(Am)')
        tot_sheet = self._parse_sheet('A표_총거래표(생산자)')

        self.Ad = np.array([row[:n] for row in ad_sheet['data'][:n]], dtype=np.float64)
        self.Am = np.array([row[:n] for row in am_sheet['data'][:n]], dtype=np.float64)

        # Value-added coefficient vector v_j = VA_j / Total_Output_j
        va_idx = tot_sheet['row_codes'].index('9690')
        out_idx = tot_sheet['row_codes'].index('9790')
        va_vals = np.array(tot_sheet['data'][va_idx][:n], dtype=np.float64)
        out_vals = np.array(tot_sheet['data'][out_idx][:n], dtype=np.float64)
        self.output_vec = out_vals
        self.active_output = out_vals > 0
        self.va_vec = np.divide(va_vals, out_vals, out=np.zeros_like(va_vals), where=out_vals > 0)

        def _coef_vec(rcode):
            if rcode in tot_sheet['row_codes']:
                ri = tot_sheet['row_codes'].index(rcode)
                vals = np.array(tot_sheet['data'][ri][:n], dtype=np.float64)
                return np.divide(vals, out_vals, out=np.zeros_like(vals), where=out_vals > 0)
            return np.zeros(n, dtype=np.float64)

        self.wage_vec = _coef_vec('9610')    # 피용자보수 (임금)
        self.profit_vec = _coef_vec('9621')  # 영업잉여 (기업이윤)
        self.depr_vec = _coef_vec('9622')    # 고정자본소모
        self.tax_vec = _coef_vec('9630')     # 생산세(보조금공제)
        self._tech_ready = True

    def get_sheet_preview(self, sheet_name: str, row_query: str = '', col_query: str = '',
                          max_rows: int = 60, max_cols: int = 16, row_offset: int = 0, col_offset: int = 0):
        p = self._parse_sheet(sheet_name)
        rq = row_query.strip().lower()
        cq = col_query.strip().lower()

        matched_rows = [
            i for i, (rc, rn) in enumerate(zip(p['row_codes'], p['row_names']))
            if not rq or rq in rc.lower() or rq in rn.lower()
        ]
        matched_cols = [
            j for j, (cc, cn) in enumerate(zip(p['col_codes'], p['col_names']))
            if not cq or cq in cc.lower() or cq in cn.lower()
        ]

        max_rows = max(1, min(100, max_rows))
        max_cols = max(1, min(40, max_cols))
        row_offset = min(max(0, row_offset), max(0, (len(matched_rows)-1)//max_rows*max_rows))
        col_offset = min(max(0, col_offset), max(0, (len(matched_cols)-1)//max_cols*max_cols))
        shown_rows = matched_rows[row_offset:row_offset+max_rows]
        shown_cols = matched_cols[col_offset:col_offset+max_cols]

        headers = [{'code': p['col_codes'][j], 'name': p['col_names'][j]} for j in shown_cols]
        rows = []
        for i in shown_rows:
            rows.append({
                'code': p['row_codes'][i],
                'name': p['row_names'][i],
                'is_summary': p['row_codes'][i].startswith('9'),
                'values': [round(p['data'][i][j], 6) for j in shown_cols],
            })

        return {
            'sheet_name': p['sheet_name'],
            'title': p['title'],
            'year': p['year'],
            'price_basis': p['price_basis'],
            'unit': p['unit'],
            'unit_short': p['unit_short'],
            'unit_desc': p['unit_desc'],
            'total_rows': len(p['row_codes']),
            'total_cols': len(p['col_codes']),
            'row_offset': row_offset, 'col_offset': col_offset,
            'matched_rows': len(matched_rows),
            'matched_cols': len(matched_cols),
            'headers': headers,
            'rows': rows,
        }

    def get_sector_profile(self, sector_code: str):
        if sector_code not in self.sector_index:
            raise ValueError(f'존재하지 않는 산업 코드입니다: {sector_code}')
        self._ensure_matrices()
        idx = self.sector_index[sector_code]
        n = len(self.sectors)

        tot = self._parse_sheet('A표_총거래표(생산자)')
        dom = self._parse_sheet('A표_국산거래표(생산자)')
        imp = self._parse_sheet('A표_수입거래표(생산자)')

        def _row_val(sheet, rcode, c_idx):
            if rcode in sheet['row_codes']:
                ri = sheet['row_codes'].index(rcode)
                return sheet['data'][ri][c_idx]
            return 0.0

        def _col_val(sheet, r_idx, ccode):
            if ccode in sheet['col_codes']:
                ci = sheet['col_codes'].index(ccode)
                return sheet['data'][r_idx][ci]
            return 0.0

        total_output = _row_val(tot, '9790', idx)
        inter_input = _row_val(tot, '9590', idx)
        dom_inter_input = _row_val(dom, '9590', idx)
        imp_inter_input = _row_val(imp, '9590', idx)
        va_total = _row_val(tot, '9690', idx)

        inter_demand = _col_val(tot, idx, '9090')
        final_demand = _col_val(tot, idx, '9190')
        export_val = _col_val(tot, idx, '9140')
        import_val = _col_val(tot, idx, '9329')

        # Top 10 backward inputs (total)
        in_list = []
        for i in range(n):
            val = tot['data'][i][idx]
            if val > 0:
                in_list.append({
                    'code': self.sectors[i]['code'],
                    'name': self.sectors[i]['name'],
                    'value': round(val, 2),
                    'share_pct': round((val / inter_input * 100.0) if inter_input > 0 else 0.0, 2),
                })
        in_list.sort(key=lambda x: x['value'], reverse=True)

        # Top 10 forward outputs (total)
        out_list = []
        for j in range(n):
            val = tot['data'][idx][j]
            if val > 0:
                out_list.append({
                    'code': self.sectors[j]['code'],
                    'name': self.sectors[j]['name'],
                    'value': round(val, 2),
                    'share_pct': round((val / inter_demand * 100.0) if inter_demand > 0 else 0.0, 2),
                })
        out_list.sort(key=lambda x: x['value'], reverse=True)

        # Top 10 induced import items (column idx of B_imp = M[:, idx])
        imp_mult_total = float(self.imp_col_sum[idx])
        top_induced_imports = []
        for i in range(n):
            c_val = float(self.B_imp[i, idx])
            if c_val > 1e-6:
                top_induced_imports.append({
                    'code': self.sectors[i]['code'],
                    'name': self.sectors[i]['name'],
                    'coeff': round(c_val, 5),
                    'per_1trillion': round(c_val * 1000000.0, 1),  # 백만원 (1조원 최종수요당)
                    'share_pct': round((c_val / imp_mult_total * 100.0) if imp_mult_total > 0 else 0.0, 2),
                })
        top_induced_imports.sort(key=lambda x: x['coeff'], reverse=True)

        # Direct imported intermediate inputs Top 10
        direct_imp_inputs = []
        for i in range(n):
            val = imp['data'][i][idx]
            if val > 0:
                direct_imp_inputs.append({
                    'code': self.sectors[i]['code'],
                    'name': self.sectors[i]['name'],
                    'value': round(val, 2),
                    'share_pct': round((val / imp_inter_input * 100.0) if imp_inter_input > 0 else 0.0, 2),
                })
        direct_imp_inputs.sort(key=lambda x: x['value'], reverse=True)

        va_rate = (va_total / total_output * 100.0) if total_output > 0 else 0.0
        inter_rate = (inter_input / total_output * 100.0) if total_output > 0 else 0.0
        imp_dep_rate = (imp_inter_input / inter_input * 100.0) if inter_input > 0 else 0.0

        va_mult = float(self.va_col_sum[idx])
        imp_mult = float(self.imp_col_sum[idx])

        return {
            'sector': self.sectors[idx],
            'kpi': {
                'total_output': round(total_output, 2),
                'inter_input': round(inter_input, 2),
                'dom_inter_input': round(dom_inter_input, 2),
                'imp_inter_input': round(imp_inter_input, 2),
                'va_total': round(va_total, 2),
                'inter_demand': round(inter_demand, 2),
                'final_demand': round(final_demand, 2),
                'export_val': round(export_val, 2),
                'import_val': round(import_val, 2),
                'va_rate_pct': round(va_rate, 2),
                'inter_rate_pct': round(inter_rate, 2),
                'imp_dep_rate_pct': round(imp_dep_rate, 2),
                'prod_multiplier': round(float(self.prod_col_sum[idx]), 4) if total_output > 0 else None,
                'va_multiplier': round(va_mult, 4) if total_output > 0 else None,
                'imp_multiplier': round(imp_mult, 4) if total_output > 0 else None,
                'dom_retain_pct': round(va_mult * 100.0, 2) if total_output > 0 else None,
                'imp_leak_pct': round(imp_mult * 100.0, 2) if total_output > 0 else None,
                'power_dispersion': round(float(self.power_disp[idx]), 4),
                'sensitivity_dispersion': round(float(self.sens_disp[idx]), 4),
            },
            'top_inputs': in_list[:10],
            'top_outputs': out_list[:10],
            'top_induced_imports': top_induced_imports[:10],
            'direct_imp_inputs': direct_imp_inputs[:10],
        }

    def run_shock_simulation(self, shocks: list):
        self._ensure_tech_matrices()
        n = len(self.sectors)
        dy = np.zeros(n, dtype=np.float64)
        applied = []

        if not isinstance(shocks, list) or not shocks:
            raise ValueError('수요충격을 입력해 주세요.')
        for item in shocks:
            code = item.get('code', '')
            amt = float(item.get('amount', 0))
            if code not in self.sector_index or not np.isfinite(amt) or abs(amt) > 1e15:
                raise ValueError('유효한 산업 코드와 충격 금액(절댓값 10^15 백만원 이하)을 입력해 주세요.')
            idx = self.sector_index[code]
            if amt != 0 and not self.active_output[idx]:
                raise ValueError(f'{self.sectors[idx]["name"]}: 국내 생산이 없어 국산품 수요충격을 적용할 수 없습니다.')
            dy[idx] += amt
        if not np.any(dy != 0):
            raise ValueError('유효한 순수요 충격이 없습니다.')
        for idx in np.flatnonzero(dy):
            applied.append({'code': self.sectors[idx]['code'], 'name': self.sectors[idx]['name'], 'amount': float(dy[idx])})
        total_shock = float(np.sum(dy))
        scale = float(np.abs(dy).sum())
        mixed = bool(np.any(dy > 0) and np.any(dy < 0))
        net_zero = abs(total_shock) <= 1e-12 * scale
        def ratio(value, factor=1, digits=4):
            return None if net_zero else round(value / total_shock * factor, digits)

        dx = self.B_prod @ dy
        dv = self.B_va @ dy
        dm = self.B_imp @ dy

        total_prod = float(np.sum(dx))
        total_va = float(np.sum(dv))
        total_imp = float(np.sum(dm))

        total_wage = float(np.sum(self.wage_vec * dx))
        total_profit = float(np.sum(self.profit_vec * dx))
        total_depr = float(np.sum(self.depr_vec * dx))
        total_tax = float(np.sum(self.tax_vec * dx))

        all_effects = []
        for i in range(n):
            if abs(dx[i]) > 1e-6 or abs(dv[i]) > 1e-6 or abs(dm[i]) > 1e-6:
                all_effects.append({
                    'code': self.sectors[i]['code'],
                    'name': self.sectors[i]['name'],
                    'direct_shock': round(float(dy[i]), 2),
                    'prod_effect': round(float(dx[i]), 2),
                    'indirect_effect': round(float(dx[i] - dy[i]), 2),
                    'va_effect': round(float(dv[i]), 2),
                    'imp_effect': round(float(dm[i]), 2),
                    'prod_share_pct': None if mixed or abs(total_prod) <= 1e-12*scale else round(float(dx[i] / total_prod * 100.0), 2),
                    'imp_share_pct': None if mixed or abs(total_imp) <= 1e-12*scale else round(float(dm[i] / total_imp * 100.0), 2),
                })

        top_prod = sorted(all_effects, key=lambda x: abs(x['prod_effect']), reverse=True)[:15]
        top_imp = sorted(
            [e for e in all_effects if abs(e['imp_effect']) > 1e-4],
            key=lambda x: abs(x['imp_effect']),
            reverse=True
        )[:15]

        return {
            'applied_shocks': applied,
            'summary': {
                'total_shock': round(total_shock, 2),
                'total_prod': round(total_prod, 2),
                'direct_prod': round(total_shock, 2),
                'indirect_prod': round(total_prod - total_shock, 2),
                'total_va': round(total_va, 2),
                'total_imp': round(total_imp, 2),
                'va_plus_imp': round(total_va + total_imp, 2),
                'prod_multiplier': ratio(total_prod),
                'va_multiplier': ratio(total_va),
                'imp_multiplier': ratio(total_imp),
                'dom_retain_pct': None if mixed else ratio(total_va, 100, 2),
                'imp_leak_pct': None if mixed else ratio(total_imp, 100, 2),
                'mixed': mixed, 'net_zero': net_zero,
                'identity_error': float(total_va + total_imp - total_shock),
                'identity_ok': bool(abs(total_va + total_imp - total_shock) <= max(1e-6, scale*1e-8)),
                'va_breakdown': {
                    'wage': round(total_wage, 2),
                    'profit': round(total_profit, 2),
                    'depr': round(total_depr, 2),
                    'tax': round(total_tax, 2),
                    'wage_share_pct': None if abs(total_va) <= 1e-9 else round(total_wage / total_va * 100.0, 1),
                    'profit_share_pct': None if abs(total_va) <= 1e-9 else round(total_profit / total_va * 100.0, 1),
                    'depr_share_pct': None if abs(total_va) <= 1e-9 else round(total_depr / total_va * 100.0, 1),
                    'tax_share_pct': None if abs(total_va) <= 1e-9 else round(total_tax / total_va * 100.0, 1),
                },
            },
            'top_effects': top_prod,
            'top_imp_effects': top_imp,
            'all_effects': sorted(all_effects, key=lambda x: abs(x['prod_effect']), reverse=True),
        }

    def run_import_substitution(self, sector_code: str, sub_rate_pct: float = 20.0, demand_amount: float = 1000000.0):
        """
        소부장 국산화(수입대체) 시뮬레이터:
        선택 산업의 수입 중간투입계수 Am[:, j] 중 sub_rate_pct(%)를 국산 Ad[:, j]로 전환했을 때
        새로운 레온티에프 역행렬 B_new = (I - Ad_new)^(-1) 기반 파급효과 변화 산출.
        """
        if sector_code not in self.sector_index:
            raise ValueError(f'존재하지 않는 산업 코드입니다: {sector_code}')
        self._ensure_tech_matrices()

        idx = self.sector_index[sector_code]
        n = len(self.sectors)
        r = float(sub_rate_pct) / 100.0
        amt = float(demand_amount)
        if not self.active_output[idx]:
            raise ValueError('국내 생산이 없는 산업은 기존 생산구조를 이용한 국산화 실험 대상이 아닙니다.')
        if not np.isfinite(r) or not 0 <= r <= 1 or not np.isfinite(amt) or not 0 < amt <= 1e15:
            raise ValueError('국산화율(0~100%) 및 양의 최종수요 금액을 확인해 주세요.')

        Ad_new = self.Ad.copy()
        Am_new = self.Am.copy()
        eligible = self.active_output & (Am_new[:, idx] > 0)
        delta = np.where(eligible, Am_new[:, idx] * r, 0.0)
        excluded = np.where(~self.active_output, np.maximum(Am_new[:,idx], 0), 0.0)
        positive_import = float(np.maximum(Am_new[:,idx], 0).sum())
        Ad_new[:, idx] += delta
        Am_new[:, idx] -= delta

        I = np.eye(n, dtype=np.float64)
        B_new = np.linalg.inv(I - Ad_new)
        M_new = Am_new @ B_new
        V_new = self.va_vec[:, None] * B_new

        # Before vs After for target sector idx
        b_prod_old = float(self.prod_col_sum[idx])
        b_va_old = float(self.va_col_sum[idx])
        b_imp_old = float(self.imp_col_sum[idx])

        b_prod_new = float(B_new[:, idx].sum())
        b_va_new = float(V_new[:, idx].sum())
        b_imp_new = float(M_new[:, idx].sum())
        before_error = b_va_old + b_imp_old - 1
        after_error = b_va_new + b_imp_new - 1
        if max(abs(before_error), abs(after_error)) > 1e-6:
            raise ValueError('국산화 전후 부가가치·수입 항등식이 성립하지 않습니다.')

        # Industry-level production gains & import savings for demand_amount
        dx_gain = (B_new[:, idx] - self.B_prod[:, idx]) * amt
        dm_save = (self.B_imp[:, idx] - M_new[:, idx]) * amt

        top_prod_gains = []
        top_imp_savings = []
        for i in range(n):
            if dx_gain[i] > 1e-3:
                top_prod_gains.append({
                    'code': self.sectors[i]['code'],
                    'name': self.sectors[i]['name'],
                    'gain': round(float(dx_gain[i]), 1),
                })
            if dm_save[i] > 1e-3:
                top_imp_savings.append({
                    'code': self.sectors[i]['code'],
                    'name': self.sectors[i]['name'],
                    'saving': round(float(dm_save[i]), 1),
                })

        top_prod_gains.sort(key=lambda x: x['gain'], reverse=True)
        top_imp_savings.sort(key=lambda x: x['saving'], reverse=True)

        return {
            'sector': self.sectors[idx],
            'sub_rate_pct': round(r * 100.0, 1),
            'effective_rate_pct': round(float(delta.sum()) / positive_import * 100, 3) if positive_import else 0,
            'excluded_share_pct': round(float(excluded.sum()) / positive_import * 100, 3) if positive_import else 0,
            'excluded_items': [self.sectors[i]['name'] for i in np.flatnonzero(excluded)],
            'identity_before_error': before_error, 'identity_after_error': after_error, 'identity_ok': True,
            'demand_amount': round(amt, 1),
            'before': {
                'prod_mult': round(b_prod_old, 4),
                'va_mult': round(b_va_old, 4),
                'imp_mult': round(b_imp_old, 4),
                'prod_amt': round(b_prod_old * amt, 1),
                'va_amt': round(b_va_old * amt, 1),
                'imp_amt': round(b_imp_old * amt, 1),
            },
            'after': {
                'prod_mult': round(b_prod_new, 4),
                'va_mult': round(b_va_new, 4),
                'imp_mult': round(b_imp_new, 4),
                'prod_amt': round(b_prod_new * amt, 1),
                'va_amt': round(b_va_new * amt, 1),
                'imp_amt': round(b_imp_new * amt, 1),
            },
            'diff': {
                'prod_mult': round(b_prod_new - b_prod_old, 4),
                'va_mult': round(b_va_new - b_va_old, 4),
                'imp_mult': round(b_imp_new - b_imp_old, 4),
                'prod_gain': round((b_prod_new - b_prod_old) * amt, 1),
                'va_gain': round((b_va_new - b_va_old) * amt, 1),
                'imp_saving': round((b_imp_old - b_imp_new) * amt, 1),
            },
            'top_prod_gains': top_prod_gains[:10],
            'top_imp_savings': top_imp_savings[:10],
        }

    def run_price_shock(self, mode: str = 'fx_all', shock_pct: float = 10.0, target_code: str = ''):
        """
        환율·수입물가 파급 시뮬레이터 (Leontief 가격모형):
        dP^d = (I - Ad^T)^(-1) @ Am^T @ dP^m = B_prod^T @ (Am^T @ dP^m)
        Direct impact = Am^T @ dP^m, Indirect impact = dP^d - Direct impact.
        """
        self._ensure_tech_matrices()
        n = len(self.sectors)
        pct = float(shock_pct)
        if mode not in ('fx_all', 'single_item') or not np.isfinite(pct) or not -100 <= pct <= 1e6:
            raise ValueError('가격 충격 모드와 변동률(-100~1,000,000%)을 확인해 주세요.')
        dpm = np.zeros(n, dtype=np.float64)

        if mode == 'fx_all':
            dpm[:] = pct
            scenario_label = f'전면 환율·수입물가 {pct:+.1f}% 변동'
        else:
            if target_code not in self.sector_index:
                raise ValueError(f'존재하지 않는 수입 품목 코드입니다: {target_code}')
            t_idx = self.sector_index[target_code]
            dpm[t_idx] = pct
            scenario_label = f'[{target_code}] {self.sectors[t_idx]["name"]} 수입가격 {pct:+.1f}% 변동'

        direct_dp = self.Am.T @ dpm
        total_dp = self.B_prod.T @ direct_dp
        indirect_dp = total_dp - direct_dp

        items = []
        for i in range(n):
            if not self.active_output[i]:
                continue
            items.append({
                'code': self.sectors[i]['code'],
                'name': self.sectors[i]['name'],
                'total_pct': round(float(total_dp[i]), 3),
                'direct_pct': round(float(direct_dp[i]), 3),
                'indirect_pct': round(float(indirect_dp[i]), 3),
                'imp_mult': round(float(self.imp_col_sum[i]), 4),
            })

        items.sort(key=lambda x: abs(total_dp[self.sector_index[x['code']]]), reverse=True)

        return {
            'scenario_label': scenario_label,
            'mode': mode,
            'shock_pct': pct,
            'summary': {
                'weighted_mean_pct': round(float(np.sum(total_dp[self.active_output] * self.output_vec[self.active_output]) / np.sum(self.output_vec[self.active_output])), 3) if np.sum(self.output_vec[self.active_output]) > 0 else 0.0,
                'mean_pct': round(float(np.mean(total_dp[self.active_output])), 3),
                'domestic_sector_count': int(self.active_output.sum()),
                'max_sector': items[0] if items else None,
                'min_sector': min(items, key=lambda x: abs(total_dp[self.sector_index[x['code']]])) if items else None,
            },
            'top_items': items[:20],
            'all_items': items,
        }

    def get_linkage_analysis(self):
        self._ensure_matrices()
        n = len(self.sectors)
        items = []
        quad_counts = {'Q1': 0, 'Q2': 0, 'Q3': 0, 'Q4': 0}

        for i in range(n):
            p = float(self.power_disp[i])
            s = float(self.sens_disp[i])
            if p >= 1.0 and s >= 1.0:
                q, q_label = 'Q1', '중간수요적 제조형 (핵심)'
            elif p >= 1.0 and s < 1.0:
                q, q_label = 'Q2', '최종수요적 제조형 (후방)'
            elif p < 1.0 and s >= 1.0:
                q, q_label = 'Q3', '중간수요적 원시형 (전방)'
            else:
                q, q_label = 'Q4', '최종수요적 원시형 (독립)'
            quad_counts[q] += 1
            items.append({
                'code': self.sectors[i]['code'],
                'name': self.sectors[i]['name'],
                'power': round(p, 4),
                'sensitivity': round(s, 4),
                'prod_mult': round(float(self.prod_col_sum[i]), 4),
                'va_mult': round(float(self.va_col_sum[i]), 4),
                'imp_mult': round(float(self.imp_col_sum[i]), 4),
                'quadrant': q,
                'quad_label': q_label,
            })

        return {
            'quad_counts': quad_counts,
            'items': items,
        }


    def get_policy_comparison(self, budget: float = 1000000.0, basis: str = 'total'):
        """
        최종수요 항목별 정책 효율 비교 (민간소비, 정부소비, 민간투자, 정부투자, 수출 + 전체).
        basis == 'total': 총 최종수요(국산+수입) 기준 (v_tot/y_tot + m_tot/y_tot == 1.0)
        basis == 'domestic': 국산 최종수요 기준 (v_tot/y_dom + (m_tot-y_imp)/y_dom == 1.0)
        """
        self._ensure_tech_matrices()
        amt = float(budget)
        if not np.isfinite(amt) or amt <= 0:
            raise ValueError('기준 예산은 0보다 큰 유한한 숫자여야 합니다.')
        if basis not in ('total', 'domestic'):
            raise ValueError('기준 모드는 total 또는 domestic이어야 합니다.')

        tot = self._parse_sheet('A표_총거래표(생산자)')
        dom = self._parse_sheet('A표_국산거래표(생산자)')
        imp = self._parse_sheet('A표_수입거래표(생산자)')
        fd_p = self._parse_sheet('최종수요 항목별 생산유발액')
        fd_v = self._parse_sheet('최종수요 항목별 부가가치유발액')
        fd_m = self._parse_sheet('최종수요 항목별 수입유발액')

        n = len(self.sectors)
        ri_tot = fd_p['row_codes'].index('9819')

        target_codes = [
            ('9111', '민간소비지출', False),
            ('9112', '정부소비지출', False),
            ('9121', '민간투자 (민간고정자본형성)', False),
            ('9122', '정부투자 (정부고정자본형성)', False),
            ('9140', '수출', False),
            ('9190', '전체 최종수요 (기준 평균)', True),
        ]

        channels = []
        for code, short_name, is_benchmark in target_codes:
            if code not in fd_p['col_codes']:
                continue
            j = fd_p['col_codes'].index(code)
            ci_tot = tot['col_codes'].index(code)
            ci_dom = dom['col_codes'].index(code)
            ci_imp = imp['col_codes'].index(code)

            y_tot = sum(tot['data'][i][ci_tot] for i in range(n))
            y_dom = sum(dom['data'][i][ci_dom] for i in range(n))
            y_imp = sum(imp['data'][i][ci_imp] for i in range(n))

            p_tot = fd_p['data'][ri_tot][j]
            v_tot = fd_v['data'][ri_tot][j]
            m_tot = fd_m['data'][ri_tot][j]
            m_indirect = m_tot - y_imp

            if basis == 'total':
                denom = y_tot
                prod_c = p_tot / denom if denom > 0 else 0.0
                va_c = v_tot / denom if denom > 0 else 0.0
                imp_c = m_tot / denom if denom > 0 else 0.0
                direct_imp_share = (y_imp / denom * 100.0) if denom > 0 else 0.0
            else:
                denom = y_dom
                prod_c = p_tot / denom if denom > 0 else 0.0
                va_c = v_tot / denom if denom > 0 else 0.0
                imp_c = m_indirect / denom if denom > 0 else 0.0
                direct_imp_share = 0.0

            # Sector-level induced production scaled to `amt`
            scale = (amt / denom) if denom > 0 else 0.0
            top_sectors = []
            for i in range(n):
                val = fd_p['data'][i][j] * scale
                if val > 1e-3:
                    top_sectors.append({
                        'code': self.sectors[i]['code'],
                        'name': self.sectors[i]['name'],
                        'prod_amt': round(float(val), 1),
                        'va_amt': round(float(fd_v['data'][i][j] * scale), 1),
                        'share_pct': round(float(fd_p['data'][i][j] / p_tot * 100.0) if p_tot > 0 else 0.0, 2),
                    })
            top_sectors.sort(key=lambda x: x['prod_amt'], reverse=True)

            channels.append({
                'code': code,
                'name': short_name,
                'is_benchmark': is_benchmark,
                'prod_coeff': round(float(prod_c), 4),
                'va_coeff': round(float(va_c), 4),
                'imp_coeff': round(float(imp_c), 4),
                'prod_amt': round(float(prod_c * amt), 1),
                'va_amt': round(float(va_c * amt), 1),
                'imp_amt': round(float(imp_c * amt), 1),
                'dom_retain_pct': round(float(va_c * 100.0), 2),
                'imp_leak_pct': round(float(imp_c * 100.0), 2),
                'direct_imp_share_pct': round(float(direct_imp_share), 2),
                'identity_error': float(va_c + imp_c - 1.0),
                'identity_ok': bool(abs(va_c + imp_c - 1.0) <= 1e-5),
                'top_sectors': top_sectors[:10],
            })

        policy_only = [c for c in channels if not c['is_benchmark']]
        best_prod = max(policy_only, key=lambda x: x['prod_coeff']) if policy_only else None
        best_va = max(policy_only, key=lambda x: x['va_coeff']) if policy_only else None
        highest_imp = max(policy_only, key=lambda x: x['imp_coeff']) if policy_only else None

        return {
            'budget': round(amt, 1),
            'basis': basis,
            'channels': channels,
            'highlights': {
                'best_prod': best_prod,
                'best_va': best_va,
                'highest_imp': highest_imp,
            },
        }

    def get_final_demand_analysis(self, sector_code: str = ''):
        p_sheet = self._parse_sheet('최종수요 항목별 생산유발액')
        v_sheet = self._parse_sheet('최종수요 항목별 부가가치유발액')
        m_sheet = self._parse_sheet('최종수요 항목별 수입유발액')

        categories = [
            {'idx': j, 'code': cc, 'name': cn}
            for j, (cc, cn) in enumerate(zip(p_sheet['col_codes'], p_sheet['col_names']))
        ]

        def _extract_summary(sheet):
            res = {}
            for rcode, key in [('9819', 'total'), ('9812', 'share_pct'), ('9811', 'coeff')]:
                if rcode in sheet['row_codes']:
                    ri = sheet['row_codes'].index(rcode)
                    res[key] = [round(v, 4) for v in sheet['data'][ri]]
                else:
                    res[key] = [0.0] * len(categories)
            return res

        sector_detail = None
        if sector_code and sector_code in self.sector_index:
            si = self.sector_index[sector_code]
            sector_detail = {
                'sector': self.sectors[si],
                'prod': [round(v, 2) for v in p_sheet['data'][si]],
                'va': [round(v, 2) for v in v_sheet['data'][si]],
                'imp': [round(v, 2) for v in m_sheet['data'][si]],
            }

        return {
            'categories': categories,
            'prod': _extract_summary(p_sheet),
            'va': _extract_summary(v_sheet),
            'imp': _extract_summary(m_sheet),
            'sector_detail': sector_detail,
        }


ANALYZER = IOAnalyzer()


def load_excel(raw_bytes, label=''):
    global ANALYZER
    candidate = IOAnalyzer()
    info = candidate.load_workbook_bytes(bytes(raw_bytes), label)
    result = json.dumps(info, ensure_ascii=False, allow_nan=False)
    ANALYZER = candidate
    return result


def get_sheet_preview(sheet_name, row_query='', col_query='', max_rows=60, max_cols=16, row_offset=0, col_offset=0):
    return json.dumps(ANALYZER.get_sheet_preview(sheet_name, row_query, col_query, int(max_rows), int(max_cols), int(row_offset), int(col_offset)), ensure_ascii=False, allow_nan=False)


def get_sector_profile(sector_code):
    return json.dumps(ANALYZER.get_sector_profile(sector_code), ensure_ascii=False, allow_nan=False)


def run_shock_simulation(shocks_json):
    return json.dumps(ANALYZER.run_shock_simulation(json.loads(shocks_json)), ensure_ascii=False, allow_nan=False)


def run_import_substitution(sector_code, sub_rate_pct=20.0, demand_amount=1000000.0):
    return json.dumps(ANALYZER.run_import_substitution(sector_code, float(sub_rate_pct), float(demand_amount)), ensure_ascii=False, allow_nan=False)


def run_price_shock(mode='fx_all', shock_pct=10.0, target_code=''):
    return json.dumps(ANALYZER.run_price_shock(mode, float(shock_pct), target_code), ensure_ascii=False, allow_nan=False)


def get_linkage_analysis():
    return json.dumps(ANALYZER.get_linkage_analysis(), ensure_ascii=False, allow_nan=False)


def get_policy_comparison(budget=1000000.0, basis='total'):
    return json.dumps(ANALYZER.get_policy_comparison(float(budget), basis), ensure_ascii=False)


def get_final_demand_analysis(sector_code=''):
    return json.dumps(ANALYZER.get_final_demand_analysis(sector_code), ensure_ascii=False, allow_nan=False)
