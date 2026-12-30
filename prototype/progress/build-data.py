"""原型用的示例数据：把 PathJX #406 的派发、验证、审查记录和工单切成几个真实时刻，配齐页面的各种状态。

输入是设计负责人整理的中间文件（/tmp/aw-v8/p2/pj.json、/tmp/aw-v8/p2/aw85.json、/tmp/aw-study/dep406.json），只在做原型时用一次；
产物是同目录的 snap.json，嵌进 index.html。五段路线的归类是手工写的。
“还没开始”把当时已做完的 3 张也算成没做；试跑停在哪、问题和选项、“数据不全”的时间是按当时的对话整理或设定的。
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
    out=dict(key=key,label=label,t=t,start=start,total=len(vis),done=len(done),med=med,run=[dict(n=d['n'],t=name[d['n']],a=d['a'],m=d['m'],s=d['s'],k=d['k']) for d in run],rev=len(rr),revs=min((r['s'] for r in rr),default=None),ver=[dict(s=v['s'],n=v['n']) for v in vr],ev=[dict(t=e[0],k=e[1],w=e[2],n=e[3],name=name.get(e[3],'')) for e in seen[:14]],next=nxt,lanes=lanes,reviews=rl,stages=stages,base=base,walk=None,silent={},ask=None,off=None)
    out.update(x); return out
ask=dict(q='要不要改写一条已经推送的提交说明？',why='它的类型写错了，合并前的检查一直拦着，现在一张都合不进去。',opts=[['改','代码一字不差，只影响工作分支，main 不动',True],['不改','所有合并继续停着',False]],since=at('12-26 04:50'),block=3)
rev=[['12-25','增加“结果核查”','训练好的模型错在哪，要让使用者自己看得出，不能只靠开发者发现'],['12-25','补画导入标注的三步','原来的原型没有画到，执行的人没法照着做'],['12-25','离开页面不丢没提交的修改','阅片医生走查时发现'],['12-25','两版不能比较时改用固定下限','第一次训练没有上一版可比']]
walk=lambda n,t,note='',on=False: dict(n=n,t=t,note=note,on=on)
W2=walk(2,at('12-27 13:05'),'几百张切片一起训练时，方案超过上限，批准不了')
S=[]
x=snap('new','还没开始',at('12-25 09:00'),rev_log=[])
for g in x['stages']+[dict(items=x['base'])]:
    for i in g['items']: i['s']='wait'
x.update(done=0,run=[],ev=[],lanes=[],ver=[],start=None,next=[dict(n=i['n'],t=i['t'],w='可以开工' if not dep.get(i['n']) else '等前面的工单') for g in [dict(items=x['base'])]+x['stages'] for i in g['items']]); S.append(x)
S.append(snap('normal','平常',at('12-26 22:10'),walk=walk(1,at('12-26 14:30'),'标注导入后数量对不上，冻结不了'),rev_log=rev))
S.append(snap('ask','等你决定',at('12-26 08:50'),ask=ask,rev_log=rev))
S.append(snap('stuck','有派发卡住',at('12-26 16:20'),silent={'455':at('12-26 14:16')},walk=walk(1,at('12-26 14:30'),'标注导入后数量对不上，冻结不了'),rev_log=rev))
S.append(snap('review','试跑和审查',at('12-28 04:23'),walk=walk(2,at('12-28 04:19'),'',True),rev_log=rev))
S.append(snap('done','全部做完',at('12-30 00:10'),ver=[],walk=walk(5,at('12-29 21:30')),rev_log=rev,end=dict(pr=501,since=at('12-29 23:58'),left=6)))
S.append(snap('off','会话断开',at('12-29 03:00'),off=at('12-28 23:40'),walk=walk(5,at('12-28 18:10')),rev_log=rev))
S.append(snap('miss','数据不全',at('12-26 22:10'),now=at('12-26 22:57'),miss=at('12-26 21:40'),walk=walk(1,at('12-26 14:30'),'标注导入后数量对不上，冻结不了'),rev_log=rev))
S.append(dict(key='empty',label='没有在做的',t=at('12-30 09:00'),past=[dict(t='PathJX 平台首版 P1A',x=at('12-30 00:40'),n=84,d=4.6),dict(t='agent-workflow v7',x=at('12-22 16:00'),n=21,d=1.2)]))
SEAT=[('主会话','Claude Code','claude-opus-5-6',''),('工程','agy','gemini-4-neon-xhigh',''),('审查','pi','gpt-6.2-sol','xhigh'),('审查（前端）','pi','glm-5.4','xhigh'),('试跑','Codex','gpt-6.3-astra','high'),('调研','Codex','gpt-6.3-astra','medium')]
for s in S:
    if s['key']=='empty': continue
    s['proj']=['PathJX','平台首版 P1A']
    n={'工程':s['run'] and f"在做 {len(s['run'])} 张",'审查':s['rev'] and f"在审 {s['rev']} 份",'试跑':s['walk'] and s['walk']['on'] and '在跑'}
    s['seats']=[[*x,'' if s['off'] else n.get(x[0]) or ''] for x in SEAT]
S.insert(-1,json.load(open('/tmp/aw-v8/p2/aw85.json')))
json.dump(S,open(__file__.rsplit('/',1)[0]+'/snap.json','w') if '/' in __file__ else open('snap.json','w'),ensure_ascii=False,separators=(',',':'))
for s in S: print(s['label'],s.get('total'),s.get('done'),len(s.get('run',[])),s.get('rev'),len(s.get('next',[])))
