type PresentationField={name?:string;type:string;admin?:{custom?:Record<string,unknown>};fields?:PresentationField[];tabs?:{name?:string;fields:PresentationField[]}[]}
/** Undefined overrides deliberately remove protected keys when Payload serializes a save. */
export function englishAdminPatch(fields:PresentationField[],input:Record<string,unknown>):Record<string,unknown> {
  const patch={...input}
  for(const field of fields) {
    const name=field.name
    if(name&&field.admin?.custom?.englishAdminContent===true)patch[name]=undefined
    else if(name&&field.admin?.custom?.englishOperationalText===true&&typeof patch[name]==='string'&&/[\u0590-\u05ff]/.test(patch[name] as string))patch[name]=undefined
    else if(field.fields) {
      if(name&&patch[name]&&typeof patch[name]==='object'&&!Array.isArray(patch[name]))patch[name]=englishAdminPatch(field.fields,patch[name] as Record<string,unknown>)
      else if(!name)Object.assign(patch,englishAdminPatch(field.fields,patch))
    }
    if(field.tabs)for(const tab of field.tabs) {
      if(tab.name&&patch[tab.name]&&typeof patch[tab.name]==='object')patch[tab.name]=englishAdminPatch(tab.fields,patch[tab.name] as Record<string,unknown>)
      else if(!tab.name)Object.assign(patch,englishAdminPatch(tab.fields,patch))
    }
  }
  return patch
}
