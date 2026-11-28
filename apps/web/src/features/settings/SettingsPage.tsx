import { Check } from 'lucide-react';
import { api } from '../../shared/api/client';



export function SettingsPage({setup,refresh,notice}:any){const[v,setV]=useState(setup?.tenant?.summary_idle_minutes||15);

return <section className="panel settings-card"><p className="eyebrow">AUTOMATION</p><h3>Conversation timing</h3><p className="muted">Post a private summary after this many quiet minutes.</p><label className="field short-field">Inactivity interval in minutes<input type="number" min="1" max="1440" value={v} onChange={e=>setV(e.target.value)}/></label><button className="primary" onClick={async()=>{await api('/api/tenant',{method:'PUT',body:JSON.stringify({summary_idle_minutes:Number(v)})});await refresh();notice('Timing saved');}}>Save timing <Check size={15}/></button><hr/><p className="eyebrow">DATA RETENTION</p><h3>Contact memory</h3><p className="muted">Memory and summaries are retained for {setup?.tenant?.retention_days||90} days.</p></section>}
import { useState } from 'react';
