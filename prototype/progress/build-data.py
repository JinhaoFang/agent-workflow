"""原型用的示例数据：把 PathJX #406 的派发、验证、审查记录和工单切成四个真实时刻。

输入是设计负责人整理的中间文件（/tmp/aw-v8/p2/pj.json、/tmp/aw-study/dep406.json），只在做原型时用一次；
产物是同目录的 snap.json，嵌进 index.html。五段路线的归类是手工写的。
"""
import json,datetime as D
O=json.load(open('/tmp/aw-v8/p2/pj.json'))
sub={x['number'] for x in json.load(open('/tmp/aw-study/dep406.json'))['data']['repository']['issue']['subIssues']['nodes']}
dep={x['number']:[b['number'] for b in x['blockedBy']['nodes']] for x in json.load(open('/tmp/aw-study/dep406.json'))['data']['repository']['issue']['subIssues']['nodes']}
TZ=8*3600
def at(s): return int(D.datetime.strptime('2026-'+s,'%Y-%m-%d %H:%M').replace(tzinfo=D.timezone.utc).timestamp())-TZ
ST={'类别定义':[407,408,422,434,442,429],'标注数据':[413,414,415,416,420,459,465,470,483,484,478],'模型训练':[425,435,436,437,440,444,445,447,455,458,461,466,471,479,490],'测试评估':[446,453,457,462,464,474,475,481,482,487],'启用与阅片':[443,448,449,463,467,469,472,473,476,477,480,485,488,489,491,492]}
stage={n:s for s,v in ST.items() for n in v}
T=[t for t in O['tickets'] if t['n'] in sub]
start=min(x['s'] for x in O['disp'] if x['n'] in sub and x['s']>at('12-25 03:00'))
def short(s):
    for p in('平台：','网页：','算法：','平台与网页：','P1A 收尾：','P1A：'): s=s.replace(p,'')
    return s
def snap(key,label,t,**x):
    vis=[k for k in T if k['c']<=t]; done=[k for k in vis if k['x'] and k['x']<=t]
    run=[d for d in O['disp'] if d['s']<=t<d['e'] and d['n'] in sub]; ids={d['n'] for d in run}
    vr=[v for v in O['ver'] if v['s']<=t<v['e']]; rr=[r for r in O['review'] if r['s']<=t<r['e'] and '406' in r['name']]
    hist=sorted(d['e']-d['s'] for d in O['disp'] if d['e']<=t and d['ok']); med=hist[len(hist)//2]//60
    name={k['n']:short(k['t']) for k in T}; ev=[]
    for d in O['disp']:
        if d['n'] in name and d['e']<=t: ev.append((d['e'],'done' if d['ok'] else 'fail',('做完了，等验收' if d['ok'] else '中断，要接着做'),d['n']))
    for v in O['ver']:
        if v['e']<=t and v['c']=='land' and v['x'] not in(0,None): ev.append((v['e'],'fail','合并前的检查没通过',(v['n'] or [0])[0]))
    for k in done: ev.append((k['x'],'merge','已合并',k['n']))
    for r in O['review']:
        if r['e']<=t and '406' in r['name']: ev.append((r['e'],'review','审查完成',0))
    ev=[e for e in sorted(ev,reverse=True) if e[3] in name or e[1]=='review']
    seen=[];last=None
    for e in ev:
        if e[1]=='review' and last and last[1]=='review' and last[0]-e[0]<900: last=e; continue
        seen.append(e); last=e
    waiting=[k for k in vis if k not in done and k['n'] not in ids]
    touched={d['n'] for d in O['disp'] if d['e']<=t}; dn={k['n'] for k in done}
    nxt=[dict(n=k['n'],t=name[k['n']],w='等验收和合并' if k['n'] in touched else '可以开工' if all(b in dn or b not in name for b in dep.get(k['n'],[])) else '等前面的工单') for k in waiting]
    nxt.sort(key=lambda k:('等验收和合并','可以开工','等前面的工单').index(k['w']))
    lanes=[]
    for k in vis:
        seg=[dict(k='d',s=d['s'],e=min(d['e'],t),ok=d['ok'] or d['e']>t,r=d['e']>t,a=d['a']) for d in O['disp'] if d['n']==k['n'] and d['s']<=t]
        seg+=[dict(k='v',s=v['s'],e=min(v['e'],t),ok=v['x']==0 or v['e']>t,r=v['e']>t) for v in O['ver'] if k['n'] in v['n'] and v['s']<=t]
        if seg: lanes.append(dict(n=k['n'],t=name[k['n']],g=sorted(seg,key=lambda x:x['s']),x=k['x'] if k['x'] and k['x']<=t else None))
    rl=[dict(k='r',s=r['s'],e=min(r['e'],t),ok=True,r=r['e']>t) for r in O['review'] if r['s']<=t and '406' in r['name']]
    stages=[dict(name=s,items=[dict(n=k['n'],t=name[k['n']],s='done' if k in done else 'run' if k['n'] in ids else 'wait') for k in vis if stage.get(k['n'])==s]) for s in ST]
    base=[dict(n=k['n'],t=name[k['n']],s='done' if k in done else 'run' if k['n'] in ids else 'wait') for k in vis if k['n'] not in stage]
    out=dict(key=key,label=label,t=t,start=start,total=len(vis),done=len(done),med=med,run=[dict(n=d['n'],t=name[d['n']],a=d['a'],m=d['m'],s=d['s'],k=d['k']) for d in run],rev=len(rr),revs=min((r['s'] for r in rr),default=None),ver=[dict(s=v['s'],n=v['n']) for v in vr],ev=[dict(t=e[0],k=e[1],w=e[2],n=e[3],name=name.get(e[3],'')) for e in seen[:14]],next=nxt,lanes=lanes,reviews=rl,stages=stages,base=base,walk=0,silent={},ask=None,off=None)
    out.update(x); return out
ask=dict(q='要不要改写一条已经推送的提交说明？',why='它的类型写错了，合并前的检查一直拦着，现在一张都合不进去。',opts=[['改','代码一字不差，只影响工作分支，main 不动',True],['不改','所有合并继续停着',False]],since=at('12-26 04:50'),block=3)
rev=[['12-25','增加“结果核查”','训练好的模型错在哪，要让使用者自己看得出，不能只靠开发者发现'],['12-25','补画导入标注的三步','原来的原型没有画到，执行的人没法照着做'],['12-25','离开页面不丢没提交的修改','阅片医生走查时发现'],['12-25','两版不能比较时改用固定下限','第一次训练没有上一版可比']]
S=[snap('normal','平常',at('12-26 22:10'),rev_log=rev),snap('ask','等你决定',at('12-26 08:50'),ask=ask,rev_log=rev),snap('stuck','有派发卡住',at('12-26 16:20'),silent={'455':at('12-26 14:16')},rev_log=rev),snap('off','会话断开',at('12-29 03:00'),off=at('12-28 23:40'),walk=5,rev_log=rev)]
json.dump(S,open('/tmp/aw-v8/p2/snap.json','w'),ensure_ascii=False,separators=(',',':'))
for s in S: print(s['label'],s['total'],s['done'],[ (r['n'],r['a'],(s['t']-r['s'])//60) for r in s['run']],s['rev'],s['ver'],s['med'],len(s['lanes']),[ (x['name'],len(x['items'])) for x in s['stages']],len(s['base'])); print('  ',[(e['w'],e['n']) for e in s['ev'][:5]],[(n['n'],n['w']) for n in s['next'][:5]])
