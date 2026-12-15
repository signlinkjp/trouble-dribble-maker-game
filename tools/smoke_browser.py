from pathlib import Path
import json
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
 errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
 page.add_init_script('window.bridgeCalls=[];window.webkit={messageHandlers:{tdmShare:{postMessage:m=>bridgeCalls.push(m)},tdmHaptic:{postMessage:m=>bridgeCalls.push({kind:"haptic"})}}};')
 page.evaluate('window.bridgeCalls=[];window.webkit={messageHandlers:{tdmShare:{postMessage:m=>bridgeCalls.push(m)},tdmHaptic:{postMessage:m=>bridgeCalls.push({kind:"haptic"})}}};')
 page.set_content((root/'TDM/Web/index.html').read_text().replace('if(new URLSearchParams(location.search).has("tdmtest"))','if(true)'),wait_until='load',timeout=45000)
 page.wait_for_function('!!window.__TDM_TEST',timeout=15000)
 page.locator('#start').click()
 page.locator('[data-go=editor]').first.click()
 result=page.evaluate('''()=>{let x=window.__TDM_TEST,orig=x.getDraft();const r=[];for(const [move] of x.moves){x.setDraftSilent({...orig,steps:[{move,dir:'forward',foot:'R',pace:1}],defense:'none'});let s=x.LAB.get();let finite=s.frames.every(f=>x.RIG.pose(f,true).every(j=>j.p.every(Number.isFinite)&&j.q.every(Number.isFinite)));r.push({move,finite,misses:s.stats.misses});}x.setDraft({...orig,steps:[{move:'body',dir:'forward',foot:'R',pace:1}],defense:'react'});return {moves:r.length,finite:r.filter(x=>x.finite).length,misses:r.reduce((a,x)=>a+x.misses,0),clips:Object.keys(x.clips).length}}''')
 page.evaluate("document.getElementById('share').click()")
 page.wait_for_function('bridgeCalls.some(m=>m.kind==="file")')
 result['fileBridge']=page.evaluate('''()=>{let f=bridgeCalls.find(m=>m.kind==='file');let x=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0))));return {name:f.name,format:x.format,steps:x.steps.length}}''')
 page.evaluate("document.getElementById('shareApp').click()")
 result['textBridge']=page.evaluate('bridgeCalls.some(m=>m.kind==="text")')
 result['errors']=errors
 assert result['moves']==result['finite']==50 and result['misses']==0 and result['fileBridge']['format']=='TDM-1' and result['textBridge'] and not errors,result
 (root/'Reference/ios_web_smoke.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 print(json.dumps(result,ensure_ascii=False));browser.close()
