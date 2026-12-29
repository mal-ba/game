import json, struct, numpy as np
def load(p):
    b=open(p,'rb').read(); jl=struct.unpack('<I',b[12:16])[0]; j=json.loads(b[20:20+jl]); bin0=20+jl+8
    def acc(i):
        a=j['accessors'][i]; bv=j['bufferViews'][a['bufferView']]; off=bin0+bv.get('byteOffset',0)+a.get('byteOffset',0)
        dt={5126:np.float32,5125:np.uint32}[a['componentType']]; n={'VEC3':3,'SCALAR':1}[a['type']]
        r=np.frombuffer(b,dt,a['count']*n,off).copy(); return r.reshape(-1,3) if n==3 else r
    pr=j['meshes'][0]['primitives'][0]; return acc(pr['attributes']['POSITION']), acc(pr['indices']).reshape(-1,3)
def save(p, P, I, C=None):
    pb=P.astype(np.float32).tobytes(); ib=I.astype(np.uint32).ravel().tobytes(); cb=C.astype(np.float32).tobytes() if C is not None else b''
    binb=pb+cb+ib; binb+=b'\0'*(-len(binb)%4)
    attrs={'POSITION':0}; bvs=[{'buffer':0,'byteOffset':0,'byteLength':len(pb),'target':34962}]
    accs=[{'bufferView':0,'componentType':5126,'count':len(P),'type':'VEC3','min':P.min(0).tolist(),'max':P.max(0).tolist()}]
    if C is not None:
        attrs['COLOR_0']=1; bvs.append({'buffer':0,'byteOffset':len(pb),'byteLength':len(cb),'target':34962}); accs.append({'bufferView':1,'componentType':5126,'count':len(P),'type':'VEC3'})
    bvs.append({'buffer':0,'byteOffset':len(pb)+len(cb),'byteLength':len(ib),'target':34963}); accs.append({'bufferView':len(bvs)-1,'componentType':5125,'count':I.size,'type':'SCALAR'})
    g={'asset':{'version':'2.0'},'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0}],'meshes':[{'primitives':[{'attributes':attrs,'indices':len(accs)-1}]}],
       'buffers':[{'byteLength':len(binb)}],'bufferViews':bvs,'accessors':accs}
    js=json.dumps(g).encode(); js+=b' '*(-len(js)%4)
    open(p,'wb').write(struct.pack('<III',0x46546C67,2,12+8+len(js)+8+len(binb))+struct.pack('<II',len(js),0x4E4F534A)+js+struct.pack('<II',len(binb),0x004E4942)+binb)
def samples(P,I,step):
    """삼각형 위 점 샘플 (크기에 맞춰 촘촘히) + 각 샘플의 삼각형 번호"""
    T=P[I]; e=np.maximum(np.linalg.norm(T[:,1]-T[:,0],axis=1),np.linalg.norm(T[:,2]-T[:,0],axis=1))
    n=np.clip(np.ceil(e/step),1,80).astype(int); out=[]; tid=[]  # 큰 삼각형(평평한 벽)도 촘촘히
    for k in np.unique(n):
        sel=np.nonzero(n==k)[0]; ts=T[sel]
        for a in range(k+1):
            for c in range(k+1-a):
                w0=a/k; w1=c/k; w2=1-w0-w1
                out.append(ts[:,0]*w0+ts[:,1]*w1+ts[:,2]*w2); tid.append(sel)
    return np.concatenate(out), np.concatenate(tid)
