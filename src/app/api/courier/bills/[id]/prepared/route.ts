import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { NextResponse } from 'next/server';
import { UUID_RE } from '@/lib/auth/api';
import { courierAuth } from '../../../_auth';
import { billShipments } from '../../_shared';
import { billingEntity } from '@/lib/courier-billing-entity';
import { reconciliation, type CourierBill } from '@/lib/courier-reconciliation';
import { formatDate } from '@/lib/date-format';

export async function GET(request: Request, {params}: {params: Promise<{id:string}>}) {
 const auth = await courierAuth(request);
 if ('error' in auth) return auth.error;
 const {id} = await params;
 if (!UUID_RE.test(id)) return new Response(null,{status:400});
 const {data:bill,error} = await auth.supabase.from('courier_bills').select('invoice,status').eq('id',id).maybeSingle();
 if (error || !bill) return new Response(null,{status:error ? 503 : 404});
 const invoice: CourierBill = bill.invoice;
 const draft = bill.status === 'draft';
 const bucket = auth.supabase.storage.from('courier-bills');
 // Keep older stored copies private and regenerate them with corrected sender codes.
 const path = id + '/prepared-v2.pdf';
 const headers = {'Content-Type':'application/pdf','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'inline; filename="Courier-bill-'+invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g,'_')+'.pdf"'};
 if (!draft) {
   const cached = await bucket.download(path);
   if (cached.data) return new Response(cached.data,{headers});
 }
 const senders = new Map<string,string>();
 if (draft) {
   const result = reconciliation(invoice,await billShipments(auth.supabase));
   for (const row of result.rows) senders.set(row.line.id,row.shipment?.onBehalfOf || '');
 } else {
   for (let offset=0;;offset+=500) {
     const links=await auth.supabase.from('courier_bill_links').select('line_id,shipment_snapshot').eq('bill_id',id).order('line_id').range(offset,offset+499);
     if (links.error) return new Response(null,{status:503});
     for (const link of links.data) senders.set(link.line_id,link.shipment_snapshot.onBehalfOf || '');
     if (links.data.length<500) break;
   }
 }
 const doc=await PDFDocument.create();
 const font=await doc.embedFont(StandardFonts.Helvetica), bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const supported=new Set(font.getCharacterSet());
 let page=doc.addPage([595,842]),y=795;
 function line(value:string,size=10,heavy=false,x=40) {
   const face=heavy?bold:font;
   const safe=Array.from(value,c=>supported.has(c.codePointAt(0)!)?c:'?').join('');
   page.drawText(safe,{x,y,size,maxWidth:555-x,font:face,color:rgb(.11,.24,.17)});
 }
 function space(points:number) {
   y-=points;
   if(y<70){page=doc.addPage([595,842]);y=795;line('MSP Coffee  |  '+invoice.invoiceNumber+'  |  '+(draft?'Draft':'Prepared bill'),10,true);y-=28;}
 }
 const money=(v:number|null)=>v===null?'Pending':v.toFixed(2);
 line('MSP Coffee  |  Courier bill allocation',20,true);space(28);
 line((draft?'DRAFT PREVIEW':'PREPARED BILL')+'   /   '+invoice.invoiceNumber,13,true);space(22);
 line(invoice.courier+'   |   '+formatDate(invoice.periodFrom)+' to '+formatDate(invoice.periodTo));space(18);
 line('Invoice date '+formatDate(invoice.invoiceDate)+'   |   Total INR '+money(invoice.total));space(30);
 const charges=[['fuel','Fuel'],['cgst','CGST'],['sgst','SGST'],['igst','IGST'],['other','Other'],['rounding','Round-off']] as const;
 const groups=new Map<string,typeof invoice.lines>();
 for(const item of invoice.lines){
   const entity=billingEntity(senders.get(item.id));
   const items=groups.get(entity)??[];
   items.push(item);
   groups.set(entity,items);
 }
 const count=invoice.lines.length;
 let allocated=0;
 const allocations=[...groups].map(([entity,items])=>{
   const share=(value:number|null)=>Math.round((value??0)*100*(allocated+items.length)/count)-Math.round((value??0)*100*allocated/count);
   const extras=charges.map(([key])=>share(invoice[key]));
   const sharedCents=extras.reduce((sum,value)=>sum+value,0);
   const freight=items.reduce((sum,item)=>sum+Math.round((item.amount??0)*100),0);
   allocated+=items.length;
   return {entity,items,extras,sharedCents,freight};
 });
 line('Amounts payable by entity (INR)',13,true);space(24);
 const positions=[40,152,192,245,289,332,374,415,464,509];
 function summaryRow(values:string[], heavy=false) {
   values.forEach((value,index)=>line(value,8,heavy,positions[index]));
   space(17);
 }
 summaryRow(['Billing entity','Packages','Freight',...charges.map(([,label])=>label),'Amount due'],true);
 for(const {entity,items,extras,sharedCents,freight} of allocations){
   summaryRow([entity,String(items.length),money(freight/100),...extras.map(value=>money(value/100)),money((freight+sharedCents)/100)]);
 }
 summaryRow(['Credit bill total',String(count),money(invoice.subtotal),...charges.map(([key])=>money(invoice[key]??0)),money(invoice.total)],true);
 space(14);
 line('Package details',13,true);space(24);
 for(const {entity,items,sharedCents} of allocations){
   if(y<130)space(y-69);
   line(entity+'   |   '+items.length+' packages',11,true);space(18);
   for(const [index,item] of items.entries()){
     const shared=(Math.round(sharedCents*(index+1)/items.length)-Math.round(sharedCents*index/items.length))/100;
     line(item.tracking+'   |   '+formatDate(item.sent)+'   |   Freight '+money(item.amount)+'   |   Shared '+money(shared)+'   |   Total INR '+money(item.amount===null?null:item.amount+shared),9);
     space(14);
   }
   space(14);
 }
 line('Each package keeps its freight charge. Other charges are shared by package count.',9);
 y=Math.min(y-40,110);
 if(y<65){page=doc.addPage([595,842]);y=795;line('MSP Coffee  |  '+invoice.invoiceNumber,10,true);y=735;}
 for(const [i,[name,role]] of [['Ramesh','Prepared by'],['Ponraj','Checked by · Cashier'],['Chandrashekaran','Approved by · Manager']].entries()){
   const x=40+175*i;page.drawLine({start:{x,y:y+15},end:{x:x+150,y:y+15},thickness:.6});line(name,10,true,x);y-=13;line(role,9,false,x);y-=13;line('Date  __________________',8,false,x);y+=26;
 }
 const bytes=Buffer.from(await doc.save());
 if (!draft) {
   const {error:save}=await bucket.upload(path,bytes,{contentType:'application/pdf',upsert:false});
   if(save){
     const existing=await bucket.download(path);
     if(existing.data)return new Response(existing.data,{headers});
     return NextResponse.json({error:'Could not store the prepared bill. Retry.'},{status:503});}
 }
 return new Response(bytes,{headers});
}
