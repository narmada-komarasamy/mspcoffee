import { hoFuelAuth } from '@/lib/ho-fuel-server';
import { hoFuelToday } from '@/lib/ho-fuel';

export async function GET(request: Request) {
  const auth = await hoFuelAuth(request);
  if ('error' in auth) return auth.error;

  const { data, error } = await auth.supabase.from('ho_fuel_opening_stock')
    .select('date,diesel_l,petrol_l')
    .lte('date', hoFuelToday())
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return Response.json({ error: 'Could not load the HO Fuel opening stock.' }, { status: 503 });
  const openingStock = data ? { date: data.date, diesel_l: Number(data.diesel_l), petrol_l: Number(data.petrol_l) } : null;
  return Response.json({ openingStock }, { headers: { 'Cache-Control': 'private, no-store' } });
}
