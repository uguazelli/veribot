import { BookOpen, FileText, Plus, Upload } from 'lucide-react';
import { api } from '../../shared/api/client';



export function Knowledge({sources,setSources,notice}:any){const upload=async(e:any)=>{const file=e.target.files?.[0];

if(!file)return;const fd=new FormData();

fd.append('file',file);try{const source=await api('/api/knowledge',{method:'POST',body:fd});

setSources([source,...sources]);notice('Uploaded and queued for indexing');}catch(err:any){notice(err.message);}e.target.value='';};

return <div className="knowledge-page"><section className="upload-panel"><div className="upload-icon"><Upload/></div><div><h3>Add approved knowledge</h3><p>Upload Markdown or text files. VeriBot indexes them for private search.</p></div><label className="secondary upload-button"><Plus size={15}/> Upload file<input type="file" accept=".md,.txt" onChange={upload}/></label></section><section className="panel sources-panel"><p className="eyebrow">WORKSPACE LIBRARY</p><h3>Knowledge sources <span className="count">{sources.length}</span></h3>{sources.length===0?<div className="empty-state"><BookOpen/><b>No sources yet</b><p>Upload a policy, product guide, or common answer.</p></div>:sources.map((s:any)=><div className="source-row" key={s.id}><FileText/><div className="source-copy"><b>{s.name}</b><small>{s.error||s.status}</small></div><span className="badge badge-muted">{s.status}</span><button className="text-button" onClick={async()=>{await api(`/api/knowledge/${s.id}`,{method:'DELETE'});setSources(sources.filter((x:any)=>x.id!==s.id));notice('Source removed');}}>Remove</button></div>)}</section></div>}
