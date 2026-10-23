
'use strict';
/* =========================================================
   LogicaLo v2.0 — FULLSTACK PYTHON
   Konversi dari v1.3.2 (mesin simulasi di browser) menjadi
   arsitektur client-server:
   - Mesin simulasi (evaluasi gerbang, propagasi pulsa dengan
     delay per gerbang) berjalan penuh di SERVER PYTHON.
   - Browser hanya mengirim perintah (toggle, connect, delete,
     invert, load_preset, ...) lalu memutar "timeline event"
     yang dikembalikan server sebagai animasi.
   - Rangkaian tersimpan otomatis ke SQLite di server dan
     dipulihkan saat halaman dibuka lagi.
   Perbaikan v1.3.2 (penjaga palItemUp) & v1.3.1 (nyala lampu)
   tetap dipertahankan.
   ========================================================= */

/* ---------- klien API server simulasi ---------- */
const XP=new URLSearchParams(location.search).get('XTransformPort');
const API=p=>XP?p+'?XTransformPort='+encodeURIComponent(XP):p;
async function post(path,body){
  const r=await fetch(API(path),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
  let j=null;try{j=await r.json();}catch(_){/* bukan json */}
  if(!r.ok||(j&&j.ok===false))throw new Error((j&&j.error)||('HTTP '+r.status));
  return j||{};
}
const CID_KEY='logiclab_circuit';
let CID=null,META={eq:{},invert:{},truth:{},presets:{}},LAST_MORE=false,HORIZON=1500;
let q=Promise.resolve();          /* antrian perintah — menjamin urutan */
const tlTimers=new Set();let tickTimer=null;   /* pemutar timeline event */
let batchEndReal=0; /* real-time saat jendela tick terakhir SELESAI diputar
                       (visual = jam server). Dipakai menghitung vlag. */
let tlEpoch=0;   /* generasi rantai tick — clearTimeline() menaikkan epok;
                    respons /api/tick yang usang dibuang (lihat playTimeline) */
function schedEv(fn,dt){const id=setTimeout(()=>{tlTimers.delete(id);fn();},Math.max(0,dt));tlTimers.add(id);}
function cancelTickChain(){ /* batalkan rantai tick SAJA — timer denyut yang
  tertunda dibiarkan hidup agar ritme PULSE tidak terputus tiap perintah */
  if(tickTimer){clearTimeout(tickTimer);tickTimer=null;}
  tlEpoch++; /* respons tick yang masih di jalan jadi usang */
}
function flashSaved(){
  const el=document.getElementById('statSrv');if(!el)return;
  el.classList.add('lit');el.textContent='SERVER PYTHON · TERSIMPAN ✓';
  setTimeout(()=>{el.classList.remove('lit');el.textContent='SERVER PYTHON · DB ✓';},1400);
}
function send(cmd,args){
  const run=()=>{
    const sentAt=performance.now(); /* acuan grid: t=0 jawaban = saat KIRIM */
    const vlagUsed=(tlTimers.size>0||tickTimer!==null)
      ?Math.max(0,Math.min(HORIZON,(batchEndReal-sentAt)/speedF))
      :0;
    return post('/api/command',{circuit:CID,cmd,args:args||{},
      /* vlag: seberapa jauh visual tertinggal di belakang jam server (ms
         virtual) — server mengeksekusi perintah di titik yang SEDANG dilihat
         pengguna, bukan di ujung jendela tick, sehingga denyut PULSE tidak
         melompat tiap ada perintah lain (bug tekan-saklar-lain) */
      vlag:vlagUsed}).then(res=>{
    if(res.circuitId){CID=res.circuitId;try{localStorage.setItem(CID_KEY,CID);}catch(_){/* abaikan */}}
    if(res.horizon)HORIZON=res.horizon;
    LAST_MORE=!!res.hasMore;
    /* JANGKARKAN batch jawaban ke grid lama: t=0 jawaban (titik eksekusi
       perintah) wajib jatuh tepat di SAAT PERINTAH DIKIRIM pada grid yang
       sedang diputar. Dulu pad=0 menjangkarkannya ke saat respons DATANG —
       seluruh event mundur sejauh RTT jaringan (fetch+proxy+SQLite) tiap
       ada perintah: denyut PULSE tersendat singkat tiap saklar ditekan dan
       grid bergeser permanen +RTT. Bila vlag=0 (tak ada pemutaran) batch
       memang mulai segar dari saat ini. */
    const anchor=vlagUsed>0?(sentAt-performance.now()):0;
    /* keep=true bila memang ada pemutaran berjalan: timer denyut tertunda
       TETAP hidup dan batch jawaban menyambung mulus ke grid yang sama */
    playTimeline(res.events||[],anchor,tlTimers.size>0||tickTimer!==null);
    if(res.saved)flashSaved();
    return res;
  }).catch(err=>{toast('Server: '+err.message);});
  };
  q=q.then(run,run);
  return q;
}
function moveSync(n){ /* posisi tidak memengaruhi logika — kirim di luar antrian */
  post('/api/command',{circuit:CID,cmd:'move_node',args:{node:n.id,x:n.x,y:n.y}}).catch(()=>{});
}
function clearTimeline(){
  tlTimers.forEach(clearTimeout);tlTimers.clear();
  if(tickTimer){clearTimeout(tickTimer);tickTimer=null;}
  tlEpoch++; /* /api/tick yang masih di jalan otomatis jadi usang */
}
function playTimeline(events,pad,keep){
  if(keep)cancelTickChain();else clearTimeline();
  const t0=performance.now();
  /* pad boleh NEGATIF: jawaban perintah dijangkarkan ke grid lama (t=0 =
     titik eksekusi yg diputar pada saat perintah dikirim). Event yg sudah
     lewat tetap aman — schedEv mematok dt>=0 (tembak segera, urut kronologis). */
  const padMs=Number.isFinite(pad)?pad:0;
  for(const ev of events){
    schedEv(()=>applyServerEvent(ev),(ev.t*speedF)+padMs-(performance.now()-t0));
  }
  /* ujung real-time jendela virtual ini — acuan vlag perintah berikutnya */
  const nextBase=t0+padMs+HORIZON*speedF;
  batchEndReal=nextBase;
  if(LAST_MORE){ /* masih ada event tertunda di server (osilator PULSE dsb.) */
    const ep=tlEpoch; /* rantai ini hanya sah selama epok tak berubah */
    /* BUG UTAMA "KEDIP LEBIH CEPAT DARI FREKUENSI": awal batch lanjutan
       dulu diselaraskan ke t0+HORIZON dengan t0 = saat batch INI datang,
       padahal basis grid batch ini adalah t0+pad (tick diminta lebih awal,
       jadi pad>0). Akibatnya tiap sambungan batch bergeser makin maju:
       1500 ms waktu virtual diputar hanya dalam ~wait ms waktu nyata dan
       denyut PULSE tampil ~1,4-2× lebih cepat dari frekuensinya. Kini
       batch lanjutan diselaraskan ke ujung grid batch ini (t0+pad+HORIZON)
       dan tick diminta tepat waktu (~450 ms sebelum batch berikutnya),
       sehingga laju pemutaran selalu 1:1 dengan jam virtual server. */
    const wait=Math.max(250,nextBase-performance.now()-450);
    tickTimer=setTimeout(()=>{
      tickTimer=null;
      post('/api/tick',{circuit:CID}).then(res=>{
        /* Guard epok: setiap POST /api/tick memajukan jam virtual server
           1500 ms — respons tick yang kembali SETELAH sebuah perintah
           (rantai sudah diganti cancelTickChain/clearTimeline) USANG dan
           tidak boleh menumbuhkan rantai tick kedua (dulu: rantai
           berlipat → jam virtual melaju berlipat → kedipan jauh lebih
           cepat). */
        if(ep!==tlEpoch)return;
        if(res.horizon)HORIZON=res.horizon;
        LAST_MORE=!!res.hasMore;
        /* Sambung batch berikutnya TANPA membatalkan sisa timer batch ini
           (keep=true) — selaras ke nextBase (bukan ke saat-respons) agar
           laju antarbatch selalu 1:1 dengan jam virtual. */
        playTimeline(res.events||[],nextBase-performance.now(),true);
      }).catch(()=>{});
    },wait);
  }
}
function applyServerEvent(ev){
  const n=gates.get(ev.node);
  switch(ev.kind){
    case 'pin':{
      if(!n)return;
      n.inVals[ev.pin]=ev.value;
      const pe=n.pinEls[ev.pin];if(pe)pe.classList.toggle('on',ev.value===1);
      if(n.type==='LAMP')n.el.classList.toggle('on',ev.value===1);
      break;
    }
    case 'out':{
      if(!n)return;
      n.out=ev.value;
      if(n.outPin)n.outPin.classList.toggle('on',ev.value===1);
      /* PULSE: gelombang simbol ikut nyala/mati (menumpang event yang sama — murah) */
      if(n.type==='PULSE')n.el.classList.toggle('on',ev.value===1);
      break;
    }
    case 'wire':{
      const w=wires.get(ev.wire);if(!w)return;
      w.value=ev.value;applyWireVisual(w);
      break;
    }
    case 'switch':break; /* visual saklar sudah diterapkan optimistik */
  }
  refreshInspectorLive();
}
const NS='http://www.w3.org/2000/svg';
const svg=document.getElementById('canvas');
const wrap=document.getElementById('canvasWrap');
const gates=new Map();   // id -> node
const wires=new Map();   // id -> kabel
let idc=1, selected=null, speedF=1;
let drag=null, wireDrag=null, preview=null;
let longPress=null, ctxNode=null;
const pts=new Map(); let pinch=null, panSt=null;
const view={x:0,y:0,k:1};

const TYPES={
  SWITCH:{name:'SAKLAR',inputs:0},
  PULSE:{name:'PULSE',inputs:0},
  AND:{name:'AND',inputs:2},  OR:{name:'OR',inputs:2},
  NOT:{name:'NOT',inputs:1},  XOR:{name:'XOR',inputs:2},
  XNOR:{name:'XNOR',inputs:2},
  NAND:{name:'NAND',inputs:2},NOR:{name:'NOR',inputs:2},
  LAMP:{name:'LAMPU',inputs:1}
};
/* evaluasi gerbang, persamaan & tabel kebenaran kini dihitung di SERVER —
   diterima dari /api/session melalui META.eq, META.truth, META.invert */
/* geometri simbol skematik (koordinat lokal node) */
/* outStub = panjang garis terminal sisi keluaran (dulu pin bulat langsung
   menempel badan/bubble — kini ada jarak garis ala Proteus/LTspice) */
const SYM={
  AND:{body:'M4 0 L26 0 A31 31 0 0 1 26 62 L4 62 Z',stub:4,outX:57,outStub:9},
  NAND:{body:'M4 0 L26 0 A31 31 0 0 1 26 62 L4 62 Z',stub:4,bubble:[62,31],outX:67,outStub:8},
  OR:{body:'M2 0 Q18 31 2 62 Q34 62 56 31 Q34 0 2 0 Z',stub:10,outX:56,outStub:9},
  NOR:{body:'M2 0 Q18 31 2 62 Q34 62 56 31 Q34 0 2 0 Z',stub:10,bubble:[61,31],outX:66,outStub:8},
  XOR:{body:'M2 0 Q18 31 2 62 Q34 62 56 31 Q34 0 2 0 Z',extra:'M-6 0 Q10 31 -6 62',stub:10,outX:56,outStub:9},
  XNOR:{body:'M2 0 Q18 31 2 62 Q34 62 56 31 Q34 0 2 0 Z',extra:'M-6 0 Q10 31 -6 62',stub:10,bubble:[61,31],outX:66,outStub:8},
  NOT:{body:'M4 2 L40 20 L4 38 Z',stub:4,bubble:[45,20],outX:50,outStub:8}
};
function nodeGeom(type){
  if(type==='SWITCH')return{w:56,h:52,inY:[],outX:56,outY:26,outStub:10};
  if(type==='PULSE')return{w:56,h:52,inY:[],outX:56,outY:26,outStub:10};
  if(type==='LAMP')return{w:38,h:36,inY:[18],outX:null,outY:null,inStub:9};
  if(type==='NOT')return{w:58,h:40,inY:[20],outX:58,outY:20,outStub:8,inStub:4};
  const s=SYM[type];
  return{w:s.outX+s.outStub,h:62,inY:[20,42],outX:s.outX+s.outStub,outY:31,outStub:s.outStub,inStub:s.stub};
}
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const pad=n=>String(n).padStart(2,'0');
const fmtHz=f=>((Math.round(f*10)/10).toString().replace('.',','))+' Hz';
const fmtDuty=d=>Math.round(d)+'%';
const mobileMode=()=>matchMedia('(max-width:820px)').matches;
function el(tag,attrs,parent){
  const n=document.createElementNS(NS,tag);
  for(const k in attrs)n.setAttribute(k,attrs[k]);
  if(parent)parent.appendChild(n);
  return n;
}
/* ---------- sistem view (geser & zoom) ---------- */
function relPt(e){const r=svg.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
function toWorld(cx,cy){const r=svg.getBoundingClientRect();return{x:(cx-r.left-view.x)/view.k,y:(cy-r.top-view.y)/view.k};}
function svgPoint(e){return toWorld(e.clientX,e.clientY);}
function worldW(){return svg.clientWidth/view.k;}
function worldH(){return svg.clientHeight/view.k;}
function worldCenter(){return{x:(svg.clientWidth/2-view.x)/view.k,y:(svg.clientHeight/2-view.y)/view.k};}
function applyView(){
  viewG.setAttribute('transform',`translate(${view.x.toFixed(1)} ${view.y.toFixed(1)}) scale(${view.k.toFixed(3)})`);
  wrap.style.backgroundPosition=`${view.x.toFixed(1)}px ${view.y.toFixed(1)}px`;
  wrap.style.backgroundSize=`${(22*view.k).toFixed(1)}px ${(22*view.k).toFixed(1)}px`;
}
function zoomAt(px,py,f){
  const k=clamp(view.k*f,0.45,2.4);
  view.x=px-(px-view.x)*k/view.k;
  view.y=py-(py-view.y)*k/view.k;
  view.k=k;applyView();
}
function fitView(){
  if(!gates.size){view.x=0;view.y=0;view.k=1;applyView();layoutChrome();return;}
  let minx=1e9,miny=1e9,maxx=-1e9,maxy=-1e9;
  for(const n of gates.values()){
    const g=nodeGeom(n.type);
    minx=Math.min(minx,n.x);miny=Math.min(miny,n.y);
    maxx=Math.max(maxx,n.x+g.w);maxy=Math.max(maxy,n.y+g.h+22);
  }
  const cw=svg.clientWidth,ch=svg.clientHeight,p=46;
  const k=clamp(Math.min(cw/(maxx-minx+p*2),ch/(maxy-miny+p*2)),0.45,1.6);
  view.k=k;
  view.x=(cw-(maxx-minx)*k)/2-minx*k;
  view.y=(ch-(maxy-miny)*k)/2-miny*k;
  applyView();
}
function pinPos(n,kind,idx){
  const g=nodeGeom(n.type);
  if(kind==='in')return{x:n.x,y:n.y+g.inY[idx]};
  return{x:n.x+g.outX,y:n.y+g.outY};
}
function bezierPath(a,b){
  const dx=clamp(Math.abs(b.x-a.x)*0.5,36,130);
  return `M${a.x} ${a.y} C${a.x+dx} ${a.y} ${b.x-dx} ${b.y} ${b.x} ${b.y}`;
}

/* ---------- layer SVG ---------- */
const gridbg=el('rect',{class:'gridbg',x:0,y:0,width:'100%',height:'100%',fill:'transparent','pointer-events':'all'},svg);
const viewG=el('g',{},svg);
const wireLayer=el('g',{},viewG);
const nodeLayer=el('g',{},viewG);
const previewLayer=el('g',{'pointer-events':'none'},viewG);
/* gradien cahaya lampu: inti bohlam & halo memudar */
const defs=el('defs',{},svg);
const lampGrad=el('radialGradient',{id:'lampGrad',cx:'50%',cy:'42%',r:'68%'},defs);
el('stop',{offset:'0%','stop-color':'#FFFCE0'},lampGrad);
el('stop',{offset:'40%','stop-color':'#FFD84D'},lampGrad);
el('stop',{offset:'100%','stop-color':'#E39B00'},lampGrad);
const lampHaloG=el('radialGradient',{id:'lampHalo'},defs);
el('stop',{offset:'0%','stop-color':'#FFD34D','stop-opacity':'0.8'},lampHaloG);
el('stop',{offset:'55%','stop-color':'#F7C948','stop-opacity':'0.3'},lampHaloG);
el('stop',{offset:'100%','stop-color':'#F7C948','stop-opacity':'0'},lampHaloG);
/* petunjuk kanvas kosong + watermark sudut */
const hintG=el('g',{},viewG);
el('line',{class:'hint-line',x1:-26,y1:-34,x2:26,y2:-34},hintG);
const ht1=el('text',{class:'hint-t1',y:-8},hintG); ht1.textContent='SERET KOMPONEN KE KANVAS';
const ht2=el('text',{class:'hint-t2',y:14},hintG); ht2.textContent='sambungkan pin ○ — klik saklar — lihat pulsa merambat';
const mark=el('text',{class:'wm-mark','text-anchor':'end'},svg);
mark.textContent='LogicaLo · MESIN PYTHON · v2.0';
function layoutChrome(){
  hintG.setAttribute('transform',`translate(${svg.clientWidth/2} ${svg.clientHeight*0.46})`);
  mark.setAttribute('x',svg.clientWidth-14);
  mark.setAttribute('y',svg.clientHeight-12);
}

/* ---------- pembuatan node ---------- */
/* node dibuat oleh SERVER (id & keadaan awal dari respons API) */
function buildNode(d){
  const t=TYPES[d.type];
  const node={
    id:d.id,type:d.type,label:d.label||t.name,
    x:Math.round(d.x),y:Math.round(d.y),
    on:!!d.on,
    out:d.out||0,
    delay:d.delay||85,
    freq:d.freq||2,
    duty:(d.duty!=null?d.duty:50),
    inVals:(d.inVals||Array(t.inputs).fill(0)).slice(0,t.inputs),
    inWires:Array(t.inputs).fill(null),outWires:[],
    pinEls:[],outPin:null,knob:null,el:null
  };
  while(node.inVals.length<t.inputs)node.inVals.push(0);
  gates.set(node.id,node);
  buildNodeEl(node);
  return node;
}
function addGate(type,x,y,label){
  return send('add_node',{type,x:Math.round(x),y:Math.round(y),label:label||null}).then(res=>{
    if(!res.node)return null;
    const n=buildNode(res.node);
    updateEmptyHint();refreshStats();
    histCommit();
    return n;
  });
}
function buildNodeEl(node){
  const g=el('g',{class:'node node-'+node.type.toLowerCase()},nodeLayer);
  g.setAttribute('transform',`translate(${node.x} ${node.y})`);
  g.dataset.id=node.id;
  const inner=el('g',{class:'ninner'},g);
  const geo=nodeGeom(node.type);
  /* bidang pukul transparan: sentuhan di seluruh kotak node (termasuk bagian
     cekung/hampa) pasti mengangkat node — bukan menggeser kanvas */
  el('rect',{class:'nhit',x:-8,y:-8,width:(geo.outX!=null?geo.outX:geo.w)+16,height:geo.h+16,rx:2},inner);
  el('rect',{class:'selrect',x:-8,y:-8,width:(geo.outX!=null?geo.outX:geo.w)+16,height:geo.h+16,rx:2},inner);

  if(node.type==='SWITCH'){
    el('rect',{class:'sw-body',x:0,y:0,width:46,height:52,rx:3},inner);
    el('line',{class:'sw-track',x1:17,y1:12,x2:17,y2:40},inner);
    const t1=el('text',{class:'sw-lab',x:34,y:18},inner);t1.textContent='1';
    const t0=el('text',{class:'sw-lab',x:34,y:45},inner);t0.textContent='0';
    const kn=el('g',{class:'sw-knob'},inner);
    kn.style.transform=`translate(17px, ${node.on?14:38}px)`;
    el('circle',{class:'sw-knobc',r:7.5},kn);
    node.knob=kn;
  }else if(node.type==='PULSE'){
    /* PEMBANGKIT PULSA: kotak + simbol gelombang kotak + label frekuensi */
    el('rect',{class:'pu-body',x:0,y:0,width:46,height:52,rx:3},inner);
    el('path',{class:'pu-wave',d:'M8 34 h6 V18 h7 v16 h7 V18 h7 v16 h3'},inner);
    const ft=el('text',{class:'pu-freq',x:23,y:46},inner);
    ft.textContent=fmtHz(node.freq||2);
    node.freqText=ft;
  }else if(node.type==='LAMP'){
    /* halo cahaya — dua lapis, hanya tampak saat menyala */
    el('circle',{class:'lamp-halo h1',cx:21,cy:18,r:19},inner);
    el('circle',{class:'lamp-halo h2',cx:21,cy:18,r:27},inner);
    /* jari-jari sinar (7 arah — arah kabel dibiarkan kosong) */
    const rayG=el('g',{class:'lamp-rays'},inner);
    [0,45,90,135,225,270,315].forEach(a=>{
      const r=a*Math.PI/180;
      el('line',{class:'lamp-ray',
        x1:(21+Math.cos(r)*15.5).toFixed(2),y1:(18+Math.sin(r)*15.5).toFixed(2),
        x2:(21+Math.cos(r)*21.5).toFixed(2),y2:(18+Math.sin(r)*21.5).toFixed(2)},rayG);
    });
    el('circle',{class:'lamp-ring',cx:21,cy:18,r:17},inner);
    el('circle',{class:'lamp-c',cx:21,cy:18,r:12.5},inner);
    el('path',{class:'lamp-fil',d:'M16.5 18.5 q2.2 -5 4.5 0 q2.3 5 4.5 0'},inner);
    el('line',{class:'lamp-x',x1:14.7,y1:11.7,x2:27.3,y2:24.3},inner);
    el('line',{class:'lamp-x',x1:14.7,y1:24.3,x2:27.3,y2:11.7},inner);
  }else{
    const s=SYM[node.type];
    if(s.extra)el('path',{class:'gbody',d:s.extra,fill:'none'},inner);
    el('path',{class:'gbody',d:s.body},inner);
    if(s.bubble)el('circle',{class:'bub',cx:s.bubble[0],cy:s.bubble[1],r:5},inner);
  }

  /* terminal = GRUP garis + titik kecil tersembunyi + bidang pukul lega;
     garis terminal ikut grup pin agar warna sinyal mengikuti class 'on' */
  geo.inY.forEach((y,i)=>{
    const gp=el('g',{class:'pin in empty'+(node.inVals[i]===1?' on':''),transform:`translate(0 ${y})`},inner);
    if(geo.inStub)el('line',{class:'pin-stub',x1:0,y1:0,x2:geo.inStub,y2:0},gp);
    el('circle',{class:'pin-hit',r:9.5},gp);
    el('circle',{class:'pin-dot',r:3},gp);
    gp.addEventListener('pointerdown',e=>startWireDrag(node,'in',i,e));
    node.pinEls.push(gp);
  });
  if(geo.outX!=null){
    const gp=el('g',{class:'pin out'+(node.out===1?' on':''),transform:`translate(${geo.outX} ${geo.outY})`},inner);
    if(geo.outStub)el('line',{class:'pin-stub',x1:-geo.outStub,y1:0,x2:0,y2:0},gp);
    el('circle',{class:'pin-hit',r:9.5},gp);
    el('circle',{class:'pin-dot',r:3},gp);
    gp.addEventListener('pointerdown',e=>startWireDrag(node,'out',0,e));
    node.outPin=gp;
  }
  const lt=el('text',{class:'nlab',x:(geo.outX!=null?geo.outX:geo.w)/2,y:geo.h+14},inner);
  lt.textContent=node.label;

  /* pulihkan keadaan visual bila elemen dibangun ulang saat sudah menerima sinyal */
  if(node.type==='LAMP'&&node.inVals[0]===1)g.classList.add('on');
  if(node.type==='SWITCH'&&node.on)g.classList.add('on');
  if(node.type==='PULSE'&&node.out===1)g.classList.add('on');

  g.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    if(e.target.closest('.pin'))return;
    e.stopPropagation();
    const isMouse=e.pointerType==='mouse';
    if(isMouse)select(node);
    const p=svgPoint(e);
    drag={node,dx:p.x-node.x,dy:p.y-node.y,sx:e.clientX,sy:e.clientY,moved:false,pid:e.pointerId,selDone:isMouse};
    if(!isMouse){
      longPress={pid:e.pointerId,timer:setTimeout(()=>fireLP(node),470)};
    }
  });
  node.el=g;
}

/* ---------- mesin simulasi → SERVER PYTHON ----------
   Browser tidak lagi menghitung logika. Saklar dikirim sebagai
   perintah; server menghitung propagasi pulsa (dengan delay per
   gerbang) dan mengirim timeline event yang diputar di sini.  */
function toggleSwitch(node){
  node.on=!node.on;
  node.out=node.on?1:0;
  node.el.classList.toggle('on',node.on);
  node.knob.style.transform=`translate(17px, ${node.on?14:38}px)`;
  node.outPin.classList.toggle('on',node.out===1);
  refreshInspectorLive();
  send('toggle',{node:node.id});
}

/* ---------- kabel ---------- */
function buildWireEl(w){
  const g=el('g',{class:'wire'},wireLayer);
  const hit=el('path',{class:'w-hit'},g);
  const vis=el('path',{class:'w-vis'},g);
  const cut=el('g',{class:'w-cut'},g);
  el('circle',{class:'w-cutc',r:8.5},cut);
  el('path',{class:'w-cutx',d:'M-3.2 -3.2 L3.2 3.2 M3.2 -3.2 L-3.2 3.2'},cut);
  hit.addEventListener('pointerenter',()=>g.classList.add('hov'));
  hit.addEventListener('pointerleave',()=>g.classList.remove('hov'));
  hit.addEventListener('pointerdown',e=>{e.stopPropagation();disconnect(w);});
  w.el={g,hit,vis,cut};
}
function positionWire(w){
  if(!w.el)return;
  const a=pinPos(gates.get(w.from),'out',0), b=pinPos(gates.get(w.to),'in',w.toPin);
  const d=bezierPath(a,b);
  w.el.vis.setAttribute('d',d);
  w.el.hit.setAttribute('d',d);
  const dx=clamp(Math.abs(b.x-a.x)*0.5,36,130);
  const mx=(a.x+b.x+3*(a.x+dx)+3*(b.x-dx))/8;
  w.el.cut.setAttribute('transform',`translate(${mx} ${(a.y+b.y)/2})`);
}
function applyWireVisual(w){w.el.vis.classList.toggle('on',w.value===1);}
function connect(fromId,toId,toPin){
  const from=gates.get(fromId),to=gates.get(toId);
  if(!from||!to||fromId===toId)return;
  if(to.inWires[toPin])detachWireLocal(to.inWires[toPin]); /* server juga otomatis mengganti kabel lama — tanpa entri riwayat ganda */
  const w={id:'t'+(idc++),from:fromId,to:toId,toPin,value:from.out,el:null};
  wires.set(w.id,w);
  from.outWires.push(w);to.inWires[toPin]=w;
  to.pinEls[toPin].classList.remove('empty');
  buildWireEl(w);positionWire(w);applyWireVisual(w);
  refreshStats();
  histCommit();
  send('connect',{from:fromId,to:toId,pin:toPin,id:w.id}).then(res=>{
    if(res.wire&&wires.has(w.id)){wires.delete(w.id);w.id=res.wire.id;wires.set(w.id,w);}
  });
}
function detachWireLocal(w){
  if(!wires.has(w.id))return;
  wires.delete(w.id);
  const f=gates.get(w.from),t=gates.get(w.to);
  if(f)f.outWires=f.outWires.filter(x=>x!==w);
  if(t&&t.inWires[w.toPin]===w){
    t.inWires[w.toPin]=null;
    t.pinEls[w.toPin].classList.add('empty');
    t.pinEls[w.toPin].classList.remove('on');
  }
  if(w.el)w.el.g.remove();
}
function disconnect(w){
  if(!wires.has(w.id))return;
  detachWireLocal(w);
  refreshStats();
  histCommit();
  send('disconnect',{wire:w.id});
}
function rewire(w,toId,toPin){
  const oldT=gates.get(w.to);
  oldT.inWires[w.toPin]=null;
  oldT.pinEls[w.toPin].classList.add('empty');
  oldT.pinEls[w.toPin].classList.remove('on');
  const nt=gates.get(toId);
  if(nt.inWires[toPin])detachWireLocal(nt.inWires[toPin]); /* server rewire sudah melepas kabel lama di pin tujuan */
  w.to=toId;w.toPin=toPin;
  nt.inWires[toPin]=w;
  nt.pinEls[toPin].classList.remove('empty');
  positionWire(w);
  histCommit();
  send('rewire',{wire:w.id,to:toId,pin:toPin});
}
function findPinTarget(p,kind,excludeId){
  let best=null,bd=clamp(16/view.k,14,34);
  for(const n of gates.values()){
    if(n.id===excludeId)continue;
    const g=nodeGeom(n.type);
    if(kind==='in'){
      g.inY.forEach((y,i)=>{
        const d=Math.hypot(p.x-n.x,p.y-(n.y+y));
        if(d<bd){bd=d;best={node:n,kind,idx:i};}
      });
    }else if(g.outX!=null){
      const d=Math.hypot(p.x-(n.x+g.outX),p.y-(n.y+g.outY));
      if(d<bd){bd=d;best={node:n,kind,idx:0};}
    }
  }
  return best;
}

/* ---------- interaksi: tarik kabel ---------- */
function startWireDrag(node,kind,idx,e){
  e.stopPropagation();e.preventDefault();
  let fixed,exclude=node.id,existing=null,want;
  if(kind==='out'){fixed=pinPos(node,'out',0);want='in';}
  else{
    existing=node.inWires[idx];
    if(existing){const src=gates.get(existing.from);fixed=pinPos(src,'out',0);exclude=existing.from;want='in';}
    else{fixed=pinPos(node,'in',idx);want='out';}
  }
  wireDrag={node,kind,idx,existing,want,exclude,fixed,cand:null,candEl:null,pid:e.pointerId};
  wireDrag.srcEl=(kind==='out')?node.outPin:node.pinEls[idx];
  if(wireDrag.srcEl)wireDrag.srcEl.classList.add('src'); /* tandai titik yang dipegang */
  preview=el('path',{class:'wire-preview'},previewLayer);
  preview.setAttribute('d',bezierPath(fixed,svgPoint(e)));
}
function setCand(c){
  if(wireDrag.candEl)wireDrag.candEl.classList.remove('drop');
  wireDrag.cand=c;wireDrag.candEl=null;
  if(c){
    wireDrag.candEl=(c.kind==='in')?c.node.pinEls[c.idx]:c.node.outPin;
    if(wireDrag.candEl)wireDrag.candEl.classList.add('drop');
  }
}
/* buletan dekat TIDAK permanen: hanya selama kabel ditarik, terminal dalam
   radius dekat ditandai (desktop + mobile), setelah lepas semua hilang */
let nearPins=new Set();
function setNearPins(list){
  const keep=new Set(list);
  nearPins.forEach(p=>{if(!keep.has(p))p.classList.remove('near');});
  list.forEach(p=>{if(!nearPins.has(p))p.classList.add('near');});
  nearPins=keep;
}
function clearNearPins(){
  nearPins.forEach(p=>p.classList.remove('near'));
  nearPins=new Set();
}
function moveWireDrag(e){
  const p=svgPoint(e);
  const cand=findPinTarget(p,wireDrag.want,wireDrag.exclude);
  setCand(cand);
  const nr=clamp(110/view.k,48,170),list=[];
  for(const n of gates.values()){
    if(n.id===wireDrag.exclude)continue;
    const g=nodeGeom(n.type);
    if(wireDrag.want==='in'){
      g.inY.forEach((y,i)=>{
        if(Math.hypot(p.x-n.x,p.y-(n.y+y))<nr)list.push(n.pinEls[i]);
      });
    }else if(g.outX!=null&&n.outPin){
      if(Math.hypot(p.x-(n.x+g.outX),p.y-(n.y+g.outY))<nr)list.push(n.outPin);
    }
  }
  setNearPins(list);
  const free=wireDrag.cand?pinPos(wireDrag.cand.node,wireDrag.cand.kind,wireDrag.cand.idx):p;
  preview.setAttribute('d',bezierPath(wireDrag.fixed,free));
}
function endWireDrag(){
  if(wireDrag.candEl)wireDrag.candEl.classList.remove('drop');
  if(wireDrag.srcEl)wireDrag.srcEl.classList.remove('src');
  clearNearPins();
  preview.remove();preview=null;
  const wd=wireDrag;wireDrag=null;
  const c=wd.cand;
  if(c){
    if(wd.kind==='out'&&c.kind==='in'&&c.node.id!==wd.node.id)connect(wd.node.id,c.node.id,c.idx);
    else if(wd.kind==='in'&&wd.existing&&c.kind==='in'){
      const w=wd.existing;
      if(c.node.id!==w.from&&!(c.node.id===w.to&&c.idx===w.toPin))rewire(w,c.node.id,c.idx);
    }
    else if(wd.kind==='in'&&!wd.existing&&c.kind==='out'&&c.node.id!==wd.node.id)connect(c.node.id,wd.node.id,wd.idx);
  }else if(wd.existing)disconnect(wd.existing);
}
function cancelWireDrag(){
  if(!wireDrag)return;
  if(wireDrag.candEl)wireDrag.candEl.classList.remove('drop');
  if(wireDrag.srcEl)wireDrag.srcEl.classList.remove('src');
  clearNearPins();
  if(preview){preview.remove();preview=null;}
  wireDrag=null;
}

/* ---------- tekan lama & menu konteks ---------- */
function cancelLP(){if(longPress){clearTimeout(longPress.timer);longPress=null;}}
function cancelGestures(){drag=null;cancelWireDrag();cancelLP();}
function fireLP(node){
  longPress=null;
  cancelGestures();
  if(navigator.vibrate){try{navigator.vibrate(18);}catch(_){}}
  node.el.classList.add('pulse');
  setTimeout(()=>node.el.classList.remove('pulse'),340);
  openMenu(node);
}
const menu=document.getElementById('ctxMenu');
function openMenu(node){
  ctxNode=node;
  const invBtn=menu.querySelector('[data-act="invert"]');
  const propsBtn=menu.querySelector('[data-act="props"]');
  const isP=node.type==='PULSE';
  const can=node.type==='SWITCH'||!!META.invert[node.type];
  invBtn.classList.toggle('dis',!can);
  invBtn.title=can?'':'Tidak berlaku untuk komponen ini';
  /* PULSE: INVERT (yang dulu tampil redup/tak berlaku) diganti PROPERTIES —
     dialog slider frekuensi + duty cycle. */
  invBtn.style.display=isP?'none':'';
  propsBtn.style.display=isP?'':'none';
  menu.classList.add('show');
  positionMenu(node);
}
function positionMenu(node){
  const g=nodeGeom(node.type);
  const r=svg.getBoundingClientRect();
  const L=node.x*view.k+view.x+r.left, T=node.y*view.k+view.y+r.top;
  const W=(g.outX!=null?g.outX:g.w)*view.k;
  menu.style.visibility='hidden';
  const mw=menu.offsetWidth,mh=menu.offsetHeight;
  let x=L+W+10;
  if(x+mw>innerWidth-8)x=L-mw-10;
  x=clamp(x,8,innerWidth-mw-8);
  const y=clamp(T,8,innerHeight-mh-8);
  menu.style.left=x+'px';menu.style.top=y+'px';
  menu.style.visibility='';
}
function closeMenu(){if(!ctxNode)return;ctxNode=null;menu.classList.remove('show');}
menu.addEventListener('pointerdown',e=>e.stopPropagation());
menu.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b||b.classList.contains('dis'))return;
  const n=ctxNode;closeMenu();
  if(!n)return;
  if(b.dataset.act==='hapus'){deleteNode(n);toast('Komponen dihapus');}
  else if(b.dataset.act==='invert')doInvert(n);
  else if(b.dataset.act==='props')openPulseProps(n);
});
document.addEventListener('pointerdown',e=>{if(ctxNode&&!menu.contains(e.target))closeMenu();},true);
svg.addEventListener('contextmenu',e=>{
  e.preventDefault();
  const gEl=e.target.closest('.node');
  if(!gEl)return;
  const node=gates.get(gEl.dataset.id);
  if(node)openMenu(node);
});
function doInvert(node){
  if(node.type==='SWITCH'){toggleSwitch(node);toast('Saklar dialihkan');return;}
  if(!META.invert[node.type]){toast('Komponen ini tidak bisa di-invert');return;}
  const oldType=node.type, wasSel=selected===node;
  send('invert',{node:node.id}).then(res=>{
    if(!res.type)return;
    node.type=res.type;
    if(node.label===TYPES[oldType].name)node.label=res.label||TYPES[res.type].name;
    node.el.remove();node.pinEls=[];node.outPin=null;node.knob=null;
    buildNodeEl(node);
    if(wasSel)node.el.classList.add('selected');
    node.out=res.out;
    if(node.outPin)node.outPin.classList.toggle('on',node.out===1);
    node.outWires.forEach(positionWire);
    if(selected===node)renderInspector();
    histCommit();
    toast(`${TYPES[oldType].name} → ${res.type}`);
  });
}

/* ---------- dialog PROPERTIES PULSE (frekuensi + duty cycle) ----------
   Dibuka dari menu klik kanan / tekan lama → PROPERTIES. Dua slider
   horizontal: FREKUENSI (langkah 0,25 Hz) & DUTY CYCLE (0–100%, langkah
   1%). 'input' hanya memperbarui label LOKAL — dulu set_freq dikirim pada
   setiap 'input' (puluhan per detik saat menggeser) dan tiap respons
   menumbuhkan rantai /api/tick baru sehingga jam virtual melaju berlipat
   dan denyut tampil jauh lebih cepat dari frekuensinya (bug 2q).
   'change' = sekali per pelepasan slider → kirim + satu entri riwayat. */
const pulseWrap=document.getElementById('pulseWrap');
let pdNode=null;
function openPulseProps(n){
  if(!n||n.type!=='PULSE')return;
  pdNode=n;
  document.getElementById('pdTitle').textContent=n.label||'PULSE';
  const f=n.freq||2,d=(n.duty!=null?n.duty:50);
  document.getElementById('pdFreq').value=String(f);
  document.getElementById('pdDutyR').value=String(d);
  document.getElementById('pdHz').textContent=fmtHz(f);
  document.getElementById('pdDuty').textContent=fmtDuty(d);
  pulseWrap.classList.add('show');
}
function closePulseProps(){pdNode=null;pulseWrap.classList.remove('show');}
function pdSyncInspector(){ /* inspektur hanya menampilkan nilai — ikutkan */
  if(!pdNode||selected!==pdNode)return;
  const hz=document.getElementById('puHz');if(hz)hz.textContent=fmtHz(pdNode.freq||2);
  const db=document.getElementById('puDuty');if(db)db.textContent=fmtDuty(pdNode.duty!=null?pdNode.duty:50);
}
document.getElementById('pdX').addEventListener('click',closePulseProps);
document.getElementById('pdOk').addEventListener('click',closePulseProps);
pulseWrap.addEventListener('pointerdown',e=>{if(e.target===pulseWrap)closePulseProps();});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&pulseWrap.classList.contains('show'))closePulseProps();
});
document.getElementById('pdFreq').addEventListener('input',()=>{
  if(!pdNode)return;
  const f=parseFloat(document.getElementById('pdFreq').value);
  pdNode.freq=f;
  document.getElementById('pdHz').textContent=fmtHz(f);
  if(pdNode.freqText)pdNode.freqText.textContent=fmtHz(f);
  pdSyncInspector();
});
document.getElementById('pdFreq').addEventListener('change',()=>{
  if(!pdNode)return;
  send('set_freq',{node:pdNode.id,freq:pdNode.freq});
  histCommit();
});
document.getElementById('pdDutyR').addEventListener('input',()=>{
  if(!pdNode)return;
  const d=parseFloat(document.getElementById('pdDutyR').value);
  pdNode.duty=d;
  document.getElementById('pdDuty').textContent=fmtDuty(d);
  pdSyncInspector();
});
document.getElementById('pdDutyR').addEventListener('change',()=>{
  if(!pdNode)return;
  send('set_duty',{node:pdNode.id,duty:pdNode.duty});
  histCommit();
});

/* ---------- interaksi pointer global (geser, cubit, seret) ---------- */
const MOVE_T=6;
svg.addEventListener('pointerdown',e=>{
  if(e.pointerType==='mouse'&&e.button!==0)return;
  const p=relPt(e);
  pts.set(e.pointerId,p);
  if(pts.size===2){
    cancelGestures();
    const[a,b]=[...pts.values()];
    const mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
    pinch={d0:Math.hypot(a.x-b.x,a.y-b.y)||1,k0:view.k,
      w:{x:(mx-view.x)/view.k,y:(my-view.y)/view.k}};
    panSt=null;wrap.classList.remove('panning');
  }else if(e.target===gridbg){
    clearSelection();
    panSt={pid:e.pointerId,sx:p.x,sy:p.y,vx:view.x,vy:view.y,moved:false};
    wrap.classList.add('panning');
  }
},true);
function releasePointer(e){
  pts.delete(e.pointerId);
  if(pinch&&pts.size<2)pinch=null;
  if(panSt&&e.pointerId===panSt.pid){panSt=null;wrap.classList.remove('panning');}
  if(longPress&&(!e.pointerId||longPress.pid===e.pointerId))cancelLP();
}
window.addEventListener('pointermove',e=>{
  if(pts.has(e.pointerId))pts.set(e.pointerId,relPt(e));
  if(pinch&&pts.size>=2){
    const[a,b]=[...pts.values()];
    const d=Math.hypot(a.x-b.x,a.y-b.y)||1;
    const m={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    const k=clamp(pinch.k0*d/pinch.d0,0.45,2.4);
    view.k=k;view.x=m.x-pinch.w.x*k;view.y=m.y-pinch.w.y*k;
    applyView();return;
  }
  if(panSt&&e.pointerId===panSt.pid){
    const p=relPt(e);
    if(Math.hypot(p.x-panSt.sx,p.y-panSt.sy)>3)panSt.moved=true;
    view.x=panSt.vx+p.x-panSt.sx;
    view.y=panSt.vy+p.y-panSt.sy;
    applyView();return;
  }
  if(drag&&e.pointerId===drag.pid){
    if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)>MOVE_T){
      drag.moved=true;cancelLP();
      if(!drag.selDone){select(drag.node,{silent:true});drag.selDone=true;}
    }
    if(drag.moved){
      const p=svgPoint(e),n=drag.node;
      /* kanvas tak terbatas: node mengikuti jari 1:1 di mana pun —
         tanpa batas yang menyusut saat zoom-in atau bergeser saat pan */
      n.x=p.x-drag.dx;
      n.y=p.y-drag.dy;
      n.el.setAttribute('transform',`translate(${n.x} ${n.y})`);
      n.outWires.forEach(positionWire);
      n.inWires.forEach(w=>{if(w)positionWire(w);});
    }
  }
  if(wireDrag&&e.pointerId===wireDrag.pid)moveWireDrag(e);
  if(palAct)palItemMove(e);
});
window.addEventListener('pointerup',e=>{
  releasePointer(e);
  if(palAct&&e.pointerId===palAct.pid)palItemUp(e);
  if(drag&&e.pointerId===drag.pid){
    const d=drag;drag=null;
    if(!d.moved){
      if(d.node.type==='SWITCH'){
        toggleSwitch(d.node);
        if(!d.selDone&&!mobileMode())select(d.node);
      }else if(!d.selDone)select(d.node);
    }else{moveSync(d.node);histCommit();} /* posisi akhir ke server + masuk riwayat */
  }
  if(wireDrag&&e.pointerId===wireDrag.pid)endWireDrag();
});
window.addEventListener('pointercancel',e=>{
  releasePointer(e);
  drag=null;
  if(wireDrag)cancelWireDrag();
  cancelPalAct();
});
wrap.addEventListener('wheel',e=>{
  e.preventDefault();closeMenu();
  const r=svg.getBoundingClientRect();
  zoomAt(e.clientX-r.left,e.clientY-r.top,e.deltaY<0?1.13:1/1.13);
},{passive:false});
['gesturestart','gesturechange'].forEach(ev=>wrap.addEventListener(ev,e=>e.preventDefault()));
document.getElementById('zIn').addEventListener('click',()=>zoomAt(svg.clientWidth/2,svg.clientHeight/2,1.2));
document.getElementById('zOut').addEventListener('click',()=>zoomAt(svg.clientWidth/2,svg.clientHeight/2,1/1.2));
document.getElementById('zFit').addEventListener('click',fitView);

/* ---------- seleksi & penghapusan ---------- */
function select(n,opts={}){
  if(selected===n){if(!opts.silent)renderInspector();return;}
  if(selected)selected.el.classList.remove('selected');
  selected=n;
  if(n){
    n.el.classList.add('selected');
    /* mobile: sheet TIDAK otomatis terbuka saat komponen disentuh.
       INSTRUKSI hanya muncul lewat ikon INSTRUKSI (persis perilaku desktop).
       Bila sheet kebetulan sedang terbuka, detailnya diperbarui di tempat. */
  }
  renderInspector();
}
function clearSelection(){select(null);}
function deleteNode(node){
  [...node.outWires].forEach(detachWireLocal);
  node.inWires.forEach(w=>{if(w)detachWireLocal(w);});
  node.el.remove();
  gates.delete(node.id);
  if(selected===node){selected=null;renderInspector();}
  refreshStats();updateEmptyHint();
  histCommit();
  send('delete_node',{node:node.id});
}
function clearAll(){
  clearTimeline();cancelGestures();
  [...wires.values()].forEach(w=>{if(w.el)w.el.g.remove();});
  [...gates.values()].forEach(n=>n.el.remove());
  /* pengaman: sapu langsung isi lapisan kabel & pratinjau — BERSIHKAN wajib
     meninggalkan NOL elemen, apa pun yang terjadi pada peta/keadaan gestur
     (terpantau sekali elemen yatim lolos sapuan berbasis map saat balapan
     dgn respons connect yang datang belakangan) */
  [...wireLayer.querySelectorAll('.wire,.wire-preview')].forEach(g=>g.remove());
  [...previewLayer.children].forEach(g=>g.remove()); /* isi saja — layer tetap */
  wires.clear();gates.clear();
  selected=null;renderInspector();
  refreshStats();updateEmptyHint();fitView();
  histCommit();
  send('clear',{});
}
/* bangun ulang seluruh kanvas dari graph milik server (restore / preset) */
function rebuildAll(g,fit){
  /* CATATAN: tanpa clearTimeline — pemanggil (send) yang memutuskan
     timeline aktif; event lama tetap aman karena id server sama. */
  [...wires.values()].forEach(w=>{if(w.el)w.el.g.remove();});
  [...gates.values()].forEach(n=>n.el.remove());
  wires.clear();gates.clear();
  selected=null;
  (g.nodes||[]).forEach(nd=>{if(TYPES[nd.type])buildNode(nd);});
  (g.wires||[]).forEach(wd=>{
    const from=gates.get(wd.from),to=gates.get(wd.to);
    if(!from||!to)return;
    if(wd.toPin<0||wd.toPin>=to.inWires.length||to.inWires[wd.toPin])return;
    const w={id:wd.id,from:wd.from,to:wd.to,toPin:wd.toPin,value:wd.value||0,el:null};
    wires.set(w.id,w);from.outWires.push(w);to.inWires[wd.toPin]=w;
    to.pinEls[wd.toPin].classList.remove('empty');
    buildWireEl(w);positionWire(w);applyWireVisual(w);
  });
  renderInspector();
  refreshStats();updateEmptyHint();
  if(!hist.restoring)histCommit(); /* keadaan awal & muat preset ikut masuk riwayat */
  if(fit!==false)fitView();
}

/* ---------- undo / redo: riwayat cuplikan rangkaian ----------
   Setiap mutasi (taruh, hapus, sambung, putus, rewire, invert,
   pindah, preset, bersihkan) disimpan sebagai cuplikan graph;
   undo/redo mengirim set_graph ke server agar mesin simulasi
   dan autosave SQLite tetap konsisten. Toggle saklar sengaja
   tidak masuk riwayat (itu aksi "menjalankan", bukan merangkai). */
const zoomCtrlEl=document.getElementById('zoomCtrl');
const hist={stack:[],idx:-1,max:80,restoring:false};
function snapGraph(){
  return JSON.stringify({
    nodes:[...gates.values()].map(n=>({id:n.id,type:n.type,label:n.label,
      x:Math.round(n.x),y:Math.round(n.y),on:!!n.on,out:n.out||0,
      inVals:n.inVals.slice(),delay:n.delay||85,freq:n.freq,duty:n.duty})),
    wires:[...wires.values()].map(w=>({id:w.id,from:w.from,to:w.to,toPin:w.toPin,value:w.value||0}))
  });
}
function histCommit(){
  if(hist.restoring)return;
  const s=snapGraph();
  if(hist.stack[hist.idx]===s)return;
  hist.stack=hist.stack.slice(0,hist.idx+1);
  hist.stack.push(s);
  if(hist.stack.length>hist.max)hist.stack.shift();
  hist.idx=hist.stack.length-1;
  updateUndoUI();
}
function histApply(s){
  const g=JSON.parse(s);
  hist.restoring=true;
  send('set_graph',{graph:g}).then(()=>{hist.restoring=false;}).catch(()=>{hist.restoring=false;});
  clearTimeline();cancelGestures();
  rebuildAll(g,false);
  /* pastikan hasil pemulihan tampak: bila seluruh konten di luar pandangan → fit */
  if(gates.size){
    let minx=1e9,miny=1e9,maxx=-1e9,maxy=-1e9;
    for(const n of gates.values()){
      const gg=nodeGeom(n.type);
      minx=Math.min(minx,n.x);miny=Math.min(miny,n.y);
      maxx=Math.max(maxx,n.x+gg.w);maxy=Math.max(maxy,n.y+gg.h+22);
    }
    const vx0=-view.x/view.k,vy0=-view.y/view.k;
    const visible=maxx>vx0&&minx<vx0+worldW()&&maxy>vy0&&miny<vy0+worldH();
    if(!visible)fitView();
  }else fitView();
  updateUndoUI();
}
function undo(){
  if(hist.idx<=0){toast('Tidak ada langkah untuk di-urungkan');return;}
  hist.idx--;histApply(hist.stack[hist.idx]);
}
function redo(){
  if(hist.idx>=hist.stack.length-1){toast('Tidak ada langkah untuk di-ulangi');return;}
  hist.idx++;histApply(hist.stack[hist.idx]);
}
function updateUndoUI(){
  const u=document.getElementById('uUndo'),r=document.getElementById('uRedo');
  if(u)u.disabled=hist.idx<=0;
  if(r)r.disabled=hist.idx>=hist.stack.length-1;
}
document.getElementById('uUndo').addEventListener('click',undo);
document.getElementById('uRedo').addEventListener('click',redo);
/* ---------- angkat ikon kontrol di mobile saat sheet INSTRUKSI terbuka ----------
   Sheet menutupi pojok kanan-bawah; klaster zoom/undo-redo naik ke atas sheet
   dan turun kembali saat sheet ditutup. */
function syncCtrlLift(){
  if(!mobileMode()||!insp.classList.contains('open')){zoomCtrlEl.style.transform='';return;}
  const wr=wrap.getBoundingClientRect();
  /* pakai kotak LAYOUT (offsetTop/offsetHeight) — tak terpengaruh animasi transform.
     Target: dasar klaster 10px di atas PUNCAK sheet. */
  const par=insp.offsetParent||document.body;
  const sheetTop=par.getBoundingClientRect().top+insp.offsetTop;
  const zcBottom=wr.top+zoomCtrlEl.offsetTop+zoomCtrlEl.offsetHeight; /* dasar klaster (viewport, layout) */
  const lift=Math.max(0,zcBottom-sheetTop+10);
  zoomCtrlEl.style.transform=lift>0?`translateY(${-lift}px)`:'';
}

/* ---------- palette komponen + penggulung ---------- */
const palScroller=document.getElementById('palScroller');
const palPrev=document.getElementById('palPrev');
const palNext=document.getElementById('palNext');
const palProg=document.getElementById('palProg');
const palProgBar=document.getElementById('palProgBar');
const ORDER=['SWITCH','PULSE','AND','OR','NOT','XOR','XNOR','NAND','NOR','LAMP'];

function palMax(){return mobileMode()?palScroller.scrollWidth-palScroller.clientWidth:palScroller.scrollHeight-palScroller.clientHeight;}
function palPos(){return mobileMode()?palScroller.scrollLeft:palScroller.scrollTop;}
function palSet(v){if(mobileMode())palScroller.scrollLeft=v;else palScroller.scrollTop=v;}
function palScrollBy(dv){
  try{
    if(mobileMode())palScroller.scrollBy({left:dv,behavior:'smooth'});
    else palScroller.scrollBy({top:dv,behavior:'smooth'});
  }catch(_){
    if(mobileMode())palScroller.scrollLeft+=dv;else palScroller.scrollTop+=dv;
  }
}
function updatePalScrollUI(){
  const max=palMax(), pos=palPos();
  const has=max>4;
  palPrev.classList.toggle('vis',has&&pos>4);
  palNext.classList.toggle('vis',has&&pos<max-4);
  if(!mobileMode()){palProg.style.visibility='hidden';return;}
  palProg.style.visibility=has?'visible':'hidden';
  if(has){
    const trackW=palProg.clientWidth||1;
    const bw=Math.max(28,trackW*palScroller.clientWidth/Math.max(1,palScroller.scrollWidth));
    palProgBar.style.width=bw+'px';
    palProgBar.style.transform=`translateX(${(pos/max)*(trackW-bw)}px)`;
  }
}
palScroller.addEventListener('scroll',updatePalScrollUI,{passive:true});
palScroller.addEventListener('wheel',e=>{
  if(mobileMode()&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){
    e.preventDefault();palScroller.scrollLeft+=e.deltaY;
  }
},{passive:false});
palPrev.addEventListener('click',()=>palScrollBy(-palScroller.clientWidth*0.65));
palNext.addEventListener('click',()=>palScrollBy(palScroller.clientWidth*0.65));

function miniSymbol(type){
  if(type==='SWITCH')return `<svg viewBox="-3 -2 64 58" class="msvg"><rect class="mb" x="0" y="0" width="46" height="52" rx="3"/><line class="mt" x1="17" y1="12" x2="17" y2="40"/><circle class="mk" cx="17" cy="14" r="7.5"/><text class="ml" x="34" y="19">1</text><text class="ml" x="34" y="45">0</text><line class="mb2" x1="46" y1="26" x2="56" y2="26"/></svg>`;
  if(type==='PULSE')return `<svg viewBox="-3 -2 64 58" class="msvg"><rect class="mb" x="0" y="0" width="46" height="52" rx="3"/><path class="mw" d="M8 34 h6 V18 h7 v16 h7 V18 h7 v16 h3"/><text class="ml" x="23" y="47" font-size="10">Hz</text><line class="mb2" x1="46" y1="26" x2="56" y2="26"/></svg>`;
  if(type==='LAMP')return `<svg viewBox="-4 2 50 34" class="msvg"><line class="mb2" x1="0" y1="18" x2="8" y2="18"/><circle class="mc" cx="21" cy="18" r="12.5"/><line class="mx" x1="14.7" y1="11.7" x2="27.3" y2="24.3"/><line class="mx" x1="14.7" y1="24.3" x2="27.3" y2="11.7"/></svg>`;
  const s=SYM[type];
  return `<svg viewBox="-13 -5 88 72" class="msvg">
    ${s.extra?`<path class="mbody" fill="none" d="${s.extra}"/>`:''}
    <path class="mbody" d="${s.body}"/>
    ${s.bubble?`<circle class="mbody" cx="${s.bubble[0]}" cy="${s.bubble[1]}" r="5"/>`:''}
  </svg>`;
}
function buildPalette(){
  const list=document.getElementById('palList');
  ORDER.forEach(t=>{
    const d=document.createElement('div');
    d.className='pal-item';
    d.innerHTML=`<span class="pal-sym">${miniSymbol(t)}</span><span class="pal-name">${TYPES[t].name}</span>`;
    d.addEventListener('pointerdown',e=>palItemDown(e,t,d));
    list.appendChild(d);
  });
}

/* mesin gestur palette: mouse = seret langsung; sentuh =
   usap menggulir, tekan lama / tarik di ujung = angkat, ketuk = taruh */
let palAct=null, ghost=null;
function makeGhost(type){
  removeGhost();
  ghost=document.createElement('div');
  ghost.className='drag-ghost';
  ghost.innerHTML=`<span class="pal-sym">${miniSymbol(type)}</span><span class="g-name">${TYPES[type].name}</span>`;
  document.body.appendChild(ghost);
}
function removeGhost(){if(ghost){ghost.remove();ghost=null;}}
function moveGhost(x,y){if(ghost){ghost.style.left=x+'px';ghost.style.top=y+'px';}}
function palItemDown(e,t,item){
  e.preventDefault();
  if(e.pointerType==='mouse'){
    if(e.button!==0)return;
    item.classList.add('press');
    palAct={kind:'mouse',type:t,pid:e.pointerId,sx:e.clientX,sy:e.clientY,moved:false,ghostOn:false,el:item};
    return;
  }
  item.classList.add('press');
  palAct={kind:'touch',type:t,pid:e.pointerId,sx:e.clientX,sy:e.clientY,lx:e.clientX,ly:e.clientY,
    scroll0:palPos(),axis:mobileMode()?'x':'y',mode:'pending',moved:false,ghostOn:false,el:item,
    timer:setTimeout(()=>{
      if(palAct&&palAct.mode==='pending')palPickup(palAct.lx,palAct.ly);
    },380)};
}
function palPickup(x,y){
  const a=palAct;if(!a)return;
  clearTimeout(a.timer);a.timer=null;
  a.mode='drag';a.ghostOn=true;
  if(navigator.vibrate){try{navigator.vibrate(14);}catch(_){}}
  makeGhost(a.type);moveGhost(x,y);
}
function palItemMove(e){
  const a=palAct;
  if(!a||a.pid!==e.pointerId)return;
  a.lx=e.clientX;a.ly=e.clientY;
  const dx=e.clientX-a.sx, dy=e.clientY-a.sy;
  if(a.kind==='mouse'){
    if(!a.moved&&Math.hypot(dx,dy)>6){a.moved=true;a.ghostOn=true;makeGhost(a.type);}
    if(a.ghostOn)moveGhost(e.clientX,e.clientY);
    return;
  }
  if(a.mode==='pending'){
    if(Math.hypot(dx,dy)>7){
      const along=a.axis==='x'?Math.abs(dx):Math.abs(dy);
      const cross=a.axis==='x'?Math.abs(dy):Math.abs(dx);
      if(along>=cross){
        a.mode='scroll';clearTimeout(a.timer);a.timer=null;
      }else{palPickup(e.clientX,e.clientY);return;} /* tarik melintang = langsung angkat komponen (tanpa harus tahan dulu) */
    }else return;
  }
  if(a.mode==='scroll'){
    const delta=a.axis==='x'?dx:dy;
    const max=palMax();
    const target=a.scroll0-delta;
    const over=target<0?-target:(target>max?target-max:0);
    if(over>30){palPickup(e.clientX,e.clientY);return;}
    palSet(clamp(target,0,Math.max(0,max)));
    return;
  }
  if(a.mode==='drag')moveGhost(e.clientX,e.clientY);
}
function palItemUp(e){
  const a=palAct;
  /* PERBAIKAN v1.3.2: syarat tadinya tautologi (a.pid===pid || a.pid!==pid)
     sehingga fungsi selalu keluar awal dan komponen tak pernah ditaruh */
  if(!a||a.pid!==e.pointerId)return;
  clearTimeout(a.timer);
  a.el.classList.remove('press');
  palAct=null;
  if(a.ghostOn){
    removeGhost();
    if(isOverCanvas(e.clientX,e.clientY))placeFromPalette(a.type,e.clientX,e.clientY);
    return;
  }
  if(!a.moved&&a.mode!=='scroll')placeFromPalette(a.type,null,null);  // ketukan singkat → taruh di tengah
}
function cancelPalAct(){
  if(!palAct)return;
  clearTimeout(palAct.timer);
  palAct.el.classList.remove('press');
  palAct=null;removeGhost();
}
function isOverCanvas(x,y){
  const r=wrap.getBoundingClientRect();
  return x>r.left&&x<r.right&&y>r.top&&y<r.bottom;
}
function placeFromPalette(type,cx,cy){
  const g=nodeGeom(type);
  let p;
  if(cx==null){
    const c=worldCenter();
    p={x:c.x-30+Math.random()*60,y:c.y-25+Math.random()*50};
  }else p=toWorld(cx,cy);
  /* kanvas tak terbatas: taruh persis di titik jatuh/ketuk (selalu terlihat) */
  addGate(type,p.x-g.w/2,p.y-g.h/2).then(nd=>{if(nd)select(nd,{silent:true});});
}

/* ---------- inspektur & tabel kebenaran ---------- */
const insBody=document.getElementById('insBody');
const insp=document.getElementById('inspector');
const sheetTitle=document.getElementById('sheetTitle');
function openSheet(){insp.style.transform='';insp.classList.add('open');syncInsExpand();syncCtrlLift();}
function closeSheet(){insp.classList.remove('open');syncInsExpand();syncCtrlLift();}
/* mobile: tarik pegangan ("-") di sheet-bar ke bawah untuk mengecilkan sheet —
   menggantikan tombol ✕ (disembunyikan di mobile sesuai permintaan).
   Lepas di atas ambang → sheet turun & menutup; kurang dari itu → memantul kembali. */
(function(){
  const bar=insp.querySelector('.sheet-bar');
  if(!bar)return;
  let drag=null;
  bar.addEventListener('pointerdown',e=>{
    if(!mobileMode()||!insp.classList.contains('open'))return;
    drag={id:e.pointerId,y0:e.clientY,dy:0};
    try{bar.setPointerCapture(e.pointerId);}catch(_){/* abaikan */}
  });
  bar.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id)return;
    drag.dy=Math.max(0,e.clientY-drag.y0); /* hanya ke bawah */
    if(drag.dy>0){insp.style.transition='none';insp.style.transform=`translateY(${drag.dy}px)`;}
  });
  function endDrag(e){
    if(!drag||e.pointerId!==drag.id)return;
    const dy=drag.dy;drag=null;
    insp.style.transition='';
    if(dy>72||dy>insp.offsetHeight*0.25){
      closeSheet(); /* animasi lanjut dari posisi jari ke bawah layar */
      setTimeout(()=>{if(!insp.classList.contains('open'))insp.style.transform='';},300);
    }else insp.style.transform=''; /* pantul kembali ke posisi terbuka */
  }
  bar.addEventListener('pointerup',endDrag);
  bar.addEventListener('pointercancel',endDrag);
})();
function syncInsExpand(){
  const show=mobileMode()?(!insp.classList.contains('open')&&!insp.classList.contains('collapsed'))
                         :insp.classList.contains('collapsed');
  document.getElementById('insExpand').style.display=show?'flex':'none';
}
document.getElementById('sheetClose').addEventListener('click',closeSheet);
document.getElementById('insToggle').addEventListener('click',function(){
  const c=insp.classList.toggle('collapsed');
  this.setAttribute('aria-expanded',String(!c));
  if(c&&mobileMode())closeSheet();
  syncInsExpand();
  setTimeout(layoutChrome,60);
});
document.getElementById('insExpand').addEventListener('click',()=>{
  insp.classList.remove('collapsed');
  document.getElementById('insToggle').setAttribute('aria-expanded','true');
  setTimeout(layoutChrome,60);
  if(mobileMode())openSheet();else syncInsExpand();
});
const IC_TRASH='<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6"/></svg>';
const GUIDE_HTML=`
<div class="guide">
  <div class="g-title">CARA PAKAI</div>
  <ol>
    <li><span class="no">01</span><span><b>Tarik</b> komponen dari panel ke kanvas — atau <b>ketuk</b> untuk menaruh di tengah.</span></li>
    <li><span class="no">02</span><span><b>Tarik garis</b> antar pin untuk menyambung.</span></li>
    <li><span class="no">03</span><span><b>Klik saklar</b> untuk mengirim sinyal 1.</span></li>
    <li><span class="no">04</span><span><b>Klik kanan / tekan lama</b> untuk menu: hapus · invert · <b>PROPERTIES</b> (khusus PULSE).</span></li>
    <li><span class="no">05</span><span><b>Klik gerbang</b> untuk tabel kebenaran.</span></li>
    <li><span class="no">06</span><span><b>Scroll / cubit</b> untuk zoom — seret area kosong untuk menggeser kanvas.</span></li>
    <li><span class="no">07</span><span><b>Muat contoh</b> dari menu CONTOH untuk mulai cepat. Rangkaian tersimpan otomatis.</span></li>
    <li><span class="no">08</span><span><b>Salah taruh / salah sambung?</b> Tekan tombol <b>↶ ↷</b> di kanan bawah — urungkan & ulangi langkah (desktop: Ctrl+Z / Ctrl+Y).</span></li>
    <li><span class="no">09</span><span><b>PULSE</b> membangkitkan denyut 0↔1 sendiri — atur <b>frekuensi &amp; duty cycle</b>-nya lewat menu klik kanan / tekan lama → <b>PROPERTIES</b> (dialog dua slider).</span></li>
  </ol>
</div>`;
function renderInspector(){
  /* ikon ‹ INSTRUKSI selalu disinkronkan (bug 2m: dulu ikon hanya ikut
     disetel lewat closeSheet saat init — setelah auto-close dihapus,
     chip tidak pernah muncul di mobile saat load fresh). */
  syncInsExpand();
  sheetTitle.textContent=selected?`INSTRUKSI — ${TYPES[selected.type].name}`:'INSTRUKSI';
  if(!selected){
    insBody.innerHTML=GUIDE_HTML;
    /* mobile: sheet TIDAK menutup sendiri saat kanvas kosong ditekan (deselect) —
       isi sheet cukup kembali ke panduan CARA PAKAI. Menutup sheet: tarik
       pegangan ("-") di sheet-bar ke bawah, atau chip ‹ INSTRUKSI. */
    return;
  }
  const t=selected.type;
  let html=`<div class="ins-head"><span class="ins-type">${TYPES[t].name}${selected.label!==TYPES[t].name?` · ${selected.label}`:''}</span><button class="btn btn-sm" id="insDel">${IC_TRASH}<span>HAPUS</span></button></div>`;
  if(t==='SWITCH'){
    html+=`<div class="ins-sec">
      <div class="ins-row"><span>STATUS</span><b id="swStat" class="${selected.on?'lit':''}">${selected.on?'1 (ON)':'0 (OFF)'}</b></div>
      <button class="btn wide" id="insTgl">ALIH SAKLAR</button>
      <p class="ins-note" style="margin-top:10px">Klik saklarnya langsung di kanvas juga bisa — satu ketukan berarti satu alihan. Menu tekan lama juga punya pilihan INVERT.</p>
    </div>`;
  }else if(t==='PULSE'){
    /* slider dipindah ke dialog PROPERTIES (menu klik kanan / tekan lama) —
       panel ini hanya menampilkan BESARNYA nilai frekuensi & duty cycle. */
    html+=`<div class="ins-sec">
      <div class="ins-row"><span>FREKUENSI</span><b id="puHz" class="lit">${fmtHz(selected.freq||2)}</b></div>
      <div class="ins-row"><span>DUTY CYCLE</span><b id="puDuty" class="lit">${fmtDuty(selected.duty!=null?selected.duty:50)}</b></div>
      <div class="ins-row"><span>KELUARAN</span><b id="puOut">${selected.out===1?'1 (TINGGI)':'0 (RENDAH)'}</b></div>
      <p class="ins-note" style="margin-top:10px">Keluaran otomatis bergantian 0↔1. Atur <b>frekuensi &amp; duty cycle</b> lewat menu <b>klik kanan / tekan lama → PROPERTIES</b> (dialog dua slider).</p>
    </div>`;
  }else if(t==='LAMP'){
    const v=selected.inVals[0];
    html+=`<div class="ins-sec">
      <div class="ins-row"><span>KEADAAN</span><b id="lampStat" class="${v?'lit':''}">${v?'MENYALA (1)':'PADAM (0)'}</b></div>
      <p class="ins-note">Lampu menyala kuning — inti membara, halo cahaya berdenyut, dan jari-jari sinar berkedip — ketika pin masukannya menerima sinyal 1.</p>
    </div>`;
  }else{
    const n=TYPES[t].inputs;
    let head='';for(let i=0;i<n;i++)head+=`<th>${String.fromCharCode(65+i)}</th>`;
    html+=`<div class="ins-eq">${META.eq[t]||''}</div><table class="truth"><thead><tr>${head}<th>Q</th></tr></thead><tbody>`;
    (META.truth[t]||[]).forEach(row=>{ /* baris tabel kebenaran dihitung SERVER */
      const bits=row.slice(0,n),out=row[n];
      const act=bits.every((b,k)=>b===selected.inVals[k])?' class="act"':'';
      html+=`<tr data-bits="${bits}"${act}>${bits.map(b=>`<td>${b}</td>`).join('')}<td class="out">${out}</td></tr>`;
    });
    html+=`</tbody></table><p class="ins-note">Baris bertanda mengikuti masukan aktif saat ini — klik saklar dan lihat barisnya berpindah.</p>`;
  }
  insBody.innerHTML=html;
  document.getElementById('insDel').addEventListener('click',()=>deleteNode(selected));
  const tg=document.getElementById('insTgl');
  if(tg)tg.addEventListener('click',()=>toggleSwitch(selected));
  syncCtrlLift(); /* tinggi sheet bisa berubah — posisi ikon kontrol disesuaikan */
}
function refreshInspectorLive(){
  if(!selected)return;
  if(selected.type==='LAMP'){
    const s=insBody.querySelector('#lampStat');
    if(s){const v=selected.inVals[0];s.textContent=v?'MENYALA (1)':'PADAM (0)';s.classList.toggle('lit',v===1);}
    return;
  }
  if(selected.type==='SWITCH'){
    const s=insBody.querySelector('#swStat');
    if(s){s.textContent=selected.on?'1 (ON)':'0 (OFF)';s.classList.toggle('lit',selected.on);}
    return;
  }
  if(selected.type==='PULSE'){
    const s=insBody.querySelector('#puOut');
    if(s){s.textContent=selected.out===1?'1 (TINGGI)':'0 (RENDAH)';s.classList.toggle('lit',selected.out===1);}
    return;
  }
  insBody.querySelectorAll('tr[data-bits]').forEach(tr=>{
    const bits=tr.dataset.bits.split(',').map(Number);
    tr.classList.toggle('act',bits.every((b,i)=>b===selected.inVals[i]));
  });
}

/* ---------- preset contoh (dibangun oleh server) ---------- */
function loadPreset(key){
  send('load_preset',{key}).then(res=>{
    if(!res.graph)return;
    /* CATATAN: jangan clearTimeline di sini — playTimeline (di send)
       baru saja menjadwalkan event & tick lanjutan; menghapusnya
       justru mematikan osilator. */
    rebuildAll(res.graph);
    const p=(META.presets&&META.presets[key])||{name:key};
    const note=key==='sr'?' — klik saklar S untuk mencoba ingatan rangkaian.'
      :key==='osc'?' — pulsa akan berdenyut sendiri.':' — klik saklarnya.';
    toast(`Contoh "${p.name}" dimuat${note}`);
  });
}

/* ---------- UI kecil: status, toast, tombol ---------- */
const statCounts=document.getElementById('statCounts');
const chipCounts=document.getElementById('chipCounts');
const statDelay=document.getElementById('statDelay');
const toastEl=document.getElementById('toast');
let toastT=null;
function toast(msg){
  toastEl.textContent=msg;
  toastEl.classList.add('show');
  clearTimeout(toastT);
  toastT=setTimeout(()=>toastEl.classList.remove('show'),2400);
}
function refreshStats(){
  const s=`GERBANG ${pad(gates.size)} · KABEL ${pad(wires.size)}`;
  statCounts.textContent=s;chipCounts.textContent=s;
}
function updateEmptyHint(){hintG.style.display=gates.size?'none':'block';}

document.querySelectorAll('.seg button').forEach(b=>{
  b.addEventListener('click',()=>{
    document.querySelectorAll('.seg button').forEach(x=>x.classList.remove('act'));
    b.classList.add('act');
    speedF=parseFloat(b.dataset.f);
    document.documentElement.style.setProperty('--flowd',(0.5*speedF).toFixed(2)+'s');
    statDelay.textContent=`DELAY ~${Math.round(85*speedF)}MS`;
  });
});
document.getElementById('presetSel').addEventListener('change',e=>{
  const v=e.target.value;e.target.value='';
  if(v)loadPreset(v);
});
const clearBtn=document.getElementById('clearBtn');
let armT=null;
clearBtn.addEventListener('click',()=>{
  const lab=clearBtn.querySelector('span');
  if(armT){
    clearTimeout(armT);armT=null;
    clearBtn.classList.remove('armed');lab.textContent='BERSIHKAN';
    clearAll();toast('Kanvas dibersihkan');
  }else{
    clearBtn.classList.add('armed');lab.textContent='YAKIN?';
    armT=setTimeout(()=>{armT=null;clearBtn.classList.remove('armed');lab.textContent='BERSIHKAN';},2200);
  }
});
document.addEventListener('keydown',e=>{
  if(/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!e.shiftKey){e.preventDefault();undo();return;}
  if((e.ctrlKey||e.metaKey)&&(e.key.toLowerCase()==='y'||(e.shiftKey&&e.key.toLowerCase()==='z'))){e.preventDefault();redo();return;}
  if(e.key==='Delete'||e.key==='Backspace'){if(selected)deleteNode(selected);}
  if(e.key==='Escape'){closeMenu();cancelPalAct();cancelGestures();clearSelection();}
});
window.addEventListener('resize',()=>{layoutChrome();closeMenu();updatePalScrollUI();syncInsExpand();syncCtrlLift();});

/* ---------- mulai ---------- */
buildPalette();
applyView();
layoutChrome();
renderInspector();
refreshStats();
updatePalScrollUI();
requestAnimationFrame(updatePalScrollUI);
/* bila graph pemulihan memuat osilator PULSE, mulai rantai tick agar
   denyut langsung dianimasikan (respons /api/session tidak membawa timeline) */
function kickClock(){
  if([...gates.values()].some(n=>n.type==='PULSE')){
    post('/api/tick',{circuit:CID}).then(res=>{
      if(res.horizon)HORIZON=res.horizon;
      LAST_MORE=!!res.hasMore;
      playTimeline(res.events||[]);
    }).catch(()=>{});
  }
}
/* sesi: pulihkan rangkaian terakhir dari server (SQLite) */
(async()=>{
  try{
    const s=await post('/api/session',{circuit:localStorage.getItem(CID_KEY)||null});
    CID=s.circuitId;
    try{localStorage.setItem(CID_KEY,CID);}catch(_){/* abaikan */}
    if(s.meta)META=Object.assign(META,s.meta);
    const hasG=s.graph&&s.graph.nodes&&s.graph.nodes.length;
    rebuildAll(s.graph||{nodes:[],wires:[]},!!hasG);
    if(hasG)kickClock();
    if(hasG)setTimeout(()=>toast('Rangkaian terakhir dipulihkan dari server (SQLite).'),900);
  }catch(err){
    toast('Tidak dapat menghubungi server simulasi Python — '+err.message);
  }
  setTimeout(()=>toast('Selamat datang di LogicaLo fullstack — mesin simulasi kini berjalan di server Python; kirim sinyal 1 dan lihat pulsa merambat.'),400);
})();
