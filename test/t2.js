const XL=require('../js/excel-engine.js');
const wb=new XL.Workbook();wb.sheet('S');wb.input('S','A1',1);wb.input('S','A2',2);wb.input('S','A3',3);wb.input('S','B1',0.1);
wb.formula('S','B2','=NPV(B1,A1:A3)');wb.formula('S','B3','=SUM(A1:A3)');wb.formula('S','B4','=NPV($B$1,$A$1:$A$3)+1');
wb.formula('S','B5','=(NPV(B1,A1:A3)+3/(1+B1)^7)/2');wb.formula('S','B6','=1/(1+B1)^2');
wb.formula('S','B7','=COUNTIF(C1:C3,"OK")');wb.label('S','C1','OK');wb.label('S','C2','OK');wb.label('S','C3','ERR');
wb.formula('S','B8','=IF(B7=2,"OK","ERR")');wb.formula('S','B9','=ROUND(SUMPRODUCT(A1:A3,A1:A3)/SUM(A1:A3),2)');wb.formula('S','B10','=-3.5');wb.formula('S','B11','=A1&" x "&A2');
const c=wb.recalc();['B2','B3','B4','B5','B6','B7','B8','B9','B10','B11'].forEach(a=>console.log(a,JSON.stringify(c.get('S',a))));
console.log(JSON.stringify(XL.tokenize('=(NPV($B$22+B102,$F$28:$L$28)+1)^7')));
