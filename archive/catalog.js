// One index for the shelf, each book's contents and quick search. Query the
// saved page descriptions first. Only text searches load the passage index.
const catalog=(()=>{
  const fields={type:'Material',subject:'Subject',film:'Film',voice:'Voice'}
  const keys=Object.keys(fields)
  const shortcuts=[
    ['Notes & manuscripts','manuscript'],['Interviews','interview'],['Critics’ reviews','review','critics'],
    ['Storyboards','storyboard'],['Test footage stills','test'],['Diaries','diary']
  ]
  const label=(k,v)=>facets[k+'s'][v]?.[0]||v
  const words=items=>items.flat(2).filter(Boolean).join(' ').toLowerCase()
  const unique=list=>[...new Set(list)]
  const dataFor=id=>{
    const w=workById.get(id), ref=titles[id], pair=titles[ref?.pair]
    return [w?.title,workTitle(id),ref?.zh,ref?.by,ref?.year,pair?.en,pair?.zh,pair?.by]
  }
  function entry(item,tags,text){
    const terms=[text,tags.keywords]
    for(const k of keys){
      item[k]=tags[k+'s']||[]
      for(const value of item[k])terms.push(facets[k+'s'][value])
    }
    return {...item,text:words(terms),titleText:words(text)}
  }
  function records(){
    const readings=[], pages=[], members=new Map()
    for(const p of organization.pages.values()){
      const ids=unique(p.entries.map(part=>readingId(part.current)))
      for(const id of ids){
        if(!members.has(id))members.set(id,[])
        members.get(id).push(p)
      }
      const titles=ids.flatMap(dataFor)
      pages.push(entry({book:p.book,page:p,id:p.pid,ids},p.tags,
        [...titles,p.pid,p.scans.map(s=>[s.title,s.aliases]),...p.captions,landmarks[p.frame]]))
    }
    for(const book of books)for(const w of book.readings){
      const id=w.work_id, m=materials[id], records=members.get(id)||[]
      const scans=unique(records.flatMap(p=>p.entries.filter(s=>readingId(s.current)===id).flatMap(s=>s.scans||[])))
      const tags={}
      const added=records.filter(p=>!m||p.edit.tags||p.entries.some(s=>s.current===id&&s.source!==id))
      for(const k of [...keys.map(k=>k+'s'),'keywords']){
        // Curated reading tags describe a whole essay. Local tags can also
        // surface the essay through a single page or a newly split section.
        tags[k]=unique([...(m?.[k]||[]),...added.flatMap(p=>p.tags[k])])
      }
      readings.push(entry({book,id,scans,w,records},tags,[...dataFor(id),...scans.map(s=>s.title)]))
    }
    return {readings,pages}
  }
  function panel(book,modal=false){
    return `<section class="catalog" data-book="${book?.id||''}" aria-label="Browse the archive">
      <div class="catInputs">
        <label class="catQuery">${icon('search',19)}<input type="search" id="${modal?'query':'catalogQuery'}" autocomplete="off" aria-label="Search in English or Chinese" placeholder="Search in English or Chinese"></label>
        <label class="catScope"><span class="micro">Collection</span><select aria-label="Book" ${modal?'id="searchBook"':''} data-choose="book"></select></label>
        ${keys.map(k=>`<label><span class="micro">${fields[k]}</span><select aria-label="${fields[k]}" data-choose="${k}"></select></label>`).join('')}
      </div>
      <div class="catShortcuts"><span class="micro">Explore</span>${shortcuts.map(([name],i)=>`<button data-shortcut="${i}">${name}</button>`).join('')}</div>
      <div class="catCurrent"></div>
      <div class="catSummary">
        <div class="catTabs" role="group" aria-label="View results"></div>
        <div class="catStatus" aria-live="polite"></div>
        <button class="catClear" hidden>Clear filters ${icon('close',14)}</button>
        ${modal?'<a class="catLink">Open in Books ↗</a>':button('changes','Catalog changes','catLink')}
      </div>
      <div class="catResults" ${modal?'id="fullResults"':''}></div>
    </section>`
  }
  const route=state=>{
    const params=new URLSearchParams()
    for(const key of [...keys,'q','view'])if(state[key])params.set(key,state[key])
    return 'books'+(state.book?'/'+state.book:'')+(params.size?'?'+params:'')
  }
  function initial(book){
    const params=new URLSearchParams(location.hash.split('?')[1])
    const view=params.get('view')
    const state={book:book||'',q:params.get('q')||'',view:['readings','pages'].includes(view)?view:''}
    for(const k of keys)if(Object.hasOwn(facets[k+'s'],params.get(k)))state[k]=params.get(k)
    return state
  }
  function matching(list,hits,q){
    return list.filter(item=>!q||item.text.includes(q)||hits.has(item.id)||
      item.page&&String(item.page.folio||'')===q||
      /^(?:third[- ]party|critics[’']?) reviews?$/.test(q)&&item.type.includes('review')&&item.voice.includes('critics'))
  }
  function passes(item,state){
    if(state.book&&item.book.id!==state.book)return false
    if(!keys.every(k=>!state[k]||item[k].includes(state[k])))return false
    // A chapter may contain a poster for one film and a storyboard for
    // another. Check illustrated material against the specific film.
    if(state.type&&state.film&&item.scans){
      const scans=item.scans.filter(s=>s.types.includes(state.type))
      if(scans.length&&!scans.some(s=>s.film===state.film)&&
        !item.records.some(p=>p.tags.types.includes(state.type)&&p.tags.films.includes(state.film)))return false
    }
    return true
  }
  function updateOptions(root,state,list){
    for(const el of root.querySelectorAll('select')){
      const k=el.dataset.choose
      const valid=list.filter(item=>passes(item,{...state,[k]:''}))
      const choices=k==='book'?books.map(b=>[b.id,b.name]):Object.entries(facets[k+'s']).map(([key,[name]])=>[key,name])
      const all=k==='book'?'All books':'All '+({type:'materials',film:'films',subject:'subjects',voice:'voices'})[k]
      el.innerHTML=`<option value="">${all}</option>`+choices.map(([value,name])=>{
        const next={...state,[k]:value}
        const n=valid.filter(item=>passes(item,next)).length
        if(!n&&state[k]!==value&&k!=='book'&&list.length)return ''
        return `<option value="${esc(value)}">${esc(name)} · ${n}</option>`
      }).join('')
      el.value=state[k]||''
      el.parentElement.classList.toggle('chosenFilter',!!el.value)
      el.title=el.selectedOptions[0]?.textContent||all
    }
  }
  function scanButton(scan){
    const {frame,title,film}=scan, caption=[title,film,sourcePage(frame)].filter(Boolean)
    return button('scan:'+frame,`<img loading="lazy" alt="" src="${thumb(frame)}">
      <span>${esc(title)}<small>${caption.slice(1).map(esc).join(' · ')}</small></span>`,
      'catScan','Open scan · '+caption.join(' · '))
  }
  function preferredHit(items){
    const rank=h=>{
      const plan=readingOrder[h.work_id]
      if(plan?.repeats?.includes(h.unit_id)||titles[h.work_id]?.alternateOf)return 3
      if(plan?.variant?.includes(h.unit_id))return 2
      return preferredId(h.work_id)===h.work_id?0:1
    }
    return items.sort((a,b)=>rank(a)-rank(b))
  }
  function result(item,state,hits,q){
    const {book,id,scans}=item, ref=titles[id]||{}
    const [hit,...others]=preferredHit(hits||[])
    const target=materials[id]?.targets?.[state.type]
    const uid=target&&organization.resolve(id,target)===id?target:''
    const path=hit?workPath(hit.work_id,hit.unit_id):workPath(uid?id:preferredId(id),uid)
    const tags=unique([state.type,...item.type,state.subject,...item.subject].filter(Boolean)).slice(0,5)
    const candidates=scans.filter(s=>(!state.type||s.types.includes(state.type))&&(!state.film||s.film===state.film))
    const direct=q?candidates.filter(s=>words([s.title,s.aliases,s.film,s.frame,...s.types.map(t=>facets.types[t])]).includes(q)):[]
    const show=direct.length?direct:candidates
    const chosen=show.slice(0,direct.length===3?3:2)
    const text=hit&&(hit.zh_snippet?.toLowerCase().includes(q)?hit.zh_snippet:hit.en_snippet)
    const excerpt=text?esc(text).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'ig'),m=>'<mark>'+m+'</mark>'):''
    return `<article class="catReading" data-reading="${esc(id)}">
      <div><a class="workResult" href="#${esc(path)}">
        <span class="micro">${[book.name,hit?.folio?'p. '+hit.folio:''].filter(Boolean).map(esc).join(' · ')}</span>
        <h3>${esc(workTitle(id))} ${icon('up',15)}</h3>
        <span class="fine">${[ref.by,ref.year,ref.zh||titles[ref.pair]?.zh].filter(Boolean).map(esc).join(' · ')}</span>
        ${excerpt?`<p>${excerpt}</p>`:''}</a>
        <div class="catTags">${tags.map(t=>esc(label(item.type.includes(t)?'type':'subject',t))).join(' · ')}</div>
        ${others.length?`<details class="otherHits"><summary>${others.length} more ${others.length===1?'match':'matches'} in this reading</summary></details>`:''}
      </div>
      ${chosen.length?`<div class="catScans">${chosen.map(scanButton).join('')}${show.length>chosen.length?`<details><summary>${show.length-chosen.length} more scans</summary>${show.slice(chosen.length).map(scanButton).join('')}</details>`:''}</div>`:''}
    </article>`
  }
  function pageCard(item,hits){
    const {page:p,ids}=item, hit=hits?.[0], scan=p.scans[0]
    const title=scan?.title||workTitle(ids[0])
    const side=p.pid.endsWith('_L')?'Left':p.pid.endsWith('_R')?'Right':''
    const where=[p.folio?'p. '+p.folio:pageName(p.pid),side].filter(Boolean).join(' · ')
    const section=p.entries.find(s=>!titles[s.current]?.divider)||p.entries[0]
    const path=hit?workPath(hit.work_id,hit.unit_id):workPath(section.current,p.pid)
    return `<article class="catPage" data-page="${p.pid}">
      ${button('scan:'+p.frame,`<div class="leaf"><img loading="lazy" alt="" src="${side?platePage(p.pid,true):thumb(p.frame)}">
        <small>${esc(where)}</small></div>`,'pageTile','Open scan · '+title+' · '+where)}
      <div class="catTags">${esc(p.book.name)}</div>
      ${link(path,esc(title),'catTitle')}
      <div class="catTags">${[...p.tags.keywords,...unique([...(scan?.types||[]).filter(t=>item.type.includes(t)),...item.type]).map(t=>label('type',t))].slice(0,3).map(esc).join(' · ')}</div>
      ${button('organize:'+p.pid,icon('pen',14)+(p.changed?'Edit tags & grouping':'Organize page'),'catEdit')}
    </article>`
  }
  let backToSearch
  function resume(){
    if(!backToSearch)return false
    const saved=backToSearch
    backToSearch=null
    if(saved.hash!==location.hash)return false
    search(saved.state,saved.y)
    return true
  }
  function search(state,y){
    popup('Search the archive',panel(null,true),'catDialog')
    bind(dialog,state||initial(main.querySelector('.catalog')?.dataset.book),y)
    $('#query').focus({preventScroll:true})
  }
  function bind(container,start,y=0){
    const root=container.querySelector('.catalog')
    if(!root)return
    const modal=container===dialog, get=s=>root.querySelector(s)
    let state=start||initial(root.dataset.book), request=0, timeout, max=48
    const input=get('input'), results=get('.catResults'), tabs=get('.catTabs'), status=get('.catStatus')
    const index=records(), fallback=modal?null:root.nextElementSibling
    input.value=state.q
    let oldQuery, readings, pages
    function draw(error){
      const q=state.q.trim().toLowerCase()
      const filter=keys.some(k=>state[k]), active=!!(q||filter||state.view||modal)
      const onPages=state.view==='pages'
      const matchesFor=(view,hits)=>matching(index[view],hits,q)
      const read=matchesFor('readings',readings), page=matchesFor('pages',pages)
      const subset=list=>list.filter(item=>passes(item,state))
      const r=subset(read),p=subset(page)
      const list=onPages?p:r
      updateOptions(root,state,onPages?page:read)
      const quickButtons=[...root.querySelectorAll('[data-shortcut]')]
      for(const [i,el] of quickButtons.entries()){
        const [,type,voice]=shortcuts[i]
        el.hidden=!!(q||filter)||!index.readings.some(a=>passes(a,{book:state.book,type,voice}))
      }
      get('.catShortcuts').hidden=quickButtons.every(e=>e.hidden)
      get('.catClear').hidden=!filter&&!q
      get('.catCurrent').innerHTML=keys.filter(k=>state[k]).map(k=>
        `<button data-remove="${k}" aria-label="Remove ${esc(label(k,state[k]))}">${esc(label(k,state[k]))} ${icon('close',13)}</button>`).join('')
      tabs.innerHTML=[...(!modal?[['',state.book?'Contents':'Books']]:[]),['readings','Readings',r.length],['pages','Pages',p.length]]
        .map(([v,text,n])=>`<button data-view="${v}" aria-pressed="${(active?onPages?'pages':'readings':'')===v}">${text}${n!=null?' <small>'+n+'</small>':''}</button>`).join('')
      status.textContent=error||''
      tabs.setAttribute('aria-live','polite')
      if(fallback)fallback.hidden=active
      if(!active){results.innerHTML='';return}
      function score(item){
        const direct=item.scans?.some(s=>(!state.type||s.types.includes(state.type))&&(!state.film||s.film===state.film))
        return (q&&item.titleText.includes(q)?4:0)+(state.type&&direct?2:0)+(state.film&&item.film.length===1?1:0)
      }
      if(q||state.type||state.film)list.sort((a,b)=>score(b)-score(a))
      const hits=onPages?pages:readings
      if(!list.length){
        results.innerHTML=`<div class="catEmpty"><h3>No ${onPages?'pages':'readings'} match.</h3>
          ${state.book?link(route({...state,book:''}),'Try all books '+icon('right',14)):''}
          <button data-reset>Clear filters</button></div>`
      }else{
        const cards=list.slice(0,max).map(item=>onPages?pageCard(item,hits.get(item.id)):result(item,state,hits.get(item.id),q))
        results.innerHTML=`<div class="${onPages?'catGrid':'catList'}">${cards.join('')}</div>`+
          (list.length>max?`<button class="btn catMore" data-more>Show more · ${max} of ${list.length} ${icon('plus',16)}</button>`:'')
        for(const el of results.querySelectorAll('.otherHits')){
          el.ontoggle=()=>{
            if(!el.open||el.childElementCount>1)return
            const related=hits.get(el.closest('article').dataset.reading)
            el.insertAdjacentHTML('beforeend',related.slice(1).map(h=>resultLink(h,q)).join(''))
          }
        }
      }
      if(!onPages&&!state.type&&!state.book&&(q||state.film||state.subject))
        results.insertAdjacentHTML('afterbegin',research.searchLinks(state))
      if(modal&&q&&!filter&&!onPages)results.insertAdjacentHTML('beforeend',`<details class="catExtra"><summary>Book links, scans &amp; selected passages</summary>${selectedMatches(q,state.book)}</details>`)
      if(y){dialog.querySelector('.dialogBody').scrollTop=y;y=0}
    }
    function refresh(){
      const query=state.q.trim().toLowerCase(), n=++request
      clearTimeout(timeout)
      if(modal)get('.catLink').href='#'+route({...state,view:state.view||'readings'})
      else if(route(state)!==location.hash.slice(1)&&(location.hash.startsWith('#books')||!location.hash))history.replaceState(null,'','#'+route(state))
      if(oldQuery===query){draw();return}
      readings=new Map();pages=new Map()
      if(!query){oldQuery='';draw();return}
      oldQuery=null
      if(fallback)fallback.hidden=true
      results.innerHTML=''
      status.textContent='Searching…'
      timeout=setTimeout(async()=>{
        try{
          const hits=await lookup(query)
          if(!root.isConnected||n!==request)return
          for(const h of hits){
            for(const [map,id] of [[readings,readingId(h.work_id)],[pages,h.page_id]]){
              if(!map.has(id))map.set(id,[])
              map.get(id).push(h)
            }
          }
          oldQuery=query
          draw()
        }catch(e){if(n===request)draw(e.message)}
      },110)
    }
    input.oninput=()=>{state.q=input.value;max=48;refresh()}
    root.onchange=e=>{
      const k=e.target.dataset.choose
      if(!k)return
      state[k]=e.target.value
      if(k==='book'&&!modal){go(route(state));return}
      max=48;refresh()
    }
    root.onclick=e=>{
      const el=e.target.closest('button')
      if(!el)return
      const {view,shortcut,action}=el.dataset
      if(modal&&action?.startsWith('scan:'))backToSearch={state,hash:location.hash,y:dialog.querySelector('.dialogBody').scrollTop}
      if(el.hasAttribute('data-more')){max+=48;draw();return}
      if(el.dataset.remove)delete state[el.dataset.remove]
      else if(el.matches('[data-reset],.catClear')||view===''){
        state={book:state.book,q:'',view:view===''?'':state.view}
        input.value=''
      }else if(view)state.view=view
      else if(shortcut!=null){
        const [,type,voice]=shortcuts[shortcut]
        Object.assign(state,{type,voice})
      }else return
      max=48;refresh()
    }
    refresh()
  }
  function related(w){
    const item=materials[readingId(w.work_id)]
    if(!item)return ''
    const choices=[...item.subjects.map(subject=>['subject',subject]),...item.films.map(film=>['film',film])]
    if(!choices.length)return ''
    return `<div class="mentions"><span class="micro">Explore across books</span><div class="choices">${choices.map(([k,v])=>
      link(route({[k]:v}),esc(label(k,v))+' ↗','')).join('')}</div></div>`
  }
  return {panel,bind,resume,search,related}
})()
