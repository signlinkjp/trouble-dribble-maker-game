from pathlib import Path
import json,numpy as np
D=Path(__file__).parent;src=D/'base_no001_h.html';s=src.read_text();lib=json.loads((D/'motion_library.json').read_text())
keys={'dribble':'Dribble 4.fbx','run':'Running 3.fbx','stop':'Run To Stop 2.fbx','spin':'Soccer Spin 3.fbx','pivotL':'Left Pivot 2.fbx','pivotR':'Right Pivot.fbx','defIdle':'Goalkeeper Idle 3.fbx','defStep':'Goalkeeper Sidestep.fbx','back':'Run Backward 2.fbx','low':'Crouching Idle 2.fbx','dodgeL':'Dodging 3(1).fbx','dodgeR':'Dodging 4(1).fbx','cover':'Standing Cover Turn(1).fbx','sideL':'Long Left Side Step 2.fbx','sideR':'Medium Right Side Step.fbx','stairs':'Running Up Stairs(1).fbx','walk':'Walking 2(1).fbx','idle':'Soccer Idle 2.fbx'}
clips={k:lib[v] for k,v in keys.items()}
# Derive short ground steps from stair motion: remove travel, compress hip-relative lift,
# preserve alternating timing, blend cycle endpoints. Units are metres in target training model.
a=np.array(clips['stairs']['frames']);b=a.copy();
for j,side in [(12,-1),(15,1)]:
 y=a[:,j+1];lift=np.clip((y-np.min(y))/(np.ptp(y) or 1),0,1);b[:,j]=side*.035+np.clip(a[:,j],-.12,.12)*.3;b[:,j+1]=-.72+.085*lift;b[:,j+2]=np.clip(a[:,j+2]-np.mean(a[:,j+2]),-.15,.15)*.65
# Make first/last pose identical by distributed seam correction.
end=(b[0]+b[-1])/2
for i in range(4):
 w=(1-i/4)**2;b[i]=b[i]*(1-w)+end*w;b[-1-i]=b[-1-i]*(1-w)+end*w
b[:,12:18]=np.round(b[:,12:18],4);clips['quick']={'duration':.60,'frames':np.round(b,4).tolist(),'rootRiseCm':0,'derivedFrom':[keys['stairs']]}
def res(k,n=37):
 a=np.array(clips[k]['frames']);return np.column_stack([np.interp(np.linspace(0,1,n),np.linspace(0,1,len(a)),a[:,i]) for i in range(a.shape[1])])
# Two actual dodge / side-step sources, with continuous torso turn and bounded foot displacement.
for key,first,second,side in [('crossL','dodgeL','sideL',-1),('crossR','dodgeR','sideR',1)]:
 a=res(first);b=res(second);c=res('cover');u=np.linspace(0,1,len(a));w=np.sin(np.pi*u)**2;v=a*(1-w[:,None]*.48)+b*(w[:,None]*.48);v[:,:12]=.8*v[:,:12]+.2*c[:,:12];v[:,24:27]=.7*v[:,24:27]+.3*c[:,24:27];v[:,24]+=side*.14*np.sin(2*np.pi*u);v[:,12]=np.clip(v[:,12],-.34,.14);v[:,15]=np.clip(v[:,15],-.14,.34);clips[key]={'duration':1.2,'frames':np.round(v,4).tolist(),'rootRiseCm':0,'derivedFrom':[keys[first],keys[second],keys['cover']]}
(D/'runtime_clips.json').write_text(json.dumps(clips,separators=(',',':')))
# All sampled directions (not raw Euler angles) are mapped to the existing 17 joint skin; old contact IK stays authoritative.
js='''
// No.001-I: source FBX samples, anatomical retargeting and contact-priority blending.
const TDM_CLIPS = %s;
const TDM_MOTION=(()=>{
 const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)},lerp=(a,b,w)=>a.map((v,i)=>v+(b[i]-v)*w);
 function read(k,u,loop=false){let c=TDM_CLIPS[k];if(!c)return null;u=loop?((u%%1)+1)%%1:clamp(u,0,1);let a=u*(c.frames.length-1),i=Math.floor(a);return lerp(c.frames[i],c.frames[Math.min(i+1,c.frames.length-1)],a-i)}
 function selection(s,attacker,family){if(!attacker){let v=s.pace||0;return {key:v<.18?'defIdle':'defStep',phase:(s.phase||0)/(2*Math.PI),weight:smooth(v/.6),loop:true,secondary:'defIdle'}}
 let f=s.foot||1,key='dribble',u=s.u||0;if(!s.move)key='idle';else if(family==='body'||family==='cut')key=f<0?'crossL':'crossR';else if(family==='scissors'||family==='double')key='quick';else if(family==='roulette')key='spin';else if(family==='cruyff')key=f<0?'pivotL':'pivotR';else if(family==='stop'||s.move==='soleStop')key='stop';else if(family==='burst')key='run';return {key,phase:u,weight:s.move?smooth(u/.16)*smooth((1-u)/.16):.5,loop:false}}
 function sample(s,attacker,family){let q=selection(s,attacker,family),a=read(q.key,q.phase,q.loop);if(!attacker&&q.secondary&&q.key!==q.secondary){let b=read(q.secondary,q.phase*.55,true);a=lerp(b,a,q.weight)}return {key:q.key,data:a,weight:attacker?q.weight:1}}
 return {sample,read,selection,keys:Object.keys(TDM_CLIPS)};
})();
'''%json.dumps(clips,separators=(',',':'))
def repl(a,b):
 global s
 assert s.count(a)==1,(a[:100],s.count(a));s=s.replace(a,b,1)
repl('const RIG=(()=>{',js+'\nconst RIG=(()=>{')
repl('j=Array(17);\n function joint','j=Array(17),motion=TDM_MOTION.sample(s,attacker,family),md=motion.data,mw=motion.weight;\n function joint')
repl('joint(0,P(0,hy+.025714,0),yaw);child(1,spine);','if(md){let target=rot(yaw,[md[24],Math.max(.72,md[25]),Math.max(-.12,Math.min(.4,md[26]))]);spine=qmul(from(rot(spine,[0,1,0]),norm(mix(rot(spine,[0,1,0]),target,.45*mw))),spine);}joint(0,P(0,hy+.025714,0),yaw);child(1,spine);')
# arm targets follow sampled segment directions, with retained authored baseline near move boundaries.
repl('el=aim(a,a+1,sh,elTarget,yaw),handTarget=add(el,rot(yaw,[side*.035,-.12,.22+armSwing*.55]));let hand=aim(a+1,a+2,el,handTarget,yaw);','el=aim(a,a+1,sh,md?mix(elTarget,add(sh,mul(rot(yaw,md.slice(side<0?0:6,side<0?3:9)),.30)),.62*mw):elTarget,yaw),handTarget=add(el,rot(yaw,[side*.035,-.12,.22+armSwing*.55]));if(md){let n=side<0?3:9;handTarget=mix(handTarget,add(el,mul(rot(yaw,md.slice(n,n+3)),.26)),.62*mw);}let hand=aim(a+1,a+2,el,handTarget,yaw);')
# Ground-level clamp and reduced lift, preserve original event anchors and scissors-specific movement.
repl('gait);if(attacker){let now=s._t??0,anchors=anchorsFor(side);','gait);if(md){let n=side<0?12:15,fx=Math.max(-.25,Math.min(.25,md[n])),fz=Math.max(-.27,Math.min(.32,md[n+2])),lift=Math.max(0,Math.min(.11,(md[n+1]+.73)*.40));let blend=(motion.key===\'quick\'?.72:.45)*mw;foot=mix(foot,P(side*.115+fx,.075+lift,fz),blend);}if(attacker){let now=s._t??0,anchors=anchorsFor(side);')
# More direct contact lock during active physics event, keep IK exact as feasible.
repl('let ik=LAB.leg(hip,foot,[si,0,co]),k=aim','if(attacker&&s.contact){let a=s.contact;let w=ease(Math.min(1,a.weight*3));foot=mix(foot,a.side===side?[a.x,a.y,a.z]:a.support,w);if(a.side===side)contactHeading=a.heading;}foot[1]=Math.max(.075,foot[1]);let ik=LAB.leg(hip,foot,[si,0,co]),k=aim')
# Cache dynamic GPU buffers per mesh, update with subdata; avoid per-frame allocation of GPU backing store.
repl('rigBuf=gl.createBuffer(),rigIdx=new Map()','rigBuf=gl.createBuffer(),rigIdx=new Map(),rigDynamic=new Map()')
repl('gl.bindBuffer(gl.ARRAY_BUFFER,rigBuf);gl.bufferData(gl.ARRAY_BUFFER,m.data,gl.DYNAMIC_DRAW);','let db=rigDynamic.get(m.idx);if(!db){db=gl.createBuffer();rigDynamic.set(m.idx,db);gl.bindBuffer(gl.ARRAY_BUFFER,db);gl.bufferData(gl.ARRAY_BUFFER,m.data.byteLength,gl.DYNAMIC_DRAW);}else gl.bindBuffer(gl.ARRAY_BUFFER,db);gl.bufferSubData(gl.ARRAY_BUFFER,0,m.data);')
# Expose test-only hooks through explicit URL switch, normal usage unaffected.
repl('loadCfg();localize();sync();draw();','loadCfg();localize();sync();draw();if(new URLSearchParams(location.search).has("tdmtest"))window.__TDM_TEST={clips:TDM_CLIPS,motion:TDM_MOTION,RIG,LAB,sample,draw,getDraft:()=>draft,setDraft:d=>{draft=d;sync();draw()},setDraftSilent:d=>{draft=d},setTime:t=>{time=t;draw()},gpu,moves};')
repl('WEBGL / MATERIAL MAPS + 17-BONE PLAYER + GRASS','WEBGL / FBX RETARGET + 17-BONE PLAYER + GRASS')
repl('Version 0.8.0 / Prototype build 2','Version 0.9.0 / No.001-I');
(D/'index.html').write_text(s); print('html bytes',len(s.encode()),'runtime clips',len(clips),'frames',sum(len(v['frames']) for v in clips.values()))
