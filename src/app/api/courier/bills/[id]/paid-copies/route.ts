import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { UUID_RE } from '@/lib/auth/api';
import { fileError } from '@/lib/courier';
import { originalFileType } from '@/lib/courier-bills';
import { courierAuth } from '../../../_auth';

type Context = { params: Promise<{ id: string }> };
const extensions: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

async function access(request: Request, context: Context, write = false) {
  const auth = await courierAuth(request, write);
  if ('error' in auth) return { response: auth.error };
  const { id } = await context.params;
  if (!UUID_RE.test(id)) return { response: NextResponse.json({ error: 'Invalid invoice.' }, { status: 400 }) };
  const { data, error } = await auth.supabase.from('courier_bills').select('status').eq('id', id).maybeSingle();
  if (error || !data || data.status !== 'paid') return { response: NextResponse.json({ error: 'Paid copies require a paid invoice.' }, { status: error ? 503 : 409 }) };
  return { bucket: auth.supabase.storage.from('courier-bills'), folder: id + '/paid' };
}

export async function POST(request: Request, context: Context) {
  const result = await access(request, context, true);
  if (!result.bucket) return result.response;
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || fileError(file)) return NextResponse.json({ error: 'Choose a PDF or image up to 4 MB.' }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!originalFileType(bytes, file.type)) return NextResponse.json({ error: 'File type could not be verified.' }, { status: 400 });
  const name = createHash('sha256').update(bytes).digest('hex') + '.' + extensions[file.type];
  const { error } = await result.bucket.upload(result.folder + '/' + name, bytes, { contentType: file.type, upsert: false });
  const code = error && 'code' in error ? error.code : undefined;
  if (error && String(error.statusCode) !== '409' && code !== 'Duplicate' && code !== 'ResourceAlreadyExists') return NextResponse.json({ error: 'Upload failed. Retry this copy.' }, { status: 503 });
  return NextResponse.json({ name });
}

export async function GET(request: Request, context: Context) {
  const result = await access(request, context);
  if (!result.bucket) return result.response;
  const name = new URL(request.url).searchParams.get('file');
  if (name !== null) {
    if (!/^[a-f0-9]{64}\.(pdf|png|jpg|webp)$/.test(name)) return new Response(null, { status: 400 });
    const { data, error } = await result.bucket.download(result.folder + '/' + name);
    if (error) return new Response(null, { status: 404 });
    return new Response(data, { headers: { 'Content-Type': data.type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  const files: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await result.bucket.list(result.folder, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) return NextResponse.json({ error: 'Could not load paid copies.' }, { status: 503 });
    files.push(...data.map(file => file.name));
    if (data.length < 100) break;
  }
  return NextResponse.json({ files }, { headers: { 'Cache-Control': 'private, no-store' } });
}
