// Parser/score tests. Run: node tests/test_parse.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const app = require('../app.js');
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (ok ? '' : ` got=${JSON.stringify(got)} want=${JSON.stringify(want)}`));
  ok ? pass++ : fail++;
};

const marketHtml = `<table>
<tr><th>Index</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Point Change</th><th>% Change</th><th>Turnover</th></tr>
<tr><td>NEPSE Index</td><td>2,558.47</td><td>2,559.11</td><td>2,535.26</td><td>2,538.55</td><td>-17.76</td><td>-0.69</td><td>4,142,329,909.42</td></tr>
<tr><td>Total Turnovers (Rs.)</td><td>4,142,329,909.42</td></tr>
<tr><td>Total Scrips Traded</td><td>349</td></tr>
<tr><th>Sub Index</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Point</th><th>% Change</th><th>Turnover</th></tr>
<tr><td>Banking SubIndex</td><td>1,648.66</td><td>1,649.84</td><td>1,632.24</td><td>1,644.77</td><td>0.14</td><td>0.00</td><td>1,013,612,072.30</td></tr>
</table>`;
const m = app.parseMarketPage(marketHtml);
eq('nepse close', m.indices[0].close, 2538.55);
eq('nepse pct', m.indices[0].pct, -0.69);
eq('summary scrips', m.summary['Total Scrips Traded'], '349');
eq('subindex name', m.subIndices[0].name, 'Banking SubIndex');

const todayHtml = `<div>As of : <span>2026-12-31</span></div><table>
<tr><th>S.No</th><th>Symbol</th><th>Conf.</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>LTP</th>
<th>Close - LTP</th><th>Close - LTP %</th><th>VWAP</th><th>Vol</th><th>Prev. Close</th><th>Turnover</th>
<th>Trans.</th><th>Diff</th><th>Range</th><th>Diff %</th><th>Range %</th><th>VWAP %</th>
<th>120 Days</th><th>180 Days</th><th>52 Weeks High</th><th>52 Weeks Low</th></tr>
<tr><td>1</td><td><a href="/company/sindu">SINDU</a></td><td>10.5</td><td>263</td><td>300</td><td>250</td>
<td>287.20</td><td>287.20</td><td>0</td><td>0</td><td>280.82</td><td>100,945</td><td>263</td>
<td>28,347,465.50</td><td>690</td><td>24.20</td><td>50</td><td>9.20</td><td>19</td><td>2.27</td>
<td>523.73</td><td>597.37</td><td>919.90</td><td>240.80</td></tr></table>`;
const t = app.parseTodaySharePrice(todayHtml);
eq('asOf', t.asOf, '2026-12-31');
eq('one stock', t.stocks.length, 1);
eq('symbol', t.stocks[0].symbol, 'SINDU');
eq('ltp', t.stocks[0].ltp, 287.2);
eq('pct', t.stocks[0].pct, 9.2);
eq('turnover', t.stocks[0].turnover, 28347465.5);

const dir = app.parseCompanyList(JSON.stringify({ data: [{
  symbol: "<a title='NMB Bank Limited' href='https://www.sharesansar.com/company/nmb'>NMB</a>",
  companyname: "<a href='https://www.sharesansar.com/company/nmb'>NMB Bank Limited</a>",
  shares: '192,850,413.00', paidup: '100.00', listing_date: '2018-08-22',
  marketcap: '56,505,171,009.00', ltp: '293.00', date: '2026-12-31' }] }), 'Commercial Bank');
eq('directory symbol', dir[0].symbol, 'NMB');
eq('directory name', dir[0].name, 'NMB Bank Limited');
eq('directory sector', dir[0].sector, 'Commercial Bank');

// SINDU bounced +9.2% but sits far below its averages: quick score must stay negative.
const q = app.quickScore(t.stocks[0]);
eq('bounce-in-downtrend scores negative', q.score < 0, true);

// Rising series scores positive, falling series negative.
const rising = Array.from({ length: 80 }, (_, i) => 100 + i * 1.5);
const falling = Array.from({ length: 80 }, (_, i) => 220 - i * 1.5);
eq('rising outlook positive', app.outlookScore(rising, rising.map(() => 1000)).score > 12, true);
eq('falling outlook negative', app.outlookScore(falling, falling.map(() => 1000)).score < -12, true);
eq('short history null', app.outlookScore([1, 2, 3], []), null);
eq('num commas', app.num('4,142,329,909.42'), 4142329909.42);
eq('num junk', app.num('—'), null);
eq('num rejects trailing text', app.num('123abc'), null);
eq('num rejects date string', app.num('2026-12-31'), null);
eq('num rejects boolean', app.num(true), null);
eq('num accepts negative pct', app.num('-2.5%'), -2.5);
eq('num accepts number', app.num(42.5), 42.5);

// Entity decoding must not double-unescape &amp;lt; and should decode numeric entities.
eq('decodeEntities single pass', app.decodeEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
eq('decodeEntities numeric hex & dec', app.decodeEntities('A&#x27;B&#39;C&amp;D&#38;E'), "A'B'C&D&E");
eq('stripTags preserves escaped text safely', app.stripTags('<b>NMB &amp; Co</b>'), 'NMB & Co');

// Repeated header rows and malformed company list payloads must not crash or pollute data.
const dupHeaderHtml = `<table>
<tr><th>Symbol</th><th>LTP</th><th>Vol</th><th>Diff %</th></tr>
<tr><td>Symbol</td><td>LTP</td><td>Vol</td><td>Diff %</td></tr>
<tr><td>NABIL</td><td>500</td><td>1,000</td><td>1.2</td></tr>
</table>`;
eq('skips repeated header row', app.parseTodaySharePrice(dupHeaderHtml).stocks.length, 1);
eq('asOf case insensitive', app.parseTodaySharePrice('as of : <b>2026-12-30</b>' + dupHeaderHtml).asOf, '2026-12-30');
eq('company list null data', app.parseCompanyList(JSON.stringify({ data: null }), 'Banks'), []);

// Flat series RSI(14) must be neutral (50), not overbought (100).
const flat = Array.from({ length: 30 }, () => 100);
eq('flat RSI is 50', app.rsi14(flat), 50);
eq('sma invalid n null', app.sma([1, 2, 3], 0), null);

// quickScore handles newly listed scrips and clamps out-of-range 52-week positions.
const ipo = app.quickScore({ ltp: 300, pct: 5 });
eq('ipo quickScore has reason', ipo.reasons.length > 0, true);
eq('quickScore invalid ltp null', app.quickScore({ ltp: 0 }), null);
const breakout = app.quickScore({ ltp: 1500, hi52: 1000, lo52: 500, pct: 0 });
eq('quickScore clamps above 52w high', breakout.score, 15);
eq('quickScore notes above 52w high', breakout.reasons[0], 'Above its recorded 52-week high');

// outlookScore must never produce NaN when historical closes contain zero.
const withZero = Array.from({ length: 50 }, (_, i) => (i === 5 ? 0 : 100 + i));
const zeroOut = app.outlookScore(withZero, withZero.map(() => 0));
eq('outlookScore zero base finite', Number.isFinite(zeroOut.score), true);

// NEPSE broker commission slabs & buy/sell CGT calculator.
eq('commission min Rs 10', app.brokerCommission(1000), 10);
eq('commission slab <=50k (0.36%)', Number(app.brokerCommission(50000).toFixed(2)), 180);
eq('commission slab <=500k (0.33%)', Number(app.brokerCommission(100000).toFixed(2)), 330);
eq('commission slab <=2M (0.30%)', Number(app.brokerCommission(1000000).toFixed(2)), 3000);
eq('commission slab <=10M (0.27%)', Number(app.brokerCommission(5000000).toFixed(2)), 13500);
eq('commission slab >10M (0.24%)', Number(app.brokerCommission(20000000).toFixed(2)), 48000);

const buy = app.calcBuy(100, 500);
eq('calcBuy amount', buy.amount, 50000);
eq('calcBuy totalFees', Number(buy.totalFees.toFixed(2)), 212.5);
eq('calcBuy totalPayable', Number(buy.totalPayable.toFixed(2)), 50212.5);
eq('calcBuy invalid null', app.calcBuy(0, 500), null);

const sellProfit = app.calcSell(100, 600, 500, 7.5);
eq('calcSell applies CGT on gain', sellProfit.cgt > 0, true);
eq('calcSell netPnl positive', sellProfit.netPnl > 0, true);
const sellLoss = app.calcSell(100, 400, 500, 7.5);
eq('calcSell zero CGT on loss', sellLoss.cgt, 0);
eq('calcSell breakeven breaks even', Math.abs(app.calcSell(100, sellProfit.breakeven, 500, 7.5).netPnl) < 0.05, true);

// Market status in NPT (UTC+5:45): Thu 2026-12-31 12:00 NPT = 06:15 UTC (open).
eq('marketStatus open Thu 12:00 NPT', app.marketStatus(new Date('2026-12-31T06:15:00Z')).state, 'open');
eq('marketStatus pre-open Thu 10:35 NPT', app.marketStatus(new Date('2026-12-31T04:50:00Z')).state, 'pre');
eq('marketStatus closed Sat 12:00 NPT', app.marketStatus(new Date('2026-12-26T06:15:00Z')).state, 'closed');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
