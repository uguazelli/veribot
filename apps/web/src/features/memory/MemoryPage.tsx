import { Step } from '../../shared/ui/SetupStep';



export function MemoryPage(){return <div className="memory-layout"><section className="panel"><p className="eyebrow">CONTACT CONTEXT</p><h3>Returning customers, with context</h3><p className="muted">A compact summary follows a Chatwoot contact across that tenant’s conversations.</p><div className="memory-example"><b>Illustrative memory record</b><p>“Asked about enterprise pricing. Prefers email follow-up. Needs an implementation timeline for a 20-person team.”</p><small>Retained for 90 days · Tenant scoped</small></div></section><section className="panel"><p className="eyebrow">HOW IT WORKS</p><Step n="01" title="Recent messages" detail="Current conversation context."/><Step n="02" title="Contact summary" detail="Compact memory across conversations."/><Step n="03" title="Tenant boundary" detail="Never searched across workspaces."/></section></div>}
