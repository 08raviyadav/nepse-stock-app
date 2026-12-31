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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
