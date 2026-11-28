import { ArrowUpRight, Check } from 'lucide-react';



export function Step({done,n,title,detail,click}:any){return <button className="setup-step" onClick={click}><span className={`step-num ${done?'completed':''}`}>{done?<Check size={14}/>:n}</span><span className="step-copy"><b>{title}</b><small>{detail}</small></span><span className="step-state">{done?'Complete':'Configure'}</span><ArrowUpRight size={15}/></button>}
