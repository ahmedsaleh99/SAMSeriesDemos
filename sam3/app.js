'use strict';
const steps=[
[0,'First-frame prompting','Prompt both objects on F0; stage their initial masks.','prompt'],
[0,'Initial preflight','Encode and commit the prompted outputs as conditioning memories.','preflight'],
[1,'Track frame 1','Both objects are segmented using their initial conditioning memory.','track'],
[2,'Track frame 2','Object A has a segmentation failure; Object B remains valid.','track'],
[2,'Correct object A','A new prompt repairs the empty mask. The correction is staged, not committed.','correct'],
[2,'Correction preflight','Commit the corrected mask and its memory; optionally promote F2 to conditioning.','preflight'],
[3,'Track frame 3','Propagate both tracks using their independent banks.','track'],
[4,'Object B disappears','A remains visible. B is absent and produces an empty mask.','track'],
[5,'Track frame 5','B is still absent; A continues tracking.','track'],
[6,'Detector reacquisition','B reappears. The detector can propose a new mask for the existing ID.','detect'],
[6,'Detector preflight','Commit the proposed B mask as a new conditioning anchor if enabled.','preflight'],
[7,'Track frame 7','Retrieve the newest anchors and history; older rolling entries may be evicted.','track'],
[8,'Track frame 8','Continue both tracks and observe rolling history overflow.','track'],
[9,'Track frame 9','Inspect the final banks and the inputs used for the final frame.','track']
];
const names=['A','B'];
const settings={promote:true,detector:true,limit:true,capacity:3};
let index=0,selected='A',timer=null;
const $=id=>document.getElementById(id);
function makeObj(){return {cond:[],hist:[],temp:[],retr:[],ptr:[],evicted:[],outputs:{}}}
function entry(obj,f,valid,kind){return {obj,f,valid,kind,id:obj+f,corrected:kind==='correct'||kind==='detect'}}
function put(o,e,bank){o.cond=o.cond.filter(x=>x.f!==e.f);o.hist=o.hist.filter(x=>x.f!==e.f);o[bank].push(e);o.outputs[e.f]={valid:e.valid,kind:bank};if(settings.limit){while(o.hist.length>settings.capacity)o.evicted.push(o.hist.shift());}}
function stage(o,e){o.temp=[e];o.outputs[e.f]={valid:e.valid,kind:'temp'};}
function commit(o,bank){for(const e of o.temp)put(o,e,bank);o.temp=[];}
function retrieve(o,f){o.retr=[...o.cond.filter(e=>e.f<f).sort((a,b)=>b.f-a.f).slice(0,2),...o.hist.filter(e=>e.f<f).sort((a,b)=>b.f-a.f).slice(0,3)];o.ptr=o.retr.filter(e=>e.valid).slice(0,4)}
function track(o,obj,f,valid){retrieve(o,f);put(o,entry(obj,f,valid,'track'),'hist')}
function replay(n){
 const state={A:makeObj(),B:makeObj()};
 for(let i=0;i<=n;i++){
  const [f,,,phase]=steps[i];const {A,B}=state;
  if(i===0){for(const k of names)stage(state[k],entry(k,0,true,'prompt'))}
  else if(i===1){for(const k of names)commit(state[k],'cond')}
  else if(i===4){stage(A,entry('A',2,true,'correct'))}
  else if(i===5){commit(A,settings.promote?'cond':'hist')}
  else if(i===9){track(A,'A',f,true);track(B,'B',f,false);if(settings.detector)stage(B,entry('B',6,true,'detect'))}
  else if(i===10){if(settings.detector)commit(B,'cond')}
  else if(phase==='track'){track(A,'A',f,f!==2);track(B,'B',f,f<4||(f>=7&&settings.detector))}
 }
 return state;
}
function person(x,y,color,scale,box){return '<g transform="translate('+x+' '+y+') scale('+scale+')">'+(box?'<rect x="-13" y="-25" width="26" height="57" rx="2" fill="none" stroke="'+color+'" stroke-width="1.1" stroke-dasharray="3 2"/>':'')+'<circle cx="0" cy="-17" r="6.5" fill="'+color+'"/><path d="M-7 -8 Q0 -12 7 -8 L10 8 L6 10 L4 2 L5 15 L8 28 L2 29 L0 16 L-2 29 L-8 28 L-5 15 L-4 2 L-6 10 L-10 8Z" fill="'+color+'"/></g>'}
function scene(f,state){
 let out='<svg class="scene" viewBox="0 0 120 90" role="img" aria-label="Illustrated objects in frame '+f+'"><rect width="120" height="90" fill="#eaf0f5"/><path d="M0 72H120M0 50H120M15 72L33 90M52 72L56 90M89 72L80 90" stroke="#dbe4ed" stroke-width=".8"/><rect x="7" y="7" width="106" height="65" rx="2" fill="none" stroke="#dce5ee"/>';
 for(const k of names){
  const o=state[k].outputs[f];const present=k==='A'||f<4||f>=6;const x=k==='A'?30+f*2:88-f*2.3;const y=k==='A'?42:45;
  if(present){const c=o?.valid?(k==='A'?'#25a974':'#9570dd'):'#bbc7d3';out+=person(x,y,c,.91,o?.kind==='temp'); if(o&&!o.valid)out+='<path d="M'+(x-7)+' '+(y-3)+'l14 14m0 -14l-14 14" stroke="#bd5353" stroke-width="2" stroke-linecap="round"/>';}
  else if(o)out+='<g stroke="#aaafbb" stroke-dasharray="3 3" fill="none"><rect x="'+(x-10)+'" y="24" width="20" height="42" rx="3"/></g>';
 }
 return out+'</svg>';
}
const tag=(o,f)=>!o?'Not tracked':o.kind==='temp'?'Temporary mask':!o.valid?'Empty mask':o.kind==='cond'?'Conditioning':'Valid mask';
function renderFrame(f,state){
 const current=steps[index][0]===f, anchor=state[selected].cond.some(e=>e.f===f),retr=state[selected].retr.some(e=>e.f===f);
 return '<button class="frame '+(current?'current ':'')+(anchor?'anchor ':'')+(retr?'retrieved':'')+'" data-frame="'+f+'" aria-label="Go to frame '+f+'"><div class="fheader"><strong>Frame '+f+'</strong><span>'+(current?'CURRENT':retr?'RETRIEVED':'')+'</span></div>'+scene(f,state)+'<div class="fstatus">'+names.map(k=>'<span style="color:'+(state[k].outputs[f]?.valid?(k==='A'?'#187a57':'#7551b0'):'#657589')+'"><b>'+k+'</b> · '+tag(state[k].outputs[f],f)+'</span>').join('')+'</div></button>';
}
function table(title,entries,type,subtitle=''){
 const ptr=type==='pointer',temp=type==='temp',retr=type==='retrieved',f=steps[index][0];
 const cols=ptr?['Frame','OPtr','Δt']:temp?['Frame','Mask','Source']:['Frame','Mem','OPtr','Mask','SPE','TPE'];
 let rows=entries.map(e=>{
 const cells=ptr?['F'+e.f,'O'+e.id,'−'+(f-e.f)]:temp?['F'+e.f,'S'+e.id,e.kind]:['F'+e.f,'M'+e.id,e.valid?'O'+e.id:'—',e.valid?'S'+e.id:'∅','P',retr?'−'+(f-e.f):'—'];
 return '<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>';
 }).join('');
 return '<div class="bank"><h3 class="banktitle">'+title+' <span>'+entries.length+'</span><small>'+subtitle+'</small></h3><div class="tablewrap">'+(rows?'<table><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table>':'<div class="empty">No entries</div>')+'</div></div>';
}
function render(){
 const state=replay(index),o=state[selected], [f,title,desc,phase]=steps[index];
 $('stepcount').textContent='STEP '+(index+1)+' / '+steps.length;
 $('stepname').textContent=title;
 $('stepdesc').textContent=(index===5&&!settings.promote)?'Commit the repaired A mask to non-conditioning history.':(index===9&&!settings.detector?'B reappears but detector-assisted reacquisition is disabled.':index===10&&!settings.detector?'No detector proposal was staged; B stays lost.':desc);
 $('prev').disabled=index===0;$('next').disabled=index===steps.length-1;
 $('progress').innerHTML=steps.map((s,i)=>'<button data-step="'+i+'" aria-label="Step '+(i+1)+': '+s[1]+'" title="'+s[1]+'" class="'+(i===index?'now':i<index?'done':'')+'"></button>').join('');
 $('currentbadge').textContent='Current · F'+f;
 $('frames').innerHTML=Array.from({length:10},(_,i)=>renderFrame(i,state)).join('');
 $('timeline').innerHTML=Array.from({length:10},(_,i)=>'<button data-frame="'+i+'" class="'+(i===f?'active':'')+'">F'+i+'</button>').join('');
 for(const k of names){$('obj'+k).classList.toggle('active',k===selected);$('obj'+k).setAttribute('aria-pressed',k===selected)}
 $('stats').innerHTML='<div class="stat"><small>Conditioning</small><strong>'+o.cond.length+'</strong></div><div class="stat"><small>History</small><strong>'+o.hist.length+(settings.limit?' / '+settings.capacity:'')+'</strong></div><div class="stat"><small>Current mask</small><strong style="font-size:15px;padding-top:4px">'+(o.outputs[f]?(o.outputs[f].valid?'Valid':'Empty'):'—')+'</strong></div>';
 $('banks').innerHTML=table('Temporary outputs',o.temp,'temp','Awaiting preflight')+table('Conditioning',o.cond,'bank','Prompt anchors')+table('Non-conditioning',o.hist,'bank','Rolling history')+table('Retrieved memories',o.retr,'retrieved','Attention input')+table('Retrieved pointers',o.ptr,'pointer','Object tokens');
 $('overflow').textContent=o.evicted.length?'History overflow · Evicted '+o.evicted.map(e=>'M'+e.id).join(', ')+'. Conditioning anchors are retained.':'';
 $('pipetag').textContent='Inspecting object '+selected;
 const stages=[['Image / detector',phase==='detect'?(settings.detector?'B proposal':'Disabled'):'Frame F'+f,phase==='detect'||phase==='prompt'],['Memory attention',o.retr.length+' retrieved',phase==='track'||phase==='detect'],['Mask output',o.outputs[f]?(o.outputs[f].valid?'S'+selected+f:'Empty ∅'):'Not processed',phase!=='preflight'],['Memory encoder',o.temp.length?'Staged':o.outputs[f]?'Committed':'Waiting',phase==='preflight'||phase==='track']];
 $('pipeline').innerHTML=stages.map(s=>'<div class="stage '+(s[2]?'active':'')+'"><strong>'+s[0]+'</strong><small>'+s[1]+'</small></div>').join('');
 const notes=[
 'A and B each receive a prompt and produce a temporary mask. No memory is committed yet.',
 'Preflight commits M A0 and M B0 independently. The first track step can now attend to these anchors.',
 'Tracking reads existing memories before writing new outputs. Notice F1 is in history, but was not an input for its own prediction.',
 'A’s empty mask is represented by ∅. B continues with its own valid mask and history; a failure is not shared across tracks.',
 'A’s temporary corrected mask replaces its display output. Its old encoded history still exists until preflight.',
 settings.promote?'A’s corrected F2 becomes an additional conditioning anchor. Its previous history entry is removed.':'A’s corrected F2 replaces the failed history entry without becoming an anchor.',
 'The two objects retrieve from distinct memory banks. A may have two conditioning anchors while B has just one.',
 'B leaves the scene. The empty mask remains a symbolic history record, but is excluded from the illustrative pointer retrieval.',
 'A can continue even though B is missing. The example keeps B’s identity and failure history.',
 settings.detector?'A detector mask for the reappearing B is staged under its existing ID. Preflight will replace its failed F6 output.':'B is visible again, but this example assumes tracking cannot recover without detector assistance.',
 settings.detector?'B’s staged detector mask becomes a conditioning anchor. A’s memory is not modified.':'No proposal was supplied, so B remains a lost track in this scenario.',
 'The rolling history may drop its oldest entry to fit the configured capacity. Anchors are retained separately.',
 'Retrieved memory rows reflect the inputs at prediction time, even if an entry is evicted afterward.',
 'Compare the final A and B banks. Change the capacity, promotion, or detector option to replay a different policy.'
 ];
 $('eventnote').textContent=notes[index];
 $('caplabel').textContent=settings.limit?settings.capacity:'Unlimited';$('capacity').disabled=!settings.limit;
}
function jump(i){index=Math.max(0,Math.min(steps.length-1,i));render();if(index===steps.length-1)stop()}
function stop(){if(timer){clearInterval(timer);timer=null;}$('play').textContent='▶';$('play').setAttribute('aria-label','Play')}
function goFrame(f){const i=steps.findLastIndex(s=>s[0]===f);stop();jump(i)}
document.addEventListener('click',e=>{const b=e.target.closest('[data-step],[data-frame]');if(!b)return;if(b.dataset.step!==undefined){stop();jump(Number(b.dataset.step))}else goFrame(Number(b.dataset.frame));});
$('prev').onclick=()=>{stop();jump(index-1)};$('next').onclick=()=>{stop();jump(index+1)};
$('reset').onclick=()=>{stop();selected='A';jump(0)};
$('play').onclick=()=>{if(timer){stop();return}if(index===steps.length-1)jump(0);$('play').textContent='Ⅱ';$('play').setAttribute('aria-label','Pause');timer=setInterval(()=>jump(index+1),1700)};
for(const k of names)$('obj'+k).onclick=()=>{selected=k;render()};
for(const k of ['promote','detector','limit'])$(k).onchange=e=>{settings[k]=e.target.checked;render()};
$('capacity').oninput=e=>{settings.capacity=Number(e.target.value);render()};
$('help').onclick=()=>$('guide').showModal();$('closehelp').onclick=()=>$('guide').close();
document.addEventListener('keydown',e=>{if($('guide').open||['INPUT','BUTTON'].includes(document.activeElement.tagName))return;if(e.key==='ArrowRight'){stop();jump(index+1)}else if(e.key==='ArrowLeft'){stop();jump(index-1)}});
render();
