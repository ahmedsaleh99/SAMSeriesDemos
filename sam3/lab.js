'use strict';
const $=id=>document.getElementById(id);
const keys=['A','B','C','X'], colors={A:'#25a974',B:'#9570dd',C:'#de9a22',X:'#df5264'};
const defaults={detMin:.55,presMin:.45,trackMin:.55,iouMin:.35,capacity:3,retire:3,confirm:2,identity:true,promote:true,create:true,empty:false};
let policy={...defaults}, selected='A',step=0,timer=null,activePreset='All cases walkthrough';
let phases=[];
function rebuildPhases(length){phases=[{f:0,p:'prompt'},{f:0,p:'preflight'}];for(let f=1;f<length;f++)for(const p of ['observe','associate','commit'])phases.push({f,p});}
const allCases=[
['First-frame prompts','Initialize two independent tracks A and B.','A'],
['Both succeed','Tracker and detector agree for both objects; commit history.','A'],
['Tracker miss','A’s tracker misses but its detector finds a valid mask. Recover A.','A'],
['Detector miss','B’s detector misses while its tracker succeeds. Keep B’s track.','B'],
['Both miss + false positive','A is visible but both observations miss. A spurious X detection starts a tentative track.','A'],
['Recovery + tentative miss','A returns to valid tracking; X receives no confirming detection.','X'],
['Mask drift + false-track retirement','A drifts away from its detector mask; recover using the last box. X is discarded.','A'],
['Incorrect identity','A tracks B instead of itself while A’s detector misses. Observe possible identity contamination.','A'],
['Low-confidence rejection','A’s detector and tracker produce masks but both fail confidence/presence gates.','A'],
['Corrective prompt','A receives a manual correction, staged then committed as an anchor.','A'],
['New object appears','Object C enters the scene. A detector candidate initializes a tentative track.','C'],
['Confirm new object','A second consistent detection confirms C and creates an anchor.','C'],
['Occlusion begins','B disappears; both tracker and detector miss.','B'],
['Occlusion continues','B remains absent; existing conditioning memory is retained.','B'],
['Reappearance / reacquire','B returns before retirement; the detector recovers its existing generation.','B'],
['Prolonged disappearance','B vanishes again, starting a new miss streak.','B'],
['Still absent','B remains absent and its miss streak increases.','B'],
['Track retirement','The miss count reaches the configured limit. B’s active bank is cleared.','B'],
['Rediscovery','B reappears after retirement and starts a new tentative generation.','B'],
['Reconfirm identity','A second observation confirms B’s new generation.','B'],
['Duplicate detection + overflow','Two detector candidates refer to A; only one can match. Inspect A’s rolling history evictions.','A']
];
let fullSequence=true;
const presetNames=['All cases walkthrough','Mixed sequence','Both succeed','Tracker miss','Detector miss','Both miss','Drift / low IoU','ID switch','New object','False positive','Occlusion & return','Low confidence','Memory overflow'];
function baseInput(length=10){return Array.from({length},(_,f)=>Object.fromEntries(keys.map(k=>[k,{visible:k==='A'||k==='B',tracker:k==='A'||k==='B'?'correct':'miss',detector:k==='A'||k==='B'?'correct':'miss',detConf:.9,trackConf:.88,presence:.92,prompt:false}])))}
function makePreset(name){
 const a=baseInput(name==='All cases walkthrough'?allCases.length:10),set=(f,k,v)=>Object.assign(a[f][k],v);
 const hidden=(f,k)=>set(f,k,{visible:false,tracker:'miss',detector:'miss',presence:.08});
 const addC=f=>set(f,'C',{visible:true,tracker:'correct',detector:'correct'});
 if(name==='All cases walkthrough'){
 set(2,'A',{tracker:'miss',presence:.14});
 set(3,'B',{detector:'miss'});
 set(4,'A',{tracker:'miss',detector:'miss',presence:.1});
 set(4,'X',{detector:'false'});
 set(6,'A',{tracker:'drift'});
 set(7,'A',{tracker:'wrong',detector:'miss'});
 set(8,'A',{trackConf:.2,detConf:.25,presence:.2});
 set(9,'A',{tracker:'miss',detector:'miss',presence:.1,prompt:true});
 for(let f=10;f<a.length;f++)addC(f);
 [12,13,15,16,17].forEach(f=>hidden(f,'B'));
 set(14,'B',{tracker:'miss',presence:.15});
 set(18,'B',{tracker:'miss',presence:.15});
 set(20,'X',{detector:'wrong'});
 }else if(name==='Mixed sequence'){
 set(2,'A',{tracker:'miss',presence:.16});set(3,'B',{detector:'miss'});set(3,'X',{detector:'false'});hidden(4,'B');hidden(5,'B');set(6,'B',{tracker:'miss',presence:.2});[7,8,9].forEach(addC);set(8,'A',{tracker:'drift'});set(9,'A',{tracker:'wrong'});
 }else if(name==='Tracker miss')set(2,'A',{tracker:'miss',presence:.14});
 else if(name==='Detector miss')set(2,'A',{detector:'miss'});
 else if(name==='Both miss')set(2,'A',{tracker:'miss',detector:'miss',presence:.1});
 else if(name==='Drift / low IoU')set(2,'A',{tracker:'drift'});
 else if(name==='ID switch'){set(2,'A',{tracker:'wrong'});set(2,'B',{tracker:'wrong'});}
 else if(name==='New object')[3,4,5,6,7,8,9].forEach(addC);
 else if(name==='False positive')set(2,'X',{detector:'false'});
 else if(name==='Occlusion & return'){[2,3,4,5].forEach(f=>hidden(f,'B'));set(6,'B',{tracker:'miss',presence:.15});}
 else if(name==='Low confidence')set(2,'A',{trackConf:.2,detConf:.25,presence:.2});
 return a;
}
let inputs=makePreset(activePreset);rebuildPhases(inputs.length);
function box(k,f){const x=f<=9?f:9+2*Math.sin((f-9)/3);const m={A:[14+x*2,25,15,36],B:[78-x*2,28,15,36],C:[100-x,25,14,35],X:[48,8,13,23]};return m[k]}
function shift(b,dx,dy=0){return [b[0]+dx,b[1]+dy,b[2],b[3]]}
function iou(a,b){if(!a||!b)return 0;const x=Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0])),y=Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]));const v=x*y;return v/(a[2]*a[3]+b[2]*b[3]-v)}
const other=k=>k==='A'?'B':'A';
function trackState(k){return {k,status:'uninitialized',generation:0,cond:[],hist:[],temp:[],retr:[],ptr:[],evicted:[],misses:0,hits:0,lastBox:null,outputs:{}}}
function entry(t,f,kind,source,b){return {f,id:t.k+(t.generation>1?'.'+t.generation:'')+'_'+f,kind,source,b,valid:!!b}}
function retrieve(t,f){t.retr=[...t.cond.filter(e=>e.f<f).sort((a,b)=>b.f-a.f).slice(0,2),...t.hist.filter(e=>e.f<f).sort((a,b)=>b.f-a.f).slice(0,3)];t.ptr=t.retr.filter(e=>e.valid).slice(0,4)}
function queue(t,e,bank){t.temp=[{...e,bank}];t.outputs[e.f]={kind:'temporary',source:e.source,b:e.b};}
function clearBank(t){t.cond=[];t.hist=[];t.temp=[];t.retr=[];t.ptr=[];t.lastBox=null;t.misses=0;t.hits=0;}
function commit(t){for(const e of t.temp){t.cond=t.cond.filter(x=>x.f!==e.f);t.hist=t.hist.filter(x=>x.f!==e.f);t[e.bank].push(e);t.outputs[e.f]={kind:e.bank,source:e.source,b:e.b};while(t.hist.length>policy.capacity)t.evicted.push(t.hist.shift());if(e.b)t.lastBox=e.b;}t.temp=[]}
function observations(f,tracks){
 const preds={},dets=[];
 for(const k of keys){const v=inputs[f][k],t=tracks[k];
  if(!['uninitialized','retired'].includes(t.status)&&v.tracker!=='miss'){
   const source=v.tracker==='wrong'?other(k):k;
   const b=v.tracker==='drift'?shift(box(k,f),23,4):box(source,f);
   preds[k]={k,source,b,confidence:v.trackConf,presence:v.presence,ok:v.trackConf>=policy.trackMin&&v.presence>=policy.presMin};
  }
  if(v.detector!=='miss'){
   const source=v.detector==='false'?'X':v.detector==='wrong'?other(k):k;
   dets.push({id:'D'+dets.length,k,source,b:v.detector==='false'&&k!=='X'?shift(box(k,f),30,-15):box(source,f),confidence:v.detConf,ok:v.detConf>=policy.detMin});
  }
 }
 return {preds,dets}
}
function compute(f,tracks,obs){
 const pairs=[],matches={},used=new Set(),decisions=[];
 for(const k of keys){const t=tracks[k];if(['uninitialized','retired'].includes(t.status))continue;
  const p=obs.preds[k];
  for(const d of obs.dets){
   const primary=iou(p?.ok?p.b:t.lastBox,d.b),fallback=iou(t.lastBox,d.b),identity=!policy.identity||k===d.source;
   const useFallback=policy.identity&&identity&&fallback>primary;
   const score=useFallback?fallback:primary,eligible=d.ok&&identity&&score>=policy.iouMin;
   pairs.push({k,d:d.id,primary,fallback,score,identity,eligible,matched:false,useFallback});
  }
 }
 for(const pair of [...pairs].filter(p=>p.eligible).sort((a,b)=>b.score-a.score)){
  if(matches[pair.k]||used.has(pair.d))continue;matches[pair.k]=obs.dets.find(d=>d.id===pair.d);used.add(pair.d);pair.matched=true;
 }
 function decision(k,action,detail,status,bank=null,b=null,source=null){decisions.push({k,action,detail,status,bank,b,source})}
 for(const k of keys){
  const t=tracks[k],p=obs.preds[k],d=matches[k],input=inputs[f][k];
  if(input.prompt&&input.visible){
   if(t.status==='uninitialized'||t.status==='retired'){clearBank(t);t.generation++}
   t.status='active';t.hits=policy.confirm;t.misses=0;decision(k,'Prompt correction','User-provided synthetic ground-truth mask overrides observations.','ok',policy.promote?'cond':'hist',box(k,f),k);continue;
  }
  if(['uninitialized','retired'].includes(t.status))continue;
  if(t.status==='tentative'&&!d){t.misses++;t.hits=0;if(t.misses>=policy.confirm){t.status='retired';const previous={retr:t.retr,ptr:t.ptr,misses:t.misses};clearBank(t);Object.assign(t,previous);decision(k,'Discard tentative','No repeated matched detection. Tentative track retired.','bad');}else decision(k,'Tentative miss','Waiting for another detection; no memory written.','warn');continue}
  if(d){
   t.misses=0;t.hits++;const wasTentative=t.status==='tentative';const reacquire=!p?.ok||iou(p.b,d.b)<policy.iouMin||(policy.identity&&p.source!==d.source);
   if(wasTentative&&t.hits<policy.confirm){decision(k,'Tentative detection','Matched detection '+d.id+'; '+t.hits+'/'+policy.confirm+' confirmations.','warn','hist',d.b,d.source);}
   else if(wasTentative){t.status='active';decision(k,'Confirm new track','Repeated detection confirms this track. Promote its mask to an anchor.','ok','cond',d.b,d.source);}
   else if(reacquire){t.status='active';decision(k,'Recondition / recover','Detector '+d.id+' replaces missed or disagreeing tracker mask.','ok',policy.promote?'cond':'hist',d.b,d.source);}
   else{t.status='active';decision(k,'Validated track','Tracker and detector agree (IoU '+iou(p.b,d.b).toFixed(2)+').','ok','hist',p.b,p.source);}
  }else if(p?.ok){
   t.hits++;t.misses=0;t.status='active';const bad=p.source!==k||inputs[f][k].tracker==='drift'||!inputs[f][k].visible;decision(k,bad?'Unverified / risky track':'Tracker only',bad?'No matching detection; a high-confidence tracker output can contaminate memory.':'No accepted detection; tracker passes confidence and presence gates.',bad?'warn':'ok','hist',p.b,p.source);
  }else{
   t.misses++;t.hits=0;if(t.misses>=policy.retire){t.status='retired';const previous={retr:t.retr,ptr:t.ptr,misses:t.misses};clearBank(t);Object.assign(t,previous);decision(k,'Retire track','Consecutive misses reached retirement limit; active memories cleared.','bad');}
   else{t.status='lost';decision(k,'Temporarily lost','Neither accepted detector match nor confident tracker. '+t.misses+'/'+policy.retire+' misses.','warn',policy.empty?'hist':null,null,null);}
  }
 }
 for(const d of obs.dets){
  if(used.has(d.id))continue;
  const k=d.source,t=tracks[k];
  if(!d.ok){decision(k,'Reject detection',d.id+' confidence below threshold.','bad');continue}
  if(!policy.create){decision(k,'Ignore unmatched detection',d.id+' is unmatched; new-track creation disabled.','neutral');continue}
  if(['uninitialized','retired'].includes(t.status)&&!decisions.some(x=>x.k===k&&x.bank)){
   clearBank(t);t.generation++;t.status=policy.confirm===1?'active':'tentative';t.hits=1;
   decision(k,t.status==='active'?'Create track':'Create tentative track',d.id+' starts generation '+t.generation+'. '+(t.status==='active'?'Confirmed immediately.':'Needs '+policy.confirm+' consecutive detections.'),t.status==='active'?'ok':'warn',t.status==='active'?'cond':'hist',d.b,d.source);
  }else decision(k,'Unmatched / duplicate detection',d.id+' was not assigned; existing slot retained (no duplicate track).','warn');
 }
 for(const d of decisions)if(d.bank)queue(tracks[d.k],entry(tracks[d.k],f,d.action,d.source,d.b),d.bank);
 return {pairs,decisions};
}
function replay(n){
 const tracks=Object.fromEntries(keys.map(k=>[k,trackState(k)]));const log=[];let obs={preds:{},dets:[]},pairs=[],decisions=[];
 for(let i=0;i<=n;i++){
  const {f,p}=phases[i];
  if(p==='prompt'){for(const k of ['A','B']){let t=tracks[k];t.generation=1;t.status='active';t.hits=policy.confirm;queue(t,entry(t,0,'Prompt',k,box(k,0)),'cond');}decisions=['A','B'].map(k=>({k,action:'First-frame prompt',detail:'Initial mask staged; no encoded memory yet.',status:'ok'}));}
  if(p==='preflight'){for(const k of keys)commit(tracks[k]);}
  if(p==='observe'){for(const k of keys){const t=tracks[k];t.temp=[];retrieve(t,f);}obs=observations(f,tracks);pairs=[];decisions=[]}
  if(p==='associate'){({pairs,decisions}=compute(f,tracks,obs));}
  if(p==='commit'){for(const k of keys){const t=tracks[k];commit(t);if(!t.outputs[f]&&t.status!=='uninitialized')t.outputs[f]={kind:t.status,b:null,source:null}}}
  if(p==='associate'||p==='prompt')for(const d of decisions)log.push({f,...d});
 }
 return {tracks,obs,pairs,decisions,log};
}
function rect(b,c,dash=false,label=''){return !b?'':'<g><rect x="'+b[0]+'" y="'+b[1]+'" width="'+b[2]+'" height="'+b[3]+'" rx="3" fill="'+c+'" fill-opacity="'+(dash?.14:.48)+'" stroke="'+c+'" stroke-width="1.1" '+(dash?'stroke-dasharray="3 2"':'')+'/>'+ (label?'<text x="'+b[0]+'" y="'+Math.max(8,b[1]-3)+'" font-size="7" fill="#2a374a" font-weight="700">'+label+'</text>':'')+'</g>'}
function svg(content){return '<svg class="scene" viewBox="0 0 125 78" role="img" aria-label="Synthetic mask rectangles"><rect width="125" height="78" fill="#eaf0f5"/><path d="M0 66H125M0 49H125M15 66L33 78M52 66L56 78M89 66L80 78" stroke="#dbe4ed" stroke-width=".8"/>'+content+'</svg>'}
function scene(f,t){let s='';for(const k of keys){if(inputs[f][k].visible)s+=rect(box(k,f),'#a9b7c7',true);const o=t[k].outputs[f];if(o?.b)s+=rect(o.b,colors[k],o.kind==='temporary',k);}return svg(s)}
function frameButton(f,t){const curr=phases[step].f===f,anchor=t[selected].cond.some(e=>e.f===f),retr=t[selected].retr.some(e=>e.f===f);let summary=keys.map(k=>{const o=t[k].outputs[f];return o?'<span style="color:'+colors[k]+'">'+k+' '+(o.b?(o.kind==='cond'?'anchor':o.kind==='temporary'?'staged':'mask'):'∅')+'</span>':''}).join(' ');return '<button data-frame="'+f+'" class="frame '+(curr?'current ':'')+(anchor?'anchor ':'')+(retr?'retrieved':'')+'"><div class="fheader"><strong>F'+f+'</strong><span>'+(curr?'CURRENT':retr?'READ':'')+'</span></div>'+scene(f,t)+(fullSequence?'<div class="casecaption">'+allCases[f][0]+'</div>':'')+'<div class="fstatus">'+(summary||'<span>Unprocessed</span>')+'</div></button>'}
const opts=(items,v)=>items.map(([value,label])=>'<option value="'+value+'" '+(v===value?'selected':'')+'>'+label+'</option>').join('');
function obsCard(k,f){const v=inputs[f][k],disabled=f===0?'disabled':'',name=k==='X'?'Spurious region X':'Object '+k;
 return '<div class="obscard"><div class="obstitle"><strong style="color:'+colors[k]+'">'+name+'</strong><label><input data-input="visible" data-k="'+k+'" type="checkbox" '+(v.visible?'checked':'')+' '+(k==='X'?'disabled':disabled)+'> Present</label></div><div class="obsrow"><label>Tracker</label><select data-input="tracker" data-k="'+k+'" '+disabled+'>'+opts([['correct','Expected-location mask'],['miss','Miss'],['drift','Drift'],['wrong','Wrong identity']],v.tracker)+'</select></div><div class="obsrow"><label>Detector</label><select data-input="detector" data-k="'+k+'" '+disabled+'>'+opts([['correct','Expected-location mask'],['miss','Miss'],['false','False positive'],['wrong','Wrong identity']],v.detector)+'</select></div>'+[['trackConf','Tracker conf.'],['presence','Presence'],['detConf','Detector conf.']].map(([key,label])=>'<div class="obsrow"><label>'+label+'</label><div class="sliderrow"><input type="range" min="0" max="1" step=".05" data-input="'+key+'" data-k="'+k+'" value="'+v[key]+'" '+disabled+'><span>'+v[key].toFixed(2)+'</span></div></div>').join('')+'<label class="promptbox"><input data-input="prompt" data-k="'+k+'" type="checkbox" '+(v.prompt?'checked':'')+' '+(k==='X'?'disabled':disabled)+'> Add corrective prompt</label></div>';
}
function tables(title,entries,type,subtitle=''){
 const f=phases[step].f,temp=type==='temp',ptr=type==='ptr',ret=type==='retr'; const cols=temp?['Frame','Mask','Commit to']:ptr?['Frame','Pointer','Δt']:['Frame','Mem','OPtr','Mask','SPE','TPE'];
 return '<div class="bank"><h3 class="banktitle">'+title+' <span>'+entries.length+'</span><small>'+subtitle+'</small></h3><div class="tablewrap">'+(entries.length?'<table><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+entries.map(e=>'<tr>'+(temp?['F'+e.f,e.valid?'S'+e.id:'∅',e.bank]:ptr?['F'+e.f,'O'+e.id,f-e.f]:['F'+e.f,'M'+e.id,e.valid?'O'+e.id:'—',e.valid?'S'+e.id:'∅','P',ret?f-e.f:'—']).map(d=>'<td>'+d+'</td>').join('')+'</tr>').join('')+'</tbody></table>':'<div class="empty">No entries</div>')+'</div></div>';
}
function renderRules(){
 const fields=[['detMin','Detector confidence',0,1,.05],['trackMin','Tracker confidence',0,1,.05],['presMin','Object presence',0,1,.05],['iouMin','Association IoU',0,1,.05],['capacity','History capacity',1,7,1],['retire','Retire after misses',1,6,1],['confirm','Confirm after detections',1,4,1],['identity','Identity gate'],['promote','Promote reconditioning'],['create','Allow new tracks'],['empty','Store empty-mask history']];
 $('rules').innerHTML=fields.map(([k,label,min,max,inc])=>typeof policy[k]==='boolean'?'<label class="switchrow"><span><strong>'+label+'</strong></span><input type="checkbox" data-rule="'+k+'" '+(policy[k]?'checked':'')+'></label>':'<label class="capacity"><span>'+label+' <strong class="ruleval">'+policy[k]+'</strong></span><input type="range" data-rule="'+k+'" min="'+min+'" max="'+max+'" step="'+inc+'" value="'+policy[k]+'"></label>').join('');
}
function render(){
 const {f,p}=phases[step],{tracks,obs,pairs,decisions,log}=replay(step),t=tracks[selected];
 const labels={prompt:['First-frame prompting','Stage user masks for object A and B.'],preflight:['Initial preflight','Encode prompted masks and commit conditioning anchors.'],observe:['Frame '+f+' · observations','Read previous memories; independent tracker and detector outputs are evaluated.'],associate:['Frame '+f+' · association','Apply confidence, presence, IoU and identity gates; stage selected outputs.'],commit:['Frame '+f+' · memory update','Commit staged masks, update memory and enforce the history limit.']};
 $('sequencecount').textContent=inputs.length+' frames';$('casenote').hidden=!fullSequence;$('casetitle').textContent=fullSequence?(activePreset==='Custom'||Object.keys(defaults).some(k=>policy[k]!==defaults[k])?'Planned: ':'')+allCases[f][0]:'';$('casedetail').textContent=fullSequence?allCases[f][1]:'';$('stepcount').textContent='STEP '+(step+1)+' / '+phases.length+' · FRAME '+f;$('stepname').textContent=labels[p][0];$('stepdesc').textContent=labels[p][1];$('framebadge').textContent='Current · F'+f;$('editing').textContent='Editing F'+f;
 $('prev').disabled=step===0;$('next').disabled=step===phases.length-1;
 $('phasebar').innerHTML=phases.map((v,i)=>v.f===f?'<button data-step="'+i+'" class="'+(i===step?'active':i<step?'done':'')+'">'+({prompt:'Prompt',preflight:'Preflight',observe:'1. Observations',associate:'2. Association',commit:'3. Commit'}[v.p])+'</button>':'').join('');
 $('presets').innerHTML=presetNames.map(k=>'<button data-preset="'+k+'" class="'+(activePreset===k?'active':'')+'">'+k+'</button>').join('');
 $('frames').innerHTML=Array.from({length:inputs.length},(_,i)=>frameButton(i,tracks)).join('');
 $('observations').innerHTML=keys.map(k=>obsCard(k,f)).join('');
 $('overlay').innerHTML='<figure><figcaption>Tracker candidates · solid masks</figcaption>'+svg(Object.values(obs.preds).map(x=>rect(x.b,colors[x.k],false,x.k+(x.ok?'':' LOW'))).join(''))+'</figure><figure><figcaption>Detector candidates · dashed masks</figcaption>'+svg(obs.dets.map(x=>rect(x.b,colors[x.source],true,x.id+(x.ok?'':' LOW'))).join(''))+'</figure>';
 $('assoc').innerHTML=pairs.length?'<div class="tablewrap"><table><thead><tr><th>Track</th><th>Detection</th><th>Mask IoU</th><th>Last-box IoU</th><th>Identity</th><th>Decision</th></tr></thead><tbody>'+pairs.map(x=>'<tr class="'+(x.matched?'match':!x.eligible?'rejected':'')+'"><td>'+x.k+'</td><td>'+x.d+'</td><td>'+x.primary.toFixed(2)+'</td><td>'+x.fallback.toFixed(2)+'</td><td>'+ (policy.identity?(x.identity?'Pass':'Reject'):'Off')+'</td><td>'+(x.matched?(x.useFallback?'Match · last box':'Match'):x.eligible?'Not assigned':'Rejected')+'</td></tr>').join('')+'</tbody></table></div>':'<div class="mutednote">'+(p==='observe'?'Advance to association to evaluate candidate pairs.':'No candidate pairs at this stage.')+'</div>';
 $('decisions').innerHTML=decisions.map(d=>'<div class="decision"><span class="chip '+d.status+'">'+d.k+'</span><div><strong>'+d.action+'</strong><p>'+d.detail+'</p></div><span class="chip">'+(d.bank==='cond'?'Anchor':d.bank==='hist'?'History':'No write')+'</span></div>').join('');
 $('tabs').innerHTML=keys.map(k=>'<button data-track="'+k+'" class="'+(k===selected?'active':'')+'"><i style="background:'+colors[k]+'"></i>'+k+'</button>').join('');
 $('stats').innerHTML='<div class="stat"><small>Status</small><strong style="font-size:14px;margin-top:5px">'+t.status+'</strong></div><div class="stat"><small>Anchors / history</small><strong>'+t.cond.length+' / '+t.hist.length+'</strong></div><div class="stat"><small>Generation</small><strong>'+t.generation+'</strong></div>';
 $('banks').innerHTML=tables('Temporary outputs',t.temp,'temp','Staged')+tables('Conditioning',t.cond,'bank','Anchors')+tables('Non-conditioning',t.hist,'bank','Capacity '+policy.capacity)+tables('Retrieved memories',t.retr,'retr','Before current write')+tables('Retrieved object pointers',t.ptr,'ptr','Valid masks only');
 $('overflow').textContent=t.evicted.length?'Evicted history: '+t.evicted.map(e=>'M'+e.id).join(', '):'';
 $('log').innerHTML=log.slice().reverse().map(d=>'<div class="logrow"><span>F'+d.f+'</span><span>Track '+d.k+'</span><div><strong>'+d.action+'</strong> · '+d.detail+'</div></div>').join('');
 renderRules();
}
function stop(){if(timer){clearInterval(timer);timer=null}$('play').textContent='▶'}
function jump(n){const prevF=phases[step]?.f;step=Math.min(phases.length-1,Math.max(0,n));if(fullSequence&&prevF!==phases[step].f)selected=allCases[phases[step].f][2];render();const grid=$('frames'),card=grid.querySelector?.('.current');if(card){const a=grid.getBoundingClientRect(),b=card.getBoundingClientRect();if(b.top<a.top)grid.scrollTop-=a.top-b.top+4;else if(b.bottom>a.bottom)grid.scrollTop+=b.bottom-a.bottom+4;}if(step===phases.length-1)stop()}
function frameStep(f){return phases.findLastIndex(x=>x.f===f)}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-step],[data-frame],[data-preset],[data-track]');if(!b)return;
 if(b.dataset.track){selected=b.dataset.track;render();return}
 stop();if(b.dataset.preset){activePreset=b.dataset.preset;fullSequence=activePreset==='All cases walkthrough';inputs=makePreset(activePreset);rebuildPhases(inputs.length);step=0;if(fullSequence){policy={...defaults};selected='A';}jump(fullSequence||activePreset==='Mixed sequence'||activePreset==='Both succeed'?0:activePreset==='New object'?frameStep(3):activePreset==='Memory overflow'?frameStep(9):frameStep(2));}
 else if(b.dataset.step!==undefined)jump(Number(b.dataset.step));else jump(frameStep(Number(b.dataset.frame)));
});
document.addEventListener('change',e=>{const n=e.target;if(n.dataset.input){const {f}=phases[step];const k=n.dataset.k,key=n.dataset.input;inputs[f][k][key]=n.type==='checkbox'?n.checked:n.type==='range'?Number(n.value):n.value;activePreset='Custom';stop();render()}else if(n.dataset.rule){policy[n.dataset.rule]=n.type==='checkbox'?n.checked:Number(n.value);stop();render()}});
document.addEventListener('input',e=>{if(e.target.type==='range'){const n=e.target;if(n.dataset.input)n.nextElementSibling.textContent=Number(n.value).toFixed(2);else if(n.dataset.rule)n.parentElement.querySelector('.ruleval').textContent=n.value;}});
$('prev').onclick=()=>{stop();jump(step-1)};$('next').onclick=()=>{stop();jump(step+1)};
$('reset').onclick=()=>{stop();selected='A';jump(0)};$('defaults').onclick=()=>{policy={...defaults};render()};
$('play').onclick=()=>{if(timer){stop();return}if(step===phases.length-1)jump(0);$('play').textContent='Ⅱ';timer=setInterval(()=>jump(step+1),1300)};
$('help').onclick=()=>$('guide').showModal();$('closehelp').onclick=()=>$('guide').close();
$('copylog').onclick=async()=>{const text=replay(step).log.map(x=>'F'+x.f+' | '+x.k+' | '+x.action+' | '+x.detail).join('\n');try{await navigator.clipboard.writeText(text);$('copylog').textContent='Copied';setTimeout(()=>$('copylog').textContent='Copy log',1500)}catch{$('copylog').textContent='Copy unavailable'}};
render();
