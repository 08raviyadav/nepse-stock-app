'use strict';
/* NEPSE Stock — non-broker NEPSE market app.
   Created by Ravi Yadav (github.com/08raviyadav). MIT — see LICENSE.
   Data: ShareSansar (unofficial aggregator of NEPSE data), fetched on-device.
   No buy/sell orders. AI Picks are rule-based pattern scores, not advice. */

const SS = 'https://www.sharesansar.com';
const SECTORS = [
  [1,'Commercial Bank'],[2,'Corporate Debentures'],[3,'Development Bank'],[4,'Finance'],
  [5,'Government Bonds'],[6,'Hotel & Tourism'],[7,'Hydropower'],[20,'Investment'],
  [8,'Life Insurance'],[9,'Manufacturing and Processing'],[12,'Microfinance'],
  [13,'Mutual Fund'],[15,'Non-Life Insurance'],[16,'Others'],[17,'Preference Share'],
  [18,'Promoter Share'],[19,'Trading']
];
const LS = { snap:'nepse_snapshot_v1', dir:'nepse_directory_v1', watch:'nepse_watchlist_v1',
  port:'nepse_portfolio_v1', alerts:'nepse_alerts_v1', theme:'nepse_theme' };

/* ---------- pure helpers (also unit-tested in Node) ---------- */
function num(s){ if(s==null) return null; const v=parseFloat(String(s).replace(/,/g,'').replace(/%/g,'').trim()); return isFinite(v)?v:null; }
function decodeEntities(s){ return String(s).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>')
  .replace(/&quot;/g,'"').replace(/&#0?39;|&apos;/g,"'").replace(/&nbsp;/g,' '); }
function stripTags(s){ return decodeEntities(String(s).replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim(); }
function parseTableRows(html){
  const rows=[]; const re=/<tr[^>]*>([\s\S]*?)<\/tr>/gi; let m;
  while((m=re.exec(html))!==null){
    const cells=[]; const cre=/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi; let c;
    while((c=cre.exec(m[1]))!==null) cells.push(stripTags(c[1]));
    if(cells.length) rows.push(cells);
  }
  return rows;
}
/* /market page: main indices, summary, sub-indices */
function parseMarketPage(html){
  const rows=parseTableRows(html);
  const indices=[], subIndices=[], summary={};
  let section=null;
  for(const r of rows){
    if(r[0]==='Index'&&r[1]==='Open'){ section='index'; continue; }
    if(r[0]==='Sub Index'){ section='sub'; continue; }
    if(r.length===2 && /Total|Market Cap/.test(r[0])){ summary[r[0]]=r[1]; section=null; continue; }
    if(r.length>=8 && section){
      const item={name:r[0],open:num(r[1]),high:num(r[2]),low:num(r[3]),close:num(r[4]),
        change:num(r[5]),pct:num(r[6]),turnover:num(r[7])};
      if(item.close!=null) (section==='index'?indices:subIndices).push(item);
    }
  }
  return {indices, subIndices, summary};
}
/* /today-share-price page: every scrip traded in the latest session */
function parseTodaySharePrice(html){
  const rows=parseTableRows(html);
  const headIdx=rows.findIndex(r=>r.includes('Symbol')&&r.includes('LTP'));
  if(headIdx<0) return {asOf:null, stocks:[]};
  const head=rows[headIdx]; const col=n=>head.indexOf(n);
  const C={sym:col('Symbol'),conf:col('Conf.'),open:col('Open'),high:col('High'),low:col('Low'),
    close:col('Close'),ltp:col('LTP'),vwap:col('VWAP'),vol:col('Vol'),prev:col('Prev. Close'),
    turnover:col('Turnover'),trans:col('Trans.'),diff:col('Diff'),diffPct:col('Diff %'),
    avg120:col('120 Days'),avg180:col('180 Days'),hi52:col('52 Weeks High'),lo52:col('52 Weeks Low')};
  const stocks=[];
  for(let i=headIdx+1;i<rows.length;i++){
    const r=rows[i]; const sym=(r[C.sym]||'').trim();
    if(!sym||r.length<head.length-2) continue;
    stocks.push({symbol:sym, conf:num(r[C.conf]), open:num(r[C.open]), high:num(r[C.high]),
      low:num(r[C.low]), close:num(r[C.close]), ltp:num(r[C.ltp]), vwap:num(r[C.vwap]),
      volume:num(r[C.vol]), prevClose:num(r[C.prev]), turnover:num(r[C.turnover]),
      transactions:num(r[C.trans]), diff:num(r[C.diff]), pct:num(r[C.diffPct]),
      avg120:num(r[C.avg120]), avg180:num(r[C.avg180]), hi52:num(r[C.hi52]), lo52:num(r[C.lo52]),
      traded:true});
  }
  const m=html.match(/As of\s*:\s*(?:<[^>]+>\s*)*(\d{4}-\d{2}-\d{2})/) || html.match(/(\d{4}-\d{2}-\d{2})/);
  return {asOf:m?m[1]:null, stocks};
}
/* company-list sector JSON: full listed directory, one sector at a time */
function parseCompanyList(jsonText, sectorName){
  const j=JSON.parse(jsonText); const out=[];
  for(const d of (j.data||[])){
    const sym=stripTags(d.symbol||''); if(!sym) continue;
    out.push({symbol:sym, name:stripTags(d.companyname||''), sector:sectorName,
      listedShares:num(d.shares), paidUp:num(d.paidup), listingDate:d.listing_date||null,
      marketCap:num(d.marketcap), dirLtp:num(d.ltp), dirDate:d.date||null});
  }
  return out;
}
/* Quick pattern score from today's snapshot fields only (-100..100). */
function quickScore(s){
  if(!s||s.ltp==null) return null;
  let score=0; const reasons=[];
  const vs=(avg,label,w)=>{ if(avg&&avg>0){ const p=(s.ltp-avg)/avg*100;
    score+=Math.max(-w,Math.min(w,p*1.6));
    reasons.push(`Trading ${Math.abs(p).toFixed(1)}% ${p>=0?'above':'below'} its ${label} average`); } };
  vs(s.avg120,'120-day',34); vs(s.avg180,'180-day',26);
  if(s.hi52&&s.lo52&&s.hi52>s.lo52){ const pos=(s.ltp-s.lo52)/(s.hi52-s.lo52);
    score+=(pos-0.5)*30; reasons.push(`${Math.round(pos*100)}% up its 52-week range`); }
  if(s.pct!=null){ score+=Math.max(-10,Math.min(10,s.pct*1.5)); }
  return {score:Math.round(Math.max(-100,Math.min(100,score))), reasons};
}
function sma(vals,n){ if(vals.length<n) return null; let t=0; for(let i=vals.length-n;i<vals.length;i++)t+=vals[i]; return t/n; }
function rsi14(closes){
  if(closes.length<15) return null; let gain=0,loss=0;
  for(let i=closes.length-14;i<closes.length;i++){ const d=closes[i]-closes[i-1]; if(d>0)gain+=d; else loss-=d; }
  if(loss===0) return 100; const rs=(gain/14)/(loss/14); return 100-100/(1+rs);
}
/* Full 1–2 month outlook score from daily history (oldest→newest closes). */
function outlookScore(closes, volumes){
  if(!closes||closes.length<25) return null;
  const last=closes[closes.length-1]; const reasons=[]; let score=0;
  const trend=(days,label,w)=>{ if(closes.length>days){ const p=(last-closes[closes.length-1-days])/closes[closes.length-1-days]*100;
    score+=Math.max(-w,Math.min(w,p*1.8));
    reasons.push(`${p>=0?'Rose':'Fell'} ${Math.abs(p).toFixed(1)}% over the last ${label}`); return p; } return null; };
  trend(22,'month (22 trading days)',30); trend(44,'two months (44 trading days)',24);
  const s20=sma(closes,20), s50=sma(closes,50);
  if(s20){ const p=(last-s20)/s20*100; score+=Math.max(-16,Math.min(16,p*1.6));
    reasons.push(`Trading ${Math.abs(p).toFixed(1)}% ${p>=0?'above':'below'} its 20-day average`); }
  if(s50){ const p=(last-s50)/s50*100; score+=Math.max(-14,Math.min(14,p*1.2));
    reasons.push(`Trading ${Math.abs(p).toFixed(1)}% ${p>=0?'above':'below'} its 50-day average`); }
  const r=rsi14(closes);
  if(r!=null){ if(r>75){score-=8;reasons.push(`RSI(14) is ${Math.round(r)} — overbought; sharp run-ups often cool off`);}
    else if(r<30){score-=6;reasons.push(`RSI(14) is ${Math.round(r)} — oversold; beaten-down scrips sometimes bounce, but can also keep falling`);}
    else {score+=6;reasons.push(`RSI(14) is ${Math.round(r)} — momentum is firm without being extreme`);} }
  if(volumes&&volumes.length>=25){ const recent=sma(volumes.slice(-5),5), base=sma(volumes.slice(-25,-5),20);
    if(recent&&base&&base>0){ const ratio=recent/base;
      if(ratio>1.6) reasons.push('Volume is well above its recent average');
      else if(ratio<0.45) reasons.push('Trading is thin lately — price moves carry less weight'); } }
  score=Math.round(Math.max(-100,Math.min(100,score)));
  const stance=score>=35?'Strong uptrend':score>=12?'Uptrend':score<=-35?'Strong downtrend':score<=-12?'Downtrend':'Sideways — no clear trend';
  return {score, stance, reasons, rsi:r};
}
if(typeof module!=='undefined'&&module.exports){
  module.exports={num,parseTableRows,parseMarketPage,parseTodaySharePrice,parseCompanyList,quickScore,outlookScore,rsi14,sma};
}

/* ---------- app (browser / Android WebView only) ---------- */
if(typeof document!=='undefined'){

const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,d=2)=>v==null||!isFinite(v)?'—':Number(v).toLocaleString('en-IN',{minimumFractionDigits:d,maximumFractionDigits:d});
const fmtInt=v=>v==null||!isFinite(v)?'—':Math.round(v).toLocaleString('en-IN');
function fmtRs(v){ if(v==null||!isFinite(v))return '—'; const a=Math.abs(v);
  if(a>=1e11)return 'Rs '+fmt(v/1e11)+' kharba'; if(a>=1e9)return 'Rs '+fmt(v/1e9)+' arba';
  if(a>=1e7)return 'Rs '+fmt(v/1e7)+' crore'; if(a>=1e5)return 'Rs '+fmt(v/1e5)+' lakh';
  return 'Rs '+fmtInt(v); }
const pctHtml=p=>p==null?'':`<span class="pct ${p>0?'up':p<0?'down':'flat'}">${p>0?'▲':p<0?'▼':'■'} ${fmt(Math.abs(p))}%</span>`;
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.hidden=false;
  clearTimeout(t._h); t._h=setTimeout(()=>t.hidden=true,2600); }
function load(key,fallback){ try{ const v=localStorage.getItem(key); return v?JSON.parse(v):fallback; }catch(e){ return fallback; } }
function save(key,val){ try{ localStorage.setItem(key,JSON.stringify(val)); }catch(e){} }

let state={
  tab:'market', market:null, stocks:new Map(), asOf:null, fetchedAt:null,
  watch:new Set(load(LS.watch,[])), portfolio:load(LS.port,[]), alerts:load(LS.alerts,[]),
  query:'', sectorFilter:'', sortBy:'turnover', picksMode:'up', refreshing:false
};

/* Native bridge fetch (Android) avoids CORS; plain fetch in a browser. */
let fetchSeq=0; const fetchWaiters=new Map();
window.__nepseFetchCb=function(id,ok,status,b64){
  const w=fetchWaiters.get(id); if(!w)return; fetchWaiters.delete(id);
  let body=''; try{ body=decodeURIComponent(escape(atob(b64||''))); }catch(e){ body=''; }
  if(ok) w.resolve({status,body}); else w.reject(new Error(body||('HTTP '+status)));
};
function netFetch(url,opts={}){
  if(window.NepseNative&&window.NepseNative.fetch){
    return new Promise((resolve,reject)=>{
      const id=++fetchSeq; fetchWaiters.set(id,{resolve,reject});
      setTimeout(()=>{ if(fetchWaiters.delete(id)) reject(new Error('Request timed out')); },45000);
      window.NepseNative.fetch(id,opts.method||'GET',url,opts.body||'',JSON.stringify(opts.headers||{}));
    });
  }
  return fetch(url,{method:opts.method||'GET',headers:opts.headers||{},body:opts.body||undefined})
    .then(async r=>({status:r.status,body:await r.text()}));
}
async function getText(url,opts){ const r=await netFetch(url,opts);
  if(r.status>=400) throw new Error('HTTP '+r.status+' from ShareSansar'); return r.body; }

function mergeDirectory(dir){
  for(const d of dir){ const cur=state.stocks.get(d.symbol)||{symbol:d.symbol,traded:false};
    Object.assign(cur,d); if(cur.ltp==null&&d.dirLtp!=null)cur.ltp=d.dirLtp;
    state.stocks.set(d.symbol,cur); }
}
function applySnapshot(snap){
  state.market=snap.market; state.asOf=snap.asOf; state.fetchedAt=snap.fetchedAt;
  state.stocks=new Map();
  const dir=load(LS.dir,null); if(dir&&dir.list) mergeDirectory(dir.list);
  for(const s of snap.stocks){ const cur=state.stocks.get(s.symbol)||{symbol:s.symbol};
    Object.assign(cur,s); state.stocks.set(s.symbol,cur); }
}
async function refreshDirectory(force){
  const dir=load(LS.dir,null);
  if(!force&&dir&&Date.now()-dir.fetchedAt<20*3600*1000){ mergeDirectory(dir.list); return dir.list.length; }
  const all=[];
  for(const [id,name] of SECTORS){
    try{ const txt=await getText(`${SS}/company-list?sector=${id}&draw=1&start=0&length=1000`,
      {headers:{'X-Requested-With':'XMLHttpRequest'}});
      all.push(...parseCompanyList(txt,name)); }catch(e){ /* one sector failing must not kill refresh */ }
  }
  if(all.length>100){ save(LS.dir,{fetchedAt:Date.now(),list:all}); mergeDirectory(all); }
  return all.length;
}
async function refresh(forceDir){
  if(state.refreshing) return; state.refreshing=true;
  const btn=$('#refreshBtn'); btn.disabled=true; btn.textContent='↻ Loading…';
  setStatus('Fetching latest market from ShareSansar…');
  try{
    const [marketHtml,todayHtml]=await Promise.all([
      getText(SS+'/market'), getText(SS+'/today-share-price')]);
    const market=parseMarketPage(marketHtml);
    const today=parseTodaySharePrice(todayHtml);
    if(!market.indices.length||!today.stocks.length) throw new Error('ShareSansar page layout changed — no data parsed');
    const snap={market,stocks:today.stocks,asOf:today.asOf,fetchedAt:Date.now()};
    save(LS.snap,snap); applySnapshot(snap);
    setStatus('Updating full listed-scrip directory…');
    await refreshDirectory(forceDir);
    checkAlerts();
    setStatus('');
    toast('Market updated · '+(state.asOf||'latest session'));
  }catch(e){
    setStatus('Could not refresh ('+esc(e.message)+'). Showing last saved data'+
      (state.fetchedAt?' from '+new Date(state.fetchedAt).toLocaleString():'')+'.');
  }finally{
    state.refreshing=false; btn.disabled=false; btn.textContent='↻ Refresh'; render();
  }
}
function setStatus(html){ const b=$('#statusBar'); if(!html){b.hidden=true;b.innerHTML='';}
  else{b.hidden=false;b.innerHTML=html;} }
function checkAlerts(){
  let changed=false;
  for(const a of state.alerts){ const s=state.stocks.get(a.symbol);
    if(s&&s.ltp!=null){ const hit=a.dir==='above'?s.ltp>=a.price:s.ltp<=a.price;
      if(hit&&!a.triggered){ a.triggered=true; a.triggeredAt=Date.now(); changed=true;
        toast(`🔔 ${a.symbol} is Rs ${fmt(s.ltp)} — your ${a.dir} Rs ${fmt(a.price)} alert hit`); } } }
  if(changed) save(LS.alerts,state.alerts);
}
function nepseIndex(){ return state.market?state.market.indices.find(i=>/NEPSE Index/i.test(i.name)):null; }
function tradedStocks(){ return [...state.stocks.values()].filter(s=>s.traded); }
const AVATAR_COLORS=['#EA580C','#15803D','#0369A1','#B45309','#BE185D','#0F766E','#7C2D12','#334155'];
function avatarHtml(symbol){
  let h=0; for(const c of symbol) h=(h*31+c.charCodeAt(0))>>>0;
  return `<div class="avatar" style="background:${AVATAR_COLORS[h%AVATAR_COLORS.length]}">${esc(symbol.slice(0,2))}</div>`;
}
function rangeBarHtml(s){
  if(s.ltp==null||!s.hi52||!s.lo52||s.hi52<=s.lo52) return '';
  const pos=Math.max(0,Math.min(100,(s.ltp-s.lo52)/(s.hi52-s.lo52)*100));
  return `<div class="rangebar" title="52-week range"><i style="left:${pos.toFixed(1)}%"></i></div>
    <div class="rangebar-label">52w ${fmt(s.lo52,0)} – ${fmt(s.hi52,0)}</div>`;
}
function stockRow(s,extra=''){
  const watched=state.watch.has(s.symbol);
  return `<div class="row" data-open="${esc(s.symbol)}" role="button" tabindex="0">
    ${avatarHtml(s.symbol)}
    <div class="main"><div class="sym">${esc(s.symbol)}</div>
    <div class="name">${esc(s.name||s.sector||'')}</div>${rangeBarHtml(s)}</div>
    ${extra}
    <div class="right"><div class="price">${s.ltp!=null?'Rs '+fmt(s.ltp):'—'}</div>${pctHtml(s.pct)}</div>
    <button class="star ${watched?'on':''}" data-star="${esc(s.symbol)}" aria-label="Watchlist">${watched?'★':'☆'}</button>
  </div>`;
}
function gaugeHtml(score){
  const pos=Math.max(0,Math.min(100,(score+100)/2));
  return `<div class="gauge"><span class="seg"></span><span class="seg"></span><span class="seg"></span><i style="left:${pos}%"></i></div>
    <div class="gauge-labels"><span>-100 downtrend</span><span>0</span><span>+100 uptrend</span></div>`;
}
function render(){
  const idx=nepseIndex();
  $('#asOfLine').textContent=state.asOf
    ? `As of ${state.asOf} · ${tradedStocks().length} traded · ${state.stocks.size} listed`
    : 'No data yet — tap Refresh';
  document.querySelectorAll('#tabbar button').forEach(b=>b.classList.toggle('active',b.dataset.tab===state.tab));
  const v=$('#view');
  if(!state.market&&state.tab!=='portfolio'){
    v.innerHTML=state.refreshing
      ? `<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>
         <p class="foot-note" style="text-align:center">Fetching latest market from ShareSansar…</p>`
      : `<div class="empty"><span class="big">📈</span>No market data saved yet.<br>
      <button class="btn" onclick="document.querySelector('#refreshBtn').click()">Fetch latest market</button></div>`;
    return;
  }
  ({market:renderMarket,stocks:renderStocks,picks:renderPicks,watch:renderWatch,portfolio:renderPortfolio}[state.tab])(v,idx);
}
function renderMarket(v,idx){
  const sum=state.market.summary||{};
  const traded=tradedStocks();
  const gainers=[...traded].filter(s=>s.pct!=null).sort((a,b)=>b.pct-a.pct).slice(0,5);
  const losers=[...traded].filter(s=>s.pct!=null).sort((a,b)=>a.pct-b.pct).slice(0,5);
  const turnover=[...traded].sort((a,b)=>(b.turnover||0)-(a.turnover||0)).slice(0,5);
  const adv=traded.filter(s=>(s.pct||0)>0).length, dec=traded.filter(s=>(s.pct||0)<0).length;
  v.innerHTML=`
  <section class="hero">
    <div class="label">NEPSE Index · ${esc(state.asOf||'')}</div>
    <div class="index-value">${idx?fmt(idx.close):'—'}</div>
    ${idx?`<span class="chip ${idx.change>=0?'up':'down'}">${idx.change>=0?'▲':'▼'} ${fmt(Math.abs(idx.change))} (${fmt(Math.abs(idx.pct))}%)</span>`:''}
    <div class="breadth"><span class="adv" style="flex:${adv||0.001}"></span><span class="unc" style="flex:${Math.max(traded.length-adv-dec,0)||0.001}"></span><span class="dec" style="flex:${dec||0.001}"></span></div>
    <div class="breadth-labels"><span>▲ ${adv} advancing</span><span>${Math.max(traded.length-adv-dec,0)} unchanged</span><span>${dec} declining ▼</span></div>
    <div class="grid">
      <div class="stat"><div class="k">Turnover</div><div class="v">${fmtRs(num(sum['Total Turnovers (Rs.)']))}</div></div>
      <div class="stat"><div class="k">Shares traded</div><div class="v">${fmtInt(num(sum['Total Traded Shares']))}</div></div>
      <div class="stat"><div class="k">Transactions</div><div class="v">${fmtInt(num(sum['Total Transaction']))}</div></div>
      <div class="stat"><div class="k">Scrips traded</div><div class="v">${esc(sum['Total Scrips Traded']||traded.length)}</div></div>
    </div>
  </section>
  <h2 class="section">Top gainers</h2><div class="card">${gainers.map(s=>stockRow(s)).join('')}</div>
  <h2 class="section">Top losers</h2><div class="card">${losers.map(s=>stockRow(s)).join('')}</div>
  <h2 class="section">Top turnover</h2><div class="card">${turnover.map(s=>stockRow(s,
    `<div class="right"><div class="price">${fmtRs(s.turnover)}</div><div class="pct flat">turnover</div></div>`)).join('')}</div>
  <h2 class="section">Sector indices</h2><div class="sector-grid">
    ${[...state.market.subIndices].sort((a,b)=>(b.pct||0)-(a.pct||0)).map(i=>`
      <div class="sector-tile ${(i.pct||0)>0?'pos':(i.pct||0)<0?'neg':''}">
      <div class="name">${esc(i.name)}</div><div class="val">${fmt(i.close)}</div>${pctHtml(i.pct)}</div>`).join('')}
  </div>
  <p class="foot-note">Data from ShareSansar, an unofficial aggregator of NEPSE data — it can be delayed and is not
  investment advice. This app cannot place buy/sell orders; trading happens only through your licensed broker (TMS).
  Market hours Mon–Fri, 11:00 AM–3:00 PM NPT.</p>`;
}
function renderStocks(v){
  const sectors=[...new Set([...state.stocks.values()].map(s=>s.sector).filter(Boolean))].sort();
  let list=[...state.stocks.values()];
  const q=state.query.trim().toUpperCase();
  if(q) list=list.filter(s=>s.symbol.includes(q)||(s.name||'').toUpperCase().includes(q));
  if(state.sectorFilter) list=list.filter(s=>s.sector===state.sectorFilter);
  const key={turnover:s=>s.turnover||0,price:s=>s.ltp||0,gainers:s=>s.pct??-999,
    losers:s=>-(s.pct??999),volume:s=>s.volume||0,symbol:s=>s.symbol}[state.sortBy];
  list.sort((a,b)=>state.sortBy==='symbol'?String(key(a)).localeCompare(key(b)):key(b)-key(a));
  v.innerHTML=`
  <div class="searchbar">
    <input type="search" id="q" placeholder="Search symbol or company…" value="${esc(state.query)}">
    <select id="sectorSel"><option value="">All sectors</option>
      ${sectors.map(s=>`<option ${s===state.sectorFilter?'selected':''}>${esc(s)}</option>`).join('')}</select>
    <select id="sortSel">
      ${[['turnover','Top turnover'],['gainers','Top gainers'],['losers','Top losers'],
         ['volume','Top volume'],['price','Highest price'],['symbol','A–Z']]
        .map(([k,l])=>`<option value="${k}" ${k===state.sortBy?'selected':''}>${l}</option>`).join('')}
    </select>
  </div>
  <p class="foot-note" style="margin:0 0 10px">${list.length} scrips · all listed scrips included, new listings appear automatically on directory refresh.</p>
  <div class="card">${list.slice(0,300).map(s=>stockRow(s)).join('')||
    '<div class="empty">No scrip matches.</div>'}</div>
  ${list.length>300?'<p class="foot-note">Showing first 300 — search to narrow down.</p>':''}`;
  $('#q').addEventListener('input',e=>{ state.query=e.target.value;
    const pos=e.target.selectionStart; renderStocks(v);
    const nq=$('#q'); nq.focus(); nq.setSelectionRange(pos,pos); });
  $('#sectorSel').addEventListener('change',e=>{state.sectorFilter=e.target.value;render();});
  $('#sortSel').addEventListener('change',e=>{state.sortBy=e.target.value;render();});
}
function renderPicks(v){
  const scored=tradedStocks().map(s=>({s,q:quickScore(s)})).filter(x=>x.q)
    .sort((a,b)=>b.q.score-a.q.score);
  const list=state.picksMode==='up'?scored.slice(0,15):scored.slice(-15).reverse();
  v.innerHTML=`
  <div class="warn">⚠️ <b>Pattern scores, not predictions.</b> These scores (-100 to +100) summarise recent price
  patterns only. They are often wrong, are not buy/sell advice, and past movement does not guarantee future results.
  Open a scrip for its full 1–2 month history score.</div>
  <div class="pills">
    <button class="pill ${state.picksMode==='up'?'active':''}" data-picks="up">Strongest uptrend</button>
    <button class="pill ${state.picksMode==='down'?'active':''}" data-picks="down">Strongest downtrend</button>
  </div>
  <div class="card">${list.map(({s,q})=>stockRow(s,
    `<div class="score-badge ${q.score>=12?'pos':q.score<=-12?'neg':''}">${q.score>0?'+':''}${q.score}</div>`)).join('')}</div>
  <p class="foot-note">Quick score uses today's price vs 120/180-day averages, 52-week range position and today's move,
  across ${scored.length} traded scrips.</p>`;
  v.querySelectorAll('[data-picks]').forEach(b=>b.onclick=()=>{state.picksMode=b.dataset.picks;render();});
}
function renderWatch(v){
  const list=[...state.watch].map(sym=>state.stocks.get(sym)).filter(Boolean);
  const myAlerts=state.alerts;
  v.innerHTML=`
  ${list.length?`<div class="card">${list.map(s=>stockRow(s)).join('')}</div>`
    :`<div class="empty"><span class="big">☆</span>Watchlist is empty.<br>Tap ☆ on any scrip to watch it here.</div>`}
  <h2 class="section">Price alerts</h2>
  ${myAlerts.length?`<div class="card">${myAlerts.map((a,i)=>{
      const s=state.stocks.get(a.symbol);
      return `<div class="row ${a.triggered?'triggered':''}" style="cursor:default">
        <div class="main"><div class="sym">${esc(a.symbol)} ${a.triggered?'🔔':''}</div>
        <div class="name">Alert when ${a.dir} Rs ${fmt(a.price)}${s&&s.ltp!=null?' · now Rs '+fmt(s.ltp):''}${a.triggered?' · triggered':''}</div></div>
        <button class="btn ghost small" data-del-alert="${i}">Delete</button></div>`;}).join('')}</div>`
    :'<p class="foot-note">No alerts yet. Open a scrip and tap “Set alert”. Alerts are checked whenever market data refreshes in the app.</p>'}`;
  v.querySelectorAll('[data-del-alert]').forEach(b=>b.onclick=()=>{
    state.alerts.splice(Number(b.dataset.delAlert),1); save(LS.alerts,state.alerts); render(); });
}
function renderPortfolio(v){
  let invested=0,current=0,priced=0;
  const rows=state.portfolio.map((h,i)=>{
    const s=state.stocks.get(h.symbol); const ltp=s?s.ltp:null;
    const inv=h.qty*h.buyPrice; invested+=inv;
    let cur=null,pnl=null; if(ltp!=null){cur=h.qty*ltp;current+=cur;priced++;pnl=cur-inv;}
    return `<div class="row" data-open="${esc(h.symbol)}">
      <div class="main"><div class="sym">${esc(h.symbol)}</div>
      <div class="name">${fmtInt(h.qty)} kitta @ Rs ${fmt(h.buyPrice)}${ltp!=null?' · LTP Rs '+fmt(ltp):' · no price yet'}</div></div>
      <div class="right"><div class="price">${cur!=null?fmtRs(cur):'—'}</div>
      ${pnl!=null?`<span class="pct ${pnl>=0?'up':'down'}">${pnl>=0?'▲':'▼'} ${fmtRs(Math.abs(pnl))} (${fmt(Math.abs(pnl/inv*100))}%)</span>`:''}</div>
      <button class="btn ghost small" data-del-holding="${i}">✕</button></div>`;
  }).join('');
  const pnl=current-invested;
  v.innerHTML=`
  <section class="hero"><div class="label">Portfolio value</div>
    <div class="index-value" style="font-size:32px">${priced?fmtRs(current):'—'}</div>
    ${priced?`<span class="chip ${pnl>=0?'up':'down'}">${pnl>=0?'▲':'▼'} ${fmtRs(Math.abs(pnl))} (${fmt(Math.abs(pnl/invested*100))}%)</span>
    <span class="chip flat" style="background:var(--surface2)">Invested ${fmtRs(invested)}</span>`:''}
  </section>
  <h2 class="section">Holdings</h2>
  ${state.portfolio.length?`<div class="card">${rows}</div>`
    :`<div class="empty"><span class="big">◈</span>No holdings yet.<br>Open a scrip and tap “Add holding”, or add one below.</div>`}
  <div style="margin-top:16px"><button class="btn" id="addHoldingBtn">+ Add holding</button></div>
  <p class="foot-note">Holdings are stored only on this phone. This is not your Mero Share account and cannot
  apply for IPOs or place orders — use Mero Share / your broker for that.</p>`;
  $('#addHoldingBtn').onclick=()=>openHoldingForm('');
  v.querySelectorAll('[data-del-holding]').forEach(b=>b.onclick=e=>{ e.stopPropagation();
    state.portfolio.splice(Number(b.dataset.delHolding),1); save(LS.port,state.portfolio); render(); });
}
/* ---------- detail sheet ---------- */
function closeSheet(){ $('#sheetRoot').innerHTML=''; }
function openSheet(html){
  $('#sheetRoot').innerHTML=`<div class="sheet-backdrop" id="backdrop"><div class="sheet">${html}</div></div>`;
  $('#backdrop').addEventListener('click',e=>{ if(e.target.id==='backdrop') closeSheet(); });
  const c=$('#sheetClose'); if(c)c.onclick=closeSheet;
}
async function openDetail(symbol){
  const s=state.stocks.get(symbol); if(!s)return;
  const watched=state.watch.has(symbol);
  const q=quickScore(s);
  openSheet(`
    <div class="sheet-head"><div><h2>${esc(s.symbol)}</h2>
      <p class="sub">${esc(s.name||'')} ${s.sector?'· '+esc(s.sector):''}</p></div>
      <button class="close-btn" id="sheetClose">✕</button></div>
    <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap">
      <span style="font-size:32px;font-weight:800">${s.ltp!=null?'Rs '+fmt(s.ltp):'—'}</span>${pctHtml(s.pct)}
      ${s.traded?'':'<span class="chip flat" style="background:var(--surface2)">not traded in latest session</span>'}
    </div>
    <div class="kv">
      ${[['Open',s.open],['High',s.high],['Low',s.low],['Prev. close',s.prevClose],
         ['VWAP',s.vwap],['Volume',s.volume],['Turnover',null],['Transactions',s.transactions],
         ['52-week high',s.hi52],['52-week low',s.lo52],['120-day avg',s.avg120],['180-day avg',s.avg180]]
        .map(([k,val])=>`<div class="stat"><div class="k">${k}</div><div class="v">${
          k==='Turnover'?fmtRs(s.turnover):k==='Volume'||k==='Transactions'?fmtInt(val):val!=null?'Rs '+fmt(val):'—'}</div></div>`).join('')}
    </div>
    <div id="historyBox"><p class="foot-note">Loading price history & full outlook score…</p></div>
    ${q?`<h2 class="section">Quick pattern score: <span class="${q.score>=12?'up':q.score<=-12?'down':'flat'}">${q.score>0?'+':''}${q.score}</span></h2>
      ${gaugeHtml(q.score)}
      <ul class="reasons">${q.reasons.map(r=>`<li>${esc(r)}</li>`).join('')}</ul>`:''}
    <div class="warn" style="margin-top:14px">⚠️ Scores describe past price patterns only — not a prediction and not buy/sell advice.</div>
    <div class="form-actions">
      <button class="btn ${watched?'ghost':''}" id="dWatch">${watched?'★ Watching':'☆ Watch'}</button>
      <button class="btn ghost" id="dHolding">Add holding</button>
      <button class="btn ghost" id="dAlert">Set alert</button>
    </div>`);
  $('#dWatch').onclick=()=>{ toggleWatch(symbol); openDetail(symbol); };
  $('#dHolding').onclick=()=>openHoldingForm(symbol);
  $('#dAlert').onclick=()=>openAlertForm(symbol);
  loadHistory(symbol);
}
async function loadHistory(symbol){
  const box=$('#historyBox'); if(!box)return;
  try{
    const page=await getText(`${SS}/company/${symbol.toLowerCase()}`);
    const token=(page.match(/<meta name="_token" content="([^"]+)"/)||[])[1];
    const cid=(page.match(/id="companyid"[^>]*>([^<]+)</)||[])[1];
    if(!token||!cid) throw new Error('company page layout changed');
    const txt=await getText(SS+'/company-price-history',{method:'POST',
      headers:{'X-CSRF-Token':token,'X-Requested-With':'XMLHttpRequest',
        'Content-Type':'application/x-www-form-urlencoded'},
      body:`company=${encodeURIComponent(cid.trim())}&draw=1&start=0&length=180`});
    const data=(JSON.parse(txt).data||[]).slice().reverse();
    if(!data.length) throw new Error('no history returned');
    const closes=data.map(d=>num(d.close)).filter(v=>v!=null);
    const vols=data.map(d=>num(d.traded_quantity)||0);
    const out=outlookScore(closes,vols);
    box.innerHTML=`
      <h2 class="section">Price history (${data.length} sessions)</h2>
      <canvas class="chart" id="histChart" width="720" height="360"></canvas>
      ${out?`<h2 class="section">Full outlook score: <span class="${out.score>=12?'up':out.score<=-12?'down':'flat'}">${out.score>0?'+':''}${out.score}</span>
        <span class="pct flat">${esc(out.stance)}</span></h2>
        ${gaugeHtml(out.score)}
        <ul class="reasons">${out.reasons.map(r=>`<li>${esc(r)}</li>`).join('')}</ul>`:''}`;
    drawChart($('#histChart'),closes);
  }catch(e){
    box.innerHTML=`<p class="foot-note">Price history could not load (${esc(e.message)}). Today's figures above are still current.</p>`;
  }
}
function drawChart(canvas,closes){
  if(!canvas||closes.length<2)return;
  const ctx=canvas.getContext('2d'); const W=canvas.width,H=canvas.height,pad=28;
  const min=Math.min(...closes),max=Math.max(...closes),range=(max-min)||1;
  const dark=document.documentElement.dataset.theme==='dark';
  ctx.clearRect(0,0,W,H);
  ctx.strokeStyle=dark?'#3A332A':'#F0DFC8'; ctx.lineWidth=1;
  for(let i=0;i<=3;i++){ const y=pad+(H-2*pad)*i/3; ctx.beginPath();ctx.moveTo(pad,y);ctx.lineTo(W-pad,y);ctx.stroke(); }
  const xy=i=>[pad+(W-2*pad)*i/(closes.length-1), H-pad-(H-2*pad)*(closes[i]-min)/range];
  const line=(vals,color,width)=>{ ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();
    let started=false; vals.forEach((val,i)=>{ if(val==null)return; const [x,y]=[pad+(W-2*pad)*i/(closes.length-1),
      H-pad-(H-2*pad)*(val-min)/range]; started?ctx.lineTo(x,y):ctx.moveTo(x,y); started=true; }); ctx.stroke(); };
  line(closes.map((_,i)=>i>=19?sma(closes.slice(0,i+1),20):null),'#F59E0B',2);
  line(closes,'#EA580C',3);
  ctx.fillStyle=dark?'#A8A29E':'#6B7280'; ctx.font='22px system-ui';
  ctx.fillText('Rs '+fmt(max,0),pad,24); ctx.fillText('Rs '+fmt(min,0),pad,H-6);
  ctx.fillText('— close   — 20-day avg',W-300,24);
}
function toggleWatch(symbol){
  state.watch.has(symbol)?state.watch.delete(symbol):state.watch.add(symbol);
  save(LS.watch,[...state.watch]); render();
}
function openHoldingForm(symbol){
  openSheet(`<div class="sheet-head"><h2>Add holding</h2><button class="close-btn" id="sheetClose">✕</button></div>
  <form class="form" id="holdingForm">
    <label>Symbol</label><input name="symbol" required value="${esc(symbol)}" placeholder="e.g. NABIL" style="text-transform:uppercase">
    <label>Quantity (kitta)</label><input name="qty" type="number" min="1" step="any" required>
    <label>Buy price (Rs)</label><input name="buyPrice" type="number" min="0" step="any" required>
    <div class="form-actions"><button type="button" class="btn ghost" id="cancelBtn">Cancel</button>
    <button class="btn" type="submit">Save holding</button></div></form>`);
  $('#cancelBtn').onclick=closeSheet;
  $('#holdingForm').onsubmit=e=>{ e.preventDefault(); const f=new FormData(e.target);
    const sym=String(f.get('symbol')).trim().toUpperCase();
    state.portfolio.push({symbol:sym,qty:Number(f.get('qty')),buyPrice:Number(f.get('buyPrice'))});
    save(LS.port,state.portfolio); closeSheet(); state.tab='portfolio'; render(); toast(sym+' holding saved'); };
}
function openAlertForm(symbol){
  const s=state.stocks.get(symbol);
  openSheet(`<div class="sheet-head"><h2>Price alert · ${esc(symbol)}</h2><button class="close-btn" id="sheetClose">✕</button></div>
  <p class="sub">Current LTP ${s&&s.ltp!=null?'Rs '+fmt(s.ltp):'—'}. Checked whenever market data refreshes in the app.</p>
  <form class="form" id="alertForm">
    <label>Alert when price goes</label>
    <select name="dir"><option value="above">Above</option><option value="below">Below</option></select>
    <label>Target price (Rs)</label><input name="price" type="number" min="0" step="any" required value="${s&&s.ltp!=null?s.ltp:''}">
    <div class="form-actions"><button type="button" class="btn ghost" id="cancelBtn">Cancel</button>
    <button class="btn" type="submit">Save alert</button></div></form>`);
  $('#cancelBtn').onclick=closeSheet;
  $('#alertForm').onsubmit=e=>{ e.preventDefault(); const f=new FormData(e.target);
    state.alerts.push({symbol,dir:String(f.get('dir')),price:Number(f.get('price')),triggered:false});
    save(LS.alerts,state.alerts); closeSheet(); toast('Alert saved for '+symbol); };
}
/* ---------- wiring ---------- */
document.addEventListener('click',e=>{
  const star=e.target.closest('[data-star]');
  if(star){ e.stopPropagation(); toggleWatch(star.dataset.star); return; }
  const row=e.target.closest('[data-open]');
  if(row&&!e.target.closest('button')) openDetail(row.dataset.open);
});
$('#tabbar').addEventListener('click',e=>{ const b=e.target.closest('[data-tab]');
  if(b){ state.tab=b.dataset.tab; render(); window.scrollTo(0,0); } });
$('#refreshBtn').onclick=()=>refresh(false);
function applyTheme(t){ document.documentElement.dataset.theme=t; save(LS.theme,t); }
applyTheme(load(LS.theme,'light'));
$('#themeBtn').onclick=()=>applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
const cached=load(LS.snap,null);
if(cached) applySnapshot(cached);
render();
refresh(false);
}
