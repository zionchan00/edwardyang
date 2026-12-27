// Catalog proposals travel as data. Reading a file only builds the comparison.
function catalogChanges(){
  const format='yang-catalog-v1', limit=4*1024*1024
  const fields={types:'Materials', subjects:'Subjects', voices:'Voices', films:'Films', keywords:'Keywords'}
  const tags=Object.keys(fields)
  const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
  const exact=(v,keys)=>record(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
  const count=n=>n+' page'+(n===1?'':'s')
  const filename='yang-catalog.json'
  const error=()=>{throw Error('This file contains invalid or duplicate page changes. Check the file and try again.')}
  function parse(text){
    const data=JSON.parse(text)
    if(!exact(data,['format','pages'])||data.format!==format||!Array.isArray(data.pages))
      throw Error('Choose a catalog JSON file exported from Catalog changes.')
    if(!data.pages.length||data.pages.length>organization.pages.size)error()
    const seen=new Set(), names=new Map()
    return data.pages.map(row=>{
      if(!exact(row,['pid','edit']))error()
      const {pid,edit}=row
      const page=organization.pages.get(pid)
      if(!page||seen.has(pid)||!exact(edit,['moves','tags','note'])||
          !record(edit.moves)||typeof edit.note!=='string')error()
      seen.add(pid)
      if(edit.tags!==null&&(!exact(edit.tags,tags)||tags.some(k=>{
        const values=edit.tags[k]
        return !Array.isArray(values)||values.length>100||values.length!==new Set(values).size
      })))error()
      for(const move of Object.values(edit.moves)){
        if(typeof move?.id!=='string'||!exact(move,move.id.startsWith('local_')?['id','title']:['id']))error()
      }
      const proposed=organization.validate(pid,edit)
      for(const move of Object.values(proposed.moves)){
        if(!move.title)continue
        const name=names.get(move.id)||titles[move.id]?.en
        if(name&&name!==move.title)throw Error('The same reading has different titles. Resolve the names before importing.')
        names.set(move.id,move.title)
      }
      return {page,edit:proposed,base:JSON.stringify(page.edit)}
    })
  }
  function exportFile(rows){
    const pages=rows.map(({page,edit})=>({pid:page.pid,edit}))
    const blob=new Blob([JSON.stringify({format,pages})],{type:'application/json'})
    if(blob.size>limit)throw Error('This selection exceeds 4 MB. Export fewer pages at a time.')
    const link=document.createElement('a')
    link.download=filename
    link.href=URL.createObjectURL(blob)
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  // A proposal replaces the entire page edit. Include implied removals, even
  // when a file contains no explicit move, tags or note for that field.
  function compare(page,before,after){
    const lines=[]
    const add=(label,content)=>lines.push(`<dt>${esc(label)}</dt><dd>${content}</dd>`)
    const title=move=>esc(move.title||workTitle(move.id))
    for(const {source} of page.entries){
      const a=before.moves[source]||{id:source}, b=after.moves[source]||{id:source}
      if(a.id===b.id)continue
      const kind=b.title&&!workById.has(b.id)?'New reading':'Reading'
      add(kind,`<del>${title(a)}</del> <span aria-hidden="true">→</span> <ins>${title(b)}</ins>`)
    }
    for(const k of tags){
      const a=(before.tags||page.initial)[k],b=(after.tags||page.initial)[k]
      const label=v=>esc(k==='keywords'?v:facets[k][v]?.[0]||v)
      const changes=[
        ...a.filter(v=>!b.includes(v)).map(v=>`<del>− ${label(v)}</del>`),
        ...b.filter(v=>!a.includes(v)).map(v=>`<ins>+ ${label(v)}</ins>`)
      ]
      if(changes.length)add(fields[k],changes.join(' '))
    }
    if(before.note!==after.note){
      if(before.note)add('Current note',`<del>${esc(before.note)}</del>`)
      add('Note',after.note?esc(after.note):'<em>Remove note</em>')
    }
    return lines.join('')
  }

  popup('Catalog changes',`<div class="changesBody">
    <div class="changesIntro"></div>
    <div class="changesTools flex"></div>
    <details class="shareHelp"><summary>Suggest a correction or a new connection</summary>
    <p class="fine">Open a page and choose Organize page. Add your evidence, then export only the pages you want to share. You can also describe an idea in your own words. Include the page ID so another reader can check it.</p>
    <a class="inline" target="_blank" rel="noopener noreferrer" href="https://github.com/zionchan00/edwardyang/issues/new?template=archive.md">Draft a public suggestion on GitHub ↗</a>
    <p class="fine">Nothing is sent automatically. Remove private information before posting.</p></details>
    <input hidden type="file" accept=".json,application/json" aria-label="Catalog file">
    <div class="changesMessage" role="alert"></div>
    <div class="changesList"></div>
    <div class="changesBar between"></div>
  </div>`,'catalogChanges')
  const root=dialog.querySelector('.changesBody')
  const get=q=>root.querySelector(q)
  const file=get('input[type=file]'), message=get('.changesMessage')
  const control=(id,text,cls='inline')=>`<button type="button" class="${cls}" data-change="${id}">${text}</button>`
  let rows, importing, selected, busy=false
  function rowHTML({page,edit},i){
    const {pid,folio,book,frame}=page
    const diff=compare(page,importing?page.edit:page.published,edit)
    const duplicate=importing&&!diff,conflict=importing&&page.changed&&!duplicate
    const title=page.entries.map(s=>workTitle(s.source)).join(' · ')
    const where=book.name+(folio?' · p. '+folio:'')+' · '+pid
    const state=duplicate?'Already matches':conflict?'Replaces your changes':''
    return `<div class="changesRow">
      <label><input type="checkbox" aria-label="Select ${esc(where)}" value="${i}"
        ${duplicate?'disabled':''} ${conflict?'data-conflict':''} ${importing?'':'checked'}></label>
      <details ${importing&&i===0?'open':''}>
        <summary><img src="${esc(thumb(frame))}" loading="lazy" alt="">
          <span><small>${esc(where)}</small><strong>${esc(title)}</strong>
          ${state?`<small class="${conflict?'warn':''}">${state}</small>`:''}</span>
          ${icon('right',15)}</summary>
        <div class="changesPreview">
          ${diff?`<dl>${diff}</dl>`:'<small>No visible changes.</small>'}
          ${importing?'':button('organize:'+esc(pid),'Edit page','inline')}
        </div>
      </details></div>`
  }
  function update(){
    const checks=[...root.querySelectorAll('input[type=checkbox]:checked')]
    selected=checks.map(el=>rows[+el.value])
    const n=checks.filter(el=>el.hasAttribute('data-conflict')).length
    get('[data-total]').textContent=count(selected.length)+' selected'
    get('[data-replace]').textContent=n?'Replaces local edits on '+count(n)+'.':''
    get('[data-change=submit]').disabled=!selected.length
  }
  function show(proposals){
    importing=!!proposals
    rows=proposals||Array.from(organization.pages.values()).filter(p=>p.changed).map(page=>({page,edit:page.edit}))
    const title=importing?'Review proposed changes':rows.length?'Your catalog edits':'No catalog edits yet'
    const note=importing?'Compare each page with your copy. Applying a page replaces its grouping, tags and note.':
      'Export selected changes to share with another reader. The file includes your notes. Scans and translations stay out of the file.'
    get('.changesIntro').innerHTML=`<h3 tabindex="-1">${title}</h3><p class="fine">${note}</p>`
    get('.changesTools').innerHTML=importing?control('back','Back to my edits'):
      control('open','Review a file','btn')+(organization.canUndo()?control('undo','Undo last change'):'')
    message.textContent=''
    get('.changesList').innerHTML=rows.map(rowHTML).join('')
    get('.changesBar').innerHTML=rows.length?`<div>
      <b data-total aria-live="polite"></b> <span class="warn" data-replace></span>
      <div class="flex">${control('select',importing?'Select unedited pages':'Select all')}${control('clear','Clear')}</div>
      </div>${control('submit',importing?'Apply selected':'Export selected','btn primary')}`:''
    if(rows.length)update()
    root.parentElement.scrollTop=0
    get('h3').focus({preventScroll:true})
  }
  function failure(err){
    message.textContent=err instanceof SyntaxError?'Could not read this JSON file. Choose a catalog export.':
      err.message||'Unable to process the changes. Try again.'
    message.scrollIntoView({block:'nearest'})
  }
  async function run(task){
    if(busy)return
    busy=true
    root.inert=true
    message.textContent=''
    try{await task()}
    catch(err){if(root.isConnected)failure(err)}
    finally{busy=false;root.inert=false}
  }
  file.onchange=()=>{
    const input=file.files[0]
    file.value=''
    if(!input)return
    run(async()=>{
      if(input.size>limit)throw Error('Choose a catalog file up to 4 MB.')
      const proposals=parse(await input.text())
      if(root.isConnected&&dialog.open)show(proposals)
    })
  }
  get('.changesList').onchange=update
  root.onclick=e=>{
    const cmd=e.target.closest('[data-change]')?.dataset.change
    if(busy||!cmd)return
    if(cmd==='open')file.click()
    if(cmd==='back')show()
    if(cmd==='undo')run(()=>organization.undo())
    if(cmd==='select'||cmd==='clear'){
      for(const el of root.querySelectorAll('input[type=checkbox]:enabled')){
        if(cmd==='clear'||!el.hasAttribute('data-conflict'))el.checked=cmd==='select'
      }
      update()
    }
    if(cmd==='submit'&&selected.length)run(()=>{
      if(!importing)return exportFile(selected)
      // The storage event may have refreshed the page in another tab.
      if(selected.some(({page,base})=>JSON.stringify(page.edit)!==base))
        throw Error('Another tab changed this catalog. Go back and review the file again.')
      return organization.commit(selected.map(({page,edit})=>[page.pid,edit]))
    })
  }
  show()
}
