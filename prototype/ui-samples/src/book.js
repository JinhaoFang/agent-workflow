/* 预约数据和填写检查，第二、三页共用。 */
const WD='日一二三四五六',days=[...Array(7)].map((_,i)=>{const d=new Date(2026,2,12+i),s=9.62+.83*i,e=13.74+.83*i;return{i,label:i?`周${WD[d.getDay()]}`:'今天',date:`${d.getMonth()+1} 月 ${d.getDate()} 日`,s,e,left:[0,3,0,6,8,10,0][i],late:e>18}});
const check=(a,b)=>{const er={};b=b.replace(/\s/g,'');if(!a.trim())er.a='写个称呼，集合时好叫你';if(!/^1\d{10}$/.test(b))er.b=b?'手机号是 11 位，再看一眼':'没有手机号，就收不到早上的短信';return er};
