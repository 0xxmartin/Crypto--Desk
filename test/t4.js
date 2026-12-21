const XL = require('../js/excel-engine.js'); globalThis.XL = XL; const M = require('../js/model.js');
const wb = M.build(); let t = Date.now(); const ctx = wb.recalc(); console.log('recalc ms', Date.now() - t, 'formulas', M.formulaCount(wb));
const g = k => { const p = k.split('!'); return XL.fmtValue(ctx.get(p[0], p[1]), (wb.index[p[0]].cells[p[1]] || {}).fmt); };
['Valuation!B7', 'Valuation!B9', 'Valuation!B12', 'Valuation!B22', 'Valuation!B32', 'Valuation!B33', 'Valuation!B34', 'Valuation!B38', 'Valuation!B45', 'Valuation!B46', 'Valuation!B58', 'Valuation!B59', 'Valuation!B60', 'Valuation!B62', 'Valuation!B64', 'Valuation!B67', 'Valuation!B81', 'Valuation!B91', 'Valuation!B92', 'Valuation!B94', 'Valuation!B95', 'Valuation!B109', 'Valuation!C109', 'Valuation!D109', 'Valuation!B129', 'Valuation!B130', 'Valuation!B131', 'Valuation!B132', 'Cover!B15', 'Cover!B14'].forEach(k => console.log(k.padEnd(16), g(k)));
console.log('BS balance', [...M.R.balance.keys()].map(i => ctx.get('BS', M.YC(i) + 27).toFixed(4)).join(' '));
console.log('CF check', [...M.R.cashCheck.keys()].map(i => ctx.get('CF', M.YC(i) + 26)).join(' '));
console.log('supply', M.R.supply.map(k => g(k)).join(' | '));
console.log('tradable', M.R.tradable.map(k => g(k)).join(' | '));
console.log('minerRev', M.R.minerRev.map(k => g(k)).join(' | '));
console.log('minerGM', M.R.minerGM.map(k => g(k)).join(' | '));
console.log('netLiq', M.R.netLiq.map(k => g(k)).join(' | '));
console.log('fees', M.R.fees.map(k => g(k)).join(' | '));
for (let r = 113; r <= 120; r++) { const s = []; for (const c of 'ABCDEFGH') s.push(g('Valuation!' + c + r)); console.log(s.join('\t')); }
console.log('scen DCF vs base', g('Valuation!C104'), g('Valuation!B35'));
let errs = []; wb.sheets.forEach(s => Object.keys(s.cells).forEach(a => { const c = s.cells[a]; if (XL.isErr(c.v)) errs.push(s.name + '!' + a + ' ' + c.f + ' ' + c.v.e); })); console.log('errors', errs.length, errs.slice(0, 10));
const bytes = XL.buildXlsx(wb); require('fs').writeFileSync(__dirname + '/test.xlsx', Buffer.from(bytes)); console.log('xlsx bytes', bytes.length);
const ch = XL.chain(wb, ctx, 'Valuation', 'B91', 12); console.log('chain', ch.map(x => x.sheet + '!' + x.addr + ' ' + x.kind + ' ' + XL.fmtValue(x.v, x.fmt)).join('\n'));
