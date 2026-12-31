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
function num(s){
  if(s==null||typeof s==='boolean') return null;
  if(typeof s==='number') return isFinite(s)?s:null;
  const cleaned=String(s).replace(/,/g,'').replace(/%/g,'').trim();
  if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned)) return null;
  const v=Number(cleaned);
  return isFinite(v)?v:null;
}
function decodeEntities(s){
  const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(m,ent)=>{
    if(ent[0]==='#'){
      const code=ent[1]==='x'||ent[1]==='X'?parseInt(ent.slice(2),16):parseInt(ent.slice(1),10);
      return code>=0&&code<=0x10ffff?String.fromCodePoint(code):m;
    }
    const low=ent.toLowerCase();
    return Object.prototype.hasOwnProperty.call(named,low)?named[low]:m;
  });
}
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
  const cell=(r,idx)=>idx>=0?r[idx]:null;
  const stocks=[];
  for(let i=headIdx+1;i<rows.length;i++){
    const r=rows[i]; const sym=(cell(r,C.sym)||'').trim();
    if(!sym||sym.toUpperCase()==='SYMBOL'||r.length<head.length-2) continue;
    stocks.push({symbol:sym, conf:num(cell(r,C.conf)), open:num(cell(r,C.open)), high:num(cell(r,C.high)),
      low:num(cell(r,C.low)), close:num(cell(r,C.close)), ltp:num(cell(r,C.ltp)), vwap:num(cell(r,C.vwap)),
      volume:num(cell(r,C.vol)), prevClose:num(cell(r,C.prev)), turnover:num(cell(r,C.turnover)),
      transactions:num(cell(r,C.trans)), diff:num(cell(r,C.diff)), pct:num(cell(r,C.diffPct)),
      avg120:num(cell(r,C.avg120)), avg180:num(cell(r,C.avg180)), hi52:num(cell(r,C.hi52)), lo52:num(cell(r,C.lo52)),
      traded:true});
  }
  const m=html.match(/As of\s*:\s*(?:<[^>]+>\s*)*(\d{4}-\d{2}-\d{2})/i) || html.match(/(\d{4}-\d{2}-\d{2})/);
  return {asOf:m?m[1]:null, stocks};
}
/* company-list sector JSON: full listed directory, one sector at a time */
function parseCompanyList(jsonText, sectorName){
  const j=JSON.parse(jsonText); const out=[];
  const rows=Array.isArray(j&&j.data)?j.data:[];
  for(const d of rows){
    if(!d) continue;
    const sym=stripTags(d.symbol||''); if(!sym) continue;
    out.push({symbol:sym, name:stripTags(d.companyname||''), sector:sectorName,
      listedShares:num(d.shares), paidUp:num(d.paidup), listingDate:d.listing_date||null,
      marketCap:num(d.marketcap), dirLtp:num(d.ltp), dirDate:d.date||null});
  }
  return out;
}
/* Quick pattern score from today's snapshot fields only (-100..100). */
function quickScore(s){
  if(!s||s.ltp==null||!isFinite(s.ltp)||s.ltp<=0) return null;
  let score=0; const reasons=[];
  const vs=(avg,label,w)=>{ if(avg!=null&&isFinite(avg)&&avg>0){ const p=(s.ltp-avg)/avg*100;
    score+=Math.max(-w,Math.min(w,p*1.6));
    reasons.push(`Trading ${Math.abs(p).toFixed(1)}% ${p>=0?'above':'below'} its ${label} average`); } };
  vs(s.avg120,'120-day',34); vs(s.avg180,'180-day',26);
  if(s.hi52!=null&&s.lo52!=null&&isFinite(s.hi52)&&isFinite(s.lo52)&&s.hi52>s.lo52){
    const rawPos=(s.ltp-s.lo52)/(s.hi52-s.lo52);
    const pos=Math.max(0,Math.min(1,rawPos));
    score+=(pos-0.5)*30;
    if(rawPos>1) reasons.push('Above its recorded 52-week high');
    else if(rawPos<0) reasons.push('Below its recorded 52-week low');
    else reasons.push(`${Math.round(pos*100)}% up its 52-week range`);
  }
  if(s.pct!=null&&isFinite(s.pct)){
    score+=Math.max(-10,Math.min(10,s.pct*1.5));
    if(!reasons.length) reasons.push(`Moved ${s.pct>=0?'+':''}${s.pct.toFixed(2)}% in the latest session (limited history)`);
  }
  return {score:Math.round(Math.max(-100,Math.min(100,score))), reasons};
}
function sma(vals,n){
  if(!vals||n<=0||vals.length<n) return null;
  let t=0; for(let i=vals.length-n;i<vals.length;i++) t+=vals[i];
  return t/n;
}
/* Wilder's RSI(14) over closes (oldest->newest). Returns 50 for a flat series. */
function rsi14(closes){
  if(!closes||closes.length<15) return null;
  let gain=0,loss=0;
  for(let i=1;i<=14;i++){ const d=closes[i]-closes[i-1]; if(d>0)gain+=d; else loss-=d; }
  let avgGain=gain/14, avgLoss=loss/14;
  for(let i=15;i<closes.length;i++){
    const d=closes[i]-closes[i-1];
    avgGain=(avgGain*13+(d>0?d:0))/14;
    avgLoss=(avgLoss*13+(d<0?-d:0))/14;
  }
  if(avgGain===0&&avgLoss===0) return 50;
  if(avgLoss===0) return 100;
  const rs=avgGain/avgLoss;
  return 100-100/(1+rs);
}
/* Full 1–2 month outlook score from daily history (oldest→newest closes). */
function outlookScore(closes, volumes){
  if(!closes||closes.length<25) return null;
  const last=closes[closes.length-1];
  if(!isFinite(last)||last<=0) return null;
  const reasons=[]; let score=0;
  const trend=(days,label,w)=>{ if(closes.length>days){
    const prev=closes[closes.length-1-days];
    if(!isFinite(prev)||prev<=0) return null;
    const p=(last-prev)/prev*100;
    score+=Math.max(-w,Math.min(w,p*1.8));
    reasons.push(`${p>=0?'Rose':'Fell'} ${Math.abs(p).toFixed(1)}% over the last ${label}`); return p; } return null; };
  trend(22,'month (22 trading days)',30); trend(44,'two months (44 trading days)',24);
  const s20=sma(closes,20), s50=sma(closes,50);
  if(s20&&s20>0){ const p=(last-s20)/s20*100; score+=Math.max(-16,Math.min(16,p*1.6));
    reasons.push(`Trading ${Math.abs(p).toFixed(1)}% ${p>=0?'above':'below'} its 20-day average`); }
  if(s50&&s50>0){ const p=(last-s50)/s50*100; score+=Math.max(-14,Math.min(14,p*1.2));
    reasons.push(`Trading ${Math.abs(p).toFixed(1)}% ${p>=0?'above':'below'} its 50-day average`); }
  const r=rsi14(closes);
  if(r!=null){ if(r>75){score-=8;reasons.push(`RSI(14) is ${Math.round(r)} — overbought; sharp run-ups often cool off`);}
    else if(r<30){score-=6;reasons.push(`RSI(14) is ${Math.round(r)} — oversold; beaten-down scrips sometimes bounce, but can also keep falling`);}
    else {score+=6;reasons.push(`RSI(14) is ${Math.round(r)} — momentum is firm without being extreme`);} }
  if(Array.isArray(volumes)&&volumes.length>=25){
    const recent=sma(volumes.slice(-5),5), base=sma(volumes.slice(-25,-5),20);
    if(recent!=null&&base!=null&&base>0){ const ratio=recent/base;
      if(ratio>1.6) reasons.push('Volume is well above its recent average');
      else if(ratio<0.45) reasons.push('Trading is thin lately — price moves carry less weight'); } }
  score=Math.round(Math.max(-100,Math.min(100,score)));
  const stance=score>=35?'Strong uptrend':score>=12?'Uptrend':score<=-35?'Strong downtrend':score<=-12?'Downtrend':'Sideways — no clear trend';
  return {score, stance, reasons, rsi:r};
}
/* NEPSE equity broker commission slabs (SEBON post-10% cut):
   <=50k: 0.36% (min Rs 10), <=500k: 0.33%, <=2M: 0.30%, <=10M: 0.27%, >10M: 0.24%. */
function brokerCommission(amount){
  if(!isFinite(amount)||amount<=0) return 0;
  let rate=0.0024;
  if(amount<=50000) rate=0.0036;
  else if(amount<=500000) rate=0.0033;
  else if(amount<=2000000) rate=0.0030;
  else if(amount<=10000000) rate=0.0027;
  return Math.max(10, amount*rate);
}
const SEBON_FEE_RATE=0.00015;
const DP_CHARGE=25;
function calcBuy(qty,price){
  if(!isFinite(qty)||!isFinite(price)||qty<=0||price<=0) return null;
  const amount=qty*price;
  const commission=brokerCommission(amount);
  const sebonFee=amount*SEBON_FEE_RATE;
  const dpFee=DP_CHARGE;
  const totalFees=commission+sebonFee+dpFee;
  const totalPayable=amount+totalFees;
  return {amount,commission,sebonFee,dpFee,totalFees,totalPayable,perShare:totalPayable/qty};
}
function calcSell(qty,sellPrice,buyPrice,taxRatePct=7.5){
  if(!isFinite(qty)||!isFinite(sellPrice)||qty<=0||sellPrice<=0) return null;
  const safeBuy=isFinite(buyPrice)&&buyPrice>=0?buyPrice:0;
  const safeTax=isFinite(taxRatePct)&&taxRatePct>=0?taxRatePct:0;
  const amount=qty*sellPrice;
  const commission=brokerCommission(amount);
  const sebonFee=amount*SEBON_FEE_RATE;
  const dpFee=DP_CHARGE;
  const sellFees=commission+sebonFee+dpFee;
  const buyInfo=safeBuy>0?calcBuy(qty,safeBuy):null;
  const buyCost=buyInfo?buyInfo.totalPayable:0;
  const preTaxProceeds=amount-sellFees;
  const grossGain=preTaxProceeds-buyCost;
  const cgt=grossGain>0?grossGain*(safeTax/100):0;
  const netReceivable=preTaxProceeds-cgt;
  const netPnl=netReceivable-buyCost;
  let breakeven=0;
  if(buyInfo){
    let est=(buyCost+dpFee+10)/qty;
    for(let i=0;i<5;i++){
      const c=brokerCommission(est*qty);
      est=(buyCost+dpFee+c)/(qty*(1-SEBON_FEE_RATE));
    }
    breakeven=est;
  }
  return {amount,commission,sebonFee,dpFee,sellFees,buyCost,grossGain,cgt,netReceivable,netPnl,breakeven};
}
/* Approximate NEPSE session status in Nepal Time (UTC+5:45, Mon–Fri). Holidays not tracked. */
function marketStatus(now=new Date()){
  const ms=(now instanceof Date?now.getTime():Number(now));
  const npt=new Date(ms+345*60*1000);
  const day=npt.getUTCDay(); // 0=Sun .. 6=Sat
  const mins=npt.getUTCHours()*60+npt.getUTCMinutes();
  const isWeekday=day>=1&&day<=5;
  if(isWeekday&&mins>=660&&mins<900) return {state:'open',label:'Market Open · NPT'};
  if(isWeekday&&mins>=630&&mins<645) return {state:'pre',label:'Pre-open · NPT'};
  return {state:'closed',label:'Market Closed · NPT'};
}
if(typeof module!=='undefined'&&module.exports){
  module.exports={num,decodeEntities,stripTags,parseTableRows,parseMarketPage,parseTodaySharePrice,parseCompanyList,quickScore,outlookScore,rsi14,sma,brokerCommission,calcBuy,calcSell,marketStatus};
}

/* ---------- app (browser / Android WebView only) ---------- */
if(typeof document!=='undefined'){

const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,d=2)=>v==null||!isFinite(v)?'—':Number(v).toLocaleString('en-IN',{minimumFractionDigits:d,maximumFractionDigits:d});
const fmtInt=v=>v==null||!isFinite(v)?'—':Math.round(v).toLocaleString('en-IN');
function fmtRs(v){ if(v==null||!isFinite(v))return '—'; const sign=v<0?'-':''; const a=Math.abs(v);
  if(a>=1e11)return sign+'Rs '+fmt(a/1e11)+' kharba'; if(a>=1e9)return sign+'Rs '+fmt(a/1e9)+' arba';
  if(a>=1e7)return sign+'Rs '+fmt(a/1e7)+' crore'; if(a>=1e5)return sign+'Rs '+fmt(a/1e5)+' lakh';
  return sign+'Rs '+fmtInt(a); }
const pctHtml=p=>p==null||!isFinite(p)?'':`<span class="pct ${p>0?'up':p<0?'down':'flat'}">${p>0?'▲':p<0?'▼':'■'} ${fmt(Math.abs(p))}%</span>`;
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.hidden=false;
  clearTimeout(t._h); t._h=setTimeout(()=>t.hidden=true,2600); }
function load(key,fallback){ try{ const v=localStorage.getItem(key); return v?JSON.parse(v):fallback; }catch(e){ return fallback; } }
function loadArray(key){ const v=load(key,[]); return Array.isArray(v)?v:[]; }
function save(key,val){ try{ localStorage.setItem(key,JSON.stringify(val)); }catch(e){} }

let state={
  tab:'market', market:null, stocks:new Map(), asOf:null, fetchedAt:null,
  watch:new Set(loadArray(LS.watch).filter(x=>typeof x==='string'&&x.trim())),
  portfolio:loadArray(LS.port).filter(h=>h&&typeof h.symbol==='string'&&h.symbol.trim()&&isFinite(Number(h.qty))&&Number(h.qty)>0&&isFinite(Number(h.buyPrice))&&Number(h.buyPrice)>=0)
    .map(h=>({symbol:h.symbol.trim().toUpperCase(),qty:Number(h.qty),buyPrice:Number(h.buyPrice)})),
  alerts:loadArray(LS.alerts).filter(a=>a&&typeof a.symbol==='string'&&a.symbol.trim()&&(a.dir==='above'||a.dir==='below')&&isFinite(Number(a.price))&&Number(a.price)>0)
    .map(a=>({symbol:a.symbol.trim().toUpperCase(),dir:a.dir,price:Number(a.price),triggered:Boolean(a.triggered),triggeredAt:a.triggeredAt||null})),
  query:'', sectorFilter:'', stockFilter:'all', sortBy:'turnover', picksMode:'up', picksSector:'', refreshing:false
};

/* Native bridge fetch (Android) avoids CORS; plain fetch in a browser. */
let fetchSeq=0; const fetchWaiters=new Map();
function decodeBase64Utf8(b64){
  if(!b64) return '';
  const bin=atob(b64);
  if(typeof TextDecoder!=='undefined'){
    const bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
    return new TextDecoder('utf-8',{fatal:false}).decode(bytes);
  }
  return bin;
}
window.__nepseFetchCb=function(id,ok,status,b64){
  const w=fetchWaiters.get(id); if(!w)return;
  fetchWaiters.delete(id); clearTimeout(w.timer);
  let body=''; try{ body=decodeBase64Utf8(b64); }catch(e){ body=''; }
  if(ok) w.resolve({status,body}); else w.reject(new Error(body||('HTTP '+status)));
};
function netFetch(url,opts={}){
  if(window.NepseNative&&window.NepseNative.fetch){
    return new Promise((resolve,reject)=>{
      const id=++fetchSeq;
      const timer=setTimeout(()=>{ if(fetchWaiters.delete(id)) reject(new Error('Request timed out')); },45000);
      fetchWaiters.set(id,{resolve,reject,timer});
      try{
        window.NepseNative.fetch(id,opts.method||'GET',url,opts.body||'',JSON.stringify(opts.headers||{}));
      }catch(e){
        clearTimeout(timer); fetchWaiters.delete(id); reject(e);
      }
    });
  }
  const ac=typeof AbortController!=='undefined'?new AbortController():null;
  const timer=ac?setTimeout(()=>ac.abort(),45000):null;
  return fetch(url,{method:opts.method||'GET',headers:opts.headers||{},body:opts.body||undefined,signal:ac?ac.signal:undefined})
    .then(async r=>({status:r.status,body:await r.text()}))
    .finally(()=>{ if(timer) clearTimeout(timer); });
}
async function getText(url,opts){ const r=await netFetch(url,opts);
  if(r.status>=400) throw new Error('HTTP '+r.status+' from ShareSansar'); return r.body; }

function mergeDirectory(dir){
  if(!Array.isArray(dir)) return;
  for(const d of dir){ if(!d||!d.symbol) continue;
    const cur=state.stocks.get(d.symbol)||{symbol:d.symbol,traded:false};
    Object.assign(cur,d); if(cur.ltp==null&&d.dirLtp!=null)cur.ltp=d.dirLtp;
    state.stocks.set(d.symbol,cur); }
}
function applySnapshot(snap){
  if(!snap||!snap.market||!Array.isArray(snap.stocks)) return;
  state.market=snap.market; state.asOf=snap.asOf||null; state.fetchedAt=snap.fetchedAt||null;
  state.stocks=new Map();
  const dir=load(LS.dir,null); if(dir&&Array.isArray(dir.list)) mergeDirectory(dir.list);
  for(const s of snap.stocks){ if(!s||!s.symbol) continue;
    const cur=state.stocks.get(s.symbol)||{symbol:s.symbol};
    Object.assign(cur,s); state.stocks.set(s.symbol,cur); }
}
async function refreshDirectory(force){
  const dir=load(LS.dir,null);
  if(!force&&dir&&Array.isArray(dir.list)&&Date.now()-(dir.fetchedAt||0)<20*3600*1000){
    mergeDirectory(dir.list); return dir.list.length;
  }
  const prevBySector=new Map();
  if(dir&&Array.isArray(dir.list)){
    for(const d of dir.list){
      if(!d||!d.symbol) continue;
      const sec=d.sector||'';
      if(!prevBySector.has(sec)) prevBySector.set(sec,[]);
      prevBySector.get(sec).push(d);
    }
  }
  const all=[]; let okSectors=0;
  for(let i=0;i<SECTORS.length;i+=4){
    const batch=SECTORS.slice(i,i+4);
    const results=await Promise.all(batch.map(async ([id,name])=>{
      try{
        const txt=await getText(`${SS}/company-list?sector=${id}&draw=1&start=0&length=1000`,
          {headers:{'X-Requested-With':'XMLHttpRequest'}});
        return {ok:true,list:parseCompanyList(txt,name)};
      }catch(e){
        /* one sector failing must not drop cached entries or kill refresh */
        return {ok:false,list:prevBySector.get(name)||[]};
      }
    }));
    for(const r of results){ if(r.ok) okSectors++; all.push(...r.list); }
  }
  if(okSectors>0&&all.length>100){
    const fetchedAt=okSectors===SECTORS.length?Date.now():(dir&&dir.fetchedAt?dir.fetchedAt:0);
    save(LS.dir,{fetchedAt,list:all}); mergeDirectory(all);
  } else if(dir&&Array.isArray(dir.list)){
    mergeDirectory(dir.list);
  }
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
    save(LS.snap,snap); applySnapshot(snap); render();
    setStatus('Updating full listed-scrip directory…');
    await refreshDirectory(forceDir);
    checkAlerts();
    setStatus('');
    toast('Market updated · '+(state.asOf||'latest session'));
  }catch(e){
    setStatus('Could not refresh ('+esc(e.message)+'). Showing last saved data'+
      (state.fetchedAt?' from '+esc(new Date(state.fetchedAt).toLocaleString()):'')+'.');
  }finally{
    state.refreshing=false; btn.disabled=false; btn.textContent='↻ Refresh'; render();
  }
}
function setStatus(html){ const b=$('#statusBar'); if(!html){b.hidden=true;b.innerHTML='';}
  else{b.hidden=false;b.innerHTML=html;} }
function checkAlerts(){
  let changed=false; const hits=[];
  for(const a of state.alerts){
    if(a.dir!=='above'&&a.dir!=='below') continue;
    if(!isFinite(a.price)) continue;
    const s=state.stocks.get(a.symbol);
    if(s&&s.ltp!=null&&isFinite(s.ltp)){
      const hit=a.dir==='above'?s.ltp>=a.price:s.ltp<=a.price;
      if(hit&&!a.triggered){ a.triggered=true; a.triggeredAt=Date.now(); changed=true; hits.push({a,ltp:s.ltp}); }
    }
  }
  if(changed) save(LS.alerts,state.alerts);
  if(hits.length===1){
    const {a,ltp}=hits[0];
    toast(`🔔 ${a.symbol} is Rs ${fmt(ltp)} — your ${a.dir} Rs ${fmt(a.price)} alert hit`);
  }else if(hits.length>1){
    toast(`🔔 ${hits.length} alerts hit: ${hits.map(h=>h.a.symbol).join(', ')}`);
  }
}
function nepseIndex(){ return state.market&&Array.isArray(state.market.indices)?state.market.indices.find(i=>/NEPSE Index/i.test(i.name)):null; }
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
    <button class="star ${watched?'on':''}" data-star="${esc(s.symbol)}" aria-label="${watched?'Remove from':'Add to'} watchlist">${watched?'★':'☆'}</button>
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
    v.innerHTML=`<div class="empty"><span class="big">📈</span>No market data saved yet.<br>
      <button class="btn" id="emptyFetchBtn">Fetch latest market</button></div>`;
    const btn=$('#emptyFetchBtn'); if(btn) btn.onclick=()=>refresh(false);
    return;
  }
  const views={market:renderMarket,stocks:renderStocks,picks:renderPicks,watch:renderWatch,portfolio:renderPortfolio};
  (views[state.tab]||renderMarket)(v,idx);
}
function renderMarket(v,idx){
  const sum=state.market.summary||{};
  const traded=tradedStocks();
  const gainers=[...traded].filter(s=>s.pct!=null&&isFinite(s.pct)).sort((a,b)=>b.pct-a.pct).slice(0,5);
  const losers=[...traded].filter(s=>s.pct!=null&&isFinite(s.pct)).sort((a,b)=>a.pct-b.pct).slice(0,5);
  const turnover=[...traded].sort((a,b)=>(b.turnover||0)-(a.turnover||0)).slice(0,5);
  const adv=traded.filter(s=>(s.pct||0)>0).length;
  const dec=traded.filter(s=>(s.pct||0)<0).length;
  const unch=Math.max(0,traded.length-adv-dec);
  const totalBreadth=traded.length||1;
  const idxChange=idx&&idx.change!=null&&isFinite(idx.change)?idx.change:null;
  const idxPct=idx&&idx.pct!=null&&isFinite(idx.pct)?idx.pct:null;
  const idxCls=idxChange==null?'flat':idxChange>0?'up':idxChange<0?'down':'flat';
  const idxArrow=idxChange==null?'':idxChange>0?'▲ ':idxChange<0?'▼ ':'■ ';
  const totalTurnover=sum['Total Turnovers (Rs.)']??sum['Total Turnover (Rs.)'];
  const totalTrans=sum['Total Transaction']??sum['Total Transactions'];
  const otherIndices=Array.isArray(state.market.indices)?state.market.indices.filter(i=>i!==idx):[];
  const subIndices=Array.isArray(state.market.subIndices)?state.market.subIndices:[];
  const ms=marketStatus();
  const msCls=ms.state==='open'?'up':ms.state==='pre'?'accent':'flat';
  v.innerHTML=`
  <section class="hero">
    <div class="hero-top">
      <div class="label">NEPSE Index · ${esc(state.asOf||'')}</div>
      <span class="chip session ${msCls}"><i class="live-dot"></i>${esc(ms.label)}</span>
    </div>
    <div class="index-value">${idx?fmt(idx.close):'—'}</div>
    <div class="chip-row">
      ${idx&&idxChange!=null?`<span class="chip ${idxCls}">${idxArrow}${fmt(Math.abs(idxChange))}${idxPct!=null?` (${fmt(Math.abs(idxPct))}%)`:''}</span>`:''}
      <button type="button" class="chip accent" id="marketCalcBtn" style="cursor:pointer">⊞ Fee &amp; CGT Calc</button>
    </div>
    ${traded.length?`<div class="breadth">
      <div class="breadth-bar" role="img" aria-label="${adv} advancing, ${unch} unchanged, ${dec} declining">
        <div class="b-up" style="width:${(adv/totalBreadth*100).toFixed(2)}%"></div>
        <div class="b-flat" style="width:${(unch/totalBreadth*100).toFixed(2)}%"></div>
        <div class="b-down" style="width:${(dec/totalBreadth*100).toFixed(2)}%"></div>
      </div>
      <div class="breadth-legend">
        <span class="up">▲ ${adv} up</span>
        <span>■ ${unch} flat</span>
        <span class="down">▼ ${dec} down</span>
      </div>
    </div>`:''}
    <div class="grid">
      <div class="stat"><div class="k">Turnover</div><div class="v">${fmtRs(num(totalTurnover))}</div></div>
      <div class="stat"><div class="k">Shares traded</div><div class="v">${fmtInt(num(sum['Total Traded Shares']))}</div></div>
      <div class="stat"><div class="k">Transactions</div><div class="v">${fmtInt(num(totalTrans))}</div></div>
      <div class="stat"><div class="k">Scrips traded</div><div class="v">${esc(sum['Total Scrips Traded']||traded.length)}</div></div>
    </div>
  </section>
  ${otherIndices.length?`<h2 class="section">Market indices</h2><div class="card">
    ${otherIndices.map(i=>`<div class="row" style="cursor:default"><div class="main">
      <div class="sym idx-name">${esc(i.name)}</div></div>
      <div class="right"><div class="price">${fmt(i.close)}</div>${pctHtml(i.pct)}</div></div>`).join('')}
  </div>`:''}
  <h2 class="section">Top gainers</h2><div class="card">${gainers.map(s=>stockRow(s)).join('')||'<div class="empty">No data</div>'}</div>
  <h2 class="section">Top losers</h2><div class="card">${losers.map(s=>stockRow(s)).join('')||'<div class="empty">No data</div>'}</div>
  <h2 class="section">Top turnover</h2><div class="card">${turnover.map(s=>stockRow(s,
    `<div class="right"><div class="price">${fmtRs(s.turnover)}</div><div class="pct flat">turnover</div></div>`)).join('')||'<div class="empty">No data</div>'}</div>
  <h2 class="section">Sector indices</h2><div class="card">
    ${subIndices.map(i=>`<div class="row" style="cursor:default"><div class="main">
      <div class="sym idx-name">${esc(i.name)}</div></div>
      <div class="right"><div class="price">${fmt(i.close)}</div>${pctHtml(i.pct)}</div></div>`).join('')||'<div class="empty">No sector data</div>'}
  </div>
  <p class="foot-note">Data from ShareSansar, an unofficial aggregator of NEPSE data — it can be delayed and is not
  investment advice. This app cannot place buy/sell orders; trading happens only through your licensed broker (TMS).
  Regular hours Mon–Fri, 11:00 AM–3:00 PM NPT (exchange holidays not tracked).</p>`;
  const cb=$('#marketCalcBtn'); if(cb) cb.onclick=()=>openCalcSheet({mode:'buy'});
}
function filteredStocks(){
  let list=[...state.stocks.values()];
  const q=state.query.trim().toUpperCase();
  if(q) list=list.filter(s=>(s.symbol||'').toUpperCase().includes(q)||(s.name||'').toUpperCase().includes(q));
  if(state.sectorFilter) list=list.filter(s=>s.sector===state.sectorFilter);
  if(state.stockFilter==='traded') list=list.filter(s=>s.traded);
  else if(state.stockFilter==='gainers') list=list.filter(s=>s.traded&&s.pct!=null&&s.pct>0);
  else if(state.stockFilter==='losers') list=list.filter(s=>s.traded&&s.pct!=null&&s.pct<0);
  else if(state.stockFilter==='untraded') list=list.filter(s=>!s.traded);
  const sorters={turnover:s=>s.turnover||0,price:s=>s.ltp||0,gainers:s=>s.pct??-999,
    losers:s=>-(s.pct??999),volume:s=>s.volume||0,symbol:s=>s.symbol||''};
  const sortBy=Object.prototype.hasOwnProperty.call(sorters,state.sortBy)?state.sortBy:'turnover';
  const key=sorters[sortBy];
  list.sort((a,b)=>sortBy==='symbol'?String(key(a)).localeCompare(String(key(b))):key(b)-key(a));
  return list;
}
function updateStocksList(){
  const countEl=$('#stocksCount'), listEl=$('#stocksList'), moreEl=$('#stocksMore');
  if(!countEl||!listEl||!moreEl) return;
  const list=filteredStocks();
  countEl.textContent=`${list.length} scrips · all listed scrips included, new listings appear on directory refresh.`;
  listEl.innerHTML=list.slice(0,300).map(s=>{
    const extra=s.volume!=null&&s.traded&&state.sortBy==='volume'
      ?`<div class="right"><div class="price">${fmtInt(s.volume)}</div><div class="pct flat">vol</div></div>`:'';
    return stockRow(s,extra);
  }).join('')||'<div class="empty">No scrip matches.</div>';
  moreEl.hidden=list.length<=300;
}
function renderStocks(v){
  const sectors=[...new Set([...state.stocks.values()].map(s=>s.sector).filter(Boolean))].sort();
  v.innerHTML=`
  <div class="searchbar">
    <input type="search" id="q" placeholder="Search symbol or company…" value="${esc(state.query)}">
    <select id="sectorSel" aria-label="Filter by sector"><option value="">All sectors</option>
      ${sectors.map(s=>`<option value="${esc(s)}" ${s===state.sectorFilter?'selected':''}>${esc(s)}</option>`).join('')}</select>
    <select id="sortSel" aria-label="Sort stocks">
      ${[['turnover','Top turnover'],['gainers','Top gainers'],['losers','Top losers'],
         ['volume','Top volume'],['price','Highest price'],['symbol','A–Z']]
        .map(([k,l])=>`<option value="${k}" ${k===state.sortBy?'selected':''}>${l}</option>`).join('')}
    </select>
  </div>
  <div class="pills" id="stockFilterPills">
    ${[['all','All'],['traded','Traded'],['gainers','Gainers'],['losers','Losers'],['untraded','Untraded']]
      .map(([k,l])=>`<button type="button" class="pill ${state.stockFilter===k?'active':''}" data-sf="${k}">${l}</button>`).join('')}
  </div>
  <p class="foot-note" id="stocksCount" style="margin:0 0 10px"></p>
  <div class="card" id="stocksList"></div>
  <p class="foot-note" id="stocksMore" hidden>Showing first 300 — search to narrow down.</p>
  <div class="btn-row"><button type="button" class="btn ghost small" id="forceDirBtn">↻ Refresh full directory</button></div>`;
  updateStocksList();
  $('#q').addEventListener('input',e=>{ state.query=e.target.value; updateStocksList(); });
  $('#sectorSel').addEventListener('change',e=>{ state.sectorFilter=e.target.value; updateStocksList(); });
  $('#sortSel').addEventListener('change',e=>{ state.sortBy=e.target.value; updateStocksList(); });
  $('#stockFilterPills').addEventListener('click',e=>{
    const b=e.target.closest('[data-sf]'); if(!b) return;
    state.stockFilter=b.dataset.sf;
    v.querySelectorAll('[data-sf]').forEach(p=>p.classList.toggle('active',p===b));
    updateStocksList();
  });
  $('#forceDirBtn').onclick=()=>refresh(true);
}
function renderPicks(v){
  const sectors=[...new Set(tradedStocks().map(s=>s.sector).filter(Boolean))].sort();
  let pool=tradedStocks();
  if(state.picksSector) pool=pool.filter(s=>s.sector===state.picksSector);
  let rows=[], caption='';
  if(state.picksMode==='hi52'||state.picksMode==='lo52'){
    const ranged=pool.filter(s=>s.ltp!=null&&s.hi52!=null&&s.lo52!=null&&s.hi52>s.lo52)
      .map(s=>({s,pos:(s.ltp-s.lo52)/(s.hi52-s.lo52)}));
    ranged.sort((a,b)=>state.picksMode==='hi52'?b.pos-a.pos:a.pos-b.pos);
    rows=ranged.slice(0,15).map(({s,pos})=>{
      const pct=Math.max(0,Math.min(100,Math.round(pos*100)));
      const cls=state.picksMode==='hi52'?'up':'down';
      return stockRow(s,`<div class="score-wrap"><div class="score ${cls}">${pct}%</div>
        <div class="range-track" style="width:72px;height:6px"><div class="range-fill" style="width:${pct}%"></div></div></div>`);
    });
    caption=`Distance inside each scrip's 52-week range across ${ranged.length} traded scrips.`;
  }else{
    const scored=pool.map(s=>({s,q:quickScore(s)})).filter(x=>x.q)
      .sort((a,b)=>b.q.score-a.q.score);
    const list=state.picksMode==='up'?scored.slice(0,15):scored.slice(-15).reverse();
    rows=list.map(({s,q})=>{
      const half=Math.min(50,Math.abs(q.score)/2);
      const cls=q.score>=12?'up':q.score<=-12?'down':'flat';
      const barCls=q.score>=0?'pos':'neg';
      return stockRow(s,`<div class="score-wrap"><div class="score ${cls}">${q.score>0?'+':''}${q.score}</div>
        <div class="bi-bar"><i class="${barCls}" style="width:${half}%"></i></div></div>`);
    });
    caption=`Quick score uses today's price vs 120/180-day averages, 52-week range position and today's move, across ${scored.length} traded scrips.`;
  }
  v.innerHTML=`
  <div class="warn">⚠️ <b>Pattern scores, not predictions.</b> These scores (-100 to +100) summarise recent price
  patterns only. They are often wrong, are not buy/sell advice, and past movement does not guarantee future results.
  Open a scrip for its full 1–2 month history score.</div>
  <div class="pills">
    <button type="button" class="pill ${state.picksMode==='up'?'active':''}" data-picks="up">Uptrend</button>
    <button type="button" class="pill ${state.picksMode==='down'?'active':''}" data-picks="down">Downtrend</button>
    <button type="button" class="pill ${state.picksMode==='hi52'?'active':''}" data-picks="hi52">Near 52W High</button>
    <button type="button" class="pill ${state.picksMode==='lo52'?'active':''}" data-picks="lo52">Near 52W Low</button>
  </div>
  ${sectors.length?`<div class="searchbar"><select id="picksSectorSel" aria-label="Filter picks by sector"><option value="">All sectors</option>
    ${sectors.map(s=>`<option value="${esc(s)}" ${s===state.picksSector?'selected':''}>${esc(s)}</option>`).join('')}</select></div>`:''}
  <div class="card">${rows.join('')||'<div class="empty">No matching scrips available yet.</div>'}</div>
  <p class="foot-note">${esc(caption)}</p>`;
  v.querySelectorAll('[data-picks]').forEach(b=>b.onclick=()=>{state.picksMode=b.dataset.picks;render();});
  const ps=$('#picksSectorSel'); if(ps) ps.onchange=e=>{state.picksSector=e.target.value;render();};
}
function renderWatch(v){
  const list=[...state.watch].map(sym=>state.stocks.get(sym)).filter(Boolean);
  const myAlerts=state.alerts;
  const triggeredCount=myAlerts.filter(a=>a.triggered).length;
  const activeCount=myAlerts.length-triggeredCount;
  v.innerHTML=`
  <div class="chip-row" style="margin-bottom:12px">
    <span class="chip accent">${list.length} watching</span>
    <span class="chip flat">${activeCount} active alerts</span>
    ${triggeredCount?`<span class="chip up">${triggeredCount} triggered</span>`:''}
  </div>
  ${list.length?`<div class="card">${list.map(s=>stockRow(s)).join('')}</div>`
    :`<div class="empty"><span class="big">☆</span>Watchlist is empty.<br>Tap ☆ on any scrip to watch it here.</div>`}
  <div class="section-head">
    <h2 class="section">Price alerts</h2>
    ${triggeredCount?`<button type="button" class="btn ghost small" id="clearTrigBtn">Clear triggered</button>`:''}
  </div>
  ${myAlerts.length?`<div class="card">${myAlerts.map((a,i)=>{
      const s=state.stocks.get(a.symbol);
      const dir=a.dir==='above'?'above':'below';
      return `<div class="row ${a.triggered?'triggered':''}" style="cursor:default">
        <div class="main"><div class="sym">${esc(a.symbol)} ${a.triggered?'🔔':''}</div>
        <div class="name">Alert when ${esc(dir)} Rs ${fmt(a.price)}${s&&s.ltp!=null?' · now Rs '+fmt(s.ltp):''}${a.triggered?' · triggered':''}</div></div>
        <div class="row-actions">
          ${a.triggered?`<button type="button" class="btn ghost small" data-rearm-alert="${i}" aria-label="Re-arm alert for ${esc(a.symbol)}">Re-arm</button>`:''}
          <button type="button" class="btn ghost small" data-del-alert="${i}" aria-label="Delete alert for ${esc(a.symbol)}">✕</button>
        </div></div>`;}).join('')}</div>`
    :'<p class="foot-note">No alerts yet. Open a scrip and tap “Set alert”. Alerts are checked whenever market data refreshes in the app.</p>'}`;
  v.querySelectorAll('[data-rearm-alert]').forEach(b=>b.onclick=()=>{
    const a=state.alerts[Number(b.dataset.rearmAlert)];
    if(a){ a.triggered=false; a.triggeredAt=null; save(LS.alerts,state.alerts); render(); toast('Alert re-armed for '+a.symbol); }
  });
  v.querySelectorAll('[data-del-alert]').forEach(b=>b.onclick=()=>{
    state.alerts.splice(Number(b.dataset.delAlert),1); save(LS.alerts,state.alerts); render(); });
  const ct=$('#clearTrigBtn');
  if(ct) ct.onclick=()=>{
    state.alerts=state.alerts.filter(a=>!a.triggered);
    save(LS.alerts,state.alerts); render(); toast('Cleared triggered alerts');
  };
}
function renderPortfolio(v){
  let totalInvested=0,pricedInvested=0,current=0,priced=0;
  const bySector=new Map();
  let best=null,worst=null;
  const rows=state.portfolio.map((h,i)=>{
    const s=state.stocks.get(h.symbol); const ltp=s&&s.ltp!=null&&isFinite(s.ltp)?s.ltp:null;
    const inv=h.qty*h.buyPrice; totalInvested+=inv;
    let cur=null,pnl=null,pnlPct=null;
    if(ltp!=null){
      cur=h.qty*ltp; current+=cur; pricedInvested+=inv; priced++; pnl=cur-inv; pnlPct=inv>0?pnl/inv*100:null;
      const sec=(s&&s.sector)||'Other / Unknown';
      bySector.set(sec,(bySector.get(sec)||0)+cur);
      if(pnlPct!=null){
        if(!best||pnlPct>best.pct) best={symbol:h.symbol,pct:pnlPct};
        if(!worst||pnlPct<worst.pct) worst={symbol:h.symbol,pct:pnlPct};
      }
    }
    return `<div class="row" data-open="${esc(h.symbol)}" role="button" tabindex="0">
      <div class="main"><div class="sym">${esc(h.symbol)}</div>
      <div class="name">${fmtInt(h.qty)} kitta @ Rs ${fmt(h.buyPrice)}${ltp!=null?' · LTP Rs '+fmt(ltp):' · no price yet'}</div></div>
      <div class="right"><div class="price">${cur!=null?fmtRs(cur):'—'}</div>
      ${pnl!=null?`<span class="pct ${pnl>=0?'up':'down'}">${pnl>=0?'▲':'▼'} ${fmtRs(Math.abs(pnl))}${pnlPct!=null?` (${fmt(Math.abs(pnlPct))}%)`:''}</span>`:''}</div>
      <div class="row-actions">
        <button type="button" class="btn ghost small" data-calc-holding="${i}" aria-label="Calculate sell for ${esc(h.symbol)}" title="Sell calculator">⊞</button>
        <button type="button" class="btn ghost small" data-edit-holding="${i}" aria-label="Edit holding ${esc(h.symbol)}" title="Edit">✎</button>
        <button type="button" class="btn ghost small" data-del-holding="${i}" aria-label="Delete holding ${esc(h.symbol)}" title="Delete">✕</button>
      </div></div>`;
  }).join('');
  const pnl=current-pricedInvested;
  const pnlPct=pricedInvested>0?pnl/pricedInvested*100:null;
  const unpriced=state.portfolio.length-priced;
  const alloc=[...bySector.entries()].sort((a,b)=>b[1]-a[1]);
  v.innerHTML=`
  <section class="hero"><div class="label">Portfolio value</div>
    <div class="index-value" style="font-size:34px">${priced?fmtRs(current):'—'}</div>
    <div class="chip-row">
      ${priced?`<span class="chip ${pnl>=0?'up':'down'}">${pnl>=0?'▲':'▼'} ${fmtRs(Math.abs(pnl))}${pnlPct!=null?` (${fmt(Math.abs(pnlPct))}%)`:''}</span>`:''}
      ${totalInvested>0?`<span class="chip flat">Invested ${fmtRs(totalInvested)}${priced&&unpriced>0?` (${unpriced} unpriced)`:''}</span>`:''}
      ${best&&worst&&best.symbol!==worst.symbol?`<span class="chip up">Best: ${esc(best.symbol)} ${best.pct>=0?'+':''}${fmt(best.pct,1)}%</span>
      <span class="chip down">Low: ${esc(worst.symbol)} ${worst.pct>=0?'+':''}${fmt(worst.pct,1)}%</span>`:''}
    </div>
  </section>
  ${alloc.length>1?`<h2 class="section">Sector allocation</h2><div class="card"><div class="alloc-list">
    ${alloc.map(([sec,val])=>{
      const pct=current>0?val/current*100:0;
      return `<div class="alloc-row"><div class="alloc-head"><span class="sec">${esc(sec)}</span>
        <span class="val">${fmt(pct,1)}% · ${fmtRs(val)}</span></div>
        <div class="alloc-track"><i style="width:${Math.min(100,pct).toFixed(1)}%"></i></div></div>`;
    }).join('')}</div></div>`:''}
  <h2 class="section">Holdings</h2>
  ${state.portfolio.length?`<div class="card">${rows}</div>`
    :`<div class="empty"><span class="big">◈</span>No holdings yet.<br>Open a scrip and tap “Add holding”, or add one below.</div>`}
  <div class="btn-row">
    <button type="button" class="btn" id="addHoldingBtn">+ Add holding</button>
    <button type="button" class="btn ghost" id="portCalcBtn">⊞ Fee &amp; CGT Calc</button>
  </div>
  <div class="btn-row" style="margin-top:8px">
    <button type="button" class="btn ghost small" id="exportBtn">↓ Export backup</button>
    <button type="button" class="btn ghost small" id="importBtn">↑ Import backup</button>
    <input type="file" id="importFile" accept=".json,application/json" hidden>
  </div>
  <p class="foot-note">Holdings are stored only on this phone. This is not your Mero Share account and cannot
  apply for IPOs or place orders — use Mero Share / your broker for that.</p>`;
  $('#addHoldingBtn').onclick=()=>openHoldingForm('',-1);
  $('#portCalcBtn').onclick=()=>openCalcSheet({mode:'sell'});
  $('#exportBtn').onclick=exportBackup;
  $('#importBtn').onclick=()=>$('#importFile').click();
  $('#importFile').onchange=e=>{ const f=e.target.files&&e.target.files[0]; if(f) importBackup(f); e.target.value=''; };
  v.querySelectorAll('[data-calc-holding]').forEach(b=>b.onclick=e=>{ e.stopPropagation();
    const h=state.portfolio[Number(b.dataset.calcHolding)]; if(!h) return;
    const s=state.stocks.get(h.symbol);
    openCalcSheet({mode:'sell',symbol:h.symbol,qty:h.qty,buyPrice:h.buyPrice,sellPrice:s&&s.ltp!=null?s.ltp:h.buyPrice});
  });
  v.querySelectorAll('[data-edit-holding]').forEach(b=>b.onclick=e=>{ e.stopPropagation();
    const idx=Number(b.dataset.editHolding);
    const h=state.portfolio[idx]; if(h) openHoldingForm(h.symbol,idx);
  });
  v.querySelectorAll('[data-del-holding]').forEach(b=>b.onclick=e=>{ e.stopPropagation();
    state.portfolio.splice(Number(b.dataset.delHolding),1); save(LS.port,state.portfolio); render(); });
}
function exportBackup(){
  const payload={app:'nepse-stock',version:1,exportedAt:new Date().toISOString(),
    watch:[...state.watch],portfolio:state.portfolio,alerts:state.alerts};
  try{
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url; a.download=`nepse-stock-backup-${new Date().toISOString().slice(0,10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    toast('Backup exported');
  }catch(e){ toast('Export failed: '+e.message); }
}
function importBackup(file){
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const j=JSON.parse(String(reader.result||''));
      if(!j||typeof j!=='object') throw new Error('invalid JSON');
      if(j.app&&j.app!=='nepse-stock') throw new Error('not a NEPSE Stock backup');
      if(!Array.isArray(j.watch)&&!Array.isArray(j.portfolio)&&!Array.isArray(j.alerts)) throw new Error('missing backup data');
      const watch=Array.isArray(j.watch)?j.watch.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim().toUpperCase()):[];
      const portfolio=Array.isArray(j.portfolio)?j.portfolio
        .filter(h=>h&&typeof h.symbol==='string'&&h.symbol.trim()&&isFinite(Number(h.qty))&&Number(h.qty)>0&&isFinite(Number(h.buyPrice))&&Number(h.buyPrice)>=0)
        .map(h=>({symbol:h.symbol.trim().toUpperCase(),qty:Number(h.qty),buyPrice:Number(h.buyPrice)})):[];
      const alerts=Array.isArray(j.alerts)?j.alerts
        .filter(a=>a&&typeof a.symbol==='string'&&a.symbol.trim()&&(a.dir==='above'||a.dir==='below')&&isFinite(Number(a.price))&&Number(a.price)>0)
        .map(a=>({symbol:a.symbol.trim().toUpperCase(),dir:a.dir,price:Number(a.price),triggered:Boolean(a.triggered),triggeredAt:a.triggeredAt||null})):[];
      state.watch=new Set(watch); state.portfolio=portfolio; state.alerts=alerts;
      save(LS.watch,[...state.watch]); save(LS.port,state.portfolio); save(LS.alerts,state.alerts);
      render(); toast(`Restored ${watch.length} watch, ${portfolio.length} holdings, ${alerts.length} alerts`);
    }catch(e){ toast('Could not import backup: '+e.message); }
  };
  reader.readAsText(file);
}
/* ---------- detail sheet ---------- */
let detailSeq=0;
function closeSheet(){ detailSeq++; $('#sheetRoot').innerHTML=''; }
function openSheet(html){
  $('#sheetRoot').innerHTML=`<div class="sheet-backdrop" id="backdrop"><div class="sheet"><div class="sheet-handle"></div>${html}</div></div>`;
  $('#backdrop').addEventListener('click',e=>{ if(e.target.id==='backdrop') closeSheet(); });
  const c=$('#sheetClose'); if(c)c.onclick=closeSheet;
}
function rangeSliderHtml(s){
  if(!s||s.ltp==null||s.hi52==null||s.lo52==null||!(s.hi52>s.lo52)) return '';
  const raw=(s.ltp-s.lo52)/(s.hi52-s.lo52);
  const clamped=Math.max(0,Math.min(100,raw*100));
  const note=raw>1?'Above 52W high':raw<0?'Below 52W low':`${Math.round(clamped)}% of range`;
  return `<div class="range-box">
    <div class="range-labels"><span>52W L · Rs ${fmt(s.lo52)}</span><b>${note}</b><span>52W H · Rs ${fmt(s.hi52)}</span></div>
    <div class="range-track"><div class="range-fill" style="width:${clamped.toFixed(1)}%"></div>
    <div class="range-pin" style="left:${clamped.toFixed(1)}%"></div></div>
  </div>`;
}
async function openDetail(symbol){
  const s=state.stocks.get(symbol); if(!s)return;
  const seq=++detailSeq;
  const watched=state.watch.has(symbol);
  const q=quickScore(s);
  const lots=state.portfolio.map((h,i)=>({h,i})).filter(x=>x.h.symbol===symbol);
  const totalQty=lots.reduce((a,x)=>a+x.h.qty,0);
  const totalCost=lots.reduce((a,x)=>a+x.h.qty*x.h.buyPrice,0);
  const avgBuy=totalQty>0?totalCost/totalQty:0;
  const posVal=s.ltp!=null?totalQty*s.ltp:null;
  const posPnl=posVal!=null?posVal-totalCost:null;
  const hasCompanyInfo=s.listedShares!=null||s.paidUp!=null||s.marketCap!=null||s.listingDate;
  openSheet(`
    <div class="sheet-head"><div><h2>${esc(s.symbol)}</h2>
      <p class="sub">${esc(s.name||'')} ${s.sector?'· '+esc(s.sector):''}</p></div>
      <button type="button" class="close-btn" id="sheetClose" aria-label="Close">✕</button></div>
    <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap">
      <span class="sheet-price">${s.ltp!=null?'Rs '+fmt(s.ltp):'—'}</span>${pctHtml(s.pct)}
      ${s.traded?'':'<span class="chip flat">not traded in latest session</span>'}
    </div>
    ${rangeSliderHtml(s)}
    ${totalQty>0?`<div class="pos-card">
      <div><div class="k">Your position</div>
      <div class="v">${fmtInt(totalQty)} kitta @ Rs ${fmt(avgBuy)}${posPnl!=null?` · <span class="${posPnl>=0?'up':'down'}">${posPnl>=0?'+':''}${fmtRs(posPnl)}</span>`:''}</div></div>
      <button type="button" class="btn ghost small" id="posCalcBtn">Calc sell</button>
    </div>`:''}
    <div class="kv">
      ${[['Open',s.open],['High',s.high],['Low',s.low],['Prev. close',s.prevClose],
         ['VWAP',s.vwap],['Volume',s.volume],['Turnover',null],['Transactions',s.transactions],
         ['120-day avg',s.avg120],['180-day avg',s.avg180]]
        .map(([k,val])=>`<div class="stat"><div class="k">${k}</div><div class="v">${
          k==='Turnover'?fmtRs(s.turnover):k==='Volume'||k==='Transactions'?fmtInt(val):val!=null?'Rs '+fmt(val):'—'}</div></div>`).join('')}
    </div>
    ${hasCompanyInfo?`<h2 class="section">Company profile</h2><div class="kv">
      ${s.marketCap!=null?`<div class="stat"><div class="k">Market cap</div><div class="v">${fmtRs(s.marketCap)}</div></div>`:''}
      ${s.listedShares!=null?`<div class="stat"><div class="k">Listed shares</div><div class="v">${fmtInt(s.listedShares)}</div></div>`:''}
      ${s.paidUp!=null?`<div class="stat"><div class="k">Paid-up value</div><div class="v">Rs ${fmt(s.paidUp)}</div></div>`:''}
      ${s.listingDate?`<div class="stat"><div class="k">Listing date</div><div class="v">${esc(s.listingDate)}</div></div>`:''}
    </div>`:''}
    <div id="historyBox"><p class="foot-note">Loading price history &amp; full outlook score…</p></div>
    ${q?`<h2 class="section">Quick pattern score: <span class="${q.score>=12?'up':q.score<=-12?'down':'flat'}">${q.score>0?'+':''}${q.score}</span></h2>
      ${gaugeHtml(q.score)}
      <ul class="reasons">${q.reasons.map(r=>`<li>${esc(r)}</li>`).join('')}</ul>`:''}
    <div class="warn" style="margin-top:14px">⚠️ Scores describe past price patterns only — not a prediction and not buy/sell advice.</div>
    <div class="btn-row" style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button type="button" class="btn ${watched?'ghost':''}" id="dWatch">${watched?'★ Watching':'☆ Watch'}</button>
      <button type="button" class="btn ghost" id="dHolding">+ Holding</button>
      <button type="button" class="btn ghost" id="dAlert">🔔 Alert</button>
      <button type="button" class="btn ghost" id="dCalc">⊞ Calc trade</button>
    </div>`);
  $('#dWatch').onclick=()=>{
    toggleWatch(symbol);
    const nowWatched=state.watch.has(symbol);
    const wb=$('#dWatch');
    if(wb){ wb.classList.toggle('ghost',nowWatched); wb.textContent=nowWatched?'★ Watching':'☆ Watch'; }
  };
  $('#dHolding').onclick=()=>openHoldingForm(symbol,-1);
  $('#dAlert').onclick=()=>openAlertForm(symbol);
  $('#dCalc').onclick=()=>openCalcSheet({mode:totalQty>0?'sell':'buy',symbol,qty:totalQty||100,buyPrice:totalQty>0?avgBuy:(s.ltp||0),sellPrice:s.ltp||0});
  const pc=$('#posCalcBtn');
  if(pc) pc.onclick=()=>openCalcSheet({mode:'sell',symbol,qty:totalQty,buyPrice:avgBuy,sellPrice:s.ltp||avgBuy});
  loadHistory(symbol,seq);
}
async function loadHistory(symbol,seq){
  const box=$('#historyBox'); if(!box)return;
  try{
    const rawSym=String(symbol||'').trim();
    if(!rawSym||rawSym.includes('..')||/[\\?#]/.test(rawSym)) throw new Error('invalid symbol');
    const page=await getText(`${SS}/company/${encodeURIComponent(rawSym.toLowerCase())}`);
    if(seq!==detailSeq) return;
    const token=(page.match(/<meta\s[^>]*name=["']_token["'][^>]*content=["']([^"']+)["']/i)
      ||page.match(/<meta\s[^>]*content=["']([^"']+)["'][^>]*name=["']_token["']/i)||[])[1];
    const cid=(page.match(/id=["']companyid["'][^>]*>\s*([^<\s]+)\s*</i)||[])[1];
    if(!token||!cid) throw new Error('company page layout changed');
    const txt=await getText(SS+'/company-price-history',{method:'POST',
      headers:{'X-CSRF-Token':token,'X-Requested-With':'XMLHttpRequest',
        'Content-Type':'application/x-www-form-urlencoded'},
      body:`company=${encodeURIComponent(cid.trim())}&draw=1&start=0&length=180`});
    if(seq!==detailSeq) return;
    const parsed=JSON.parse(txt);
    const rawData=Array.isArray(parsed&&parsed.data)?parsed.data.slice():[];
    if(!rawData.length) throw new Error('no history returned');
    const hasDates=rawData.every(d=>d&&typeof d.published_date==='string');
    if(hasDates) rawData.sort((a,b)=>a.published_date.localeCompare(b.published_date));
    else rawData.reverse();
    const valid=rawData.map(d=>({
      date:d&&typeof d.published_date==='string'?d.published_date:'',
      close:d&&d.close!=null?num(stripTags(d.close)):null,
      vol:d&&d.traded_quantity!=null?(num(stripTags(d.traded_quantity))||0):0
    })).filter(x=>x.close!=null&&x.close>0);
    if(!valid.length) throw new Error('no history returned');
    const closes=valid.map(x=>x.close);
    const vols=valid.map(x=>x.vol);
    const dates=valid.map(x=>x.date);
    const out=outlookScore(closes,vols);
    const liveBox=$('#historyBox');
    if(!liveBox||seq!==detailSeq) return;
    let rangeN=closes.length;
    liveBox.innerHTML=`
      <div class="chart-head">
        <h2 class="section" id="histTitle">Price history (${closes.length} sessions)</h2>
        <div class="range-pills">
          <button type="button" data-rng="22">1M</button>
          <button type="button" data-rng="66">3M</button>
          <button type="button" data-rng="all" class="active">All</button>
        </div>
      </div>
      <div class="chart-wrap">
        <canvas class="chart" id="histChart" width="720" height="360"></canvas>
      </div>
      <div class="chart-tip" id="chartTip"><span>Tap or drag chart to inspect</span><span>— close · — 20-day avg</span></div>
      ${out?`<h2 class="section">Full outlook score: <span class="${out.score>=12?'up':out.score<=-12?'down':'flat'}">${out.score>0?'+':''}${out.score}</span>
        <span class="pct flat">${esc(out.stance)}</span></h2>
        ${gaugeHtml(out.score)}
        <ul class="reasons">${out.reasons.map(r=>`<li>${esc(r)}</li>`).join('')}</ul>`:''}`;
    const canvas=$('#histChart');
    const tip=$('#chartTip');
    const paint=(hoverIdx=-1)=>{
      const sliceC=closes.slice(-rangeN);
      const sliceD=dates.slice(-rangeN);
      const ht=$('#histTitle'); if(ht) ht.textContent=`Price history (${sliceC.length} sessions)`;
      drawChart(canvas,sliceC,hoverIdx);
      if(tip){
        if(hoverIdx>=0&&hoverIdx<sliceC.length){
          const dStr=sliceD[hoverIdx]||`Session ${hoverIdx+1}`;
          let s20=null;
          if(hoverIdx>=19){
            let sum=0; for(let j=hoverIdx-19;j<=hoverIdx;j++) sum+=sliceC[j];
            s20=sum/20;
          }
          tip.innerHTML=`<span>${esc(dStr)} · Close Rs ${fmt(sliceC[hoverIdx])}</span><span>${s20!=null?'SMA20 Rs '+fmt(s20):''}</span>`;
        }else{
          tip.innerHTML=`<span>Tap or drag chart to inspect</span><span>— close · — 20-day avg</span>`;
        }
      }
    };
    const pickIdx=clientX=>{
      const rect=canvas.getBoundingClientRect(); if(!rect.width) return -1;
      const padFrac=28/canvas.width;
      const norm=Math.max(0,Math.min(1,((clientX-rect.left)/rect.width-padFrac)/(1-2*padFrac)));
      const len=Math.min(rangeN,closes.length);
      return len>1?Math.round(norm*(len-1)):0;
    };
    canvas.addEventListener('pointerdown',e=>{ paint(pickIdx(e.clientX)); });
    canvas.addEventListener('pointermove',e=>{ if(e.buttons>0||e.pointerType==='mouse') paint(pickIdx(e.clientX)); });
    canvas.addEventListener('pointerleave',()=>paint(-1));
    liveBox.querySelectorAll('[data-rng]').forEach(b=>b.onclick=()=>{
      liveBox.querySelectorAll('[data-rng]').forEach(x=>x.classList.toggle('active',x===b));
      rangeN=b.dataset.rng==='all'?closes.length:Math.min(closes.length,Number(b.dataset.rng));
      paint(-1);
    });
    paint(-1);
  }catch(e){
    const liveBox=$('#historyBox');
    if(!liveBox||seq!==detailSeq) return;
    liveBox.innerHTML=`<p class="foot-note">Price history could not load (${esc(e.message)}). Today's figures above are still current.</p>`;
  }
}
function drawChart(canvas,closes,hoverIdx=-1){
  if(!canvas||closes.length<2)return;
  const ctx=canvas.getContext('2d'); if(!ctx)return;
  const W=canvas.width,H=canvas.height,pad=28;
  const min=Math.min(...closes),max=Math.max(...closes),flat=max===min,range=flat?1:(max-min);
  const dark=document.documentElement.dataset.theme==='dark';
  const monoFont=(typeof getComputedStyle==='function'?getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim():'')||'ui-monospace,Menlo,Consolas,monospace';
  ctx.clearRect(0,0,W,H);
  ctx.strokeStyle=dark?'rgba(255,237,213,0.10)':'rgba(180,83,9,0.14)'; ctx.lineWidth=1;
  for(let i=0;i<=3;i++){ const y=pad+(H-2*pad)*i/3; ctx.beginPath();ctx.moveTo(pad,y);ctx.lineTo(W-pad,y);ctx.stroke(); }
  const toY=val=>flat?H/2:H-pad-(H-2*pad)*(val-min)/range;
  const toX=i=>pad+(W-2*pad)*i/(closes.length-1);
  /* Subtle translucent fill under the close curve */
  const grad=ctx.createLinearGradient(0,pad,0,H-pad);
  grad.addColorStop(0,dark?'rgba(249,115,22,0.28)':'rgba(234,88,12,0.22)');
  grad.addColorStop(1,'rgba(234,88,12,0.0)');
  ctx.beginPath();
  ctx.moveTo(toX(0),H-pad);
  for(let i=0;i<closes.length;i++) ctx.lineTo(toX(i),toY(closes[i]));
  ctx.lineTo(toX(closes.length-1),H-pad);
  ctx.closePath();
  ctx.fillStyle=grad;
  ctx.fill();
  const line=(vals,color,width)=>{ ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();
    let started=false; vals.forEach((val,i)=>{ if(val==null)return;
      const x=toX(i), y=toY(val); started?ctx.lineTo(x,y):ctx.moveTo(x,y); started=true; }); ctx.stroke(); };
  let sum=0;
  const sma20=closes.map((v,i)=>{ sum+=v; if(i>=20) sum-=closes[i-20]; return i>=19?sum/20:null; });
  line(sma20,'#F59E0B',2);
  line(closes,dark?'#F97316':'#EA580C',3);
  if(hoverIdx>=0&&hoverIdx<closes.length){
    const hx=toX(hoverIdx), hy=toY(closes[hoverIdx]);
    ctx.strokeStyle=dark?'rgba(255,244,227,0.4)':'rgba(31,41,55,0.35)';
    ctx.lineWidth=1.5; ctx.setLineDash([5,5]);
    ctx.beginPath(); ctx.moveTo(hx,pad); ctx.lineTo(hx,H-pad); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle=dark?'#F97316':'#EA580C';
    ctx.beginPath(); ctx.arc(hx,hy,6,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle='#FFFFFF'; ctx.lineWidth=2; ctx.stroke();
  }
  ctx.font=`600 18px ${monoFont}`;
  ctx.fillStyle=dark?'#A8A29E':'#6B7280';
  ctx.fillText('Rs '+fmt(max,0),pad,22); ctx.fillText('Rs '+fmt(min,0),pad,H-7);
  ctx.fillStyle=dark?'#F97316':'#EA580C'; ctx.fillRect(W-260,12,18,4);
  ctx.fillStyle=dark?'#A8A29E':'#6B7280'; ctx.fillText('close',W-236,21);
  ctx.fillStyle='#F59E0B'; ctx.fillRect(W-162,12,18,4);
  ctx.fillStyle=dark?'#A8A29E':'#6B7280'; ctx.fillText('SMA20',W-138,21);
}
function toggleWatch(symbol){
  state.watch.has(symbol)?state.watch.delete(symbol):state.watch.add(symbol);
  save(LS.watch,[...state.watch]); render();
}
function openHoldingForm(symbol,editIdx=-1){
  detailSeq++;
  const editing=editIdx>=0&&state.portfolio[editIdx];
  const initSym=editing?editing.symbol:symbol;
  const initQty=editing?editing.qty:'';
  const initBuy=editing?editing.buyPrice:'';
  openSheet(`<div class="sheet-head"><h2>${editing?'Edit holding':'Add holding'}</h2><button type="button" class="close-btn" id="sheetClose" aria-label="Close">✕</button></div>
  <form class="form" id="holdingForm">
    <label>Symbol</label><input name="symbol" required value="${esc(initSym)}" placeholder="e.g. NABIL" style="text-transform:uppercase">
    <div class="form-row2">
      <div><label>Quantity (kitta)</label><input name="qty" type="number" min="0.0001" step="any" required value="${esc(initQty)}"></div>
      <div><label>Buy price (Rs)</label><input name="buyPrice" type="number" min="0" step="any" required value="${esc(initBuy)}"></div>
    </div>
    <div class="form-actions"><button type="button" class="btn ghost" id="cancelBtn">Cancel</button>
    <button class="btn" type="submit">${editing?'Update holding':'Save holding'}</button></div></form>`);
  $('#cancelBtn').onclick=closeSheet;
  $('#holdingForm').onsubmit=e=>{ e.preventDefault(); const f=new FormData(e.target);
    const sym=String(f.get('symbol')||'').trim().toUpperCase();
    const qty=Number(f.get('qty'));
    const buyPrice=Number(f.get('buyPrice'));
    if(!sym){ toast('Enter a stock symbol'); return; }
    if(!isFinite(qty)||qty<=0){ toast('Quantity must be greater than 0'); return; }
    if(!isFinite(buyPrice)||buyPrice<0){ toast('Buy price must be 0 or higher'); return; }
    if(editing) state.portfolio[editIdx]={symbol:sym,qty,buyPrice};
    else state.portfolio.push({symbol:sym,qty,buyPrice});
    save(LS.port,state.portfolio); closeSheet(); state.tab='portfolio'; render();
    toast(sym+(editing?' holding updated':' holding saved')); };
}
function openAlertForm(symbol){
  detailSeq++;
  const s=state.stocks.get(symbol);
  openSheet(`<div class="sheet-head"><h2>Price alert · ${esc(symbol)}</h2><button type="button" class="close-btn" id="sheetClose" aria-label="Close">✕</button></div>
  <p class="sub">Current LTP ${s&&s.ltp!=null?'Rs '+fmt(s.ltp):'—'}. Checked whenever market data refreshes in the app.</p>
  <form class="form" id="alertForm">
    <label>Alert when price goes</label>
    <select name="dir"><option value="above">Above</option><option value="below">Below</option></select>
    <label>Target price (Rs)</label><input name="price" type="number" min="0.01" step="any" required value="${s&&s.ltp!=null?s.ltp:''}">
    <div class="form-actions"><button type="button" class="btn ghost" id="cancelBtn">Cancel</button>
    <button class="btn" type="submit">Save alert</button></div></form>`);
  $('#cancelBtn').onclick=closeSheet;
  $('#alertForm').onsubmit=e=>{ e.preventDefault(); const f=new FormData(e.target);
    const dir=String(f.get('dir'));
    const price=Number(f.get('price'));
    if(dir!=='above'&&dir!=='below'){ toast('Choose above or below'); return; }
    if(!isFinite(price)||price<=0){ toast('Target price must be greater than 0'); return; }
    state.alerts.push({symbol,dir,price,triggered:false,triggeredAt:null});
    save(LS.alerts,state.alerts); closeSheet(); if(state.tab==='watch') render(); toast('Alert saved for '+symbol); };
}
function openCalcSheet(opts={}){
  detailSeq++;
  let mode=opts.mode==='sell'?'sell':'buy';
  const sym=opts.symbol||'';
  const initQty=opts.qty>0?opts.qty:100;
  const initBuy=opts.buyPrice>0?opts.buyPrice:500;
  const initSell=opts.sellPrice>0?opts.sellPrice:550;
  openSheet(`
    <div class="sheet-head"><div><h2>Share &amp; CGT Calculator</h2>
      <p class="sub">${sym?esc(sym)+' · ':''}SEBON equity slabs, 0.015% fee &amp; Rs 25 DP charge</p></div>
      <button type="button" class="close-btn" id="sheetClose" aria-label="Close">✕</button></div>
    <div class="pills" style="margin-top:8px">
      <button type="button" class="pill ${mode==='buy'?'active':''}" data-cmode="buy">Buy</button>
      <button type="button" class="pill ${mode==='sell'?'active':''}" data-cmode="sell">Sell &amp; CGT</button>
    </div>
    <form class="form" id="calcForm">
      <div class="form-row2">
        <div><label>Quantity (kitta)</label><input name="qty" type="number" min="1" step="any" value="${esc(initQty)}"></div>
        <div><label id="calcPriceLbl">${mode==='buy'?'Buy price (Rs)':'Sell price (Rs)'}</label>
          <input name="price" type="number" min="0.01" step="any" value="${esc(mode==='buy'?initBuy:initSell)}"></div>
      </div>
      <div id="calcSellExtras" ${mode==='sell'?'':'hidden'}>
        <div class="form-row2">
          <div><label>Avg buy price (Rs)</label><input name="buyPrice" type="number" min="0" step="any" value="${esc(initBuy)}"></div>
          <div><label>CGT rate</label><select name="tax">
            <option value="7.5">7.5% (&lt; 1 yr)</option>
            <option value="5">5.0% (≥ 1 yr)</option>
            <option value="10">10.0% (Entity)</option>
            <option value="0">0% (Exempt)</option>
          </select></div>
        </div>
      </div>
    </form>
    <div id="calcResult"></div>
    <p class="foot-note">Estimates for equity shares on NEPSE. Confirm exact settlement amounts with your broker.</p>`);
  const form=$('#calcForm'), out=$('#calcResult');
  const update=()=>{
    const qty=Number(form.qty.value);
    const price=Number(form.price.value);
    if(mode==='buy'){
      const r=calcBuy(qty,price);
      if(!r){ out.innerHTML='<p class="foot-note">Enter valid quantity and price.</p>'; return; }
      out.innerHTML=`<div class="calc-result">
        <div class="calc-line"><span class="k">Share amount</span><span class="v">Rs ${fmt(r.amount)}</span></div>
        <div class="calc-line"><span class="k">Broker commission</span><span class="v">Rs ${fmt(r.commission)}</span></div>
        <div class="calc-line"><span class="k">SEBON fee (0.015%)</span><span class="v">Rs ${fmt(r.sebonFee)}</span></div>
        <div class="calc-line"><span class="k">DP charge</span><span class="v">Rs ${fmt(r.dpFee)}</span></div>
        <div class="calc-line"><span class="k">Total charges</span><span class="v">Rs ${fmt(r.totalFees)}</span></div>
        <div class="calc-line total"><span class="k">Total payable</span><span class="v">Rs ${fmt(r.totalPayable)}</span></div>
        <div class="calc-line"><span class="k">Effective cost / share</span><span class="v">Rs ${fmt(r.perShare)}</span></div>
      </div>`;
    }else{
      const buyPrice=Number(form.buyPrice.value);
      const tax=Number(form.tax.value);
      const r=calcSell(qty,price,buyPrice,tax);
      if(!r){ out.innerHTML='<p class="foot-note">Enter valid quantity and sell price.</p>'; return; }
      out.innerHTML=`<div class="calc-result">
        <div class="calc-line"><span class="k">Sell amount</span><span class="v">Rs ${fmt(r.amount)}</span></div>
        <div class="calc-line"><span class="k">Broker + SEBON + DP</span><span class="v">Rs ${fmt(r.sellFees)}</span></div>
        ${r.buyCost>0?`<div class="calc-line"><span class="k">Buy cost (incl. fees)</span><span class="v">Rs ${fmt(r.buyCost)}</span></div>`:''}
        <div class="calc-line"><span class="k">Est. CGT (${fmt(tax,1)}%)</span><span class="v">Rs ${fmt(r.cgt)}</span></div>
        <div class="calc-line total"><span class="k">Net receivable</span><span class="v">Rs ${fmt(r.netReceivable)}</span></div>
        ${r.buyCost>0?`<div class="calc-line"><span class="k">Net profit / loss</span>
          <span class="v ${r.netPnl>=0?'up':'down'}">${r.netPnl>=0?'+':''}Rs ${fmt(r.netPnl)}</span></div>
          <div class="calc-line"><span class="k">Break-even sell / share</span><span class="v">Rs ${fmt(r.breakeven)}</span></div>`:''}
      </div>`;
    }
  };
  document.querySelectorAll('[data-cmode]').forEach(b=>b.onclick=()=>{
    mode=b.dataset.cmode;
    document.querySelectorAll('[data-cmode]').forEach(x=>x.classList.toggle('active',x===b));
    $('#calcPriceLbl').textContent=mode==='buy'?'Buy price (Rs)':'Sell price (Rs)';
    $('#calcSellExtras').hidden=mode!=='sell';
    update();
  });
  form.addEventListener('input',update);
  form.addEventListener('change',update);
  update();
}
/* ---------- wiring ---------- */
document.addEventListener('click',e=>{
  const star=e.target.closest('[data-star]');
  if(star){ e.stopPropagation(); toggleWatch(star.dataset.star); return; }
  const row=e.target.closest('[data-open]');
  if(row&&!e.target.closest('button')) openDetail(row.dataset.open);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&$('#backdrop')){ closeSheet(); return; }
  if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('[data-open]')&&!e.target.closest('button')){
    e.preventDefault(); openDetail(e.target.dataset.open);
  }
});
$('#tabbar').addEventListener('click',e=>{ const b=e.target.closest('[data-tab]');
  if(b){ state.tab=b.dataset.tab; render(); window.scrollTo(0,0); } });
$('#refreshBtn').onclick=()=>refresh(false);
function applyTheme(t){
  const theme=t==='dark'?'dark':'light';
  document.documentElement.dataset.theme=theme;
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta) meta.setAttribute('content',theme==='dark'?'#141210':'#EA580C');
  save(LS.theme,theme);
}
applyTheme(load(LS.theme,'light'));
$('#themeBtn').onclick=()=>applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
const cached=load(LS.snap,null);
if(cached) applySnapshot(cached);
render();
refresh(false);
}
