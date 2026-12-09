const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
function load(path){const mod={exports:{}};new Function('exports','module',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(mod.exports,mod);return mod.exports;}
const {reconciliation,dispatchReadiness,cleanBill,readCourierChargeSections,trackingKey}=load('src/lib/courier-reconciliation.ts');
const {practiceData}=load('src/lib/courier-reconciliation-practice.ts');
const {sampleBill}=load('src/lib/courier-reconciliation-samples.ts');
function fixture(){return practiceData(true);}

test('a complete, balanced practice invoice is ready for a separate approval step',()=>{
 const {bill,shipments}=fixture();const result=reconciliation(bill,shipments);
 assert.equal(result.matched,5);assert.equal(result.canApprove,true);assert.equal(result.totalDifference,0);
 assert.equal(result.unbilled.length,0);assert.equal(result.lineDifference,0);
 assert.equal(shipments[0].cost,null);assert.equal(shipments[0].invoiceNumber,undefined);
});
test('duplicate invoice lines and missing dispatches block approval',()=>{
 const {bill,shipments}=practiceData(false);const result=reconciliation(bill,shipments);
 assert.equal(result.rows.filter(r=>r.status==='duplicate').length,2);
 assert.equal(result.rows.filter(r=>r.status==='not_found').length,1);
 assert.equal(result.unbilled.length,1);assert.equal(result.canApprove,false);
});
test('matching requires the same courier and AWB, never a recipient name alone',()=>{
 const {bill,shipments}=fixture();shipments[0].courier='DTDC';shipments[1].tracking='';
 let result=reconciliation(bill,shipments);assert.equal(result.rows[0].status,'not_found');assert.equal(result.rows[1].status,'not_found');
 shipments[2].tracking=' example-nov-003 ';result=reconciliation(bill,shipments);assert.equal(result.rows[2].status,'matched');
 assert.notEqual(trackingKey('AB-123'),trackingKey('AB123'));
});
test('dispatch dates and destinations must agree with an exact consignment match',()=>{
 const {bill,shipments}=fixture();shipments[0].sent='2026-11-03';shipments[1].city='Madurai';
 const result=reconciliation(bill,shipments);assert.equal(result.rows[0].status,'date_difference');assert.equal(result.rows[1].status,'destination_difference');assert.equal(result.canApprove,false);
});
test('a slashed-zero candidate is for review and keeps exact eights intact',()=>{
 const {bill,shipments}=fixture();
 bill.lines[0].tracking='SLM411788582';
 shipments[0].tracking='SLM411708502';
 let result=reconciliation(bill,shipments);
 assert.equal(result.rows[0].status,'not_found');
 assert.equal(result.rows[0].suggestedTracking,'SLM411708502');
 assert.equal(result.rows[0].line.tracking,'SLM411788582');
 assert.equal(result.canApprove,false);
 bill.lines[0].tracking='SLM411708502';
 result=reconciliation(bill,shipments);
 assert.equal(result.rows[0].status,'matched');
 assert.equal(result.rows[0].suggestedTracking,undefined);
});
test('uncertain or unavailable dispatches are excluded from slashed-zero suggestions',()=>{
 const {bill,shipments}=fixture();
 bill.lines[0].tracking='SLM411788582';
 const candidate={...shipments[0],tracking:'SLM411708502'};
 const otherShipments=shipments.slice(1);
 for(const ineligible of [
   [{...candidate,sent:'2026-11-30'}],
   [{...candidate,courier:'DTDC'}],
   [{...candidate,reconciledInvoiceNumber:'OLD-INVOICE'}],
   [{...candidate,tracking:'SLM411708503'}],
   [candidate,{...candidate,id:'other',tracking:'SLM411788502'}],
 ]){
   const result=reconciliation(bill,[...otherShipments,...ineligible]);
   assert.equal(result.rows[0].suggestedTracking,undefined);
 }
 bill.lines[1].tracking=candidate.tracking;
 assert.equal(reconciliation(bill,[...otherShipments,candidate]).rows[0].suggestedTracking,undefined);
});
test('invoice-level fuel, GST and rounding are checked without guessing per-line tax',()=>{
 const {bill,shipments}=fixture();shipments[0].cost=177;delete bill.lines[0].totalIncludingTax;
 bill.fuel=20;bill.cgst=54.90;bill.sgst=54.90;bill.rounding=0.20;bill.total=720;
 const result=reconciliation(bill,shipments);assert.equal(result.rows[0].status,'matched');assert.equal(result.calculatedTotal,720);assert.equal(result.canApprove,true);
 bill.total=719;assert.notEqual(reconciliation(bill,shipments).totalDifference,0);assert.equal(reconciliation(bill,shipments).canApprove,false);
});
test('verified November scan figures balance and Professional Courier codes match their register cities',()=>{
 const {bill}=fixture();
 const rows=[
   ['SLM411708502','03','BTU','',56],
   ['SLM412850632','23','BTU','Dindigul',56],
   ['SLM412850615','23','SLU','Salem',56],
   ['SLM413122729','27','BLR','Bangalore',63],
   ['SLM411604343','02','MAA','Chennai',149],
   ['SLM411604431','02','MAA','Chennai',149],
   ['SLM411604391','02','MAA','Chennai',88],
   ['SLM412107243','10','NKL','Namakkal',105],
 ];
 Object.assign(bill,{subtotal:722,fuel:144.40,cgst:39.68,sgst:39.68,igst:0,other:0,rounding:0.24,total:946});
 bill.lines=rows.map(([tracking,day,destination,,amount])=>({id:tracking,tracking,sent:`2026-11-${day}`,destination,amount}));
 const shipments=rows.map(([tracking,day,,city])=>({id:tracking,tracking,sent:`2026-11-${day}`,city,courier:bill.courier,recipientName:''}));
 const result=reconciliation(bill,shipments);
 assert.equal(result.lineSum,722);
 assert.equal(result.calculatedTotal,946);
 assert.deepEqual(result.issues,[]);
 assert.equal(result.matched,7);
 assert.equal(result.rows[1].status,'destination_difference');
 assert.equal(result.unbilled.length,0);
 assert.equal(result.canApprove,false);
 const route={shipmentId:shipments[1].id,city:'Dindigul',address:'',note:'Booking receipt confirms the BTU route.'};
 bill.lines[1].routeConfirmation=route;
 assert.equal(cleanBill(bill,false).lines[1].routeConfirmation,undefined);
 let confirmed=reconciliation(cleanBill(bill),shipments);
 assert.equal(confirmed.matched,8);
 assert.equal(confirmed.rows[1].routeConfirmed,true);
 assert.equal(confirmed.canApprove,true);
 confirmed=reconciliation(cleanBill(bill),shipments.map((row,i)=>i===1?{...row,address:'Moved address'}:row));
 assert.equal(confirmed.rows[1].status,'destination_difference');
 const otherCourier=reconciliation({...bill,courier:'DTDC'},shipments.map(row=>({...row,courier:'DTDC'})));
 assert.equal(otherCourier.rows[4].status,'destination_difference');
 bill.lines[3].tracking='SLM41312729';
 const omitted=reconciliation(bill,shipments).rows[3];
 assert.equal(omitted.status,'not_found');
 assert.equal(omitted.suggestedTracking,'SLM413122729');
 assert.equal(reconciliation(bill,shipments.map((row,i)=>i===3?{...row,city:'Salem'}:row)).rows[3].suggestedTracking,undefined);
 const chargeSections=[
   {page:2,freight:231,fuel:46.20,cgst:24.95,sgst:24.95,igst:0,other:0,total:327.10},
   {page:3,freight:491,fuel:98.20,cgst:14.73,sgst:14.73,igst:0,other:0,total:618.66},
 ];
 const charges=readCourierChargeSections({...bill,fuel:144.60,cgst:54.41,rounding:-0.42},{chargeSections});
 assert.deepEqual([charges.subtotal,charges.fuel,charges.cgst,charges.sgst,charges.rounding],[722,144.40,39.68,39.68,0.24]);
 assert.equal(readCourierChargeSections({...bill,total:959},{chargeSections}).rounding,null);
 chargeSections[1].cgst=14.83;
 assert.equal(readCourierChargeSections(bill,{chargeSections}).cgst,null);
});
test('like-for-like charge differences, negative amounts and unreadable amounts block approval',()=>{
 const {bill,shipments}=fixture();shipments[0].cost=149;bill.lines[1].amount=null;bill.lines[2].amount=-1;
 const result=reconciliation(bill,shipments);assert.equal(result.rows[0].status,'cost_difference');assert.equal(result.rows[1].status,'invalid_line');assert.equal(result.rows[2].status,'invalid_line');assert.equal(result.canApprove,false);
});
test('ambiguous register matches and shipments already on another invoice block double billing',()=>{
 const {bill,shipments}=fixture();shipments.push({...shipments[0],id:'duplicate-register'});shipments[1].reconciledInvoiceNumber='OLD-INVOICE';
 const result=reconciliation(bill,shipments);assert.equal(result.rows[0].status,'ambiguous');assert.equal(result.rows[1].status,'already_billed');assert.equal(result.canApprove,false);
});
test('supplied bill excerpts keep original September dates, preserve actual totals and cannot be approved as complete',()=>{
 for(const key of ['professional','dtdc']){const bill=sampleBill(key);const result=reconciliation(bill,[]);assert.equal(bill.periodFrom,'2026-09-01');assert.equal(result.canApprove,false);assert.notEqual(result.lineDifference,0);assert(bill.warnings.length);}
 assert.equal(sampleBill('professional').total,2772);assert.equal(sampleBill('dtdc').total,23529);assert.equal(reconciliation(sampleBill('dtdc'),[]).totalDifference,0.20);
});
test('invalid periods, missing charges and foreign currencies cannot pass approval',()=>{
 const {bill,shipments}=fixture();bill.fuel=null;bill.currency='USD';bill.periodTo='2026-02-30';
 const result=reconciliation(bill,shipments);assert.equal(result.canApprove,false);assert(result.issues.some(s=>s.includes('currency')));assert(result.issues.some(s=>s.includes('period')));assert.equal(result.calculatedTotal,null);
});
test('November readiness excludes hand deliveries and treats unknown charges as acceptable',()=>{
 const {shipments}=fixture();shipments.push({...shipments[0],id:'old',sent:'2026-10-31'},{...shipments[0],id:'hand',courier:'Hand delivered',tracking:''});
 assert.deepEqual(dispatchReadiness(shipments),{total:5,missingTracking:0,missingCourier:0,missingRecipientDetails:0,missingSender:0,ready:5});
 shipments[0].tracking='';shipments[1].city='';shipments[2].onBehalfOf='';assert.equal(dispatchReadiness(shipments).ready,2);
});
test('the bill reader accepts only structured amounts, keeps nulls, and rejects excessive rows',()=>{
 const {bill}=fixture();const cleaned=cleanBill({...bill,fuel:'unknown',lines:[{tracking:'  ABC123 ',sent:'2026-11-01',destination:'Salem',amount:null}]});
 assert.equal(cleaned.fuel,null);assert.equal(cleaned.lines[0].amount,null);assert.equal(cleaned.lines[0].tracking,'ABC123');
 for(const currency of ['Rs.','₹','INR'])assert.equal(cleanBill({...bill,currency,cgst:39.68}).currency,'INR');
 assert.equal(cleanBill({...bill,currency:'Rs.',cgst:0,sgst:0,igst:0}).currency,'RS.');
 assert.equal(cleanBill({...bill,currency:'USD'}).currency,'USD');
 assert.throws(()=>cleanBill(null));assert.throws(()=>cleanBill({...bill,lines:Array(501).fill({})}));
});
