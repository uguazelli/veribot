import { createHash } from 'node:crypto';
import OpenAI from 'openai';
import { client, decrypt, integration } from '../../worker/context';

export async function processMessage(job:any){const {tenantId,payload}=job.data;const incoming=payload?.message||payload;const conversation=payload?.conversation||{};

if(incoming?.message_type!==0&&incoming?.message_type!=='incoming')return;if(incoming?.private)return;const c=await client(tenantId);let config:any;let contactId:string;let history:any[];let policy:any;

try{const active=await c.query('SELECT active,monthly_token_limit,request_token_limit,monthly_audio_seconds FROM tenants WHERE id=$1',[tenantId]);

policy=active.rows[0];if(!policy?.active)return;const integ=await c.query("SELECT config FROM integrations WHERE provider='chatwoot'");

config=integ.rows[0]?.config||{};const inboxId=String(payload?.inbox?.id||conversation.inbox_id||'');

if(config.inboxIds&&inboxId&&!String(config.inboxIds).split(',').map((v:string)=>v.trim()).includes(inboxId))return;const contact=payload?.meta?.sender||incoming?.sender||{};

contactId=String(contact.id||conversation.contact_id||'');if(!contactId)return;await c.query(`INSERT INTO contacts(tenant_id,chatwoot_account_id,chatwoot_contact_id,email,phone) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,chatwoot_account_id,chatwoot_contact_id) DO UPDATE SET email=coalesce(contacts.email,EXCLUDED.email),phone=coalesce(contacts.phone,EXCLUDED.phone),updated_at=now()`,[tenantId,String(payload.account?.id||conversation.account_id||''),contactId,contact.email||null,contact.phone_number||null]);history=(await c.query('SELECT payload->>\'content\' content,payload->>\'message_type\' message_type FROM webhook_events WHERE tenant_id=$1 ORDER BY received_at DESC LIMIT 12',[tenantId])).rows.reverse();const usage=(await c.query("SELECT coalesce(sum(tokens),0)::bigint tokens FROM usage_events WHERE created_at>=date_trunc('month',now())")).rows[0];

if(Number(usage.tokens)>=Number(policy.monthly_token_limit))return;await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 const chat=await integration(tenantId,'chatwoot');const openai=await integration(tenantId,'openai');const key=openai?.encrypted_secret?decrypt(openai.encrypted_secret):process.env.PLATFORM_OPENAI_API_KEY;

if(!key)throw new Error('No model key configured');const chatSecrets=chat?.encrypted_secret?JSON.parse(decrypt(chat.encrypted_secret)):{};const apiToken=chatSecrets.apiToken||'';const base=(chat?.config?.baseUrl||'').replace(/\/$/,'');const accountId=chat?.config?.accountId;const conversationId=String(conversation.id||payload.conversation_id||'');

if(!apiToken||!base||!accountId||!conversationId)return;
 const llm=new OpenAI({apiKey:key});const query=String(incoming.content||'');const embed=await llm.embeddings.create({model:process.env.OPENAI_EMBEDDING_MODEL||'text-embedding-3-small',input:query});const db=await client(tenantId);let docs:any[];

try{docs=(await db.query('SELECT content FROM knowledge_chunks WHERE tenant_id=$1 ORDER BY embedding <=> $2::vector LIMIT 5',[tenantId,`[${embed.data[0].embedding.join(',')}]`])).rows;}finally{await db.query('ROLLBACK');db.release();}
 const result=await llm.responses.create({model:process.env.OPENAI_CHAT_MODEL||'gpt-5.4-mini',input:[{role:'system',content:`You are a helpful customer assistant. Answer using only supplied company knowledge and conversation context. If knowledge does not support the answer, say so and offer a human handoff. Do not perform CRM actions here. Knowledge:\n${docs.map(d=>d.content).join('\n---\n')}`},{role:'user',content:`Conversation context:\n${history.map(m=>m.content).join('\n')}\nCustomer: ${query}`}],max_output_tokens:Math.min(Number(policy.request_token_limit||12000),700)});const answer=result.output_text||'I will connect you with a team member.';const usageDb=await client(tenantId);

try{await usageDb.query('INSERT INTO usage_events(tenant_id,kind,tokens) VALUES($1,$2,$3)',[tenantId,'reply',Number(result.usage?.total_tokens||0)]);await usageDb.query('COMMIT');}catch(e){await usageDb.query('ROLLBACK');throw e;}finally{usageDb.release();}
 const ownership=await fetch(`${base}/api/v1/accounts/${accountId}/conversations/${conversationId}`,{headers:{api_access_token:apiToken}});

if(ownership.ok){const state=await ownership.json();

if(state?.meta?.assignee?.type==='User'||state?.status==='open')return;}
 await fetch(`${base}/api/v1/accounts/${accountId}/conversations/${conversationId}/messages`,{method:'POST',headers:{'Content-Type':'application/json',api_access_token:apiToken},body:JSON.stringify({content:answer,message_type:'outgoing',private:false,sender_type:'AgentBot',sender_id:chatSecrets.agentBotId,echo_id:createHash('sha256').update(`${tenantId}:${conversationId}:${incoming.id}`).digest('hex')})});
}

export async function summarizeConversation(job:any){const {tenantId,payload}=job.data;const conversation=payload?.conversation||{};const id=String(conversation.id||payload?.conversation_id||'');const lastMessage=payload?.message||payload;

if(!id||lastMessage?.private)return;const c=await client(tenantId);let active:boolean;

try{const t=(await c.query('SELECT active FROM tenants WHERE id=$1',[tenantId])).rows[0];

active=Boolean(t?.active);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}if(!active)return;const chat=await integration(tenantId,'chatwoot');const cfg=chat?.config||{};const secrets=chat?.encrypted_secret?JSON.parse(decrypt(chat.encrypted_secret)):{};

if(!cfg.baseUrl||!cfg.accountId||!secrets.apiToken)return;const base=cfg.baseUrl.replace(/\/$/,'');const response=await fetch(`${base}/api/v1/accounts/${cfg.accountId}/conversations/${id}/messages`,{headers:{api_access_token:secrets.apiToken}});

if(!response.ok)return;const body=await response.json();const messages=(body.payload||body).filter((m:any)=>!m.private);const latest=messages.at(-1);

if(!latest||String(latest.id)!==String(lastMessage.id))return;const recent=messages.slice(-24).map((m:any)=>`${m.message_type===0?'Customer':'Team'}: ${m.content}`).join('\n');const openai=await integration(tenantId,'openai');const key=openai?.encrypted_secret?decrypt(openai.encrypted_secret):process.env.PLATFORM_OPENAI_API_KEY;

if(!key)return;const ai=new OpenAI({apiKey:key});const generated=await ai.responses.create({model:process.env.OPENAI_CHAT_MODEL||'gpt-5.4-mini',input:`Write a concise internal summary with customer request, outcome, unresolved questions, and next action. Do not invent details.\n\n${recent}`,max_output_tokens:220});const summary=generated.output_text;

if(!summary)return;const guard=await client(tenantId);let inserted:boolean;

try{const result=await guard.query(`INSERT INTO crm_actions(tenant_id,action_key,kind,status) VALUES($1,$2,'summary','complete') ON CONFLICT(tenant_id,action_key) DO NOTHING RETURNING id`,[tenantId,`summary:${id}:${latest.id}`]);

inserted=Boolean(result.rowCount);await guard.query('COMMIT');}catch(e){await guard.query('ROLLBACK');throw e;}finally{guard.release();}if(!inserted)return;await fetch(`${base}/api/v1/accounts/${cfg.accountId}/conversations/${id}/messages`,{method:'POST',headers:{'Content-Type':'application/json',api_access_token:secrets.apiToken},body:JSON.stringify({content:`Conversation summary\n${summary}`,message_type:'outgoing',private:true})});const hub=await integration(tenantId,'hubspot');

if(!hub?.encrypted_secret)return;const token=decrypt(hub.encrypted_secret);const email=payload?.meta?.sender?.email||messages.at(-1)?.sender?.email;

if(!email)return;const found=await fetch('https://api.hubapi.com/crm/v3/objects/contacts/search',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({filterGroups:[{filters:[{propertyName:'email',operator:'EQ',value:email}]}],properties:['email'],limit:1})});

if(!found.ok)return;const contact=(await found.json()).results?.[0];

if(contact)await fetch('https://api.hubapi.com/crm/v3/objects/notes',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({properties:{hs_timestamp:new Date().toISOString(),hs_note_body:`Chatwoot conversation ${id}\n${summary}`},associations:[{to:{id:contact.id},types:[{associationCategory:'HUBSPOT_DEFINED',associationTypeId:202}]}]})});}
