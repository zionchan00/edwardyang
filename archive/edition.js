// Full texts use the repository's work and review API. The file edition lazy-loads
// equivalent shards as classic scripts so it works without a server or fetch().
const works=books.flatMap(b=>b.works)
const workById=new Map(works.map(w=>[w.work_id,w]))
const bookFor=w=>books.find(b=>b.corpus===w?.book_id)
const workTitle=id=>titles[id]?.en||workById.get(id)?.title||'Untitled'
const frameOf=pid=>Number(pid?.slice(4,8))
const workPath=(id,unit='')=>'work/'+id+(unit?'/'+unit:'')
const workOn=i=>byPhoto(i)?.works.filter(w=>w.pages.some(p=>frameOf(p)===i))||[]
const pageName=pid=>pid?.replace('_S','').replace('_L',' · left').replace('_R',' · right')
const platePage=(pid,fast=false)=>fast?(portable?'quick/'+pid+'.webp':'/quick/'+pid):
  pid.endsWith('_S')?url(frameOf(pid)):portable?'pages/'+pid+'.jpg':'/leaf/'+pid
const media=path=>platePage(path.split('/').pop().split('.')[0],path.includes('1150'))
const currentReading=()=>workById.has(session.reading?.work)?workPath(session.reading.work,session.reading.unit):'read/'+active.id
const shardPromises=new Map(),shardValues=new Map()
function archiveShard(key,value){shardValues.set(key,value)}
function localShard(key){
  if(!shardPromises.has(key))shardPromises.set(key,new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src='edition/'+key+'.js'
    script.onload=()=>{script.remove();resolve(shardValues.get(key))}
    script.onerror=()=>{script.remove();shardPromises.delete(key);reject(Error(hosted?'This text could not load. Check your connection and try again.':'Extract the entire ZIP, including the edition folder.'))}
    document.head.append(script)
  }))
  return shardPromises.get(key)
}
const humanEdits=Object.assign(Object.create(null),corrections)
const editKey='yang-corpus-journal-v1'
let journal=[]
function overlay(entries){
  for(const e of entries)humanEdits[e.target_key]={...humanEdits[e.target_key],...e}
}
async function initEdition(){
  if(selection)return
  if(portable){
    try{journal=JSON.parse(localStorage.getItem(editKey)||'[]');overlay(journal)}
    catch{volatile=true}
  }else{
    const init=await fromApi('init')
    Object.assign(humanEdits,init.human_edits)
  }
  for(const i of books.flatMap(b=>b.images)){
    const rotation=humanEdits['frame:IMG_'+i]?.rotation_cw
    if(rotation!=null)session.angles[i]=((rotation-(baseAngles[i]||0)+360)%360)/90
  }
}
async function fromApi(key,options){
  const r=await fetch('/api/'+key,options)
  if(!r.ok)throw Error('Could not load '+key+'. Check the local server.')
  return r.json()
}
async function saveEdits(entries){
  const changes=entries.map(entry=>({timestamp:new Date().toISOString(),...entry}))
  if(portable){
    if(!volatile){
      try{journal=JSON.parse(localStorage.getItem(editKey)||'[]')}
      catch{volatile=true}
    }
    journal.push(...changes)
    try{localStorage.setItem(editKey,JSON.stringify(journal))}
    catch{volatile=true;notify('Storage is unavailable. Export your review log before closing this tab.')}
  }else{
    await fromApi('edits',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entries:changes})})
  }
  overlay(changes)
}
window.addEventListener('storage',ev=>{
  if(portable&&ev.key===editKey&&ev.newValue){journal=JSON.parse(ev.newValue);overlay(journal)}
})
function downloadLog(){
  const a=document.createElement('a')
  a.href=portable?URL.createObjectURL(new Blob([journal.map(e=>JSON.stringify(e)+'\n').join('')],{type:'application/x-ndjson'})):'/api/export_edits'
  a.download='yang-proofreading.jsonl'
  a.click()
  if(portable)setTimeout(()=>URL.revokeObjectURL(a.href),2500)
}
function upright(pid,box){
  if(!box)return null
  let [y,x,t,r]=box
  for(let k=0;k<(deltas[frameOf(pid)]||0);k++)[y,x,t,r]=[x,1000-t,r,1000-y]
  return [y,x,t,r]
}
function alignedBox(pid,index,box){
  const original_box=highlights[pid+'_b'+fmt(index)]||upright(pid,box)
  const mine=humanEdits['crop:'+pid+':'+index]?.bbox_1000
  const valid=Array.isArray(mine)&&mine.length===4&&mine.every(v=>Number.isFinite(v)&&v>=0&&v<=1000)&&mine[2]>mine[0]&&mine[3]>mine[1]
  return {original_box,bbox_1000:valid?mine:original_box}
}
function correctedUnit(u,ps){
  let v={...u}
  for(const pr of ps){
    const b=humanEdits['block:'+pr.page_id+':'+pr.block_index]
    if(b?.edited_text&&u.lang?.startsWith('zh'))v.zh_text=b.edited_text
  }
  const change=humanEdits['trans:'+u.unit_id]
  for(const k of ['zh_text','en_text'])if(change?.[k])v[k]=change[k]
  return v
}
async function edition(key){
  const data=portable?await localShard(key):await fromApi(key)
  if(key.startsWith('work/')){
    return {...data,units:data.units.map(u=>({...correctedUnit(u,u.provenance),
      provenance:u.provenance.map(p=>({...p,...alignedBox(p.page_id,p.block_index,p.bbox_1000)}))}))}
  }
  if(key.startsWith('rapid_page/')){
    return {...data,matched_units:data.matched_units.map(m=>({...m,
      ...alignedBox(data.page_id,m.block_index,m.bbox_1000),
      unit:correctedUnit(m.unit,[{page_id:data.page_id,block_index:m.block_index}])}))}
  }
  return data
}
const workLink=(w,uid='',label='')=>link(workPath(w.work_id,uid),esc(label||workTitle(w.work_id))+' '+icon('right',15))
function sourceLinks(ids){
  const found=new Map()
  for(const i of ids)for(const w of workOn(i)){
    if(!found.has(w))found.set(w,w.pages.find(p=>frameOf(p)===i))
  }
  return [...found].map(([w,pid])=>link(workPath(w.work_id,pid),`<strong>${esc(workTitle(w.work_id))}</strong>
    <small>${esc(bookFor(w).name)} · ${pageName(pid)}</small>`,'workResult')).join('')
}
function fromScan(ids){
  const excerpts=ids.flatMap(texts)
  if(selection&&excerpts.length===1){dialog.close();go('read/'+excerpts[0].id);return}
  const full=sourceLinks(ids)
  popup('Read this scan',button('scan:'+ids[0],icon('left')+' Back to scan')+
    (full?`<div class="micro rule">From the book</div>${full}`:'')+
    (excerpts.length?'<div class="micro rule">Selected passages & notes</div>'+excerpts.map(r=>entry(r)).join(''):''))
}
function contentsList(book){
  return '<div class="toc">'+book.works.map((w,index)=>{
    const t=titles[w.work_id]||{}
    const numbers=w.folio_span.filter(Boolean)
    return link(workPath(w.work_id),`<span class="micro">${fmt(index+1)}</span><div>
        <h3>${esc(workTitle(w.work_id))}</h3>
        <span class="fine">${[t.by,t.zh].filter(Boolean).map(esc).join(' · ')}</span></div>
        <span class="folio">${numbers.length?'p. '+esc(numbers[0]):icon('up',15)}</span>`,'tocItem')
  }).join('')+'</div>'
}
function readableParagraphs(str,lang){
  const limit=lang==='zh'?460:900
  const parts=[]
  let acc=''
  if(str.length<=limit||str.includes('\n'))parts.push(str)
  else{
    const sentences=typeof Intl.Segmenter==='function'?Array.from(new Intl.Segmenter(lang,{granularity:'sentence'}).segment(str),o=>o.segment):
      str.split(/(?<=[。！？])|(?<=[.!?])\s+(?=[A-Z“‘"])/)
    let count=0
    for(const sentence of sentences){
      acc+=sentence
      if(/(?:\b(?:Mr|Mrs|Ms|Dr|Prof|St|No|Vol|Fig|pp?|vs|etc)|\b[A-Z])\.\s*$/i.test(sentence))continue
      count++
      if(acc.length>limit*.55||count>=5){parts.push(acc);acc='';count=0}
    }
    if(acc)parts.push(acc)
  }
  return parts.map(p=>`<p lang="${lang}" class="prose ${lang==='en'?'english':'chinese'}">${esc(p).replace(/&lt;(\/?del)&gt;/g,'<$1>')}</p>`).join('')
}
function unitStatus(u){
  if(u.role==='archive_hiatus')return 'Folio gap'
  const verified=l=>humanEdits['unit_'+l+'_verified:'+u.unit_id]?.verified??humanEdits['page_'+l+'_verified:'+u.provenance[0].page_id]?.verified??humanEdits['page_verified:'+u.provenance[0].page_id]?.verified
  const checked=['en','zh'].filter(verified).map(l=>l.toUpperCase()).join(' + ')
  return [u.lang==='en'?'English in print':null,checked?checked+' checked':u.lang==='en'?'Unchecked':'Draft'].filter(Boolean).join(' · ')
}
const routeProof=(w,pid,uid)=>['proof',bookFor(w).id,pid,uid].filter(Boolean).join('/')
function unitCard(w,u,previous){
  const p=u.provenance[0]
  if(u.role==='archive_hiatus')return `<p class="hiatus">Possible gap in the source · ${esc(u.text.match(/page\(s\) (.*?) were/)?.[1]||'Check folios')}</p>`
  const matches=Object.keys(crosswalk).filter(k=>crosswalk[k][1]===u.unit_id)
  const label=String(u.role).replaceAll('_',' ')
  return `<section class="unit role-${esc(u.role)}${p.page_id===previous?.provenance[0]?.page_id?' samePage':''}" tabindex="0" data-unit="${esc(u.unit_id)}">
      <div class="between unitHead"><button type="button" data-locate="${u.unit_id}" class="micro">${p.folio?'p. '+esc(p.folio):pageName(p.page_id)} · ${esc(label)}</button>
      <small>${unitStatus(u)}</small></div>
      ${readableParagraphs(u.en_text,'en')}${readableParagraphs(u.zh_text,'zh')}
      <div class="unitEnd">${link(routeProof(w,p.page_id,u.unit_id),icon('pen',14)+' Review')}
      ${button('scan:'+frameOf(p.page_id),icon('expand',14)+' Scan','inline')}
      ${matches.length?button('matches:'+u.unit_id,matches.length>1?'Compare '+matches.length+' selections':'Compare selected draft','inline'):''}</div>
    </section>`
}
function cropFigure(f){
  const scan=frameOf(f.source_page_id)
  const src=f.spans_across_gutter?url(scan):platePage(f.source_page_id,true)
  const [y,x,t,r]=upright(f.source_page_id,f.box_2d_1000)||[0,0,1000,1000]
  return button('scan:'+scan,`<span class="plateCut" style="--x:${x};--y:${y};--w:${Math.max(1,r-x)};--h:${Math.max(1,t-y)}">
      <img loading="lazy" src="${src}" alt="${esc(f.caption_text||'Figure')}"></span>
      <span>${esc(f.caption_text||f.figure_type?.replaceAll('_',' ')||'Illustration')}</span>`,'illustration')
}
function setCrops(root){
  for(const el of root.querySelectorAll('.plateCut img')){
    const position=()=>{
      if(!el.naturalWidth)return
      const p=el.parentElement
      p.style.setProperty('--ratio',el.naturalWidth/el.naturalHeight)
    }
    el.onload=position;position()
  }
}
function workConnections(w){
  const body=w.units.map(u=>u.en_text).join('\n').toLowerCase()
  const matches=Object.keys(films).filter(f=>new RegExp('\\b'+f+'\\b','i').test(body))
  if(!matches.length)return ''
  return `<div class="mentions"><span class="micro">Films mentioned</span><div class="choices">${matches.map(f=>link('connections/film/'+encodeURIComponent(f),esc(f)+' ↗','')).join('')}</div></div>`
}
function heading(w){
  const ref=titles[w.work_id]
  return `<h1>${esc(workTitle(w.work_id))}</h1><div class="by">${esc(ref?.by||'')} <span lang="zh">${esc(ref?.zh||'')}</span></div>`
}
let activeWork=null
let disconnectReading=()=>{}
async function readFull(node,summary,target,scan){
  const w=await edition('work/'+summary.work_id)
  if(!node.isConnected)return
  activeWork=w
  const b=bookFor(w),idx=b.works.indexOf(summary),ref=titles[w.work_id]
  const tour=dir=>{
    const next=b.works[idx+dir]
    return next?link(workPath(next.work_id),icon(dir<0?'left':'right'),'circle'):''
  }
  const units=w.units.filter(u=>u.role!=='archive_hiatus')
  const find=id=>units.find(u=>u.unit_id===id)
  const start=find(target)||units.find(u=>u.provenance.some(p=>p.page_id===target))||units[0]
  const modes={en:'English',zh:'中文',both:'Parallel'}
  const mode=session.mode||'en'
  const textOnly=units.length&&session.textOnly
  node.innerHTML=`<div class="bar">${link('books/'+b.id,icon('book')+esc(b.name),'')}
    <div class="pager">${tour(-1)}<span>Work ${fmt(idx+1)} / ${b.works.length}</span>${tour(1)}</div></div>
    <div class="fullReader${textOnly?' textOnly':''}">
      <aside class="workSource"></aside>
      <div class="workText" data-mode="${mode}">
        <div class="between modeLine"><div class="switchMode">${Object.entries(modes).map(([v,s])=>`<button data-modebtn="${v}" aria-pressed="${v===mode}">${s}</button>`).join('')}</div>
        ${units.length?`<button data-text-only aria-pressed="${!!textOnly}">${textOnly?'Show scan':'Text only'} ${icon('book',16)}</button>`:''}</div>
        <div class="workHeading">${heading(w)}
          ${ref?.pair?link(workPath(ref.pair),(workTitle(ref.pair).includes('English')?'Open the English printing':'Open the Chinese printing')+' '+icon('up',14)):''}
          ${units.length?'<p class="readingNote">Select a passage to follow the scan. Highlights are approximate.</p>':''}
        </div>
        ${w.figures.length?`<details class="figures" ${units.length?'':'open'}><summary>${w.figures.length} illustration${w.figures.length>1?'s':''} · Open original scans</summary><div>${w.figures.map(cropFigure).join('')}</div></details>`:''}
        ${w.units.map((u,i)=>unitCard(w,u,w.units[i-1])).join('')}
        ${!units.length?'<p class="spaced">This section contains images only.</p>':''}
        ${workConnections(w)}
        <div class="rule spaced">${b.works[idx+1]?workLink(b.works[idx+1],null,'Next · '+workTitle(b.works[idx+1].work_id)):link('books/'+b.id,'Back to contents')}</div>
      </div>
    </div>`
  document.title=workTitle(w.work_id)+' · Edward Yang Archive'
  setCrops(node)
  const source=node.querySelector('.workSource'), stream=node.querySelector('.workText')
  let oldCard,detail=false,lockedUntil=0
  function spotlight(u,part=0){
    const ps=u?.provenance||[{page_id:w.source_pages[0]}]
    const p=ps[part],pid=p.page_id
    const i=frameOf(pid)
    oldCard?.classList.remove('chosen')
    oldCard=node.querySelector('[data-unit="'+u?.unit_id+'"]')
    oldCard?.classList.add('chosen')
    const box=p.bbox_1000
    const [y,x,t,r]=box||[0,0,1000,1000]
    const change=source.querySelector('.scan')?.dataset.pid!==pid
    const zone=box?`<span class="zone" style="left:${x/10}%;top:${y/10}%;width:${(r-x)/10}%;height:${(t-y)/10}%"></span>`:''
    if(change){
      source.innerHTML=`<div class="plate"><button class="scan" data-pid="${pid}" aria-label="Toggle passage detail"><img src="${platePage(pid,true)}" alt="${pageName(pid)}">${zone}</button>
        ${button('scan:'+i,icon('expand'),'full','Browse scans')}</div><div class="workTools"></div>`
    }else{
      source.querySelector('.zone')?.remove()
      source.querySelector('.scan').insertAdjacentHTML('beforeend',zone)
    }
    const pic=source.querySelector('.scan'),img=pic.querySelector('img'),frame=source.querySelector('.plate')
    const position=()=>{
      if(!img.naturalWidth||!frame.clientWidth)return
      const W=frame.clientWidth,H=frame.clientHeight,ratio=img.naturalHeight/img.naturalWidth
      const zoom=box&&detail
      const size=zoom?Math.min((W-40)*1000/Math.max(1,r-x),(H-40)*1000/Math.max(1,t-y)/ratio,W*4):Math.min(W-42,(H-42)/ratio)
      pic.style.cssText=`position:absolute;max-width:none;width:${size}px;left:${W/2-size*(zoom?(x+r)/2000:.5)}px;top:${H/2-size*ratio*(zoom?(y+t)/2000:.5)}px`
    }
    img.onload=position
    if(detail&&img.getAttribute('src')!==platePage(pid))img.src=platePage(pid)
    position()
    source.querySelector('.workTools').innerHTML=`
      <div class="between"><span class="micro">${p.folio?'p. '+esc(p.folio)+' · ':''}${pageName(pid)}</span>
        <div class="flex">${box?`<button data-detail>${icon(detail?'minus':'plus',15)} ${detail?'Full page':'Detail'}</button>`:''}
        ${button('scan:'+i,'Browse '+icon('right',14))}</div></div>
      ${ps.length>1?`<div class="joined">Continued across ${ps.length} pages ${ps.map((pr,k)=>`<button data-pr="${k}" aria-pressed="${k===part}">${esc(pr.folio||k+1)}</button>`).join('')}</div>`:''}
      <div class="between">${link(routeProof(w,pid,u?.unit_id),icon('pen',15)+' Check this passage')}
      ${button('bookmarkWork',(saved(i)?'Saved':'Save scan')+icon(saved(i)?'marked':'bookmark',16))}</div>`
    session.reading={work:w.work_id,unit:u?.unit_id}
    session.positions[b.id]=i
    session.last=i
    remember()
    const save=source.querySelector('[data-action=bookmarkWork]')
    save.onclick=()=>{session.marks=saved(i)?session.marks.filter(n=>n!==i):session.marks.concat(i);spotlight(u,part)}
    const toggle=()=>{if(box){detail=!detail;spotlight(u,part)}else pageViewer(i)}
    pic.onclick=toggle
    const control=source.querySelector('[data-detail]')
    if(control)control.onclick=toggle
    for(const partLink of source.querySelectorAll('[data-pr]'))partLink.onclick=()=>spotlight(u,+partLink.dataset.pr)
    source.reposition=position
    const reviewer=$('nav a[href^="#proof"]')
    if(reviewer)reviewer.href='#'+routeProof(w,pid,u?.unit_id)
  }
  function choose(event){
    const focusToggle=event.target.closest('[data-text-only]')
    if(focusToggle){
      const before=oldCard?.getBoundingClientRect().top
      session.textOnly=node.querySelector('.fullReader').classList.toggle('textOnly')
      focusToggle.setAttribute('aria-pressed',String(session.textOnly))
      focusToggle.firstChild.textContent=session.textOnly?'Show scan ':'Text only '
      if(window.scrollY>120&&before!=null&&before<innerHeight*.5)oldCard.scrollIntoView({block:'start'})
      source.reposition?.()
      remember()
      return
    }
    const el=event.target.closest('[data-unit]')
    if(el){
      lockedUntil=performance.now()+550
      spotlight(find(el.dataset.unit))
    }
    const toggle=event.target.closest('[data-modebtn]')
    if(toggle){
      const before=oldCard?.getBoundingClientRect().top
      stream.dataset.mode=session.mode=toggle.dataset.modebtn
      for(const m of stream.querySelectorAll('[data-modebtn]'))m.setAttribute('aria-pressed',String(m===toggle))
      if(before!=null&&before<200)window.scrollBy(0,oldCard.getBoundingClientRect().top-before)
      remember()
    }
  }
  stream.addEventListener('click',choose)
  stream.addEventListener('focusin',ev=>{if(ev.target.matches('[data-unit]'))choose(ev)})
  const resize=new ResizeObserver(()=>source.reposition?.())
  resize.observe(source)
  spotlight(start,Math.max(0,start?.provenance.findIndex(p=>p.page_id===target||frameOf(p.page_id)===scan)??0))
  if(target&&oldCard){oldCard.scrollIntoView({block:'start'});lockedUntil=performance.now()+400}
  let scheduled=false
  const follow=()=>{
    if(scheduled||!node.isConnected||performance.now()<lockedUntil||dialog.open)return
    scheduled=true
    requestAnimationFrame(()=>{
      scheduled=false
      if(!node.isConnected)return
      const top=window.innerWidth>820?150:innerHeight*.4
      const items=stream.querySelectorAll('[data-unit]')
      const item=Array.from(items).find(c=>c.getBoundingClientRect().bottom>top)
      if(item&&item!==oldCard)spotlight(find(item.dataset.unit))
    })
  }
  window.addEventListener('scroll',follow,{passive:true})
  disconnectReading=()=>{resize.disconnect();window.removeEventListener('scroll',follow)}
}

// The search index is loaded only on demand in the double-click edition.
function snippet(s,q){
  const i=Math.max(0,s.toLowerCase().indexOf(q)-42)
  const n=i+125
  return (i?'…':'')+s.slice(i,n)+(s.length>n?'…':'')
}
async function lookup(q,book='all',limit=60){
  if(!portable){
    const params=new URLSearchParams({q,book,limit})
    return (await fromApi('search?'+params)).results
  }
  const all=await localShard('search'),out=[]
  for(const [wid,id,pid,page,zh,en] of all){
    const w=workById.get(wid)
    if(book!=='all'&&w.book_id!==book)continue
    const revised=humanEdits['trans:'+id]
    const cn=revised?.zh_text||zh,eng=revised?.en_text||en
    if(![cn,eng,pid].join(' ').toLowerCase().includes(q)&&String(page)!==q)continue
    out.push({work_id:wid,unit_id:id,book_id:w.book_id,folio:page,page_id:pid,zh_snippet:snippet(cn,q),en_snippet:snippet(eng,q)})
    if(out.length===limit)break
  }
  return out
}
function resultLink(item,q){
  const w=workById.get(item.work_id),b=bookFor(w)
  if(!b)return ''
  const mark=text=>esc(text).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'ig'),m=>'<mark>'+m+'</mark>')
  return link(workPath(item.work_id,item.unit_id),`<span class="micro">${esc(b.name)} · ${item.folio?'p. '+esc(item.folio):pageName(item.page_id)}</span>
    <strong>${esc(workTitle(item.work_id))}</strong>
    <p>${mark(item.en_snippet)}</p>${item.zh_snippet?.includes(q)?'<p class="chinese">'+mark(item.zh_snippet)+'</p>':''}`,'workResult')
}
let pendingSearch
function searchEdition(q){
  clearTimeout(pendingSearch)
  const pane=$('#fullResults')
  if(!pane||!q)return
  const book=$('#searchBook')?.value||'all'
  const titlesFound=works.filter(w=>(book==='all'||w.book_id===book)&&[w.title,workTitle(w.work_id),titles[w.work_id]?.by,titles[w.work_id]?.zh].join(' ').toLowerCase().includes(q))
  const matching=titlesFound.map(w=>link(workPath(w.work_id),esc(workTitle(w.work_id))+' ↗','workLabel')).join('')
  pane.innerHTML=(matching?'<div class="titleMatches">'+matching+'</div>':'')+'<p class="fine">Searching the books…</p>'
  pendingSearch=setTimeout(async()=>{
    try{
      const hits=await lookup(q,book)
      if(!pane.isConnected)return
      pane.innerHTML=(matching?'<div class="titleMatches">'+matching+'</div>':'')+
        `<p class="micro rule">${hits.length===60?'First 60':hits.length} text results</p>`+hits.map(h=>resultLink(h,q)).join('')
    }catch(e){pane.textContent=e.message}
  },120)
}
async function moreConnections(box,kind,key){
  const word=key.toLowerCase()
  try{
    const hits=await lookup(word,'all',100)
    if(kind==='film'||kind==='person'){
      const term=(kind==='film'?films:names)[key]
      if(term)hits.push(...await lookup(term,'all',100))
    }
    if(!box.isConnected)return
    const grouped=new Map()
    for(const h of hits){
      if(!grouped.has(h.work_id))grouped.set(h.work_id,h)
    }
    const related=[...grouped.values()]
    if(!related.length){box.innerHTML='<p class="fine spaced">No direct matches in this edition.</p>';return}
    box.innerHTML=`<details class="matches" ${box.nextElementSibling?.childElementCount?'':'open'}><summary>Find “${esc(key)}” in the books · ${related.length} works</summary>
      <p class="fine">First matching passage in each work. These are search matches and may mention someone else’s views.</p>
      ${related.map(h=>resultLink(h,word)).join('')}</details>`
  }catch(err){box.textContent=err.message}
}
function reviewBanner(){
  if(selection)return ''
  const b=volume(session.book)||books[0]
  const log=portable?journal:Object.values(humanEdits)
  const recent=log.slice(-25).reverse().map(e=>{
    const [type,id]=e.target_key.split(':')
    const pid=id?.slice(0,10)
    const source=byPhoto(frameOf(pid))
    if(!source)return ''
    const route=type==='frame'?'books/'+source.id+'/scans':'proof/'+source.id+'/'+pid+(id.length>10?'/'+id:'')
    const label=({trans:'Text correction',crop:'Source crop',unit_en_verified:'English',unit_zh_verified:'Mandarin',page_verified:'Page',block:'Transcription',frame:'Scan rotation'})[type]||type
    return link(route,`<span>${esc(label)}${e.verified===true?' approved':e.verified===false?' approval undone':''} · ${esc(id)}</span><small>${esc(source.name)} ↗</small>`,'between logRow')
  }).join('')
  return `<section class="reviewBanner">
    <div><h3>Page review · ${esc(b.name)}</h3>
      <p>Check English or Mandarin independently against each scan. ${portable?'Edits stay in this browser. Export a copy to keep or share them.':'Changes append to the local review log.'}</p></div>
    <div class="flex">${link('proof/'+b.id,'Review pages '+icon('right'),'btn primary')}
    ${button('log',icon('download')+'Export review log','btn')}</div></section>
    ${recent?`<details><summary>${portable?'Recent changes on this device':'Recent proofing records'}</summary>${recent}</details>`:''}`
}
