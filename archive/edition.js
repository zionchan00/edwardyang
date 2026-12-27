// Full texts use the repository's work and review API. The file edition lazy-loads
// equivalent shards as classic scripts so it works without a server or fetch().
// The import stores bilingual titles separately. Keep its IDs for review and old links,
// but navigate the volume using essays and non-numbered section dividers.
const canonicalId=id=>titles[id]?.headingFor||id
// A reading has one place in the book. A physical printing still has its own
// address, translations, credits and review history.
function readingId(id){
  const key=canonicalId(id),ref=titles[key]
  return ref?.alternateOf||(ref?.printing==='Chinese'?ref.pair:key)
}
function preferredId(id){
  const key=readingId(id)
  return session.mode==='zh'&&titles[key]?.pair?titles[key].pair:key
}
const workById=new Map()
for(const book of books){
  book.printings=book.works.filter(w=>!titles[w.work_id]?.headingFor)
  for(const w of book.printings)workById.set(w.work_id,w)
  const ids=new Set(book.printings.map(w=>readingId(w.work_id)))
  book.contents=Array.from(ids,id=>workById.get(id))
  book.readings=book.contents.filter(w=>!titles[w.work_id]?.divider)
  for(const w of book.works){
    const id=canonicalId(w.work_id)
    if(id===w.work_id)continue
    const article=workById.get(id)
    workById.set(w.work_id,article)
    article.headingId=w.work_id
    article.pages=[...new Set([...w.pages,...article.pages])]
  }
}
const works=books.flatMap(b=>b.contents)
const readingCount=books.reduce((n,b)=>n+b.readings.length,0)
const bookFor=w=>books.find(b=>b.corpus===w?.book_id)
const workTitle=id=>titles[canonicalId(id)]?.en||workById.get(id)?.title||'Untitled'
const frameOf=pid=>Number(pid?.slice(4,8))
const workPath=(id,unit='')=>'work/'+canonicalId(id)+(unit?'/'+unit:'')
const workOn=i=>byPhoto(i)?.printings.filter(w=>w.pages.some(p=>frameOf(p)===i))||[]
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
const workLink=(w,uid='',label='')=>link(workPath(preferredId(w.work_id),uid),esc(label||workTitle(w.work_id))+' '+icon('right',15))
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
async function readRecord(summary){
  const load=id=>edition('work/'+id)
  if(!summary.headingId)return load(summary.work_id)
  const [lead,w]=await Promise.all([load(summary.headingId),load(summary.work_id)])
  return {...w, units:[...lead.units,...w.units],figures:[...lead.figures,...w.figures],
    titleCount:lead.units.length+1}
}
function contentsList(book){
  let ordinal=0
  return '<div class="toc">'+book.contents.map(w=>{
    const t=titles[w.work_id]||{}
    if(t.divider)return `<details class="tocDivider" data-divider="${w.work_id}">
      <summary>${esc(t.en)} <span lang="zh">${esc(t.zh)}</span></summary><div></div></details>`
    const id=preferredId(w.work_id)
    const numbers=workById.get(id).folio_span.filter(Boolean)
    return link(workPath(id),`<span class="micro">${fmt(++ordinal)}</span><div>
        <h3>${esc(workTitle(w.work_id))}</h3>
        <span class="fine">${[t.by,t.year,t.zh||titles[t.pair]?.zh].filter(Boolean).map(esc).join(' · ')}</span></div>
        <span class="folio">${numbers.length?'p. '+esc(numbers[0]):icon('up',15)}</span>`,'tocItem')
  }).join('')+'</div>'
}
function bindDividers(requested){
  for(const section of main.querySelectorAll('[data-divider]')){
    const id=section.dataset.divider
    const body=section.querySelector('div')
    section.ontoggle=async()=>{
      if(!section.open||body.childElementCount)return
      try{
        const w=await readRecord(workById.get(id))
        body.innerHTML=w.units.map(u=>u.role==='archive_hiatus'?gapNote(u):
          `<div class="dividerLine"><span>${esc(cleanReadingText(u.en_text))} <span lang="zh">${esc(cleanReadingText(u.zh_text))}</span></span>
            ${link(routeProof(w,u.provenance[0].page_id,u.unit_id),'Review')}
            ${button('scan:'+frameOf(u.provenance[0].page_id),'Scan','inline')}</div>`).join('')+
            w.figures.map(cropFigure).join('')
        setCrops(section)
      }catch(e){body.textContent=e.message}
    }
    if(requested===id){section.open=true;section.scrollIntoView({block:'center'})}
  }
}
function formattedProse(u,lang,original){
  if(u.sides)return u.sides[lang].map(part=>formattedProse(part,lang,false)).join('')
  const text=u[lang+'_text']||''
  const cls='prose '+(lang==='en'?'english':'chinese')
  const locale=lang==='zh'?(u.lang==='zh_simp'?'zh-Hans':'zh-Hant'):'en'
  if(original)return `<p lang="${locale}" class="${cls}">${esc(text).replace(/&lt;(\/?del)&gt;/g,'<$1>')}</p>`
  const parts=readingRuns(u,lang)
  if(!parts.length)return `<p class="${cls} unclear" lang="${locale}">${lang==='en'?'Text unclear · see scan':'字跡不清，請參閱原頁'}</p>`
  return parts.map(runs=>`<p lang="${locale}" class="${cls}">${runs.map(({text,id})=>
    `<span data-from="${esc(id)}">${esc(text)}</span>`).join('')}</p>`).join('')
}
function unitStatus(u){
  if(u.role==='archive_hiatus')return 'Folio gap'
  const verified=l=>humanEdits['unit_'+l+'_verified:'+u.unit_id]?.verified??humanEdits['page_'+l+'_verified:'+u.provenance[0].page_id]?.verified??humanEdits['page_verified:'+u.provenance[0].page_id]?.verified
  const checked=['en','zh'].filter(verified).map(l=>l.toUpperCase()).join(' + ')
  return [u.lang==='en'?'English in print':null,checked?checked+' checked':u.lang==='en'?'Unchecked':'Draft'].filter(Boolean).join(' · ')
}
const routeProof=(w,pid,uid)=>['proof',bookFor(w).id,pid,uid].filter(Boolean).join('/')
function gapNote(u){
  return `<p class="hiatus">Possible gap in the source · ${esc(u.text.match(/page\(s\) (.*?) were/)?.[1]||'Check folios')}</p>`
}
function unitCard(w,u,previous,original){
  if(u.role==='archive_hiatus')return gapNote(u)
  const p=u.provenance[0]
  const matches=Object.keys(crosswalk).filter(k=>u.provenance.some(pr=>(pr.uid||u.unit_id)===crosswalk[k][1]))
  const label=String(u.role).replaceAll('_',' ')
  const first=p.page_id!==previous?.provenance.at(-1)?.page_id
  const folio=p.folio?'p. '+esc(p.folio):pageName(p.page_id)
  const metadata=original?`<div class="between unitHead"><span class="micro">${folio} · ${esc(label)}</span><small>${unitStatus(u)}</small></div>`:''
  return `<section class="unit role-${esc(u.role)}" tabindex="0" data-unit="${esc(u.unit_id)}" aria-label="${folio}">
      ${metadata}
      ${!original&&first&&p.folio?`<span class="marginFolio" aria-hidden="true">${esc(p.folio)}</span>`:''}
      ${formattedProse(u,'en',original)}${formattedProse(u,'zh',original)}
      <div class="unitEnd${matches.length?' related':''}">${link(routeProof(w,p.page_id,u.unit_id),icon('pen',14)+' Review')}
      ${button('scan:'+frameOf(p.page_id),icon('expand',14)+' Scan','inline')}
      ${matches.length?button('matches:'+crosswalk[matches[0]][1],matches.length>1?'Compare '+matches.length+' selections':'Compare selected draft','inline'):''}</div>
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
  const zh=ref?.zh||titles[ref?.pair]?.zh
  const credits=[ref?.by,ref?.year].filter(Boolean).map(esc).join(' · ')
  const title=workTitle(w.work_id).replace(/\b(in|to|of|the|a|an|at|on|and|for) (?=\w)/gi,'$1\u00a0')
  return `<h1>${esc(title)}</h1><div class="by">${credits} ${zh?`<span lang="zh">${esc(zh)}</span>`:''}</div>`
}
function versionLinks(w,plan,variant){
  const id=readingId(w.work_id)
  const choices=[]
  if(plan.variant){
    const uid=plan.variant[0],page=w.units.find(u=>u.unit_id===uid).provenance[0].folio
    const [first,second]=plan.versions||['Published text','Manuscript · p. '+page]
    choices.push([workPath(id),first,!variant],[workPath(id,uid),second,variant])
  }else{
    const printings=bookFor(w).printings.filter(item=>readingId(item.work_id)===id)
      .sort((a,b)=>Number(!!titles[a.work_id].alternateOf)-Number(!!titles[b.work_id].alternateOf))
    if(printings.length<2)return ''
    for(const item of printings){
      const key=item.work_id,source=titles[key]
      const name=source.printing?source.printing+' printing':source.alternateOf?'Alternate scan':'First scan'
      choices.push([workPath(key),name,key===w.work_id])
    }
  }
  return `<nav aria-label="Source version" class="versions${plan.variant?' variants':''}">${choices.map(([path,label,active])=>
    `<a href="#${esc(path)}"${active?' aria-current="page"':''}>${esc(label)}</a>`).join('')}</nav>`
}
function readingOptions(original){
  return `<details class="typeMenu">
    <summary aria-label="Reading settings" title="Reading settings">Aa</summary>
    <div class="typePanel">
      <div class="between"><b>Reading settings</b><button data-reset-type>Reset</button></div>
      <div class="typeChoices">
        <button data-face="serif" style="font-family:var(--reading-serif)">Serif</button>
        <button data-face="sans">Sans</button>
      </div>
      <div class="between"><span>Text size</span><div class="sizeControl">
        <button data-size="-1" aria-label="Decrease text size">A−</button>
        <output aria-label="Text size"></output><button data-size="1" aria-label="Increase text size">A+</button>
      </div></div>
      <div class="between"><span>Line spacing</span><div class="typeChoices">
        <button data-space="normal">Regular</button><button data-space="open">Open</button>
      </div></div>
      <div class="between"><span>Page</span><div class="typeChoices">
        <button data-paper="light">Light</button><button data-paper="dark">Dark</button>
      </div></div>
      <label><input type="checkbox" data-original ${original?'checked':''}> Show transcription marks</label>
      <p>See all versions in scan order, with original line breaks, deletions and uncertain readings.</p>
    </div>
  </details>`
}
function applyType(stream){
  const face=session.face==='sans'?'sans':'serif'
  const space=session.space==='open'?'open':'normal'
  const scale=Number.isInteger(session.scale)?Math.max(-3,Math.min(6,session.scale)):0
  stream.dataset.face=face
  stream.dataset.space=space
  const paper=session.paper||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')
  stream.dataset.paper=paper
  for(const b of stream.querySelectorAll('[data-paper]'))b.setAttribute('aria-pressed',String(b.dataset.paper===paper))
  stream.style.setProperty('--size-step',scale)
  for(const b of stream.querySelectorAll('[data-face]'))b.setAttribute('aria-pressed',String(b.dataset.face===face))
  for(const b of stream.querySelectorAll('[data-space]'))b.setAttribute('aria-pressed',String(b.dataset.space===space))
  const output=stream.querySelector('.sizeControl output')
  if(output){
    output.value=(100+scale*10)+'%'
    for(const b of stream.querySelectorAll('[data-size]'))b.disabled=+b.dataset.size<0?scale<=-3:scale>=6
  }
}
let activeWork=null
let disconnectReading=()=>{}
async function readFull(node,summary,target,scan){
  const w=await readRecord(summary)
  if(!node.isConnected)return
  activeWork=w
  const b=bookFor(w),idx=b.readings.indexOf(workById.get(readingId(w.work_id))),ref=titles[w.work_id]
  const tour=dir=>{
    const next=b.readings[idx+dir]
    return next?`<a class="circle" href="#${workPath(preferredId(next.work_id))}" aria-label="${dir<0?'Previous':'Next'} · ${esc(workTitle(next.work_id))}">${icon(dir<0?'left':'right')}</a>`:''
  }
  const units=w.units.filter(u=>u.role!=='archive_hiatus')
  const raw=id=>units.find(u=>u.unit_id===id)
  const plan=readingOrder[w.work_id]||{}
  const requested=raw(target)||units.find(u=>u.provenance.some(p=>p.page_id===target))
  const variant=!!plan.variant?.includes(requested?.unit_id)
  // Links to a repeated source passage open the original without changing the
  // reader's preference for the next work.
  let original=!!session.original||!!plan.repeats?.includes(requested?.unit_id)
  const opener=units[0]
  const key=s=>(s||'').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu,'')
  const repeated=opener&&['essay_title','part_title'].includes(opener.role)&&
    (key(opener.en_text)===key(ref?.en)||ref?.zh&&key(opener.zh_text)===key(ref.zh))
  const titleCount=w.titleCount||(repeated&&units.length>1?1:0)
  const reading=composeReading(w.units.slice(titleCount),plan,variant)
  const body=()=>original?w.units:reading
  const find=id=>id&&body().find(u=>u.unit_id===id||u.provenance.some(p=>p.uid===id))
  const first=()=>body().find(u=>u.role!=='archive_hiatus')
  const start=(requested&&find(requested.unit_id))||first()
  const modes={en:'English',zh:'中文',both:'Parallel'}
  const mode=Object.hasOwn(modes,session.mode)?session.mode:'en'
  const textOnly=!!units.length&&(session.textOnly??matchMedia('(max-width: 600px)').matches)
  const next=b.readings[idx+1]
  node.innerHTML=`<div class="bar">${link('books/'+b.id,icon('book')+esc(b.name),'')}
    <div class="pager">${tour(-1)}<span>${fmt(idx+1)} / ${fmt(b.readings.length)}</span>${tour(1)}</div></div>
    <div class="fullReader${textOnly?' textOnly':''}">
      <aside class="workSource" aria-label="Photographed source"></aside>
      <div class="workText" data-mode="${mode}">
        ${units.length?`<div class="between modeLine"><div class="switchMode">${Object.entries(modes).map(([v,s])=>`<button data-modebtn="${v}" aria-pressed="${v===mode}">${s}</button>`).join('')}</div>
          <div class="readActions">${readingOptions(original)}
          <button data-text-only aria-pressed="${!!textOnly}">${textOnly?'Show scan':'Text only'} ${icon('book',16)}</button></div></div>`:''}
        <div class="workHeading">${heading(w)}${versionLinks(w,plan,variant)}</div>
        <div class="passages"></div>
        ${!units.length?'<p class="spaced">This section contains images only.</p>':''}
        ${w.figures.length?`<details class="figures" ${units.length?'':'open'}><summary>${w.figures.length} illustration${w.figures.length>1?'s':''} · Open original scans</summary><div>${w.figures.map(cropFigure).join('')}</div></details>`:''}
        ${workConnections(w)}
        <div class="rule spaced">${next?workLink(next,null,'Next · '+workTitle(next.work_id)):link('books/'+b.id,'Back to contents')}</div>
      </div>
    </div>`
  document.title=workTitle(w.work_id)+' · Edward Yang Archive'
  setCrops(node)
  const source=node.querySelector('.workSource'), stream=node.querySelector('.workText')
  const menu=stream.querySelector('.typeMenu')
  function typeset(){
    const cards=body()
    stream.classList.toggle('transcription',original)
    stream.querySelector('.passages').innerHTML=cards.map((u,i)=>unitCard(w,u,cards[i-1],original)).join('')
    applyType(stream)
  }
  typeset()
  let oldCard,detail=false,lockedUntil=0
  function sourcePages(ps,part){
    const pages=new Map()
    ps.forEach((p,i)=>{if(!pages.has(p.page_id))pages.set(p.page_id,i)})
    if(pages.size<2)return ''
    return `<div class="joined">Pages ${Array.from(pages,([pid,k])=>
      `<button data-pr="${k}" aria-pressed="${ps[part].page_id===pid}">${esc(ps[k].folio||pageName(pid))}</button>`).join('')}</div>`
  }
  function sourceIndex(u,uid){
    if(!u)return 0
    const requested=u.provenance.findIndex(p=>p.uid===uid)
    if(requested>=0)return requested
    return Math.max(0,u.provenance.findIndex(p=>p.side===stream.dataset.mode))
  }
  function spotlight(u,part=sourceIndex(u)){
    const ps=u?.provenance||[{page_id:w.source_pages[0]}]
    const p=ps[part],pid=p.page_id,uid=p.uid||u?.unit_id
    const proof=routeProof(w,pid,uid)
    const i=frameOf(pid)
    oldCard?.classList.remove('chosen')
    oldCard=node.querySelector('[data-unit="'+u?.unit_id+'"]')
    oldCard?.classList.add('chosen')
    if(oldCard){
      oldCard.querySelector('.unitEnd a').href='#'+proof
      oldCard.querySelector('.unitEnd button[data-action^="scan:"]').dataset.action='scan:'+i
    }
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
      ${sourcePages(ps,part)}
      <div class="between">${link(proof,icon('pen',15)+' Review passage')}
      <small>${uid?unitStatus(raw(uid)):''}</small>
      ${button('bookmarkWork',(saved(i)?'Saved':'Save scan')+icon(saved(i)?'marked':'bookmark',16))}</div>`
    session.reading={work:w.work_id,unit:uid}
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
    if(reviewer)reviewer.href='#'+proof
  }
  // Anchor the paragraph under the toolbar while resizing or changing columns.
  function reflowReading(change){
    const edge=stream.querySelector('.modeLine').getBoundingClientRect().bottom+12
    const paragraph=Array.from(oldCard?.querySelectorAll('.prose')||[]).find(el=>el.getBoundingClientRect().bottom>edge)
    const anchor=paragraph||oldCard
    const before=anchor?.getBoundingClientRect().top
    const top=window.scrollY>120&&before!=null&&before<innerHeight*.6
    const fraction=top&&before<edge?(edge-before)/anchor.offsetHeight:0
    change()
    placeScan()
    if(top&&oldCard){
      const newEdge=stream.querySelector('.modeLine').getBoundingClientRect().bottom+12
      const after=anchor.isConnected&&anchor.offsetHeight?anchor:oldCard
      const delta=after.getBoundingClientRect().top+after.offsetHeight*fraction-newEdge-Math.max(0,before-edge)
      window.scrollBy(0,delta)
    }
    remember()
  }
  function changeTranscription(value){
    const uid=session.reading?.unit
    original=session.original=value
    menu.querySelector('input').checked=original
    typeset()
    const card=find(uid)||first()
    spotlight(card,sourceIndex(card,uid))
  }
  function choose(event){
    const el=event.target.closest('[data-unit]')
    if(el){
      lockedUntil=performance.now()+550
      const card=find(el.dataset.unit),uid=event.target.closest('[data-from]')?.dataset.from
      if(el!==oldCard||uid&&uid!==session.reading?.unit)spotlight(card,sourceIndex(card,uid))
      return
    }
    const control=event.target.closest('button')
    if(!control)return
    const key=control.dataset
    if(control.closest('.typeMenu')){
      reflowReading(()=>{
        if('face' in key)session.face=key.face
        if('space' in key)session.space=key.space
        if('paper' in key)session.paper=key.paper
        if('size' in key)session.scale=(session.scale||0)+Number(key.size)
        if('resetType' in key){
          Object.assign(session,{scale:0,face:'serif',space:'normal',paper:null})
          if(original)changeTranscription(false)
        }
        applyType(stream)
      })
    }else if('textOnly' in key){
      reflowReading(()=>{
        session.textOnly=node.querySelector('.fullReader').classList.toggle('textOnly')
        control.setAttribute('aria-pressed',String(session.textOnly))
        control.firstChild.textContent=session.textOnly?'Show scan ':'Text only '
      })
    }else if('modebtn' in key){
      reflowReading(()=>{
        stream.dataset.mode=session.mode=key.modebtn
        const selected=find(oldCard?.dataset.unit)
        if(selected?.sides)spotlight(selected)
        for(const m of stream.querySelectorAll('[data-modebtn]'))m.setAttribute('aria-pressed',String(m===control))
      })
    }
  }
  const closeMenu=e=>{
    if(!menu?.open)return
    if(e.key==='Escape'){menu.open=false;menu.querySelector('summary').focus({preventScroll:true})}
    else if(!e.key&&!menu.contains(e.target))menu.open=false
  }
  menu?.querySelector('input').addEventListener('change',event=>reflowReading(()=>changeTranscription(event.target.checked)))
  document.addEventListener('pointerdown',closeMenu)
  document.addEventListener('focusin',closeMenu)
  document.addEventListener('keydown',closeMenu)
  stream.addEventListener('click',choose)
  stream.addEventListener('focusin',ev=>{if(ev.target.matches('[data-unit]'))choose(ev)})
  function placeScan(){
    stream.style.setProperty('--scan-height',source.offsetHeight+'px')
    source.reposition?.()
  }
  const resize=new ResizeObserver(placeScan)
  resize.observe(source)
  const part=start?.provenance.findIndex(p=>p.page_id===target||frameOf(p.page_id)===scan)
  spotlight(start,part>=0?part:sourceIndex(start,requested?.unit_id))
  placeScan()
  if(target&&oldCard&&(start!==first()||original)){
    // Wait for the embedded face to settle before measuring the paragraphs
    // above a deep link. Keep the article in view if navigation has moved on.
    const anchor=oldCard
    document.fonts.ready.then(()=>{
      if(!anchor.isConnected||anchor!==oldCard)return
      lockedUntil=performance.now()+400
      anchor.scrollIntoView({block:'start'})
    })
  }
  let scheduled=false
  const follow=()=>{
    if(scheduled||!node.isConnected||performance.now()<lockedUntil||dialog.open)return
    scheduled=true
    requestAnimationFrame(()=>{
      scheduled=false
      if(!node.isConnected)return
      const top=window.innerWidth>820?135:source.offsetHeight+88
      const items=stream.querySelectorAll('[data-unit]')
      const item=Array.from(items).find(c=>c.getBoundingClientRect().bottom>top)
      if(item&&item!==oldCard)spotlight(find(item.dataset.unit))
    })
  }
  window.addEventListener('scroll',follow,{passive:true})
  disconnectReading=()=>{
    resize.disconnect()
    window.removeEventListener('scroll',follow)
    document.removeEventListener('pointerdown',closeMenu)
    document.removeEventListener('focusin',closeMenu)
    document.removeEventListener('keydown',closeMenu)
  }
}

// The search index is loaded only on demand in the double-click edition.
function snippet(s,q){
  const i=Math.max(0,s.toLowerCase().indexOf(q)-42)
  const n=i+125
  return (i?'…':'')+s.slice(i,n)+(s.length>n?'…':'')
}
// The source index has one row per physical passage. Include matches that
// cross an editorial join, while preserving direct searches for source IDs.
let continuationIndex
async function acrossPages(q,book){
  if(!continuationIndex){
    const rows=portable?await localShard('search'):await fromApi('continuations')
    continuationIndex=new Map(rows.map(row=>[row[1],row]))
  }
  const out=[]
  for(const [wid,plan] of Object.entries(readingOrder)){
    const w=workById.get(wid)
    if(book!=='all'&&w.book_id!==book)continue
    for(const [id,next] of plan.joins||[]){
      const a=continuationIndex.get(id),b=continuationIndex.get(next)
      if(!a||!b)continue
      const joinField=(lang,index)=>{
        const value=row=>cleanReadingText(humanEdits['trans:'+row[1]]?.[lang+'_text']||row[index])
        const left=value(a),right=value(b)
        if(left.toLowerCase().includes(q)||right.toLowerCase().includes(q))return ''
        return joinReading(left,right,lang,id)
      }
      const en=joinField('en',5),zh=joinField('zh',4)
      if(en.toLowerCase().includes(q)||zh.toLowerCase().includes(q)){
        out.push({work_id:wid,unit_id:id,book_id:w.book_id,folio:a[3],page_id:a[2],
          zh_snippet:snippet(zh,q),en_snippet:snippet(en,q)})
      }
    }
  }
  return out
}
async function lookup(q,book='all',limit=60){
  const out=q.length>1?await acrossPages(q,book):[]
  if(!portable){
    const params=new URLSearchParams({q,book,limit})
    return out.concat((await fromApi('search?'+params)).results).slice(0,limit)
  }
  const all=await localShard('search')
  for(const [wid,id,pid,page,zh,en] of all){
    const w=workById.get(wid)
    if(book!=='all'&&w.book_id!==book)continue
    const revised=humanEdits['trans:'+id]
    const cn=cleanReadingText(revised?.zh_text||zh),eng=cleanReadingText(revised?.en_text||en)
    if(![cn,eng,pid].join(' ').toLowerCase().includes(q)&&String(page)!==q)continue
    out.push({work_id:wid,unit_id:id,book_id:w.book_id,folio:page,page_id:pid,zh_snippet:snippet(cn,q),en_snippet:snippet(eng,q)})
    if(out.length>=limit)break
  }
  return out
}
function resultLink(item,q){
  const w=workById.get(item.work_id),b=bookFor(w)
  if(!b)return ''
  const mark=text=>esc(cleanReadingText(text).replace(/<\/?del>/gi,'')).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'ig'),m=>'<mark>'+m+'</mark>')
  return link(workPath(item.work_id,item.unit_id),`<span class="micro">${esc(b.name)} · ${item.folio?'p. '+esc(item.folio):pageName(item.page_id)}</span>
    <strong>${esc(workTitle(item.work_id))}</strong>
    <p>${mark(item.en_snippet)}</p>${item.zh_snippet?.includes(q)?'<p class="chinese">'+mark(item.zh_snippet)+'</p>':''}`,'workResult')
}
function groupedResults(hits,q){
  const groups=new Map()
  for(const h of hits){
    const id=readingId(h.work_id)
    if(!groups.has(id))groups.set(id,[])
    groups.get(id).push(h)
  }
  const rank=h=>{
    const plan=readingOrder[h.work_id]
    if(plan?.repeats?.includes(h.unit_id)||titles[h.work_id]?.alternateOf)return 3
    if(plan?.variant?.includes(h.unit_id))return 2
    return preferredId(h.work_id)===h.work_id?0:1
  }
  return Array.from(groups.values(),items=>{
    const [top,...rest]=items.sort((a,b)=>rank(a)-rank(b))
    return resultLink(top,q)+(rest.length?`<details class="otherHits"><summary>${rest.length} more ${rest.length===1?'match':'matches'} in this reading</summary>
      ${rest.map(h=>resultLink(h,q)).join('')}</details>`:'')
  }).join('')
}
let pendingSearch
function searchEdition(q){
  clearTimeout(pendingSearch)
  const pane=$('#fullResults')
  if(!pane||!q)return
  const book=$('#searchBook')?.value||'all'
  const titlesFound=works.filter(w=>{
    if(book!=='all'&&w.book_id!==book)return false
    const ref=titles[w.work_id],pair=titles[ref?.pair],lead=titles[w.headingId]
    return [w.title,ref?.en,ref?.by,ref?.zh,pair?.zh,pair?.en,pair?.by,lead?.en,lead?.zh].join(' ').toLowerCase().includes(q)
  })
  const matching=titlesFound.map(w=>link(workPath(preferredId(w.work_id)),esc(workTitle(w.work_id))+' ↗','workLabel')).join('')
  pane.innerHTML=(matching?'<div class="titleMatches">'+matching+'</div>':'')+'<p class="fine">Searching the books…</p>'
  pendingSearch=setTimeout(async()=>{
    try{
      const hits=await lookup(q,book)
      if(!pane.isConnected)return
      pane.innerHTML=(matching?'<div class="titleMatches">'+matching+'</div>':'')+
        `<p class="micro rule">${hits.length===60?'First 60':hits.length} text results</p>`+groupedResults(hits,q)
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
      const id=readingId(h.work_id)
      if(!grouped.has(id))grouped.set(id,h)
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
