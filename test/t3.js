const XL=require('../js/excel-engine.js');globalThis.XL=XL;const M=require('../js/model.js');
const wb=M.build();const ctx=wb.recalc();
['B58','B59','B60','B61','B62','B63','B64','B103','C103','D103','B104','C104','D104','B105','C105','D105','B106','C106','D106','B107','C107','D107','B108','C108','D108','B109','C109','D109','B110','C110','D110'].forEach(a=>{const c=wb.index['Valuation'].cells[a];console.log(a,c.f||c.v,'=>',JSON.stringify(ctx.get('Valuation',a)))});
