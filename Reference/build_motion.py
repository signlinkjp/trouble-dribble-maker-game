import struct,zlib,hashlib,zipfile,json,re,math,os
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation as Rot
ROOT=Path(os.environ.get('TDM_INPUT_DIR','/mnt/data')); OUT=Path(__file__).parent
class Node:
 def __init__(self,n,p,c):self.n=n;self.p=p;self.c=c
 def get(self,n):return next((a for a in self.c if a.n==n),None)
def parse(b):
 assert b[:23]==b'Kaydara FBX Binary  \x00\x1a\x00','not binary FBX'
 ver=struct.unpack_from('<I',b,23)[0]; fmt='<QQQB' if ver>=7500 else '<IIIB'; hs=struct.calcsize(fmt)
 def node(i):
  end,num,plen,nlen=struct.unpack_from(fmt,b,i)
  if not end:return None,i+hs
  assert i+hs+nlen<=end<=len(b),'node boundary'
  i+=hs;n=b[i:i+nlen].decode();i+=nlen; stop=i+plen;p=[]
  for _ in range(num):
   t=chr(b[i]);i+=1
   if t in 'Y C I F D L B'.replace(' ',''):
    f={'Y':'h','C':'?','I':'i','F':'f','D':'d','L':'q','B':'b'}[t];p.append(struct.unpack_from('<'+f,b,i)[0]);i+=struct.calcsize(f)
   elif t in 'SR':
    k=struct.unpack_from('<I',b,i)[0];i+=4;v=b[i:i+k];assert len(v)==k;i+=k;p.append(v.decode('utf8','replace') if t=='S' else v)
   elif t in 'fdlibc':
    k,enc,l=struct.unpack_from('<III',b,i);i+=12;v=b[i:i+l];assert len(v)==l;i+=l;v=zlib.decompress(v) if enc==1 else v;assert enc in (0,1);a=np.frombuffer(v,dtype={'f':'<f4','d':'<f8','l':'<i8','i':'<i4','b':'u1','c':'u1'}[t]);assert len(a)==k;p.append(a)
   else:raise ValueError('type '+t)
  assert i==stop,'property length';c=[]
  while i<end:
   a,i=node(i)
   if a is None:break
   c.append(a)
  assert i==end,'child boundary';return Node(n,p,c),end
 root=[];i=27
 while True:
  a,i=node(i)
  if a is None:break
  root.append(a)
 return Node('root',[],root)
def props(n):
 p=n.get('Properties70');return {x.p[0]:x.p[4:] for x in p.c if x.n=='P'} if p else {}
def clean(n):return n.split('\x00')[0].split(':')[-1]
def decode(b):
 r=parse(b);o=r.get('Objects');cn=r.get('Connections');assert o and cn
 models={n.p[0]:n for n in o.c if n.n=='Model'};curves={n.p[0]:n for n in o.c if n.n=='AnimationCurve'};cns={n.p[0]:n for n in o.c if n.n=='AnimationCurveNode'};parents={};targets={};axes={}
 for c in cn.c:
  if c.n!='C':continue
  typ,a,d,*p=c.p
  if typ=='OO' and a in models:parents[a]=d
  if typ=='OP' and a in cns and d in models:targets[a]=(d,p[0])
  if typ=='OP' and a in curves and d in cns:axes.setdefault(d,{})[p[0][-1]]=a
 tracks={};h=hashlib.sha256(); ranges=[]
 for k,(mid,kind) in targets.items():
  for axis,cid in axes.get(k,{}).items():
   c=curves[cid];t=c.get('KeyTime');v=c.get('KeyValueFloat');
   if not t or not v:continue
   t=t.p[0];v=v.p[0];assert len(t)==len(v)>0 and np.isfinite(v).all() and np.all(np.diff(t)>=0)
   tracks[(mid,kind,axis)]=(t,v);ranges.append((int(t[0]),int(t[-1])))
 assert tracks,'no keyframes'
 for (mid,kind,axis),(t,v) in sorted(tracks.items(),key=lambda it:(clean(models[it[0][0]].p[1]),it[0][1:])):
  h.update((clean(models[mid].p[1])+kind+axis).encode());h.update(t.tobytes());h.update(v.tobytes())
 return models,parents,tracks,ranges,h.hexdigest(),len(curves),len([n for n in o.c if n.n=='Geometry'])

def features(decoded):
 m,p,t,r,_,_,_=decoded; names={clean(n.p[1]):i for i,n in m.items()}; req=['Hips','Spine2','Head','LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand','LeftUpLeg','LeftLeg','LeftFoot','RightUpLeg','RightLeg','RightFoot']; assert all(x in names for x in req),'unsupported rig';
 start=min(a for a,b in r);end=max(b for a,b in r);dur=(end-start)/46186158000;assert 0<dur<120,'invalid duration';N=max(2,round(dur*30)+1);times=np.linspace(start,end,N);world={};wr={}
 def fk(i):
  if i in world:return
  ps=props(m[i]); vals={}
  for kind,default in [('Lcl Translation',[0,0,0]),('Lcl Rotation',[0,0,0])]:
   v=ps.get(kind,default);vals[kind]=np.column_stack([np.interp(times,*t[(i,kind,a)]) if (i,kind,a) in t else np.full(N,v[k]) for k,a in enumerate('XYZ')]);
  assert ps.get('RotationOrder',[0])[0]==0,'unsupported rotation order';pre=Rot.from_euler('xyz',ps.get('PreRotation',[0,0,0]),degrees=True);post=Rot.from_euler('xyz',ps.get('PostRotation',[0,0,0]),degrees=True);lr=pre*Rot.from_euler('xyz',vals['Lcl Rotation'],degrees=True)*post.inv(); par=p.get(i)
  if par in m:fk(par);world[i]=world[par]+wr[par].apply(vals['Lcl Translation']);wr[i]=wr[par]*lr
  else:world[i]=vals['Lcl Translation'];wr[i]=lr
 for n in req:fk(names[n])
 W=lambda n:world[names[n]];hips=W('Hips');side=W('RightUpLeg')-W('LeftUpLeg');side[:,1]=0;side/=np.maximum(1e-8,np.linalg.norm(side,axis=1)[:,None]);up=np.tile([0,1,0],(N,1));forward=np.cross(side,up);# target x is anatomical right, z forward; mixamo source faces +Z with anatomical left +X
 # cross(side,up) points backward in source if anatomical left +X: source forward is opposite, preserving anatomical labels without reflecting output motion across sides
 forward=-forward
 def loc(v):return np.column_stack([(v*side).sum(1),v[:,1],(v*forward).sum(1)])
 def unit(v):return v/np.maximum(1e-8,np.linalg.norm(v,axis=1)[:,None])
 arms=[];feet=[]; knees=[]
 for s in ['Left','Right']:
  arms.extend([loc(unit(W(s+'ForeArm')-W(s+'Arm'))),loc(unit(W(s+'Hand')-W(s+'ForeArm')))])
  feet.append(loc(W(s+'Foot')-W(s+'UpLeg'))*.01);knees.append(loc(unit(W(s+'Leg')-W(s+'UpLeg'))))
 torso=loc(unit(W('Spine2')-hips));data=np.column_stack([*arms,*feet,*knees,torso]);assert np.isfinite(data).all();return {'duration':round(dur,5),'frames':np.round(data,4).tolist(),'rootRiseCm':round(float(hips[-1,1]-hips[0,1]),2)}

def build():
 entries=[]
 for p in sorted(ROOT.glob('*.fbx')):entries.append((p.name,p.read_bytes()))
 with zipfile.ZipFile(ROOT/'Action Adventure Pack.zip') as z:
  for f in z.infolist():
   if f.filename.lower().endswith('.fbx'):entries.append(('Action Adventure Pack.zip/'+f.filename,z.read(f)))
 report=[]; library={}; seen={}; sha={};
 for name,b in entries:
  hh=hashlib.sha256(b).hexdigest();rec={'source':name,'bytes':len(b),'sha256':hh};report.append(rec)
  try:
   d=decode(b);m,p,t,r,k,c,g=d;rec.update(models=len(m),curves=c,geometry=g,keyframe_sha256=k)
   if g:rec['status']='mesh_excluded';continue
   clip=features(d);rec.update(duration=clip['duration'],rootRiseCm=clip['rootRiseCm']);
   if k in seen:rec.update(status='motion_duplicate',canonical=seen[k]);continue
   rec['status']='valid';seen[k]=name;library[name]=clip
  except Exception as e:rec.update(status='rejected',reason=f'{type(e).__name__}: {e}')
 (OUT/'asset_audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2));(OUT/'motion_library.json').write_text(json.dumps(library,separators=(',',':')))
 from collections import Counter
 print('REPORT',len(entries),Counter(x['status'] for x in report));print('valid',list(library));print('reject',[(x['source'],x['reason']) for x in report if x['status']=='rejected']);return library,report
if __name__=='__main__':build()
