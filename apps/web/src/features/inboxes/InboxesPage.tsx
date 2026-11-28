import { MessageSquare, Plus } from 'lucide-react';
import { api } from '../../shared/api/client';
import { Field } from '../../shared/ui/FormFields';



export function InboxPage(){const[rows,setRows]=useState<any[]>([]);const[id,setId]=useState('');const[name,setName]=useState('');const[channel,setChannel]=useState('WhatsApp');

useEffect(()=>{api('/api/inboxes').then(setRows).catch(()=>{});},[]);return <section className="panel"><p className="eyebrow">CHATWOOT</p><h3>Enabled inboxes</h3><p className="muted">Add the inbox IDs VeriBot may answer. Find IDs in Chatwoot inbox settings.</p><div className="field-grid"><Field label="Inbox ID" value={id} change={setId}/><Field label="Name" value={name} change={setName}/><label className="field">Channel<select value={channel} onChange={e=>setChannel(e.target.value)}><option>WhatsApp</option><option>Telegram</option></select></label><button className="primary" onClick={async()=>{const r=await api('/api/inboxes',{method:'POST',body:JSON.stringify({externalId:id,name,channel})});

setRows([r,...rows]);setId('');setName('');}}>Add inbox <Plus size={15}/></button></div>{rows.map(x=><div className="source-row" key={x.id}><MessageSquare/><b>{x.name}</b><small>{x.channel} · {x.external_id}</small></div>)}</section>}
import { useEffect, useState } from 'react';
