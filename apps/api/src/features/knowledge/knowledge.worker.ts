import { readFile } from 'node:fs/promises';
import OpenAI from 'openai';
import { client, decrypt, integration } from '../../worker/context';

export async function indexSource(job:any){const {tenantId,sourceId,path}=job.data;const c=await client(tenantId);

try{const source=(await c.query('SELECT id FROM knowledge_sources WHERE id=$1',[sourceId])).rows[0];

if(!source)return;await c.query("UPDATE knowledge_sources SET status='indexing',error=NULL WHERE id=$1",[sourceId]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');c.release();throw e;}c.release();
 const text=(await readFile(path,'utf8')).replace(/\r/g,'');const chunks=text.split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean).flatMap(block=>{const out: string[]=[];

for(let i=0;i<block.length;i+=1800)out.push(block.slice(i,i+1800));return out;});
 const oaiRow=await integration(tenantId,'openai');const key=oaiRow?.encrypted_secret?decrypt(oaiRow.encrypted_secret):process.env.PLATFORM_OPENAI_API_KEY;

if(!key)throw new Error('OpenAI is not configured');const ai=new OpenAI({apiKey:key});const embeddings=await ai.embeddings.create({model:process.env.OPENAI_EMBEDDING_MODEL||'text-embedding-3-small',input:chunks});const db=await client(tenantId);

try{for(let i=0;i<chunks.length;i++){const vector=`[${embeddings.data[i].embedding.join(',')}]`;

await db.query('INSERT INTO knowledge_chunks(tenant_id,source_id,content,embedding) VALUES($1,$2,$3,$4::vector)',[tenantId,sourceId,chunks[i],vector]);}await db.query("UPDATE knowledge_sources SET status='ready' WHERE id=$1",[sourceId]);await db.query('COMMIT');}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
