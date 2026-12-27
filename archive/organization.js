// IDs in the source edition never change. A catalog edit is a small overlay on one
// page. A page can end one essay and start another, so each source has its own slot.
const organization=(()=>{
  const originals=new Map(workById), base=books.map(b=>b.printings), pages=new Map()
  const slots=new Map(), owners=new Map(), groups=new Map(), modified=new Set()
  const keys=['types','subjects','voices','films','keywords']
  const union=values=>[...new Set(values)]
  const byBook=(book,id)=>originals.get(id)?.book_id===book.corpus
  const local=(book,id)=>typeof id==='string'&&id.startsWith('local_'+book.id+'_')&&/^[a-z0-9_]{8,80}$/.test(id)
  const key=pid=>'catalog:'+pid
  const tagSet=source=>Object.fromEntries(keys.map(k=>[k,[...(source?.[k]||[])]]))
  const highlightTypes=new Set(['poster','art','manuscript','test','storyboard','photographs','clipping','location','production','letter','script'])
  for(const book of books)for(const [pid,folio] of book.pages){
    const index=pageIndex[pid], frame=frameOf(pid)
    const parts=new Map(), scans=[]
    for(const [raw,part] of Object.entries(index.parts)){
      const source=canonicalId(raw)
      if(!parts.has(source))parts.set(source,{source,pid,units:[],figures:[],continues:[]})
      const slot=parts.get(source)
      for(const k of ['units','figures','continues'])slot[k].push(...(part[k]||[]))
    }
    // A few source records list the next page even though they have no
    // material there. Never move that neighbour's content by association.
    const occupied=[...parts.values()].filter(p=>p.units.length||p.figures.length||p.continues.length)
    const entries=occupied.length?occupied:[...parts.values()]
    const tags=tagSet()
    for(const slot of entries){
      const id=readingId(slot.source), m=materials[id]
      if(!slots.has(slot.source))slots.set(slot.source,[])
      slots.get(slot.source).push(slot)
      if(!m){
        if(titles[id]?.divider)tags.types.push('reference')
        continue
      }
      const here=(m.scans||[]).filter(s=>s.frame===frame)
      slot.scans=here
      scans.push(...here)
      for(const k of ['subjects','voices'])tags[k].push(...m[k])
      const films=here.map(s=>s.film).filter(Boolean)
      tags.films.push(...(films.length?films:here.length?[]:m.films))
      tags.types.push(...m.types.filter(t=>!highlightTypes.has(t)||m.targets?.[t]?.startsWith(pid)||m.types.length===1))
    }
    tags.types.push(...(scans.length?scans.flatMap(s=>s.types):index.types))
    for(const k of keys)tags[k]=union(tags[k])
    pages.set(pid,{pid,folio,frame,book,entries,scans,initial:tags,captions:index.captions})
  }

  // Validate file imports, server data and local edits through the same boundary.
  function validate(pid,data){
    const page=pages.get(pid)
    const fail=()=>{throw Error('Invalid page, tag or reading in this suggestion.')}
    if(!page||!data||typeof data!=='object'||Array.isArray(data))fail()
    const {book}=page, moves={}
    for(const [source,move] of Object.entries(data.moves||{})){
      const id=move?.id
      if(!page.entries.some(p=>p.source===source)||titles[source]?.divider||id===source)fail()
      if(local(book,id)){
        if(typeof move.title!=='string'||!move.title.trim()||move.title.length>240)fail()
        moves[source]={id,title:move.title.trim()}
      }else{
        if(!byBook(book,id)||readingId(id)!==id||titles[id]?.divider)fail()
        moves[source]={id}
      }
    }
    const note=data.note||''
    if(typeof note!=='string'||note.length>2000)fail()
    let tags=null
    if(data.tags){
      for(const k of keys){
        const values=data.tags[k]
        if(!Array.isArray(values)||values.length>100||values.some(v=>typeof v!=='string'||!v.trim()||
          v.length>180||(k!=='keywords'&&!Object.hasOwn(facets[k],v))))fail()
      }
      tags=tagSet(data.tags)
    }
    return {moves,tags,note:note.trim()}
  }
  function apply(){
    if(selection)return
    for(const id of workById.keys())if(!originals.has(id))delete titles[id]
    workById.clear()
    for(const [id,w] of originals)workById.set(id,w)
    groups.clear();owners.clear();modified.clear()
    for(const page of pages.values()){
      const {pid,book}=page
      const data=humanEdits[key(pid)]?.catalog
      page.published=validate(pid,publishedCatalog[pid]||{})
      try{page.edit=data?validate(pid,data):page.published}
      catch{page.edit=page.published;console.warn('Skipped invalid catalog edit for',pid)}
      const {moves,tags}=page.edit
      page.tags=tags||page.initial
      page.changed=JSON.stringify(page.edit)!==JSON.stringify(page.published)
      for(const slot of page.entries){
        const move=moves[slot.source], id=move?.id||slot.source
        slot.current=id
        if(move){
          modified.add(slot.source);modified.add(id)
          if(move.title)titles[id]={en:move.title}
        }
        if(!groups.has(id))groups.set(id,[])
        groups.get(id).push(slot)
        for(const uid of slot.units)owners.set(uid,id)
      }
    }
    for(const id of modified){
      const group=groups.get(id)||[], origin=originals.get(id)
      const pids=union(group.map(s=>s.pid))
      const w={...origin,work_id:id,book_id:origin?.book_id||pages.get(pids[0]).book.corpus,
        pages:pids,folio_span:pids.map(pid=>pages.get(pid).folio)}
      workById.set(id,w)
      if(w.headingId)workById.set(w.headingId,w)
    }
    for(const [i,b] of books.entries()){
      const order=new Map(b.pages.map(([p],i)=>[p,i]))
      b.printings=base[i].map(w=>workById.get(w.work_id))
      for(const id of modified)if(local(b,id))b.printings.push(workById.get(id))
      b.printings=b.printings.filter(w=>w.pages.length)
      if(b.printings.some(w=>modified.has(w.work_id)))b.printings.sort((a,c)=>order.get(a.pages[0])-order.get(c.pages[0]))
      const ids=union(b.printings.map(w=>readingId(w.work_id)))
      b.contents=ids.map(id=>workById.get(id))
      b.readings=b.contents.filter(w=>!titles[w.work_id]?.divider)
    }
    readingCount=books.reduce((n,b)=>n+b.readings.length,0)
  }
  const owner=(id,uid)=>owners.get(uid)||canonicalId(id)
  function resolve(id,unit){
    const original=canonicalId(id)
    const slot=pages.get(unit)?.entries.find(s=>s.source===original)
    const w=workById.get(original)
    if(slot)return slot.current
    if(owners.has(unit))return owner(original,unit)
    if(w&&!w.pages.length)return slots.get(original)?.[0]?.current||original
    return original
  }
  async function record(w,load){
    if(!modified.has(w.work_id))return load(w)
    const group=groups.get(w.work_id)||[]
    const sources=union(group.map(s=>s.source))
    const fragments=await Promise.all(sources.map(id=>load(originals.get(id))))
    const units=new Map(), figures=new Map()
    for(const item of fragments){
      for(const u of item.units)units.set(u.unit_id,u)
      for(const f of item.figures)figures.set(f.plate_id,f)
    }
    const ids=group.flatMap(s=>s.units)
    const plan={}
    for(const k of ['titles','joins','pairs','repeats']){
      const entries=sources.flatMap(id=>readingOrder[id]?.[k]||[])
      plan[k]=entries.filter(e=>[e].flat(2).every(uid=>ids.includes(uid)))
    }
    const orig=readingOrder[w.work_id]
    const variant=orig?.variant?.filter(uid=>ids.includes(uid))
    if(variant?.length&&variant.length<ids.length){plan.variant=variant;plan.versions=orig.versions}
    const lead=fragments.find(d=>d.work_id===w.work_id)
    const titleCount=lead?.titleCount&&lead.units[0].unit_id===ids[0]&&lead.titleCount<ids.length?lead.titleCount:0
    return {...w,source_pages:w.pages,titleCount,plan,
      units:ids.map(uid=>units.get(uid)),figures:group.flatMap(s=>s.figures.map(fid=>figures.get(fid)))}
  }
  function range(part){
    const list=slots.get(part.source), rest=list.slice(list.indexOf(part))
    const end=rest.findIndex(s=>s.current!==part.current)
    return end<0?rest:rest.slice(0,end)
  }
  function describe(pid){
    const page=pages.get(pid), {book,entries,changed,edit}=page
    const parts=entries.filter(s=>!titles[s.source]?.divider).map(s=>({
      source:s.source,current:s.current,title:workTitle(s.current),moved:s.source!==s.current,
      units:s.units.length,figures:s.figures.length,continues:s.continues.length,tail:range(s).length
    }))
    return {book,parts,tags:tagSet(page.tags),changed,note:edit.note,
      choices:book.readings.map(w=>({id:w.work_id,title:workTitle(w.work_id)}))}
  }
  async function commit(changes){
    const updates=changes.map(([pid,data])=>{
      const edit=validate(pid,data)
      return {target_key:key(pid),catalog:JSON.stringify(edit)===JSON.stringify(pages.get(pid).published)?null:edit}
    })
    const undo=changes.map(([pid])=>[pid,pages.get(pid).edit])
    await saveEdits(updates)
    previous=undo
    apply()
    tray=0
    dialog.close()
    const y=window.scrollY
    render()
    if(main.querySelector('.catalog'))window.scrollTo(0,y)
    notify(`${updates.length} page${updates.length===1?'':'s'} updated. Undo in Catalog changes.`)
  }
  let previous=null
  async function save(pid,{tags,source,destination,title,tail,reset,note}){
    const page=pages.get(pid)
    if(reset)return commit([[pid,page.published]])
    const part=page.entries.find(s=>s.source===source)
    const changes=[]
    let move
    if(destination){
      if(!part)throw Error('Choose a section to move.')
      if(destination==='new'){
        if(!title?.trim())throw Error('Name the new reading.')
        move={id:'local_'+page.book.id+'_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8),title}
      }else if(destination!=='original'&&destination!==source){
        move={id:destination}
        if(local(page.book,destination))move.title=workTitle(destination)
      }
    }
    for(const p of destination&&tail?range(part).map(s=>s.pid):[pid]){
      const current=pages.get(p), edit=current.edit
      const moves={...edit.moves}
      if(destination){
        if(move)moves[source]=move
        else delete moves[source]
      }
      let edited=edit.tags
      if(p===pid&&keys.some(k=>JSON.stringify(tags[k])!==JSON.stringify(page.tags[k])))
        edited=keys.every(k=>JSON.stringify(tags[k])===JSON.stringify(page.initial[k]))?null:tags
      changes.push([p,{moves,tags:edited,note:p===pid?note:edit.note}])
    }
    await commit(changes)
  }
  return {pages,apply,owner,resolve,record,describe,save,validate,commit,
    undo:()=>previous&&commit(previous),canUndo:()=>!!previous}
})()
