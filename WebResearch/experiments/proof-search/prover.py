"""Untrusted prover prototype: case split, induction, left-to-right rewriting.
Every answer is a Bend def; Bend's checker decides. usage: prover.py payment_file.bend"""
import subprocess,re,sys,time,os
B=os.path.expanduser('~/.bend/bin/bend'); PAY=sys.argv[1]
CT={'T.PaymentEvent':[('T.Pay{+%s}',['Nat']),('T.Refund{}',[]),('T.Decline{}',[])],
 'T.PaymentState':[('T.Pending{}',[]),('T.Paid{+%s}',['Nat']),('T.Refunded{+%s}',['Nat']),('T.Failed{}',[])],
 'T.LineItem':[('T.LineItem{%s, +%s, +%s}',['String','Nat','Nat'])],
 'Nat':[('0n',[]),('1n+%s',['Nat'])],
 'I.Int':[('I.IntPos{%s}',['Nat']),('I.IntNeg{%s}',['Nat'])]}
def ctors(ty):
    m=re.fullmatch(r'List<&2, (.*)>',ty)
    if m: return [('Nil{}',[]),('%s <> %s',[m.group(1),ty])]
    return CT.get(ty)
# ---- terms: ('v',x) ('f',name,args) ('k',name,args) ('+',n,t) ('::',h,t) ('raw',s)
def parse(s):
    tok=re.findall(r'<>|[A-Za-z_][\w.]*|\d+n\+|\d+n|&\d|[^\s]',s); i=0
    def pk(): return tok[i] if i<len(tok) else ''
    def nx():
        nonlocal i; i+=1; return tok[i-1]
    def args(close):
        a=[]
        while pk()!=close:
            a.append(term())
            if pk()==',': nx()
        nx(); return a
    def atom():
        t=nx()
        if re.fullmatch(r'\d+n\+',t): return ('+',int(t[:-2]),term())
        if t=='[':
            a=args(']'); r=('k','Nil',[])
            for x in reversed(a): r=('::',x,r)
            return r
        if t=='(':
            r=term(); assert nx()==')'; return r
        if re.fullmatch(r'\d+n|&\d',t): return ('n',t)
        if pk()=='(': nx(); return ('f',t,args(')'))
        if pk()=='{': nx(); return ('k',t,args('}'))
        if re.fullmatch(r'[A-Za-z_][\w.]*',t): return ('v',t)
        raise ValueError(t)
    def term():
        a=atom()
        if pk()=='<>': nx(); return ('::',a,term())
        return a
    r=term()
    if i!=len(tok): raise ValueError(s)
    return r
def show(t):
    k=t[0]
    if k in 'vn': return t[1]
    if k=='f': return t[1]+'('+', '.join(map(show,t[2]))+')'
    if k=='k': return t[1]+'{'+', '.join(map(show,t[2]))+'}'
    if k=='+': return f'{t[1]}n+{show(t[2])}'
    if k=='::': return f'({show(t[1])} <> {show(t[2])})'
def kids(t): return t[2] if t[0] in 'fk' else ([t[2]] if t[0]=='+' else (list(t[1:]) if t[0]=='::' else []))
def rebuild(t,ks):
    if t[0] in 'fk': return (t[0],t[1],ks)
    if t[0]=='+': return ('+',t[1],ks[0])
    if t[0]=='::': return ('::',*ks)
    return t
def match(p,t,vs,s):
    if p[0]=='v' and p[1] in vs:
        if p[1] in s: return s[p[1]]==t
        s[p[1]]=t; return True
    if p[0]!=t[0] or (p[0] in 'vn' and p!=t) or (p[0] in 'fk+' and p[1]!=t[1]): return False
    a,b=kids(p),kids(t); return len(a)==len(b) and all(match(x,y,vs,s) for x,y in zip(a,b))
def sub(t,s): return s.get(t[1],t) if t[0]=='v' else rebuild(t,[sub(x,s) for x in kids(t)])
def spots(t):  # every (subterm, fn that replaces it)
    yield t,(lambda x:x)
    ks=kids(t)
    for i,k in enumerate(ks):
        for u,f in spots(k): yield u,(lambda x,f=f,i=i:rebuild(t,ks[:i]+[f(x)]+ks[i+1:]))
def eq(s):
    m=re.fullmatch(r'\{(.*) == (.*) : (.*?)\}',s); return parse(m[1]),parse(m[2]),m[3]
calls=0
class Law:
    def __init__(l,name,ps,l_,r_,ty): l.name,l.ps,l.l,l.r,l.ty=name,ps,l_,r_,ty
    def text(l): return f'law {l.name}:\n'+''.join(f'  for +{p}: {t}\n' for p,t in l.ps)+f'  {{{l.l} == {l.r} : {l.ty}}}\n\n'
HEAD=f'import Base\nimport ./types.bend as T\nimport ./int.bend as I\nimport ./{PAY} as P\n\n'+'def amount(s: T.PaymentState) -> Nat:\n  match s:\n    case T.Pending{}: 0n\n    case T.Paid{a}: a\n    case T.Refunded{a}: a\n    case T.Failed{}: 0n\n\n'
def run(law,done,body):
    global calls; calls+=1
    pre=HEAD+''.join(L.text()+p+'\n' for L,p in done)+law.text()
    fn=f'cand_{os.getpid()}.bend'
    open(fn,'w').write(pre+body); o=subprocess.run([B,fn,'--check-only'],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=60).stdout
    m=re.search(r'cand_\d+\.bend:(\d+):',o); ln=int(m[1])-pre.count('\n') if m else None
    e=re.search(r'^- expected : (.*)$',o,re.M); return o,ln,e and e[1]
def prove(law,done,limit=140):
    global calls; calls=0; t0=time.time(); ps=[p for p,_ in law.ps]
    head=f'def {law.name}({", ".join(ps)}):\n'
    rules=[(L.name,[p for p,_ in L.ps],parse(L.l),parse(L.r),L.ty,None) for L,_ in done]+[(nm,['x'],parse(l),parse(r),'I.Int',None) for nm,l,r in LIB]
    n=[0]
    def leaf(ctx,wrap,ihs,depth):
        def ok(lines):
            global DBG
            if calls>limit: raise TimeoutError
            txt=head+wrap(lines,'?TODO'); at=head.count('\n')+wrap(['@@'],'?TODO').split('@@')[0].count('\n')+len(lines)
            o,ln,e=run(law,done,txt)
            if os.environ.get('DBG'): print(txt,o)
            return ('ALL PROOFS' in o or (ln is None and re.search(r'TODOs? found',o)) or (ln is not None and ln>at)),e,o
        def rewrite(pre,d):
            good,_,_=ok(pre+['{==}'])
            if good: return pre+['{==}']
            if d==0: return None
            _,g,o=ok(pre+['?goal'])
            try: a,b,ty=eq(g)
            except Exception: return None
            for nm,vs,l,r,rty,fixed in ihs+rules:
                for side in (0,1):
                    for u,put in spots((a,b)[side]):
                        s=dict(fixed or {}); 
                        if l[0]=='v' or not match(sub(l,s),u,[v for v in vs if v not in s],s) : continue
                        if any(v not in s for v in vs): continue
                        A,Bb=(put(('v','_')),b) if side==0 else (a,put(('v','_')))
                        L,R=sub(l,s),sub(r,s)
                        if L==R: continue
                        step=f'%Equal.sym({rty}, {show(L)}, {show(R)}, {nm}({", ".join(show(s[v]) for v in vs)})) : {{{show(A)} == {show(Bb)} : {ty}}}'
                        if step in pre: continue
                        x=rewrite(pre+[step],d-1)
                        if x: return x
            return None
        r=rewrite([],3 if ihs or not ctx else 2)
        if r: return r
        if depth==0: return None
        for v,ty in ctx:
            cs=ctors(ty)
            if not cs or (v in ps and any(ps.index(q)>ps.index(v) and q not in dict(ctx) for q in ps)): continue
            out=[]; bad=False
            for i,(pat,fts) in enumerate(cs):
                names=[]
                for _ in fts: n[0]+=1; names.append(f'x{n[0]}')
                pt=(pat%tuple(names)) if names else pat
                pt=pt.replace('{x','{+x') if '<>' in pt else pt
                nctx=[(q,t) for q,t in ctx if q!=v]+list(zip(names,fts))
                nih=list(ihs)
                if v in ps and ps.index(v)==0:
                    for nm,ft in zip(names,fts):
                        if ft==ty: nih.append((law.name,ps,parse(law.l),parse(law.r),law.ty,{v:('v',nm)}))
                def w(lines,rest,i=i,pt=pt,out=tuple(out)):
                    L=[f'match {v}:']
                    for j,(p2,f2) in enumerate(cs):
                        if j<i: L+=[f'  case {out[j][0]}:']+['    '+x for x in out[j][1]]
                        elif j==i: L+=[f'  case {pt}:']+['    '+x for x in lines]
                        else:
                            L+=[f'  case {(p2%tuple("y"+str(k) for k in range(len(f2)))) if f2 else p2}:','    '+rest]
                    return wrap(L,rest)
                sb=leaf(nctx,w,nih,depth-1)
                if sb is None: bad=True; break
                out.append((pt,sb))
            if not bad: return [f'match {v}:']+[z for p,b in out for z in [f'  case {p}:']+['    '+y for y in b]]
        return None
    try: b=leaf(law.ps,lambda L,rest:''.join('  '+x+'\n' for x in L),[],2)
    except TimeoutError: b=None
    except subprocess.TimeoutExpired: b=None
    return (head+''.join('  '+x+'\n' for x in b) if b else None),calls,time.time()-t0
LIB=[('I.Int.add_zero','I.Int.add(x, I.IntPos{0n})','x'),('I.Int.sub_self','I.Int.add(x, I.Int.neg(x))','I.Int.zero()')]
ES,LS,S,N='List<&2, T.PaymentEvent>','List<&2, T.LineItem>','T.PaymentState','Nat'
LAWS=[Law('refunded_is_final',[('events',ES),('n',N)],'P.replay(events, T.Refunded{n})','T.Refunded{n}',S),
Law('failed_is_final',[('events',ES)],'P.replay(events, T.Failed{})','T.Failed{}',S),
Law('first_pay_wins',[('a',N),('b',N)],'P.step(P.step(T.Pending{}, T.Pay{a}), T.Pay{b})','T.Paid{a}',S),
Law('nothing_left_after_refund',[('events',ES),('n',N)],'P.refundable(P.replay(events, T.Refunded{n}))','0n',N),
Law('empty_cart_is_free',[],'P.subtotal([])','0n',N),
Law('line_adds_price_times_qty',[("rest",LS),("sku","String"),("p",N),("q",N)],'P.subtotal(T.LineItem{sku, p, q} <> rest)','Nat.add(Nat.mul(p, q), P.subtotal(rest))',N),
Law('net_of_nothing_is_zero',[],'P.net([])','I.Int.zero()','I.Int'),
Law('int_add_zero',[('x','I.Int')],'I.Int.add(x, I.Int.zero())','x','I.Int'),
Law('int_sub_self',[('x','I.Int')],'I.Int.add(x, I.Int.neg(x))','I.Int.zero()','I.Int'),
Law('charge_and_reversal_cancel',[('c','I.Int')],'P.net([c, I.Int.neg(c)])','I.Int.zero()','I.Int'),
Law('add_zero',[('a',N)],'Nat.add(a, 0n)','a',N),
Law('add_assoc',[('a',N),('b',N),('c',N)],'Nat.add(Nat.add(a, b), c)','Nat.add(a, Nat.add(b, c))',N),
Law('amount_kept',[('events',ES),('a',N)],'amount(P.replay(events, T.Paid{a}))','a',N),
Law('subtotal_append',[('xs',LS),('ys',LS)],'P.subtotal(List.append(&2, T.LineItem, xs, ys))','Nat.add(P.subtotal(xs), P.subtotal(ys))',N),
Law('net_append',[('xs','List<&2, I.Int>'),('ys','List<&2, I.Int>')],'P.net(List.append(&2, I.Int, xs, ys))','I.Int.add(P.net(xs), P.net(ys))','I.Int'),
Law('false_last_pay_wins',[('a',N),('b',N)],'P.step(P.step(T.Pending{}, T.Pay{a}), T.Pay{b})','T.Paid{b}',S)]
if 'acc' in PAY:
    0
    LAWS.insert(-1,Law('loop0_acc',[('items',LS),('a',N),('b',N)],'P.subtotal.loop0(items, Nat.add(a, b))','Nat.add(a, P.subtotal.loop0(items, b))',N))
    LAWS.insert(-1,Law('line_again',[("rest",LS),("sku","String"),("p",N),("q",N)],'P.subtotal(T.LineItem{sku, p, q} <> rest)','Nat.add(Nat.mul(p, q), P.subtotal(rest))',N))
if __name__=='__main__':
    done=[]; only=sys.argv[2:] 
    for L in LAWS:
        if only and L.name not in only: continue
        p,c,t=prove(L,done); print(f'{"PROVED" if p else "open  "} {L.name:28s} {c:3d} checks {t:5.1f}s',flush=True)
        if p: done.append((L,p))
    f='proved_'+PAY; open(f,'w').write(HEAD+''.join(L.text()+p+'\n' for L,p in done))
    print(subprocess.run([B,f,'--verdict'],capture_output=True,text=True).stdout.strip())
