const XL=require('../js/excel-engine.js');globalThis.XL=XL;const M=require('../js/model.js');
const wb=M.build();let t=Date.now();const ctx=wb.recalc();console.log('recalc ms',Date.now()-t,'formulas',M.formulaCount(wb));
const g=k=>XL.fmtValue(ctx.get(k.split('!')[0],k.split('!')[1]), (wb.index[k.split('!')[0]].cells[k.split('!')[1]]||{}).fmt);
['Valuation!B22','Valuation!B38','Valuation!B67','Valuation!B81','Valuation!B91','Valuation!B92','Valuation!B95','Valuation!B45','Valuation!B47','Valuation!B48','Valuation!B49','Valuation!B109','Valuation!C109','Valuation!D109','Valuation!B124','Valuation!B125','Valuation!B126','Valuation!B123'].forEach(k=>console.log(k,g(k)));
console.log('BS balance',[...M.R.balance.keys()].map((_,i)=>ctx.get('BS',M.YC(i)+27).toFixed(6)).join(' '));
console.log('rev',M.R.totalRev.map(k=>ctx.get('Drivers',k.split('!')[1]).toFixed(0)).join(' '));
console.log('fcff',M.R.fcff.map(k=>ctx.get('CF',k.split('!')[1]).toFixed(0)).join(' '));
console.log('eps',M.R.eps.map(k=>ctx.get('IS',k.split('!')[1]).toFixed(2)).join(' '));
console.log('cash',M.R.cash.map(k=>ctx.get('CF',k.split('!')[1]).toFixed(0)).join(' '));
console.log('sens A114..G120');for(let r=114;r<=120;r++){let s=[];for(const c of 'ABCDEFG')s.push(g('Valuation!'+c+r));console.log(s.join('\t'));}
const ch=XL.chain(wb,ctx,'Valuation','B91',12);console.log('chain',ch.map(x=>x.sheet+'!'+x.addr+' '+x.kind+' '+XL.fmtValue(x.v,x.fmt)).join('\n'));
const bytes=XL.buildXlsx(wb);require('fs').writeFileSync('test/test.xlsx',Buffer.from(bytes));console.log('xlsx bytes',bytes.length);
// errors
let errs=[];wb.sheets.forEach(s=>Object.keys(s.cells).forEach(a=>{const c=s.cells[a];if(XL.isErr(c.v))errs.push(s.name+'!'+a+' '+c.f+' '+c.v.e)}));console.log('errors',errs.length,errs.slice(0,10));
