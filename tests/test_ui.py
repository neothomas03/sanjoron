import json,sys,pathlib
from playwright.sync_api import sync_playwright,expect
root=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(root));import model
fixtures={}
for label in ['large','basic']:
 a=model.IOAnalyzer(); info=a.load_workbook_bytes((root/'data'/f'io-2023-{label}.xlsx').read_bytes(),label); d={'info':info,'profile':{},'fd':{},'shock':{},'sub':{},'price':{},'sheet':{},'linkage':a.get_linkage_analysis()}; codes=[s['code'] for s in a.sectors]; first=next((s['code'] for s in a.sectors if s['code']=='C09' or '반도체' in s['name']),codes[0]); chosen={first};
 if label=='large':chosen.add(next(s['code'] for s in a.sectors if '부동산' in s['name']))
 else:chosen.add('0621')
 for c in chosen:
  d['profile'][c]=a.get_sector_profile(c);d['fd'][c]=a.get_final_demand_analysis(c)
  if a.active_output[a.sector_index[c]]:
   d['shock'][c]=a.run_shock_simulation([{'code':c,'amount':1e6}]);d['sub'][c]={str(r):a.run_import_substitution(c,r,1e6) for r in [20,30]}
 if label=='large':
  other=next(c for c in chosen if c!=first); d['mixed']=a.run_shock_simulation([{'code':first,'amount':1e6},{'code':other,'amount':-1e6}])
 for p in [10,-10]:d['price'][str(p)]=a.run_price_shock('fx_all',p)
 for offset in [0,16]:d['sheet'][str(offset)]=a.get_sheet_preview(info['sheetnames'][0],'','',60,16,0,offset)
 fixtures[label]=d
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox']); page=browser.new_page(viewport={'width':1400,'height':1000}); errors=[]; page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
 # Use original DOM/CSS and actual app.js; only external worker transport replaced with real model fixtures.
 html=(root/'index.html').read_text().replace('<script src="./app.js?v=6"></script>','').replace('<link rel="stylesheet" href="./style.css?v=6" />','<style>'+ (root/'style.css').read_text()+'</style>')
 page.set_content(html);page.evaluate('(f)=>{window.fixtures=f}',fixtures)
 page.evaluate('''()=>{window.Worker=class{terminate(){} postMessage(m){let data,err;try{let p=m.payload;switch(m.action){case 'init':data={ready:true};break;case 'load_url':this.d=fixtures[p.url.includes('basic')?'basic':'large'];data=this.d.info;break;case 'load_buffer':throw Error('invalid xlsx');case 'sector_profile':data=this.d.profile[p.sectorCode];break;case 'final_demand':data=this.d.fd[p.sectorCode];break;case 'shock_sim':data=p.shocks.length>1?this.d.mixed:this.d.shock[p.shocks[0].code];break;case 'import_sub':data=this.d.sub[p.sectorCode][p.subRatePct];break;case 'price_shock':data=this.d.price[p.shockPct];break;case 'sheet_preview':data=this.d.sheet[p.colOffset||0];break;case 'linkage':data=this.d.linkage;break;}if(!data)throw Error('fixture missing '+m.action);}catch(e){err=e.message}setTimeout(()=>this.onmessage?.({data:{id:m.id,ok:!err,data,error:err}}),10)}}}''')
 page.add_script_tag(content=(root/'app.js').read_text());page.evaluate("document.dispatchEvent(new Event('DOMContentLoaded'))");page.set_default_timeout(5000)
 expect(page.locator('#btn-quick-start')).to_be_enabled();page.locator('#dataset-seg .seg-btn').nth(1).click();page.locator('#btn-quick-start').click();expect(page.locator('#dataset-summary')).to_contain_text('33개 산업');expect(page.locator('#shock-result')).to_be_visible();expect(page.locator('#shock-identity')).to_contain_text('통과')
 page.locator('#shock-amount').fill('0');expect(page.locator('#shock-result')).to_be_hidden();page.locator('#shock-amount').fill('1000000');page.locator('#btn-add-shock').click();expect(page.locator('#shock-result')).to_be_visible()
 def select(q):
  page.locator('#industry-search').fill(q);page.locator('#industry-dropdown .combo-item[data-code]').first.click();expect(page.locator('#kpi-strip')).to_be_visible()
 select('부동산');page.locator('#shock-amount').fill('-1000000');page.locator('#btn-add-shock').click();expect(page.locator('#shock-identity')).to_contain_text('ΔY = 0.00');expect(page.locator('#shock-summary')).to_contain_text('N/A')
 page.locator('[data-tab=tab-sub]').click();expect(page.locator('#sub-result')).to_be_visible();expect(page.locator('#sub-note')).to_contain_text('통과');page.locator('#sub-rate-slider').fill('30');expect(page.locator('#sub-result')).to_be_hidden();page.locator('#btn-run-sub').click();expect(page.locator('#sub-result')).to_be_visible()
 page.locator('[data-tab=tab-price]').click();page.locator('#price-shock-pct').fill('-10');page.locator('#btn-run-price').click();expect(page.locator('#price-result')).to_be_visible();expect(page.locator('#price-kpis')).to_contain_text('부동산서비스');page.locator('#price-shock-pct').fill('-101');page.locator('#btn-run-price').click();expect(page.locator('#price-result')).to_be_hidden();expect(page.locator('#price-note')).to_contain_text('-100%')
 page.locator('[data-tab=tab-explore]').click();expect(page.locator('#sheet-col-next')).to_be_enabled();page.locator('#sheet-col-next').click();expect(page.locator('#sheet-info-line')).to_contain_text('열 17');page.locator('[data-ex=ex-linkage]').click();expect(page.locator('#linkage-page-note')).to_contain_text('33개')
 page.locator('#dataset-seg .seg-btn').nth(3).click();page.locator('#btn-load-excel').click();expect(page.locator('#dataset-summary')).to_contain_text('380개 산업');expect(page.locator('#linkage-page-note')).to_contain_text('380개');page.locator('#linkage-next').click();expect(page.locator('#linkage-page-note')).to_contain_text('121–240')
 page.locator('[data-tab=tab-focus]').click();select('0621');expect(page.locator('#shock-note')).to_contain_text('국내 생산이 없는');expect(page.locator('#kpi-strip')).to_contain_text('N/A');expect(page.locator('#btn-add-shock')).to_be_disabled();page.locator('[data-tab=tab-sub]').click();expect(page.locator('#sub-result')).to_be_hidden();expect(page.locator('#btn-run-sub')).to_be_disabled()
 page.locator('#local-file-input').set_input_files({'name':'invalid.xlsx','mimeType':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','buffer':b'invalid'});expect(page.locator('#btn-load-excel')).to_be_enabled();expect(page.locator('#dataset-summary')).to_contain_text('380개 산업');expect(page.locator('#sub-result')).to_be_hidden()
 page.evaluate("failWorker('테스트 오류')");expect(page.locator('#btn-retry-engine')).to_be_visible();page.locator('#btn-retry-engine').click();expect(page.locator('#btn-quick-start')).to_be_enabled();assert not errors,errors
 print('PASS: Chromium DOM with actual model response fixtures (mock Worker), quick start, mixed zero shock, slider, price validation, sheet/linkage pagination, zero-output restriction, bad upload, engine retry; no JS page errors');browser.close()
