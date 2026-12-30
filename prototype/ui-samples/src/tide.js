/* 潮位：几个高低潮之间用余弦连起来。level(t) 给水位（米），hm(t) 给钟点；t 是当天的小时数。三页共用。 */
const TIDE=[[5.43,4.6],[11.63,.4],[17.87,4.3],[24.1,.7]];
const level=t=>{for(let i=0;i<TIDE.length-1;i++){const[a,x]=TIDE[i],[b,y]=TIDE[i+1];if(t<=b||i===TIDE.length-2){const k=Math.max(0,Math.min(1,(t-a)/(b-a)));return(x+y)/2+(x-y)/2*Math.cos(Math.PI*k)}}};
const hm=t=>{t=((t%24)+24)%24;let h=Math.floor(t),m=Math.round((t-h)*60);if(m===60){h++;m=0}return h+':'+String(m).padStart(2,'0')};
