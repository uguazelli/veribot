

export function Field({label,value,change,placeholder}:any){return <label className="field">{label}<input value={value} onChange={e=>change(e.target.value)} placeholder={placeholder}/></label>}

export function SecretField({label,value,change,placeholder}:any){return <label className="field">{label}<input type="password" autoComplete="new-password" value={value} onChange={e=>change(e.target.value)} placeholder={placeholder||'Paste secret'}/></label>}
