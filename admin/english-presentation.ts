import type {CollectionConfig,Field} from 'payload'
const safeCell='./app/(payload)/admin/_components/english-content#EnglishRecordCell'
const placeholder='./app/(payload)/admin/_components/english-content#EnglishContentPlaceholder'
const safeUIFields:Record<string,string>={
  courseReconciliation:'./app/(payload)/admin/_components/course-reconciliation#CourseReconciliation',
  contentLifecycle:'./app/(payload)/admin/_components/content-lifecycle#ContentLifecycle',
}
const hebrew=/[\u0590-\u05ff]/
const englishTitle=(value:string)=>value.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_]/g,' ').replace(/\b[a-z]/g,c=>c.toUpperCase())
const englishDescription=(description:unknown)=>typeof description==='string'&&!hebrew.test(description)?description:undefined
const safeOperationalFields:Record<string,ReadonlySet<string>>={courses:new Set(['slug']),users:new Set(['phone'])}
const contentTypes=new Set(['text','textarea','richText','json','code','array','blocks','upload'])
/** Presentation-only boundary. Original collection configs and stored public copy are untouched.
 * Content editors containing untranslated values are excluded until an English-safe workflow exists.
 */
function englishField(original:Field,collectionSlug:string):Field {
  const field={...original} as Field
  const named='name' in field?field.name:''
  if ('label' in field) field.label=englishTitle(named||'Settings')
  field.admin={...field.admin,description:englishDescription(field.admin&&'description' in field.admin?field.admin.description:undefined),components:{Cell:safeCell}}
  if (field.type==='ui') {
    field.admin={...field.admin,components:{Field:safeUIFields[named]||placeholder}}
    return field
  }
  if (field.type==='text'&&safeOperationalFields[collectionSlug]?.has(named)) {
    field.admin={...field.admin,custom:{...field.admin?.custom,englishOperationalText:true}}
    field.admin={...field.admin,components:{Field:'./app/(payload)/admin/_components/english-content#EnglishOperationalText',Cell:safeCell}}
  } else if (contentTypes.has(field.type)) {
    field.admin={...field.admin,custom:{...field.admin?.custom,englishAdminContent:true}}
    field.admin={...field.admin,components:{Field:placeholder,Cell:safeCell},disableListFilter:true}
  } else {
    // Legacy custom controls may render untranslated record content.
    field.admin={...field.admin,components:{Cell:safeCell}}
  }
  if(field.type==='relationship')field.admin={...field.admin,allowCreate:false,allowEdit:false}
  if(field.type==='join')field.admin={...field.admin,allowCreate:false,components:{Field:placeholder,Cell:safeCell}}
  if ('fields' in field) field.fields=englishFields(field.fields,collectionSlug)
  if (field.type==='tabs') field.tabs=field.tabs.map(tab=>({...tab,label:englishTitle('name' in tab&&tab.name?tab.name:'Settings'),description:englishDescription(tab.description),fields:englishFields(tab.fields,collectionSlug)}))
  if ('options' in field && Array.isArray(field.options)) field.options=field.options.map(option=>typeof option==='string'?{value:option,label:englishTitle(option)}:{...option,label:englishTitle(String(option.value))})
  if ('validate' in field&&field.validate) {
    const validate=field.validate
    field.validate=(async(...args:Parameters<typeof validate>)=>{
      const result=await (validate as (...args:unknown[])=>unknown)(...args)
      return typeof result==='string'&&hebrew.test(result)?'Enter a valid value.':result
    }) as typeof field.validate
  }
  return field
}
function englishFields(fields:Field[],collectionSlug:string) {
  return fields.filter(field=>field.type!=='ui'||Object.hasOwn(safeUIFields,field.name)).map(field=>englishField(field,collectionSlug))
}
export function englishAdminCollections(collections:CollectionConfig[]):CollectionConfig[] {
  return collections.map(collection=>({...collection,
    labels:{singular:englishTitle(collection.slug.replace(/ies$/,'y').replace(/(?<!s)s$/,'')),plural:englishTitle(collection.slug)},
    admin:{...collection.admin,useAsTitle:'id',description:undefined,group:undefined,defaultColumns:['id','updatedAt'],components:{
        ...(['courses','users'].includes(collection.slug)?{edit:{SaveButton:'./app/(payload)/admin/_components/english-save#EnglishAdminSave'}}:{}),
        ...(collection.slug==='course-interest'?{beforeListTable:['./app/(payload)/admin/_components/course-interest#CourseInterestExportLink']}:{}),
      },
      listSearchableFields:['id']},
    fields:englishFields(collection.fields,collection.slug),
  }))
}
