import { auth } from '@/auth';
import { z } from 'zod';
import { JobSourceSchema, normalizeFeed, sourceKey, type JobSource } from '../../lib/job-discovery';
export const runtime = 'nodejs';
const RequestSchema = z.object({ sources: z.array(JobSourceSchema).min(1).max(6) }).strict();
export async function POST(request: Request) {
    if (!(await auth())?.user?.id)
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (Number(request.headers.get('content-length')) > 10000)
        return Response.json({ error: 'Request too large' }, { status: 413 });
    let input;
    try {
        const body = await request.text();
        if (body.length > 10000)
            throw Error();
        input = RequestSchema.parse(JSON.parse(body));
    }
    catch {
        return Response.json({ error: 'Provide up to six employer board identifiers, not URLs.' }, { status: 400 });
    }
    const load = async (source: JobSource) => {
        const key = sourceKey(source);
        const url = source.provider === 'greenhouse' ? `https://boards-api.greenhouse.io/v1/boards/${source.board}/jobs?content=true` : `https://api.lever.co/v0/postings/${source.board}?mode=json`;
        try {
            const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000), cache: 'no-store' });
            if (!response.ok)
                throw Error(`Employer feed returned ${response.status}`);
            if (Number(response.headers.get('content-length')) > 20000000)
                throw Error('Feed too large');
            const reader = response.body?.getReader();
            if (!reader)
                throw Error('Empty feed');
            const chunks: Uint8Array[] = [];
            let size = 0;
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                size += value.length;
                if (size > 20000000) {
                    await reader.cancel();
                    throw Error('Feed too large');
                }
                chunks.push(value);
            }
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) {
                bytes.set(chunk, offset);
                offset += chunk.length;
            }
            return { key, jobs: normalizeFeed(source, JSON.parse(new TextDecoder().decode(bytes))), error: null };
        }
        catch {
            return { key, jobs: [], error: 'Could not verify this employer feed. Previous postings are unverified.' };
        }
    };
    const results = [];
    // Two feeds at a time bounds peak response and JSON parsing memory.
    for (let i = 0; i < input.sources.length; i += 2) {
        results.push(...await Promise.all(input.sources.slice(i, i + 2).map(load)));
    }
    return Response.json({ results, checkedAt: Date.now() }, { headers: { 'Cache-Control': 'no-store' } });
}
