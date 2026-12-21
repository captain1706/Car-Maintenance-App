// Car Tracker UI. Data comes from Store (offline cache + PocketBase sync).
import { CONFIG } from "./config.js";
import { CARS, CAR_KEYS } from "./cars.js";
import { Store } from "./store.js";
import { newRecordId } from "./pb.js";
import { inspectBackup, importBackup, buildBackup } from "./importer.js";

const store = new Store();
const $ = id => document.getElementById(id);

/* ================= HELPERS ================= */
function pad(n){ return String(n).padStart(2,"0"); }
function localISO(d){ return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()); }
function todayISO(){ return localISO(new Date()); }
// Parse YYYY-MM-DD as a LOCAL date (new Date("YYYY-MM-DD") is UTC and can show the previous day)
function parseDate(s){ const p = String(s).split("-").map(Number); return new Date(p[0], (p[1]||1)-1, p[2]||1); }
function addMonths(d, m){ const nd = new Date(d.getTime()); nd.setMonth(nd.getMonth()+m); return nd; }
function fmtDate(d){ return d ? d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : "—"; }
function dayLabel(s){
  const d = parseDate(s), same = d.getFullYear()===new Date().getFullYear();
  return d.toLocaleDateString('en-US', same ? {weekday:'short',month:'short',day:'numeric'} : {weekday:'short',month:'short',day:'numeric',year:'numeric'});
}
function monthLabel(mk){ return new Date(Number(mk.slice(0,4)), Number(mk.slice(5,7))-1, 1).toLocaleDateString('en-US',{month:'long',year:'numeric'}); }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function hasNum(v){ return v!==null && v!==undefined && v!=="" && !isNaN(Number(v)); }
function fmtMi(v){ return Number(v).toLocaleString(); }
function money(n){ return "$"+Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); }
function partsTotal(parts){ return (parts||[]).reduce((s,p)=>s+(Number(p.cost)||0),0); }
function timeAgo(ms){
  if(!ms) return "never";
  const s = Math.round((Date.now()-ms)/1000);
  if(s<60) return "just now";
  if(s<3600) return Math.round(s/60)+" min ago";
  if(s<86400) return Math.round(s/3600)+" h ago";
  return fmtDate(new Date(ms));
}
let toastTimer;
function toast(msg, ms){
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(()=>t.classList.remove('show'), ms||2400);
}
function setPills(id, val){ document.querySelectorAll('#'+id+' .pill[data-v]').forEach(b=>b.classList.toggle('active', b.dataset.v===val)); }
function lsGet(k, d){ try{ const v = localStorage.getItem(k); return v===null ? d : v; }catch(e){ return d; } }
function lsSet(k, v){ try{ localStorage.setItem(k, v); }catch(e){} }
const CHEV = '<svg class="chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/></svg>';

/* ================= STATE ================= */
let view = store.view();
let active = CARS[lsGet(CONFIG.storageKeys.active, "jetta")] ? lsGet(CONFIG.storageKeys.active, "jetta") : CAR_KEYS[0];
let currentTab = "dashboard";
let currentFilter = "All";
let editId = null;          // id of the entry being edited
let lastOdoKey = "";
let odoDirty = false, notesDirty = false; // don't overwrite what's being typed when a sync lands

function setActive(id){ active = id; lsSet(CONFIG.storageKeys.active, id); odoDirty = notesDirty = false; }
function car(){ return CARS[active]; }
function cdata(){ return view.cars[active]; }
function curOdo(){ const m = cdata().status.mileage; return hasNum(m) ? Number(m) : null; }
function findEntry(carId, id){ return view.cars[carId].log.find(e=>e.id===id); }
function toolById(id){ return view.tools.find(t=>t.id===id); }
function toolNames(ids){ return (ids||[]).map(toolById).filter(Boolean).map(t=>t.name); }
function toolCarsLabel(t){
  if(t.allCars) return CAR_KEYS.length>2 ? "All cars" : "Both cars";
  return t.cars.map(k=>CARS[k].short).join(", ") || "No car";
}
function toolShares(t){ return Math.max(1, t.cars.length); }
// Shared tools appear on the timeline and in costs on the day they were bought.
function toolAppliesTo(t, ids){ return t.cars.some(k=>ids.includes(k)); }
function accentOf(id){ return CARS[id][resolvedTheme()].accent; }

/* ================= THEME ================= */
const THEME_KEY = CONFIG.storageKeys.theme;
function themePref(){ return lsGet(THEME_KEY, "auto"); }
function resolvedTheme(){
  const p = themePref();
  if(p==="auto") return (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? "dark" : "light";
  return p;
}
function setThemePref(p){ lsSet(THEME_KEY, p); render(); }
function applyTheme(){
  const t = resolvedTheme(), root = document.documentElement;
  root.dataset.theme = t;
  const pal = CARS[active][t];
  Object.keys(pal).forEach(k=>root.style.setProperty('--'+k, pal[k]));
  $('themeColor').setAttribute('content', pal.hbg);
  $('themeBtn').innerHTML = t==="dark" ? SUN : MOON;
  setPills('themePills', themePref());
}
if(window.matchMedia){
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const onChange = ()=>{ if(themePref()==="auto") render(); };
  if(mq.addEventListener) mq.addEventListener('change', onChange); else if(mq.addListener) mq.addListener(onChange);
}

/* ================= COMPUTE ================= */
function compute(it, curMiles, curDate){
  const log = cdata().log;
  const entries = log.filter(l=>l.item===it.name)
    .sort((a,b)=> parseDate(a.date)-parseDate(b.date) || (Number(a.mileage)||0)-(Number(b.mileage)||0));
  if(entries.length===0){
    return {lastDate:null,lastMiles:null,nextDate:null,nextMiles:null,status:"NEEDS LOG"};
  }
  const last = entries[entries.length-1];
  const lastDate = parseDate(last.date);
  const lastMiles = hasNum(last.mileage) ? Number(last.mileage) : null;
  const nextDate = it.mo ? addMonths(lastDate, it.mo) : null;
  const nextMiles = (it.mi && lastMiles!==null) ? lastMiles + it.mi : null;
  const haveOdo = curMiles!==null;

  const overdue = (nextDate && curDate>=nextDate) || (nextMiles!==null && haveOdo && curMiles>=nextMiles);
  const soonMonths = (it.mo && it.mo>=12) ? 2 : 1;
  const soon = (nextDate && curDate>=addMonths(nextDate,-soonMonths)) ||
               (nextMiles!==null && haveOdo && curMiles>=nextMiles-1000);
  let s = "OK";
  if(overdue) s = "OVERDUE"; else if(soon) s = "DUE SOON";
  return {lastDate,lastMiles,nextDate,nextMiles,status:s};
}
function badgeClass(s){ return {OVERDUE:"badge-red","DUE SOON":"badge-yellow",OK:"badge-green","NEEDS LOG":"badge-grey"}[s]; }
function statusLabel(s){ return {OVERDUE:"Overdue","DUE SOON":"Due soon",OK:"On track","NEEDS LOG":"Needs first log"}[s]; }

/* ================= ODOMETER ================= */
function odoHTML(n){
  const v = n===null ? null : Math.max(0, Math.min(999999, Math.floor(n)));
  const s = v===null ? "000000" : String(v).padStart(6,"0");
  let lead = v===null ? 6 : s.search(/[1-9]/);
  if(lead===-1) lead = 5;
  const roll = (active+":"+v) !== lastOdoKey;
  lastOdoKey = active+":"+v;
  return `<div class="odo${roll?' roll':''}" aria-label="${v===null?'Odometer not set':fmtMi(v)+' miles'}">` +
    s.split("").map((ch,i)=>`<span class="od${i<lead?' dim':''}${i===3?' sep':''}" style="--i:${i}"><b>${v===null?'–':ch}</b></span>`).join("") + `</div>`;
}

/* ================= RENDER ================= */
function render(){
  view = store.view();
  applyTheme();
  const c = car(), d = cdata();
  document.querySelectorAll('#carSwitch button').forEach(b=>b.classList.toggle('active', b.dataset.car===active));

  const odo = curOdo();
  const curDate = parseDate(d.status.date || todayISO());
  const ae = document.activeElement;
  if(!odoDirty && ae!==$('curMileage') && ae!==$('curDate')){
    $('curMileage').value = odo===null ? "" : odo;
    $('curDate').value = d.status.date || todayISO();
  }
  $('hCar').textContent = c.title;
  $('subtitle').textContent = odo===null ? "Odometer not set" : fmtMi(odo)+" mi, as of "+fmtDate(curDate);
  $('odoHint').classList.toggle('hidden', odo!==null);

  const results = c.items.map((it,i)=>({it, i, r:compute(it, odo, curDate)}));
  const counts = {OVERDUE:0,"DUE SOON":0,OK:0,"NEEDS LOG":0};
  results.forEach(x=>counts[x.r.status]++);

  $('hero').innerHTML = odoHTML(odo) +
    `<div class="hero-cap">${odo===null?'Add your odometer reading below':'miles, as of '+fmtDate(curDate)}</div>` +
    `<div class="hero-stat">
      <span><i style="background:var(--red-tx)"></i>${counts.OVERDUE} overdue</span>
      <span><i style="background:var(--yel-tx)"></i>${counts["DUE SOON"]} due soon</span>
      <span><i style="background:var(--grn-tx)"></i>${counts.OK} on track</span>
    </div>`;

  $('summaryGrid').innerHTML = `
    <div class="summary-tile tile-red"><div class="n">${counts.OVERDUE}</div><div class="l">Overdue</div></div>
    <div class="summary-tile tile-yellow"><div class="n">${counts["DUE SOON"]}</div><div class="l">Due soon</div></div>
    <div class="summary-tile tile-green"><div class="n">${counts.OK}</div><div class="l">On track</div></div>
    <div class="summary-tile tile-grey"><div class="n">${counts["NEEDS LOG"]}</div><div class="l">Needs first log</div></div>`;

  const attn = results.filter(x=>x.r.status==="OVERDUE"||x.r.status==="DUE SOON")
    .sort((a,b)=> (a.r.status==="OVERDUE"?0:1) - (b.r.status==="OVERDUE"?0:1));
  $('attentionList').innerHTML = attn.length ? attn.map(x=>itemHTML(x)).join("") :
    `<p style="margin:0;">Nothing urgent right now.</p>`;

  if(!notesDirty && ae!==$('carNotes')) $('carNotes').value = d.notes || "";

  // schedule
  const sn = $('scheduleNote');
  if(c.note || c.link){
    sn.innerHTML = esc(c.note) + (c.link ? ` <a href="${esc(c.link.href)}" target="_blank" rel="noopener">${esc(c.link.text)}</a>` : "");
    sn.classList.remove('hidden');
  } else sn.classList.add('hidden');
  const cats = ["All", ...new Set(c.items.map(i=>i.cat))];
  if(!cats.includes(currentFilter)) currentFilter = "All";
  $('filterBar').innerHTML = cats.map(x=>
    `<button class="pill${x===currentFilter?' active':''}" data-cat="${esc(x)}">${esc(x)}</button>`).join("");
  const filtered = currentFilter==="All" ? results : results.filter(x=>x.it.cat===currentFilter);
  $('scheduleList').innerHTML = filtered.map(x=>itemHTML(x)).join("");

  // log form
  const sel = $('logItem');
  const prev = sel.value;
  sel.innerHTML = c.items.map(it=>`<option>${esc(it.name)}</option>`).join("") + `<option value="__other">Other (custom)...</option>`;
  if(prev && [...sel.options].some(o=>o.value===prev)) sel.value = prev;
  $('logCustom').classList.toggle('hidden', sel.value!=="__other");
  if(!$('logDate').value) $('logDate').value = todayISO();

  renderToolPick();
  renderTools();
  renderHistory();
  renderTimeline();
  renderCosts();
  renderBackupInfo();
  renderSync();
  showTab(currentTab);
  document.documentElement.style.setProperty('--hh', document.querySelector('header').offsetHeight+'px');
}

function itemHTML(x){
  const it = x.it, r = x.r;
  let remain = "";
  if(r.nextMiles!==null && curOdo()!==null){
    const left = r.nextMiles - curOdo();
    remain = left>=0 ? ` (${fmtMi(left)} mi left)` : ` (${fmtMi(-left)} mi over)`;
  }
  const every = (it.mi ? fmtMi(it.mi)+" mi or " : "") + it.mo + " mo";
  return `<div class="item">
    <div class="top">
      <div>
        <div class="name">${esc(it.name)}</div>
        <div class="meta"><span>${esc(it.cat)}</span><span>Every ${every}</span></div>
      </div>
      <span class="badge ${badgeClass(r.status)}">${statusLabel(r.status)}</span>
    </div>
    <div class="due">
      <span><span class="muted">Last</span> ${fmtDate(r.lastDate)}${r.lastMiles!==null?' at '+fmtMi(r.lastMiles)+' mi':''}</span>
      <span><span class="muted">Next</span> ${r.nextDate?fmtDate(r.nextDate):'—'}${r.nextMiles!==null?' at '+fmtMi(r.nextMiles)+' mi':''}${remain}</span>
    </div>
    ${it.note?`<div class="note">${esc(it.note)}</div>`:''}
    <div class="actions"><span class="diy">${esc(it.who)}</span><button class="logit" data-i="${x.i}">Log it</button></div>
  </div>`;
}

function fileIcon(t){ return (t||"").startsWith("image/") ? "🖼" : "📄"; }
function renderHistory(){
  const log = cdata().log;
  const sorted = log.slice().sort((a,b)=> parseDate(b.date)-parseDate(a.date));
  $('logHistory').innerHTML = sorted.map(l=>{
    const svc = Number(l.cost)||0, pt = partsTotal(l.parts), tot = svc+pt;
    const costLine = tot>0 ? `<div class="meta" style="color:var(--text);">${svc>0?'<span>Service '+money(svc)+'</span>':''}${pt>0?'<span>Parts '+money(pt)+'</span>':''}<span><b>Total ${money(tot)}</b></span></div>` : "";
    const partsLine = (l.parts&&l.parts.length) ? `<div class="small" style="margin-top:3px;">${l.parts.map(p=>esc(p.name||'Part')+(Number(p.cost)?' '+money(p.cost):'')).join(', ')}</div>` : "";
    const tn = toolNames(l.tools);
    const toolsLine = tn.length ? `<div class="small" style="margin-top:3px;">Tools used: ${tn.map(esc).join(', ')}</div>` : "";
    const filesLine = (l.files&&l.files.length) ? `<div class="chips">${l.files.map(f=>`<button class="chip fopen" data-fid="${esc(f.id)}">${fileIcon(f.type)} ${esc(f.name)}</button>`).join("")}</div>` : "";
    return `<div class="log-entry">
      <div style="min-width:0;">
        <b>${esc(l.item)}</b>
        <div class="meta"><span>${fmtDate(parseDate(l.date))}</span>${hasNum(l.mileage)?'<span>'+fmtMi(l.mileage)+' mi</span>':''}<span>${esc(l.type)}</span></div>
        ${costLine}${partsLine}${toolsLine}
        ${l.notes?`<div class="small" style="margin-top:3px;">${esc(l.notes)}</div>`:''}
        ${filesLine}
      </div>
      <div class="btns"><button class="edit" data-id="${esc(l.id)}">Edit</button><button class="del" data-id="${esc(l.id)}">Delete</button></div>
    </div>`;
  }).join("") || `<p style="margin:0;">No entries yet. Add your first service above.</p>`;
}

/* ================= TIMELINE ================= */
let tlView = "moments", tlCar = "all", tlOnlyFiles = false, tlUrls = [], tlObs = null;
function tileHTML(f, id, e){
  const cap = esc(e.item+" ("+fmtDate(parseDate(e.date))+", "+CARS[id].short+")");
  if((f.type||"").startsWith("image/"))
    return `<button class="tile" data-fid="${esc(f.id)}" data-img="1" data-name="${esc(f.name)}" data-cap="${cap}"><img class="tl-thumb" data-fid="${esc(f.id)}" alt=""></button>`;
  return `<button class="tile file" data-fid="${esc(f.id)}" data-img="0"><span class="fi">📄</span><span>${esc(f.name)}</span></button>`;
}
function renderTimeline(){
  setPills('tlViewPills', tlView);
  setPills('tlCarPills', tlCar);
  $('tlFilesPill').classList.toggle('active', tlOnlyFiles);
  $('tlFilesPill').classList.toggle('hidden', tlView==="photos");

  const ids = tlCar==="all" ? CAR_KEYS : [tlCar];
  let items = [];
  ids.forEach(id=>view.cars[id].log.forEach(e=>items.push({e:e, id:id})));
  if(tlView==="moments" && !tlOnlyFiles){
    view.tools.forEach(t=>{ if(t.date && toolAppliesTo(t, ids)) items.push({tool:t, e:{date:t.date, id:"t"+t.id, client_updated:t.client_updated}}); });
  }
  const isImg = f => (f.type||"").startsWith("image/");
  if(tlView==="photos") items = items.filter(x=>(x.e.files||[]).some(isImg));
  else if(tlOnlyFiles) items = items.filter(x=>(x.e.files||[]).length);
  items.sort((a,b)=> parseDate(b.e.date)-parseDate(a.e.date) || (b.e.client_updated||0)-(a.e.client_updated||0) || b.e.id.localeCompare(a.e.id));

  let html = "";
  if(tlView==="photos"){
    // Google Photos style: month, then day, then a tight grid of square photos
    let curMonth = "", curDay = "", open = false;
    items.forEach(x=>{
      const e = x.e, mk = e.date.slice(0,7);
      if(mk!==curMonth){ if(open) html += `</div>`; open = false; curMonth = mk; curDay = ""; html += `<div class="tl-month">${monthLabel(mk)}</div>`; }
      if(e.date!==curDay){ if(open) html += `</div>`; curDay = e.date; html += `<div class="ph-day">${dayLabel(e.date)}</div><div class="ph-grid">`; open = true; }
      (e.files||[]).filter(isImg).forEach(f=>{
        html += tileHTML(f, x.id, e).replace('</button>', `<span class="cdot" style="background:${accentOf(x.id)}"></span></button>`);
      });
    });
    if(open) html += `</div>`;
  } else {
    let curMonth = "", open = false;
    items.forEach(x=>{
      const e = x.e, id = x.id, mk = e.date.slice(0,7);
      if(mk!==curMonth){ if(open) html += `</div>`; curMonth = mk; html += `<div class="tl-month">${monthLabel(mk)}</div><div class="tl-group">`; open = true; }
      if(x.tool){ html += toolMomentHTML(x.tool); return; }
      const svc = Number(e.cost)||0, pt = partsTotal(e.parts), tot = svc+pt;
      const files = e.files||[];
      const n = Math.min(3, files.length);
      const photos = files.length ? `<div class="mm-photos n${n}">${files.map(f=>tileHTML(f, id, e)).join("")}</div>` : "";
      html += `<article class="mm${files.length?'':' plain'}" style="--dot:${accentOf(id)}">
        ${photos}
        <div class="mm-body">
          <div class="mm-top"><span class="mm-dot" style="background:${accentOf(id)}"></span><span>${dayLabel(e.date)}</span><span>${CARS[id].short}</span></div>
          <h3 class="mm-title">${esc(e.item)}</h3>
          <div class="mm-meta">${hasNum(e.mileage)?'<span>'+fmtMi(e.mileage)+' mi</span>':''}<span>${esc(e.type)}</span>${tot>0?'<span class="amt">'+money(tot)+'</span>':''}</div>
          ${(e.parts&&e.parts.length)||toolNames(e.tools).length?`<div class="mm-parts">${(e.parts||[]).map(p=>`<span>${esc(p.name||'Part')}${Number(p.cost)?' '+money(p.cost):''}</span>`).join("")}${toolNames(e.tools).map(n=>`<span>🔧 ${esc(n)}</span>`).join("")}</div>`:''}
          ${e.notes?`<div class="mm-notes">${esc(e.notes)}</div>`:''}
          <div class="mm-actions"><button class="tl-edit" data-car="${id}" data-id="${esc(e.id)}">${files.length?'Edit':'Edit or add a receipt'}</button></div>
        </div>
      </article>`;
    });
    if(open) html += `</div>`;
  }
  $('tlList').innerHTML = html ||
    `<div class="card empty"><b>${tlView==="photos"?"No photos yet":(tlOnlyFiles?"No entries with photos":"Nothing logged yet")}</b><p style="margin:0;">${tlView==="photos"||tlOnlyFiles?"Open the Log tab and attach a receipt or a photo of your parts to an entry.":"Add a service in the Log tab and it will appear here."}</p></div>`;
  loadThumbs();
}
function toolMomentHTML(t){
  const dots = t.cars.map(k=>`<span class="mm-dot" style="background:${accentOf(k)}"></span>`).join("");
  return `<article class="mm plain" style="--dot:var(--muted)">
    <div class="mm-body">
      <div class="mm-top"><span class="mm-dots">${dots}</span><span>${dayLabel(t.date)}</span><span>Shared tool</span></div>
      <h3 class="mm-title">Bought: ${esc(t.name)}</h3>
      <div class="mm-meta"><span>${esc(toolCarsLabel(t))}</span>${Number(t.cost)?'<span class="amt">'+money(t.cost)+'</span>':''}</div>
      ${t.notes?`<div class="mm-notes">${esc(t.notes)}</div>`:''}
      <div class="mm-actions"><button class="tool-edit" data-id="${esc(t.id)}">Edit</button></div>
    </div>
  </article>`;
}
function loadThumbs(){
  tlUrls.forEach(u=>URL.revokeObjectURL(u)); tlUrls = [];
  if(tlObs){ tlObs.disconnect(); tlObs = null; }
  const imgs = [...document.querySelectorAll('#tlList img.tl-thumb')];
  const load = async img=>{
    try{
      const b = await store.getThumb(img.dataset.fid);
      if(b){ const u = URL.createObjectURL(b); tlUrls.push(u); img.onload = ()=>img.classList.add('ready'); img.src = u; }
      else img.parentElement.classList.add('missing');
    }catch(err){ img.parentElement.classList.add('missing'); }
  };
  if('IntersectionObserver' in window){
    tlObs = new IntersectionObserver(es=>es.forEach(en=>{ if(en.isIntersecting){ tlObs.unobserve(en.target); load(en.target); } }), {rootMargin:'400px'});
    imgs.forEach(i=>tlObs.observe(i));
  } else imgs.forEach(load);
}
$('tlViewPills').addEventListener('click', e=>{ const b = e.target.closest('.pill'); if(!b) return; tlView = b.dataset.v; renderTimeline(); window.scrollTo(0,0); });
$('tlCarPills').addEventListener('click', e=>{
  const b = e.target.closest('.pill'); if(!b) return;
  if(b.id==="tlFilesPill") tlOnlyFiles = !tlOnlyFiles; else tlCar = b.dataset.v;
  renderTimeline();
});
$('tlList').addEventListener('click', e=>{
  const t = e.target.closest('.tile');
  if(t){
    if(t.dataset.img==="1"){
      const tiles = [...document.querySelectorAll('#tlList .tile[data-img="1"]')];
      openGallery(tiles.map(x=>({id:x.dataset.fid, name:x.dataset.name, cap:x.dataset.cap})), tiles.indexOf(t));
    } else openStored(t.dataset.fid);
    return;
  }
  const te = e.target.closest('.tool-edit');
  if(te){ showTab('costs'); openToolForm(te.dataset.id); return; }
  const ed = e.target.closest('.tl-edit');
  if(ed){
    setActive(ed.dataset.car); currentFilter = "All"; resetLogForm(); render();
    startEdit(ed.dataset.id);
    showTab('log');
  }
});

/* ================= COSTS ================= */
let costCar = "all", costView = "month";
const costOpen = new Set();
function renderCosts(){
  const ids = costCar==="all" ? CAR_KEYS : [costCar];
  const lines = [];
  ids.forEach(id=>{
    view.cars[id].log.forEach(e=>{
      const svc = Number(e.cost)||0;
      if(svc>0) lines.push({date:e.date, car:id, label:e.item+", service or labor", amt:svc, kind:"service"});
      (e.parts||[]).forEach(pt=>{
        const a = Number(pt.cost)||0;
        if(a>0) lines.push({date:pt.date||e.date, car:id, label:(pt.name||"Part")+" for "+e.item, amt:a, kind:"parts"});
      });
    });
  });
  view.tools.forEach(t=>{
    const c = Number(t.cost)||0;
    if(!c || !t.date || !toolAppliesTo(t, ids)) return;
    if(costCar==="all") lines.push({date:t.date, car:null, label:t.name+" (shared tool)", amt:c, kind:"tools"});
    else {
      const n = toolShares(t);
      lines.push({date:t.date, car:costCar, label:t.name+(n>1?" (shared tool, 1/"+n+" share)":" (tool)"), amt:c/n, kind:"tools"});
    }
  });
  const keyOf = l => costView==="year" ? l.date.slice(0,4) : l.date.slice(0,7);
  const now = todayISO();
  const sum = f => lines.filter(f).reduce((a,l)=>a+l.amt,0);
  setPills('costCarPills', costCar); setPills('costViewPills', costView);
  $('costSummary').innerHTML = `
    <div class="summary-tile tile-neutral"><div class="n">${money(sum(l=>l.date.slice(0,7)===now.slice(0,7)))}</div><div class="l">This month</div></div>
    <div class="summary-tile tile-neutral"><div class="n">${money(sum(l=>l.date.slice(0,4)===now.slice(0,4)))}</div><div class="l">This year</div></div>
    <div class="summary-tile tile-neutral"><div class="n">${money(sum(()=>true))}</div><div class="l">All time</div></div>`;
  $('costListTitle').textContent = costView==="year" ? "By year" : "By month";

  const groups = {};
  lines.forEach(l=>{ const k = keyOf(l); (groups[k] = groups[k] || []).push(l); });
  const keys = Object.keys(groups).sort().reverse();
  const totals = keys.map(k=>groups[k].reduce((a,l)=>a+l.amt,0));
  const max = Math.max(1, ...totals);
  $('costList').innerHTML = keys.map((k,i)=>{
    const g = groups[k];
    const parts = g.filter(l=>l.kind==="parts").reduce((a,l)=>a+l.amt,0);
    const toolsAmt = g.filter(l=>l.kind==="tools").reduce((a,l)=>a+l.amt,0);
    const svc = totals[i]-parts-toolsAmt;
    const label = costView==="year" ? k : monthLabel(k);
    const open = costOpen.has(costView+k);
    const detail = open ? `<div class="clines">${g.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(l=>
      `<div class="cl"><div>${esc(l.label)}<small>${fmtDate(parseDate(l.date))}${costCar==="all"&&l.car?", "+CARS[l.car].short:""}</small></div><span class="amt">${money(l.amt)}</span></div>`).join("")}</div>` : "";
    return `<div class="crow${open?' open':''}" data-key="${esc(costView+k)}">
      <div class="ctop"><span>${esc(label)}</span><span class="amt">${money(totals[i])}${CHEV}</span></div>
      <div class="bar"><i style="width:${Math.max(3,Math.round(totals[i]/max*100))}%"></i></div>
      <div class="meta"><span>Parts ${money(parts)}</span><span>Service or labor ${money(svc)}</span>${toolsAmt>0?'<span>Tools '+money(toolsAmt)+'</span>':''}</div>
      ${detail}
    </div>`;
  }).join("") || `<p style="margin:0;">No costs yet. Add a service cost or parts to a log entry and it will show up here. Parts count in the month you bought them.</p>`;
}
$('costCarPills').addEventListener('click', e=>{ const b = e.target.closest('.pill'); if(!b) return; costCar = b.dataset.v; renderCosts(); });
$('costViewPills').addEventListener('click', e=>{ const b = e.target.closest('.pill'); if(!b) return; costView = b.dataset.v; renderCosts(); });
$('costList').addEventListener('click', e=>{
  const r = e.target.closest('.crow'); if(!r) return;
  const k = r.dataset.key;
  if(costOpen.has(k)) costOpen.delete(k); else costOpen.add(k);
  renderCosts();
});

/* ================= SYNC / ACCOUNT ================= */
function syncState(){
  const s = store.status, n = store.pendingCount();
  if(s.state==="syncing") return {k:"syncing", text:"Syncing..."};
  if(s.state==="auth" || s.needsLogin) return {k:"auth", text:"Signed out. Sign in again to sync."};
  if(s.state==="offline") return {k:"offline", text:"Offline. "+(n?n+" change"+(n>1?"s":"")+" will sync when you're back online.":"Showing saved data.")};
  if(s.state==="error") return {k:"error", text:"Sync problem: "+(s.error||"unknown error")};
  if(n) return {k:"pending", text:n+" change"+(n>1?"s":"")+" waiting to sync"};
  return {k:"ok", text:"Synced "+timeAgo(s.lastSync)};
}
function renderSync(){
  const st = syncState();
  $('syncBtn').dataset.s = st.k;
  $('syncBtn').title = st.text;
  $('syncLine').dataset.s = st.k;
  $('syncText').textContent = st.text;
  $('navFoot').textContent = st.text;
  const u = store.pb.user;
  $('accountText').textContent = u ? "Signed in as "+(u.name ? u.name+" ("+u.email+")" : u.email)+"." : "Not signed in.";
  $('login').classList.toggle('hidden', !store.status.needsLogin);
}
function renderBackupInfo(){
  const lb = lsGet(CONFIG.storageKeys.lastBackup, "");
  $('lastBackup').textContent = lb ? "Last downloaded copy: "+fmtDate(parseDate(lb)) : "";
  $('footer').textContent = "Data syncs to your home server. This device keeps a copy so the app works offline.";
}

function showTab(t){
  currentTab = t;
  document.querySelectorAll('#bnav .tab-btn').forEach(b=>b.classList.toggle('active', b.dataset.tab===t));
  ['dashboard','schedule','log','timeline','costs','backup'].forEach(x=>{
    $('tab-'+x).classList.toggle('hidden', x!==t);
  });
}

/* ================= FILES ================= */
function compressImage(file, maxDim, q){
  return new Promise(res=>{
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = ()=>{
      let w = img.naturalWidth, h = img.naturalHeight;
      const sc = Math.min(1, maxDim/Math.max(w,h)); w = Math.round(w*sc); h = Math.round(h*sc);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img,0,0,w,h);
      c.toBlob(b=>{ URL.revokeObjectURL(url); res(b || file); }, 'image/jpeg', q);
    };
    img.onerror = ()=>{ URL.revokeObjectURL(url); res(file); };
    img.src = url;
  });
}

/* ================= LIGHTBOX / GALLERY ================= */
let lbUrl = null, lbList = [], lbIdx = 0, lbSeq = 0;
function setLbUrl(u){ if(lbUrl) URL.revokeObjectURL(lbUrl); lbUrl = u; }
function showBlob(name, type, blob, sub){
  setLbUrl(URL.createObjectURL(blob));
  $('lbName').textContent = name;
  $('lbSub').textContent = sub || "";
  const dl = $('lbDl'); dl.href = lbUrl; dl.download = name;
  $('lbBody').innerHTML = (type||"").startsWith("image/")
    ? `<img src="${lbUrl}" alt="">`
    : `<div class="pdfbox">📄 ${esc(name)}<br><a href="${lbUrl}" target="_blank" rel="noopener">Open PDF</a></div>`;
  const multi = lbList.length>1;
  $('lbPrev').classList.toggle('hidden', !multi);
  $('lbNext').classList.toggle('hidden', !multi);
  $('lb').classList.remove('hidden');
}
function openBlob(name, type, blob){ lbList = []; lbSeq++; showBlob(name, type, blob, ""); }
async function showGallery(){
  const it = lbList[lbIdx], seq = ++lbSeq;
  try{
    const blob = await store.getFile(it.id);
    if(seq!==lbSeq) return;
    if(!blob){ toast("That photo isn't available offline"); return; }
    const meta = store.receiptMeta(it.id) || {};
    showBlob(it.name, meta.type || blob.type, blob, (lbIdx+1)+" of "+lbList.length+". "+(it.cap||""));
  }catch(e){ toast("Couldn't open the photo"); }
}
function openGallery(list, i){ lbList = list; lbIdx = Math.max(0,i); showGallery(); }
function stepGallery(d){ if(lbList.length<2) return; lbIdx = (lbIdx+d+lbList.length)%lbList.length; showGallery(); }
function closeLb(){
  lbSeq++; lbList = [];
  $('lb').classList.add('hidden');
  $('lbBody').innerHTML = "";
  setLbUrl(null);
}
$('lbClose').onclick = closeLb;
$('lbPrev').onclick = ()=>stepGallery(-1);
$('lbNext').onclick = ()=>stepGallery(1);
document.addEventListener('keydown', e=>{
  if($('lb').classList.contains('hidden')) return;
  if(e.key==="Escape") closeLb();
  else if(e.key==="ArrowLeft") stepGallery(-1);
  else if(e.key==="ArrowRight") stepGallery(1);
});
(function(){
  let x0 = null;
  const lb = $('lb');
  lb.addEventListener('touchstart', e=>{ x0 = e.touches.length===1 ? e.touches[0].clientX : null; }, {passive:true});
  lb.addEventListener('touchend', e=>{
    if(x0===null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if(Math.abs(dx) > 60) stepGallery(dx<0 ? 1 : -1);
  }, {passive:true});
})();
async function openStored(id){
  try{
    const blob = await store.getFile(id);
    if(!blob){ toast("That receipt isn't available offline"); return; }
    const meta = store.receiptMeta(id) || {};
    openBlob(meta.name || "receipt", meta.type || blob.type, blob);
  }catch(e){ toast("Couldn't open the receipt"); }
}

/* ================= LOG FORM ================= */
let formParts = [], formFiles = [], formTools = new Set();
function renderParts(){
  $('partsList').innerHTML = formParts.map((p,i)=>`
    <div class="part" data-p="${i}">
      <div class="row2">
        <div style="flex:2"><input class="p-name" type="text" placeholder="Part (e.g. Castrol 0W-20 kit)" value="${esc(p.name)}" aria-label="Part name"></div>
        <div><input class="p-cost" type="number" step="0.01" inputmode="decimal" placeholder="$" value="${esc(p.cost)}" aria-label="Part cost"></div>
      </div>
      <div class="row2 prow">
        <div><label>Bought on (optional)</label><input class="p-date" type="date" value="${esc(p.date)}"></div>
        <div><button class="p-rm" type="button">Remove</button></div>
      </div>
    </div>`).join("");
}
function renderChips(){
  $('fileChips').innerHTML = formFiles.map(f=>
    `<span class="chip" data-fid="${esc(f.id)}"><span class="f-open">${fileIcon(f.type)} ${esc(f.name)}</span><button class="f-rm" type="button" data-fid="${esc(f.id)}" aria-label="Remove ${esc(f.name)}">✕</button></span>`).join("");
}
function updateEntryTotal(){
  const svc = Number($('logCost').value)||0, pt = partsTotal(formParts);
  $('entryTotal').textContent = (svc||pt) ? `Entry total ${money(svc+pt)}: service ${money(svc)} plus parts ${money(pt)}` : "";
}
function resetLogForm(){
  editId = null;
  formParts = []; formFiles = []; formTools = new Set();
  $('logFormTitle').textContent = "Add a service entry";
  $('addLog').textContent = "Add entry";
  $('cancelEdit').classList.add('hidden');
  $('logDate').value = todayISO();
  $('logMileage').value = "";
  $('logCost').value = "";
  $('logNotes').value = "";
  $('logCustom').value = "";
  $('logType').value = "DIY";
  renderParts(); renderChips(); updateEntryTotal(); renderToolPick();
}
function fillLogForm(entry){
  const sel = $('logItem');
  const known = [...sel.options].some(o=>o.value===entry.item);
  sel.value = known ? entry.item : "__other";
  $('logCustom').value = known ? "" : entry.item;
  $('logCustom').classList.toggle('hidden', known);
  $('logDate').value = entry.date;
  $('logMileage').value = hasNum(entry.mileage) ? entry.mileage : "";
  $('logCost').value = entry.cost || "";
  $('logType').value = entry.type || "DIY";
  $('logNotes').value = entry.notes || "";
  formParts = (entry.parts||[]).map(p=>({name:p.name||"", cost:(p.cost===undefined||p.cost===null)?"":p.cost, date:p.date||""}));
  formFiles = (entry.files||[]).map(f=>({id:f.id, name:f.name, type:f.type, isNew:false}));
  formTools = new Set(entry.tools||[]);
  renderParts(); renderChips(); updateEntryTotal(); renderToolPick();
}
function startEdit(id){
  const entry = findEntry(active, id);
  if(!entry) return;
  editId = id;
  fillLogForm(entry);
  $('logFormTitle').textContent = "Edit entry";
  $('addLog').textContent = "Save changes";
  $('cancelEdit').classList.remove('hidden');
  window.scrollTo(0,0);
}

$('addPart').onclick = ()=>{ formParts.push({name:"",cost:"",date:""}); renderParts(); };
$('partsList').addEventListener('input', e=>{
  const box = e.target.closest('.part'); if(!box) return;
  const p = formParts[Number(box.dataset.p)];
  if(e.target.classList.contains('p-name')) p.name = e.target.value;
  else if(e.target.classList.contains('p-cost')) p.cost = e.target.value;
  else if(e.target.classList.contains('p-date')) p.date = e.target.value;
  updateEntryTotal();
});
$('partsList').addEventListener('click', e=>{
  const b = e.target.closest('button.p-rm'); if(!b) return;
  formParts.splice(Number(b.closest('.part').dataset.p),1);
  renderParts(); updateEntryTotal();
});
$('logCost').addEventListener('input', updateEntryTotal);

$('pickFiles').onclick = ()=>{ $('fileInput').click(); };
$('fileInput').addEventListener('change', async e=>{
  const list = [...e.target.files]; e.target.value = "";
  for(const f of list){
    if(f.type.startsWith("image/")){
      const blob = await compressImage(f, 1600, 0.8);
      const thumb = await compressImage(blob, 400, 0.72);
      const name = blob.type==="image/jpeg" ? f.name.replace(/\.[^.]+$/,"")+".jpg" : f.name;
      formFiles.push({id:newRecordId(), name:name, type:blob.type||"image/jpeg", blob:blob, thumb:thumb, isNew:true});
    } else if(f.type==="application/pdf"){
      if(f.size > 20*1024*1024){ toast(f.name+" is over 20 MB"); continue; }
      formFiles.push({id:newRecordId(), name:f.name, type:"application/pdf", blob:f, isNew:true});
    } else { toast("Attach photos or PDFs only"); }
  }
  renderChips();
});
$('fileChips').addEventListener('click', e=>{
  const rm = e.target.closest('button.f-rm');
  if(rm){
    const i = formFiles.findIndex(f=>f.id===rm.dataset.fid);
    if(i>=0){ formFiles.splice(i,1); renderChips(); }
    return;
  }
  const chip = e.target.closest('.chip'); if(!chip) return;
  const f = formFiles.find(x=>x.id===chip.dataset.fid); if(!f) return;
  if(f.blob) openBlob(f.name, f.type, f.blob); else openStored(f.id);
});

/* ================= EVENTS ================= */
$('themeBtn').onclick = ()=>{ setThemePref(resolvedTheme()==="dark" ? "light" : "dark"); };
$('themePills').addEventListener('click', e=>{ const b = e.target.closest('.pill'); if(!b) return; setThemePref(b.dataset.v); });
$('carSwitch').addEventListener('click', e=>{
  const b = e.target.closest('button[data-car]'); if(!b) return;
  setActive(b.dataset.car);
  currentFilter = "All"; resetLogForm(); render();
  window.scrollTo(0,0);
});
$('bnav').addEventListener('click', e=>{
  const b = e.target.closest('.tab-btn'); if(!b) return;
  showTab(b.dataset.tab); window.scrollTo(0,0);
});
$('filterBar').addEventListener('click', e=>{
  const b = e.target.closest('button[data-cat]'); if(!b) return;
  currentFilter = b.dataset.cat; render();
});
document.body.addEventListener('click', e=>{
  const b = e.target.closest('button.logit'); if(!b) return;
  const it = car().items[Number(b.dataset.i)];
  resetLogForm();
  $('logItem').value = it.name;
  $('logCustom').classList.add('hidden');
  const odo = curOdo();
  if(odo!==null) $('logMileage').value = odo;
  $('logType').value = it.who==="Shop" ? "Shop" : "DIY";
  showTab('log'); window.scrollTo(0,0);
});
$('logItem').addEventListener('change', e=>{
  $('logCustom').classList.toggle('hidden', e.target.value!=="__other");
});
$('curMileage').addEventListener('input', ()=>{ odoDirty = true; });
$('curDate').addEventListener('input', ()=>{ odoDirty = true; });
$('carNotes').addEventListener('input', ()=>{ notesDirty = true; });

$('saveStatus').onclick = async ()=>{
  const m = $('curMileage').value;
  odoDirty = false;
  await store.saveCar(active, {
    mileage: m==="" ? 0 : Math.max(0, Math.round(Number(m)||0)),
    mileage_date: $('curDate').value || todayISO(),
  });
  toast("Odometer saved");
};
$('saveNotes').onclick = async ()=>{
  notesDirty = false;
  await store.saveCar(active, { notes: $('carNotes').value });
  toast("Notes saved");
};

$('addLog').onclick = async ()=>{
  const sel = $('logItem').value;
  const item = sel==="__other" ? $('logCustom').value.trim() : sel;
  const date = $('logDate').value || todayISO();
  if(!item){ toast("Describe the service first"); return; }
  const btn = $('addLog'); btn.disabled = true;
  const wasEdit = editId!==null;
  try{
    await store.saveEntry({
      carKey: active, id: editId,
      date, item,
      mileage: $('logMileage').value,
      cost: $('logCost').value,
      type: $('logType').value,
      notes: $('logNotes').value.trim(),
      parts: formParts.filter(p=>p.name.trim() || Number(p.cost)).map(p=>({name:p.name.trim(), cost:p.cost, date:p.date||""})),
      files: formFiles,
      tools: [...formTools],
    });
    toast(wasEdit ? "Entry updated" : "Entry added");
    resetLogForm(); render();
  }catch(err){
    console.error(err); toast("Couldn't save the entry");
  }finally{ btn.disabled = false; }
};
$('cancelEdit').onclick = ()=>{ resetLogForm(); render(); };

$('logHistory').addEventListener('click', async e=>{
  const fo = e.target.closest('button.fopen');
  if(fo){ openStored(fo.dataset.fid); return; }
  const del = e.target.closest('button.del');
  const edit = e.target.closest('button.edit');
  if(del){
    const entry = findEntry(active, del.dataset.id); if(!entry) return;
    const nf = (entry.files||[]).length;
    if(confirm("Delete \""+entry.item+"\" ("+fmtDate(parseDate(entry.date))+")"+(nf?" and its "+nf+" receipt"+(nf>1?"s":""):"")+"?")){
      if(editId===entry.id) resetLogForm();
      await store.deleteEntry(entry.id);
      toast("Entry deleted");
    }
  } else if(edit){
    startEdit(edit.dataset.id);
  }
});

/* ================= SHARED TOOLS ================= */
let editToolId = null, toolCarSel = []; // [] = all cars
function renderToolPick(){
  const avail = view.tools.filter(t=>t.cars.includes(active) || formTools.has(t.id));
  $('toolPick').innerHTML = avail.map(t=>
    `<button type="button" class="chip${formTools.has(t.id)?' on':''}" data-tid="${esc(t.id)}" aria-pressed="${formTools.has(t.id)}">${formTools.has(t.id)?'✓ ':'🔧 '}${esc(t.name)}</button>`).join("");
  $('toolPickEmpty').classList.toggle('hidden', avail.length>0);
}
$('toolPick').addEventListener('click', e=>{
  const b = e.target.closest('.chip[data-tid]'); if(!b) return;
  const id = b.dataset.tid;
  if(formTools.has(id)) formTools.delete(id); else formTools.add(id);
  renderToolPick();
});
$('toolPickAdd').onclick = ()=>{ showTab('costs'); openToolForm(null); };

function renderTools(){
  const used = {};
  CAR_KEYS.forEach(k=>view.cars[k].log.forEach(e=>(e.tools||[]).forEach(id=>{ used[id] = (used[id]||0)+1; })));
  $('toolList').innerHTML = view.tools.map(t=>`<div class="log-entry">
      <div style="min-width:0;">
        <b>${esc(t.name)}</b>
        <div class="meta">${t.date?'<span>'+fmtDate(parseDate(t.date))+'</span>':''}<span>${esc(toolCarsLabel(t))}</span><span>Used in ${used[t.id]||0} service${(used[t.id]||0)===1?'':'s'}</span></div>
        ${t.notes?`<div class="small" style="margin-top:3px;">${esc(t.notes)}</div>`:''}
      </div>
      <div class="side">${Number(t.cost)?'<span class="amt">'+money(t.cost)+'</span>':''}<div class="btns"><button class="edit" data-id="${esc(t.id)}">Edit</button><button class="del" data-id="${esc(t.id)}">Delete</button></div></div>
    </div>`).join("") || `<p class="small" style="margin:0 0 12px;">No shared tools yet.</p>`;
}
function renderToolCars(){
  const all = toolCarSel.length===0;
  $('toolCars').innerHTML = `<button type="button" class="pill${all?' active':''}" data-k="">All cars${CAR_KEYS.length===2?' (both, and future ones)':''}</button>` +
    CAR_KEYS.map(k=>`<button type="button" class="pill${!all&&toolCarSel.includes(k)?' active':''}" data-k="${k}">${esc(CARS[k].short)} only</button>`).join("");
}
function openToolForm(id){
  const t = id ? toolById(id) : null;
  editToolId = t ? t.id : null;
  $('toolFormTitle').textContent = t ? "Edit shared tool" : "Add a shared tool";
  $('toolName').value = t ? t.name : "";
  $('toolCost').value = t && t.cost!=="" ? t.cost : "";
  $('toolDate').value = t && t.date ? t.date : todayISO();
  $('toolNotes').value = t ? t.notes : "";
  toolCarSel = t && !t.allCars ? t.cars.slice() : [];
  renderToolCars();
  $('toolForm').classList.remove('hidden');
  $('addTool').classList.add('hidden');
  $('toolsCard').scrollIntoView({behavior:'smooth', block:'start'});
  setTimeout(()=>$('toolName').focus(), 300);
}
function closeToolForm(){
  editToolId = null;
  $('toolForm').classList.add('hidden');
  $('addTool').classList.remove('hidden');
}
$('addTool').onclick = ()=>openToolForm(null);
$('cancelTool').onclick = closeToolForm;
$('toolCars').addEventListener('click', e=>{
  const b = e.target.closest('.pill'); if(!b) return;
  const k = b.dataset.k;
  if(!k) toolCarSel = [];
  else if(toolCarSel.includes(k)) toolCarSel = toolCarSel.filter(x=>x!==k);
  else toolCarSel = [...toolCarSel, k];
  // picking every car by hand is the same as "all cars"
  if(toolCarSel.length===CAR_KEYS.length) toolCarSel = [];
  renderToolCars();
});
$('saveTool').onclick = async ()=>{
  const name = $('toolName').value.trim();
  if(!name){ toast("Give the tool a name first"); return; }
  const wasEdit = !!editToolId;
  await store.saveTool({id:editToolId, name, cost:$('toolCost').value, date:$('toolDate').value || todayISO(), notes:$('toolNotes').value.trim(), cars:toolCarSel});
  closeToolForm();
  toast(wasEdit ? "Tool updated" : "Tool added");
};
$('toolList').addEventListener('click', async e=>{
  const ed = e.target.closest('button.edit'), del = e.target.closest('button.del');
  if(ed) openToolForm(ed.dataset.id);
  else if(del){
    const t = toolById(del.dataset.id); if(!t) return;
    if(confirm("Delete \""+t.name+"\"? It's removed from your spending and from the services that list it.")){
      if(editToolId===t.id) closeToolForm();
      formTools.delete(t.id);
      await store.deleteTool(t.id);
      toast("Tool deleted");
    }
  }
});

/* ================= SYNC / LOGIN EVENTS ================= */
$('syncBtn').onclick = ()=>{ store.sync(); };
$('syncNow').onclick = ()=>{ store.sync(); };
$('logoutBtn').onclick = async ()=>{
  const n = store.pendingCount();
  const msg = n ? n+" change"+(n>1?"s haven't":" hasn't")+" synced yet and will be lost. Sign out anyway?" : "Sign out of this device? The offline copy on this device is removed.";
  if(!confirm(msg)) return;
  await store.logout();
  resetLogForm(); render();
};
$('loginForm').addEventListener('submit', async e=>{
  e.preventDefault();
  const btn = $('loginBtn'); btn.disabled = true; $('loginErr').textContent = "";
  try{
    await store.login($('loginEmail').value.trim(), $('loginPassword').value);
    $('loginPassword').value = "";
    render();
  }catch(err){
    $('loginErr').textContent = err.isNetwork ? "Can't reach the server. Check your connection (or reload the page if your Cloudflare sign-in expired)." :
      (err.status===400 ? "Wrong email or password." : (err.message || "Sign-in failed."));
  }finally{ btn.disabled = false; }
});

/* ================= BACKUP / IMPORT ================= */
function download(filename, text, mime){
  const blob = new Blob([text], {type:mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 2000);
}
$('exportJson').onclick = async ()=>{
  toast("Preparing backup...", 10000);
  try{
    const {payload, missing} = await buildBackup(store, active);
    download("car-maintenance-backup-"+todayISO()+".json", JSON.stringify(payload,null,2), "application/json");
    lsSet(CONFIG.storageKeys.lastBackup, todayISO());
    renderBackupInfo();
    toast(missing ? "Backup downloaded, but "+missing+" receipt"+(missing>1?"s weren't":" wasn't")+" available offline" : "Backup downloaded");
  }catch(err){ console.error(err); toast("Couldn't build the backup"); }
};
$('exportCsv').onclick = ()=>{
  const q = v => '"'+String(v==null?"":v).replace(/"/g,'""')+'"';
  const rows = [["Car","Date","Item","Mileage","Service cost","Parts cost","Total","Type","Parts","Receipts","Notes"].map(q).join(",")];
  CAR_KEYS.forEach(id=>{
    view.cars[id].log.slice().sort((a,b)=>parseDate(a.date)-parseDate(b.date)).forEach(l=>{
      const svc = Number(l.cost)||0, pt = partsTotal(l.parts);
      const partsTxt = (l.parts||[]).map(p=>(p.name||"Part")+(Number(p.cost)?" $"+Number(p.cost).toFixed(2):"")).join("; ");
      rows.push([CARS[id].name,l.date,l.item,l.mileage,svc||"",pt||"",(svc+pt)||"",l.type,partsTxt,(l.files||[]).length,l.notes].map(q).join(","));
    });
  });
  view.tools.forEach(t=>{
    rows.push([("Shared tool ("+toolCarsLabel(t)+")"),t.date,t.name,"","",Number(t.cost)||"",Number(t.cost)||"","Tool","","",t.notes].map(q).join(","));
  });
  download("car-maintenance-log-"+todayISO()+".csv", rows.join("\n"), "text/csv");
  toast("Spreadsheet downloaded");
};
let importMode = "add";
function renderImportMode(){
  setPills('importMode', importMode);
  $('importModeHint').textContent = importMode==="add"
    ? "Keeps everything in the app and adds the file's entries and tools. An entry with the same car, date and service as one already in the app (or a tool with the same name) is overwritten, not duplicated. The odometer only moves forward."
    : "Deletes everything in the app for both cars and for everyone signed in, then loads the file. Use this for a full restore.";
}
$('importMode').addEventListener('click', e=>{ const b = e.target.closest('.pill'); if(!b) return; importMode = b.dataset.v; renderImportMode(); });
renderImportMode();
$('importFile').addEventListener('change', e=>{
  const f = e.target.files[0]; if(!f) return;
  const input = e.target;
  const reader = new FileReader();
  reader.onload = async ()=>{
    let d, info;
    const mode = importMode;
    try{ d = JSON.parse(reader.result); info = inspectBackup(d, mode); }
    catch(err){ toast(err instanceof SyntaxError ? "That file isn't a valid backup" : err.message); input.value = ""; return; }
    const what = info.entries+" log entries"+(info.files?", "+info.files+" receipts":"");
    const question = mode==="add"
      ? "Add "+what+" from this file to the app? Matching entries (same car, date and service) are overwritten; nothing else is deleted."
      : "Replace everything on the server with this backup ("+what+")? Both of you will see the imported data.";
    if(!confirm(question)){ input.value = ""; return; }
    input.disabled = true;
    $('importProgress').classList.remove('hidden');
    $('importText').textContent = "Importing...";
    $('importBar').style.width = "0%";
    try{
      const r = await importBackup(store, d, (done,total)=>{
        $('importText').textContent = "Importing "+done+" of "+total+" entries...";
        $('importBar').style.width = Math.round(done/Math.max(1,total)*100)+"%";
      }, mode);
      if(mode==="replace" && d.active && CARS[d.active]) setActive(d.active);
      resetLogForm(); render();
      const problems = r.failed + r.missingFiles;
      const got = [r.entries+" entries", r.parts+" parts", r.receipts+" receipts"].concat(r.tools?[r.tools+" shared tools"]:[]);
      $('importText').textContent = "Imported "+got.slice(0,-1).join(", ")+" and "+got[got.length-1]+(r.updated?" ("+r.updated+" matching item"+(r.updated>1?"s were":" was")+" already there and got overwritten instead of duplicated)":"")+(problems?". "+problems+" item"+(problems>1?"s":"")+" couldn't be imported (see the browser console).":".");
      $('importBar').style.width = "100%";
      toast("Backup imported");
    }catch(err){
      console.error(err);
      $('importText').textContent = "Import stopped: "+(err.message||err)+(mode==="add" ? ". Some entries may already have been added; check the Log before running it again." : ". You can run it again; it replaces everything each time.");
      toast("Import didn't finish");
    }finally{ input.disabled = false; input.value = ""; }
  };
  reader.readAsText(f);
});

/* ================= START ================= */
store.on(kind=>{ if(kind==="data") render(); else renderSync(); });
window.addEventListener('resize', ()=>document.documentElement.style.setProperty('--hh', document.querySelector('header').offsetHeight+'px'));
window.addEventListener('online', ()=>store.sync());
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState==="visible") store.sync(); });
setInterval(()=>{ if(document.visibilityState==="visible" && !store.status.needsLogin) store.sync(); }, CONFIG.syncIntervalMs);
setInterval(renderSync, 30000); // keep "synced x min ago" fresh

(async function start(){
  await store.init();
  resetLogForm();
  render();
  if(!store.status.needsLogin) store.sync();
  if(navigator.storage && navigator.storage.persist){ navigator.storage.persist().catch(()=>{}); }
  if('serviceWorker' in navigator){ navigator.serviceWorker.register('sw.js').catch(()=>{}); }
})();
