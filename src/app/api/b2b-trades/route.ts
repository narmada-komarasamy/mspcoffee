import { NextResponse } from 'next/server';
import { requireApiUser, UUID_RE } from '@/lib/auth/api';
import { validIsoDate } from '@/lib/date-format';

const roles = ['admin', 'supervisor', 'ceo'];
const columns = 'id,serial,date,type,company,grade,qty,rate,base,gstRate:gst_rate,gstAmt:gst_amt,total,status,notes,updatedAt:updated_at';
const legacyIdPattern = /^\d{13}$/;
const pageSize = 500;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  return origin === null || origin === new URL(request.url).origin;
}

function tradePayload(value: unknown, legacy = false) {
  if (!value || typeof value !== 'object') return null;
  const { id, date, type, company, grade, qty, rate, gstRate, status, notes } = value as Record<string, unknown>;
  const idPattern = legacy ? legacyIdPattern : UUID_RE;
  if (typeof id !== 'string' || !idPattern.test(id) || !validIsoDate(date) ||
      (type !== 'Buy' && type !== 'Sell') ||
      typeof company !== 'string' || !company.trim() ||
      typeof grade !== 'string' || typeof notes !== 'string' ||
      (status !== 'Completed' && status !== 'Pending' && status !== 'Cancelled') ||
      typeof qty !== 'number' || !Number.isFinite(qty) || qty < 0 ||
      typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 ||
      typeof gstRate !== 'number' || !Number.isFinite(gstRate) || gstRate < 0) return null;

  const base = qty * rate;
  const gstAmount = base * (gstRate / 100);
  const total = base + gstAmount;
  if (!Number.isFinite(total)) return null;

  return {
    id, date, type, company: company.trim(), grade: grade.trim(), qty, rate,
    status, notes: notes.trim(), gst_rate: gstRate, base: Number(base.toFixed(2)),
    gst_amt: Number(gstAmount.toFixed(2)), total: Number(total.toFixed(2)),
  };
}

export async function GET(request: Request) {
  const auth = await requireApiUser(request, roles);
  if ('error' in auth) return auth.error;

  const trades = [];
  let lastSerial = 0;
  while (true) {
    const { data, error } = await auth.supabase.from('b2b_trades').select(columns)
      .is('deleted_at', null).gt('serial', lastSerial).order('serial').limit(pageSize);
    if (error) return errorResponse('Could not load the shared trade register.', 500);
    trades.push(...data);
    if (data.length < pageSize) break;
    lastSerial = data[data.length - 1].serial;
  }
  return NextResponse.json({ trades }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return errorResponse('Invalid request origin.', 403);
  const auth = await requireApiUser(request, roles);
  if ('error' in auth) return auth.error;

  const body = await request.json().catch(() => null);
  if (body?.action === 'import') {
    if (!Array.isArray(body.trades) || body.trades.length === 0 || body.trades.length > 100) {
      return errorResponse('Choose up to 100 saved trades to import at a time.', 400);
    }
    const rows = body.trades.map((trade: unknown) => tradePayload(trade, true));
    if (rows.some((row: unknown) => !row)) return errorResponse('A saved trade has invalid details.', 400);
    const { error } = await auth.supabase.from('b2b_trades')
      .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    if (error) return errorResponse('Could not import the saved trades.', 500);
    return NextResponse.json({ saved: true });
  }

  const row = tradePayload(body?.trade, body?.action === 'update' && legacyIdPattern.test(body?.trade?.id));
  if (!row) return errorResponse('Enter a valid date, company, trade type, quantity, rate, GST and status.', 400);

  if (body?.action === 'create') {
    const { error } = await auth.supabase.from('b2b_trades')
      .upsert(row, { onConflict: 'id', ignoreDuplicates: true });
    if (error) return errorResponse('Could not save the trade.', 500);
  } else if (body?.action === 'update') {
    const { id, ...changes } = row;
    const { data, error } = await auth.supabase.from('b2b_trades')
      .update({ ...changes, updated_at: new Date().toISOString() })
      .eq('id', id).is('deleted_at', null).select('id').maybeSingle();
    if (error) return errorResponse('Could not update the trade.', 500);
    if (!data) return errorResponse('This trade has been removed. Refresh the register.', 404);
  } else {
    return errorResponse('Invalid trade action.', 400);
  }
  return NextResponse.json({ saved: true });
}

export async function DELETE(request: Request) {
  if (!isSameOrigin(request)) return errorResponse('Invalid request origin.', 403);
  const auth = await requireApiUser(request, roles);
  if ('error' in auth) return auth.error;

  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!UUID_RE.test(id) && !legacyIdPattern.test(id)) return errorResponse('Invalid trade number.', 400);

  const { error } = await auth.supabase.from('b2b_trades')
    .update({ deleted_at: new Date().toISOString() }).eq('id', id).is('deleted_at', null);
  if (error) return errorResponse('Could not remove the trade.', 500);
  return NextResponse.json({ saved: true });
}
