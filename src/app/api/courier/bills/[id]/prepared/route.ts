import { readFile } from 'node:fs/promises';
import { preparedCourierBillPdf } from '@/lib/courier-prepared-pdf';
import { NextResponse } from 'next/server';
import { UUID_RE } from '@/lib/auth/api';
import { courierAuth } from '../../../_auth';
import { billShipments } from '../../_shared';
import { reconciliation, type CourierBill } from '@/lib/courier-reconciliation';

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
 // Regenerate previously stored PDFs with the current report layout.
 const path = id + '/prepared-v3.pdf';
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
 const logo = await readFile(`${process.cwd()}/public/msp-logo.png`);
 const bytes = await preparedCourierBillPdf(invoice, senders, draft, logo);
 if (!draft) {
   const {error:save}=await bucket.upload(path,bytes,{contentType:'application/pdf',upsert:false});
   if(save){
     const existing=await bucket.download(path);
     if(existing.data)return new Response(existing.data,{headers});
     return NextResponse.json({error:'Could not store the prepared bill. Retry.'},{status:503});}
 }
 return new Response(bytes,{headers});
}
