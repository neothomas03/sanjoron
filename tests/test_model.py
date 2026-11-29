"""Regression suite: run with OPENBLAS_NUM_THREADS=1 python tests/test_model.py."""
import sys, json, zipfile, io
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import model

def rejected(fn, *args):
    try: fn(*args)
    except (ValueError, zipfile.BadZipFile, KeyError): return
    raise AssertionError('Invalid input accepted')

def main():
    n_shocks = n_sub = n_prices = n_profiles = n_sheets = 0
    for label,n in [('large',33),('medium',83),('small',165),('basic',380)]:
        raw = (ROOT/'data'/f'io-2023-{label}.xlsx').read_bytes()
        info = json.loads(model.load_excel(raw,label))
        a = model.ANALYZER
        assert info['sector_count']==n and len(info['sheetnames'])==12
        codes = list(a.sector_index); active = [c for c in codes if a.active_output[a.sector_index[c]]]
        zero = [c for c in codes if c not in active]
        max_error = 0
        for c in codes:
            p = json.loads(model.get_sector_profile(c)); n_profiles+=1
            if c in zero:
                assert p['kpi']['prod_multiplier'] is None
                rejected(a.run_shock_simulation,[{'code':c,'amount':1e6}]); rejected(a.run_import_substitution,c,20,1e6)
                continue
            for amt in (1e6,-1e6):
                r = json.loads(model.run_shock_simulation(json.dumps([{'code':c,'amount':amt}]))); n_shocks+=1
                i=a.sector_index[c]; q=r['summary']; assert q['identity_ok']
                assert abs(q['total_prod']-a.B_prod[:,i].sum()*amt)<.006
                max_error=max(max_error,abs(q['identity_error']))
            for rate in (0,20,50,100):
                r = json.loads(model.run_import_substitution(c,rate,1e6)); n_sub+=1
                assert r['identity_ok'] and abs(r['identity_after_error'])<1e-6
                assert abs(r['diff']['va_gain']-r['diff']['imp_saving'])<.11
                if rate==0: assert abs(r['diff']['prod_gain'])<.11
        r=a.run_shock_simulation([{'code':active[0],'amount':1e6},{'code':active[1],'amount':-1e6}]); n_shocks+=1
        assert r['summary']['net_zero'] and r['summary']['identity_ok'] and r['summary']['prod_multiplier'] is None
        r=a.run_shock_simulation([{'code':active[0],'amount':1e6},{'code':active[1],'amount':-5e5}]); n_shocks+=1
        assert r['summary']['mixed'] and r['summary']['dom_retain_pct'] is None
        rejected(a.run_shock_simulation,[{'code':active[0],'amount':0}]); rejected(a.run_shock_simulation,[{'code':active[0],'amount':float('nan')}]); rejected(a.run_shock_simulation,[{'code':'invalid','amount':1}]); rejected(a.run_import_substitution,active[0],101,1e6)
        for mode,target in [('fx_all',''),('single_item',zero[0] if zero else active[0])]:
            for pct in (-100,-10,0,10,20):
                r=json.loads(model.run_price_shock(mode,pct,target)); n_prices+=1
                assert len(r['all_items'])==len(active)
                vals=[abs(x['total_pct']) for x in r['all_items']]
                assert abs(r['summary']['max_sector']['total_pct'])==max(vals)
                assert abs(r['summary']['min_sector']['total_pct'])==min(vals)
                assert all(abs(x['total_pct']-x['direct_pct']-x['indirect_pct'])<=.0011 for x in r['all_items'])
        rejected(a.run_price_shock,'fx_all',-101,''); rejected(a.run_price_shock,'invalid',10,'')
        for name in info['sheetnames']:
            p=json.loads(model.get_sheet_preview(name)); n_sheets+=1
            q=json.loads(model.get_sheet_preview(name,'','',60,16,60,16))
            if p['matched_rows']>60: assert q['row_offset']==60 and p['rows'][-1]['code']!=q['rows'][0]['code']
            if p['matched_cols']>16: assert q['col_offset']==16 and p['headers'][-1]['code']!=q['headers'][0]['code']
        assert len(json.loads(model.get_linkage_analysis())['items'])==n
        assert len(json.loads(model.get_final_demand_analysis(active[0]))['categories'])==8
        rejected(model.load_excel,b'not xlsx','invalid'); assert model.ANALYZER is a
        # remove one required worksheet from the workbook XML, preserving valid ZIP
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            out=io.BytesIO()
            with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as w:
                for i in z.infolist():
                    d=z.read(i.filename)
                    if i.filename=='xl/workbook.xml': d=d.replace('생산유발계수'.encode(),'누락시트'.encode(),1)
                    w.writestr(i.filename,d)
        rejected(model.load_excel,out.getvalue(),'missing'); assert model.ANALYZER is a
        print(f'{label}: {n} industries, {len(zero)} no domestic production; max shock identity error={max_error:.3g} million KRW; PASS',flush=True)
    print(f'PASS: {n_profiles} profiles, {n_shocks} shocks, {n_sub} substitutions, {n_prices} price scenarios, {n_sheets} sheets; validation and atomic reload')
if __name__=='__main__': main()
