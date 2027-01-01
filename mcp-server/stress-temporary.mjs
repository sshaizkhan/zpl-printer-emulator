import {spawn} from 'node:child_process';
const S=process.argv[2];const N=+process.argv[3];let bad=0,n=0;const lat=[];
const one=()=>new Promise(r=>{const t=Date.now();const c=spawn(process.execPath,[S]);let out='',err='';let closed=false;
c.stdout.on('data',d=>{out+=d;if(out.includes('"id":2')&&!closed){closed=true;lat.push(Date.now()-t);c.stdin.end()}});c.stderr.on('data',d=>err+=d);
c.on('close',(code,sig)=>{if(!closed||code||sig){bad++;console.log({code,sig,closed,err:err.slice(0,800),out:out.slice(0,200)})}r()});
const w=o=>c.stdin.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n');
w({id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'t',version:'1'}}});w({method:'notifications/initialized'});
w({id:2,method:'tools/call',params:{name:'inspect_label',arguments:{zpl:'^XA^LH10,20^FWR,1^POI^XZ^XA^LS5^LT7^PMY^FO1,2^FDx^FS^MUM^FO2,3,0^GB9,9^FS^XZ'}}})});
await Promise.all(Array.from({length:8},async()=>{while(n++<N)await one()}));lat.sort((a,b)=>a-b);console.log({N,bad,median:lat[lat.length>>1]});
