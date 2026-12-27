'use strict'
const $ = selector => document.querySelector(selector)
const {rows,books,pictures,offline,portable,landmarks,links,titles,materials,pageIndex,publishedCatalog,facets,readingOrder,deltas,corrections,baseAngles,crosswalk,highlights,studies} = JSON.parse($('#config').textContent)
const hosted = portable && ['https:', 'http:'].includes(location.protocol)
const scanError = hosted ? 'The scan could not load. Check your connection and try again.' : 'Extract the entire ZIP and keep the pages folder beside index.html.'
const dbKey = 'yang-archive-reviews-1'
const main = $('main'), dialog = $('dialog')
const byId = Object.assign(Object.create(null),Object.fromEntries(rows.map(r=>[r.id,r])))
const volume = id => books.find(b=>b.id===id)
const byPhoto = i => books.find(b=>b.images.includes(i))
const texts = i => rows.filter(r=>r.img===i || r.pubImg===i)
const url = i => offline ? pictures[i] : `/scan/${i}`
const fmt = i => String(i).padStart(2,'0')
const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const imgName = i => `IMG_${i}.HEIC`
let reviews=[], active=rows[0], showPrint=false, focusMode=false, editing=false
let timer, storageError=false
const symbols = {
  book:'M12 6Q9 3 2 4v15q7-1 10 2 3-3 10-2V4q-7-1-10 2v15',
  left:'M21 12H3m8-8-8 8 8 8',right:'M3 12h18m-8-8 8 8-8 8',
  close:'m5 5 14 14M5 19 19 5',pen:'m4 15 12-12 5 5L9 20l-6 1ZM14 5l5 5',
  expand:'M3 10V3h7m4 0h7m0 0v7m0 4v7h-7m-4 0H3v-7',
  link:'m10 14 4-4m-6 0-3 3a4 4 0 0 0 6 6l3-3m-4-8 3-3a4 4 0 1 1 6 6l-3 3',
  up:'M5 19 19 5M6 5h13v13',turn:'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l6 6',
  plus:'M3 12h18M12 3v18',minus:'M3 12h18',download:'M4 16v5h16v-5M12 3v13m-6-6 6 6 6-6'
}
const icon=(name,n=18)=>`<svg width="${n}" height="${n}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.65" fill="none" aria-hidden="true"><path d="${symbols[name]}"/></svg>`
const button=(a,s,c='tool',label='')=>`<button type="button" data-action="${esc(a)}" class="${c}" ${label?`aria-label="${esc(label)}" title="${esc(label)}"`:''}>${s}</button>`
const link=(target,s,c='inline')=>`<a class="${c}" href="#${esc(target)}">${s}</a>`
const logo=`<svg width="37" height="32" viewBox="0 0 37 32" aria-hidden="true"><path fill="#ffda32" d="M0 0h37v32H0z"/><path fill="currentColor" d="M17 3a13 13 0 0 0 0 26zm3 0a13 13 0 0 1 0 26z"/></svg>`
const labels = {en:'English translation',zh:'Chinese transcription'}
const author = r => r.kind || (r.speaker==='Edward Yang'?'Yang’s writing':r.role==='Critic'?'Criticism':'Interview')
const names = {'Yen Hung-ya':'閻鴻亞','Liu Da-ren':'劉大任','Yang Zhao':'楊照','Edward Yang':'楊德昌','Roan Ching-yue':'阮慶岳','Du Tuu-chih':'杜篤之','Chen Po-wen':'陳博文','Chiang Hsiu-chiung':'姜秀瓊','Angelika Wang':'王耿瑜','Wei Te-sheng':'魏德聖'}
const films = {'In Our Time':'光陰的故事','That Day, on the Beach':'海灘的一天','Taipei Story':'青梅竹馬','Mahjong':'麻將','The Wind':'追風','A Brighter Summer Day':'牯嶺街少年殺人事件','Yi Yi':'一一','The Terrorizers':'恐怖份子','A Confucian Confusion':'獨立時代','The Green Ray':'綠光'}
const historyOf = r=> reviews.filter(e=>e.passage===r.id)
const latest = (r,f)=>historyOf(r).filter(e=>e.status==='accepted'&&e.field===f).at(-1)
const txt = (r,f)=>latest(r,f)?.replacement ?? r[f]
const passage = (id,s,c)=>link('read/'+id,s,c)
const cite = r=>`${r.speaker}, “${r.titleEn}”, ${r.book}, p. ${r.page} (${imgName(r.img)})`
const codeMark = (r,f) => latest(r,f)?'<span class="status ok">Edited</span>':`<span class="status">${f==='zh'?'Transcribed':'Draft'}</span>`
const readable = r=>esc(txt(r,'zh')).replace('建築：大家的生活空間的安排。電影：','建築：大家的生活空間的安排。<br>電影：')
const countText = ()=>`<span>${offline&&!portable?rows.length+' selected readings':readingCount+' readings · 1,005 source pages'} · ${hosted?'Web edition':portable?'Offline archive':offline?'Offline selection':'Workshop edition'}</span>`

function notify(message){
  clearTimeout(timer)
  $('#notice').textContent=message
  $('#notice').hidden=false
  timer=setTimeout(()=>$('#notice').hidden=true,4000)
}

function header(area){
  $('header').innerHTML=`<a href="#books" class="brand">${logo}<b>Edward Yang Archive</b><small lang="zh-Hant">楊德昌</small></a>
    <nav>${['Reader','Books','Connections','Review'].map((x,i)=>link([currentReading(),'books','connections',selection?'review':'proof/'+(session.book||books[0].id)][i],x,area===i?'active':'')).join('')}</nav>
    ${button('search',icon('search',19)+'<span class="searchword">Search</span><kbd>/</kbd>','tool','Search the archive')}`
}
function popup(title,content,css=''){
  dialog.className=css
  dialog.innerHTML=`<div class="dialogHead between"><b id="dialogTitle">${title}</b>${button('close',icon('close'),'circle','Close')}</div>
    <div class="dialogBody">${content}</div>`
  if(!dialog.open)dialog.showModal()
}
function intro(label,title,desc=''){
  return `<div class="intro"><span class="tag">${label}</span><h1>${title}</h1>${desc?`<p>${desc}</p>`:''}</div>`
}
const cue = {
  summer:[2670,5.7,46,43,'A Brighter Summer Day · Cinedossier, page 44'],
  above:[2135,6.5,25,70,'Yi Yi · view from the street'],
  inside:[2135,7,89.9,73,'The Terrorizers · view from a window'],
  lens:[2139,8.6,26.9,73,'The Terrorizers · photographer'],
  phone:[2139,9,95,77,'The Terrorizers · telephone'],
  family:[1849,9,62,56,'Yi Yi · the family assembled'],
  set:[2111,15,89.6,71,'Yang and Christopher Doyle on set'],
  talk:[1789,6.1,89,83,'Yang with Sylvia Chang'],
  yang:[1975,4.8,38.7,61.5,'Edward Yang on the set of Yi Yi']
}
function still(key){
  const [p,x,y,w,alt]=cue[key]
  return `<span class="still"><img src="${url(p)}" alt="${alt}" style="left:${-100*x/w}%;width:${10000/w}%;transform:translateY(-${.75*y}%)"></span>`
}
// Each route is a reading proposed by this edition. A film tag alone never implies authorship.
const paths = [
  ['space','How far away is close?','Across sources','above','Yang describes a parallel between cinema and architecture. Wei Te-sheng recalls what a wide shot lets us see. Roan Ching-yue finds compassion in a distant view. Do they mean the same thing by distance?',
   ['yang-1','voice-4','distance','sympathy','windows']],
  ['versions','One essay, two printings','Across editions','yang','Two versions of Yang’s essay differ by a character. Compare 一些技術 and 一種技術, then ask which distinctions an English translation can keep.',
   ['writing','exhibition','yang-2']],
  ['echoes','Like father, like daughter?','Within Yi Yi','family','Follow the family through three vantage points. An editor matches gestures between generations. A critic sees people misreading one another. An acting coach catches sight of Yang himself.',
   ['voice-2','family','voice-5','camera','voice-6']],
  ['view','What is a camera for?','Across films','lens','Roan compares the photographer in The Terrorizers with Yang-Yang in Yi Yi. Notice where he admits uncertainty about what changed between 1986 and 2000.',
   ['photographers','camera','city','change']],
  ['summer','What did viewers find convincing?','A Brighter Summer Day','summer','Screenwriter Yen Hung-ya describes the precision of the film’s construction. At a July 1991 roundtable, Liu Da-ren questions a central motivation. Yang Zhao asks whose experience sets the standard of judgment.',
   ['script','motives','differences']],
  ['work','A take you can hear','On set','set','Yang distinguishes invention from use. Du Tuu-chih describes knowing a take by sound alone. Chen Po-wen explains how a sound already in a scene could become its score.',
   ['writing','voice-1','voice-6','voice-3']],
  ['performance','Can acting prove a truth?','Performance','talk','Read Yang’s account of acting beside an acting coach’s memory. How much of the director does she find in a child on screen?',
   ['yang-3','yang-4','voice-5','yang-6','yang-5']],
  ['memory','A private language','Memory','inside','Yang remembers the worlds he shared with his brother and the affection held in handwritten letters. What can a medium carry beyond a message?',
   ['yang-8','yang-2','yang-7','yang-5']]
]
function tiles(list){
  return `<div class="tiles">${list.map(([k,title,scope,art])=>link('trail/'+k,`${still(art)}<span class="micro">${scope} ↗</span><h3>${title}</h3>`,'tile')).join('')}</div>`
}
function entry(r,cn=false){
  return passage(r.id,`<div class="between"><strong>${esc(r.speaker)} <span class="dim"> · ${author(r)}</span></strong><span class="micro">${esc(r.titleEn)} · p. ${r.page} ↗</span></div>
    <p>${esc(txt(r,'en'))}</p>${cn?`<div class="chinese" lang="zh">${readable(r)}</div>`:''}<span class="fine">${esc(r.book)} · ${imgName(r.img)}</span>`,'entry')
}
function textLinks(r){
  return [...r.films.map(f=>['film',f]),...r.topics.map(t=>['topic',t])].map(([key,v])=>link('connections/'+key+'/'+encodeURIComponent(v),esc(v)+' ↗','')).join('')
}
function destinations(ids){
  if(!ids.length)return ''
  return `<div class="destinations">${ids.map(i=>button('scan:'+i,
    `<img loading="lazy" alt="" src="${thumb(i)}"><span><strong>${esc(landmarks[i])}</strong>
      <small>${esc(byPhoto(i).name)} · Scan ${ordinal(i)}</small></span>${icon('up',15)}`,'destination')).join('')}</div>`
}
function connections(kind,key){
  if(!selection&&!['index','film','person','topic'].includes(kind))return research.view(kind,key)
  const back=selection?'':link('connections',icon('left')+' Connections','inline studyBack')
  const list={film:'films',person:'speaker',topic:'topics'}
  const options={film:'Films',person:'People',topic:'Topics'}
  const current=Object.hasOwn(list,kind)?kind:'film'
  const values=current==='film'&&!selection?Object.keys(films):[...new Set(rows.flatMap(r=>r[list[current]]))].sort()
  const found=rows.filter(r=>[r[list[current]]].flat().includes(key))
  const choice=`<div class="flex">${Object.entries(options).map(([k,v])=>link('connections/'+k,v,k===current?'btn primary':'btn')).join('')}</div>
   <div class="choices">${values.map(v=>link('connections/'+current+'/'+encodeURIComponent(v),esc(v)+(current==='film'?' · '+films[v]:''),key===v?'on':'')).join('')}</div>`
  if(key&&values.includes(key)){
    const ids=(links[current]?.[key]||[]).filter(byPhoto)
    const sources=ids.length?`<section class="rule"><div class="micro">In the books · ${ids.length} scans</div>${destinations(ids)}</section>`:''
    return `<div class="wrap">${back}${intro(options[current],esc(key),found.length?`${found.length} selected passage${found.length>1?'s':''}. Follow a name or a page back to the book.`:'Explore references to this film across the books.')}${choice}${selection?'':research.byKey(current,key)}${sources}${selection?'':'<div id="corpusLinks"></div>'}<div class="entries">${found.map(r=>entry(r,true)).join('')}</div></div>`
  }
  return `${back}${intro('Connections','Read across the books','Follow a film, a person or a question through Yang’s writing, conversations with his collaborators and film criticism.')}
    ${choice}<div class="rule"><h2>Editorial paths</h2>${tiles(paths)}</div>`
}
function trail(id){
  const [k,title,meta,art,desc,ids]=paths.find(p=>p[0]===id)||paths[0]
  const sideBySide=k==='versions'?`<div class="compare">${ids.slice(0,2).map(key=>{
    const r=byId[key]
    return `<div><strong>${r.book} · p. ${r.page}</strong><p class="chinese spaced" lang="zh">${readable(r).replace(/一些技術|一種技術/g,x=>'<mark>'+x+'</mark>')}</p><p class="english">${esc(txt(r,'en'))}</p>${passage(key,'Review this version '+icon('right'))}</div>`
  }).join('')}</div>`:''
  const illustration=k==='space'||k==='view'?['above','inside']:[art]
  return `<div class="wrap"><div class="spaced">${link('connections',icon('left')+' All connections')}</div>
    ${intro('Editorial path · '+meta,title,desc)}
    ${sideBySide||`<div class="${illustration.length>1?'compare':''}">${illustration.map(a=>`<div>${still(a)}${button('scan:'+cue[a][0],cue[a][4]+' '+icon('expand',15),'inline')}</div>`).join('')}</div>`}
    <div class="entries">${ids.slice(sideBySide?2:0).map(key=>entry(byId[key],true)).join('')}</div></div>`
}
function source(r){
  const p=showPrint?r.pubImg:r.img
  const page=showPrint?r.pubPage:r.page
  const [x,y,w,h]=showPrint?r.pubBox:r.box
  return `<div class="plate"><button type="button" class="scan" data-action="zoom:${p}" aria-label="Magnify page ${page}">
    <img src="${url(p)}" alt="${esc(r.book)}, page ${page}. ${showPrint?'Printed English':'Chinese passage'} highlighted.">
    <span class="zone" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"></span></button>
    ${button('scan:'+p,icon('expand'),'full','Open page viewer')}</div>
    <div class="between tools"><span class="micro">${showPrint?'Print EN':'Source'} · p. ${page}</span>
    <div class="flex">${button('focus',icon(focusMode?'minus':'plus',15)+(focusMode?'Full page':'Detail'))}
    ${button('scan:'+p,'Browse '+icon('right',16))}</div></div>`
}
function layout(){
  const plate=$('.reader .plate'),scan=$('.reader .scan')
  if(!plate||!scan)return
  const img=scan.querySelector('img')
  if(!img.naturalWidth)return
  const ratio=img.naturalHeight/img.naturalWidth
  const [x,y,w,h]=showPrint?active.pubBox:active.box
  const W=plate.clientWidth,H=plate.clientHeight
  const size=focusMode?Math.min((W-44)*100/w,(H-44)/ratio*100/h,W*3.6):Math.min(W-48,(H-48)/ratio)
  scan.style.cssText=`position:absolute;max-width:none;width:${size}px;left:${W/2-size*(focusMode?(x+w/2)/100:.5)}px;top:${H/2-size*ratio*(focusMode?(y+h/2)/100:.5)}px`
}
function reflow(){
  if($('.scan img')){
    if(portable)$('.scan img').onerror=()=>{ $('.plate').textContent=scanError }
    $('.scan img').onload=layout
    layout()
  }
}
window.addEventListener('resize',layout)
function printEdition(r){
  return `<div class="rule"><div class="between"><span class="micro">Published English · p. ${r.pubPage}</span>${button('print','Close '+icon('close',16))}</div>
    <p class="excerpt">${esc(r.published)}</p><p class="fine">${r.translator?'Translation credited to '+esc(r.translator)+'. ':''}Corresponding print excerpt. Its scope and wording may differ from the Chinese.</p>
    ${button('scan:'+r.pubImg,'See published page '+icon('expand',15),'inline')}</div>`
}
function editForm(r){
  return `<form class="edit" id="proposal">
    <div class="between"><h3>Suggest an edit</h3>${button('cancel','Cancel')}</div>
    <p class="fine">${offline?'This copy saves locally. Export the suggestion from Review to share it.':'Visible to this workspace. An editor must accept a suggestion before it changes the reading text.'}</p>
    <label for="field">What needs correcting?</label><select name="field" id="field">${Object.entries(labels).map(([key,val])=>`<option value="${key}">${val}</option>`).join('')}</select>
    <div class="between spaced"><label for="replacement">Proposed wording</label>
      ${button('zoom:'+r.img,'Chinese scan '+icon('expand',14),'inline')}
      ${r.pubImg?button('zoom:'+r.pubImg,'Print English '+icon('expand',14),'inline'):''}</div><textarea id="replacement" name="replacement" required maxlength="6000" rows="5">${esc(txt(r,'en'))}</textarea>
    <label for="reason">Reason <small>· cite the Chinese wording or print context</small></label><textarea id="reason" name="reason" required rows="2" maxlength="2500" placeholder="What nuance or error does this address?"></textarea>
    <label for="author">Name or alias <small>· optional</small></label><input id="author" name="author" maxlength="80" placeholder="Anonymous">
    <div id="error" class="warn" role="alert"></div>
    <button type="submit" class="btn primary">${offline?'Save suggestion':'Submit suggestion'} ${icon('right')}</button>
  </form>`
}
function reader(r){
  const i=rows.indexOf(r), n=rows.length
  const step=(by,ico)=>passage(rows[(i+by+n)%n].id,`${icon(ico)}<span style="position:absolute;clip-path:inset(100%)">${by<0?'Previous':'Next'} passage</span>`,'circle')
  const hasReview=historyOf(r).length
  const info=paths.filter(p=>p[5].includes(r.id))
  const suggestions=[...info,...paths.filter(p=>!info.includes(p))].slice(0,3)
  const stamp=r.date || (r.id==='yang-1'?'c. 1991–1993':r.volume==='time'?'2011 programme':r.id==='exhibition'||r.id==='writing'||r.id==='yang-2'?'1994':r.role)
  return `<div class="bar readerTop">${link('books/'+r.volume,`${icon('book')} ${esc(r.book)}`,'')}
    <div class="pager">${step(-1,'left')}<span title="Selected passage">${fmt(i+1)} / ${n}</span>${step(1,'right')}</div></div>
    <div class="reader ${editing?'editing':''}"><section class="source" aria-label="Photographed source">${source(r)}</section>
    <article class="${r.en.length>150?'long':''}">
    <div class="between"><div class="flex"><span class="tag">${author(r)}</span><span class="micro">${esc(stamp)}</span></div>${button('cite',icon('link',17)+' Cite')}</div>
    <h1>${esc(r.titleEn)}</h1>
    <div class="by">${link('connections/person/'+encodeURIComponent(r.speaker),esc(r.speaker),'')}<span lang="zh-Hant">${names[r.speaker]||''}</span> <span lang="zh">${esc(r.title)}</span></div>
    <div class="segment"><div class="between"><div class="micro">Chinese · p. ${r.page}</div>${button('zoom:'+r.img,'Check scan '+icon('expand',15),'inline mobile')}${latest(r,'zh')?codeMark(r,'zh'):''}</div>
    <p class="chinese" lang="zh">${readable(r)}</p></div>
    <div class="segment"><div class="between"><span class="micro">English translation</span>${codeMark(r,'en')}</div>
    <p class="english">${esc(txt(r,'en'))}</p></div>
    ${showPrint?printEdition(r):''}
    ${editing?editForm(r):`<div class="actions flex">
      ${!selection&&crosswalk[r.id]?link(workPath(...crosswalk[r.id])+'/'+r.img,icon('book')+'Read in context','btn primary'):''}
      ${button('edit',icon('pen')+'Suggest an edit',selection?'btn primary':'btn')}
      ${r.published?button('print',showPrint?'Back to Chinese page':'Compare print English','btn'):''}
      ${hasReview?link('review/'+r.id,`${hasReview} edit${hasReview>1?'s':''} ↗`):''}</div>`}
    <details ${!editing&&r.en.length<180?'open':''}><summary>Translation note</summary><p class="note">${esc(r.note)}</p></details>
    <div class="choices spaced">${textLinks(r)}</div>
    </article></div>
    <section class="relate"><div class="between"><h2>Read alongside</h2>${link('connections','All connections '+icon('right'))}</div>
    ${tiles(suggestions)}</section>`
}
/*BOOKS*/
/*EDITION*/
function search(){
  if(!selection)return catalog.search()
  popup('Search the archive',`<input id="query" type="search" placeholder="Try 安排, 一一, sound, or a photo number…" aria-label="Search in English or Chinese">
    <p class="fine spaced">Search in English or Chinese, or enter a printed page or photograph number.</p>
    <div id="results"></div>`)
  $('#query').focus()
  find('')
}
function find(term){
  $('#results').innerHTML=selectedMatches(term.trim().toLowerCase())
}
function selectedMatches(q,book){
  const permitted=b=>!book||b.id===book
  const matches=rows.filter(r=>permitted(volume(r.volume))&&[r.speaker,names[r.speaker],r.title,r.titleEn,r.book,txt(r,'en'),txt(r,'zh'),r.published,r.note,r.page,r.img,r.pubImg,...r.films,...r.films.map(f=>films[f]),...r.topics].join(' ').toLowerCase().includes(q))
  const found=books.filter(b=>permitted(b)&&q&&(b.name+b.zh).toLowerCase().includes(q))
  const linked=new Set()
  if(q)for(const [kind,items] of Object.entries(links)){
    for(const [key,ids] of Object.entries(items)){
      if([key,(kind==='film'?films:names)[key]].join(' ').toLowerCase().includes(q))ids.forEach(i=>linked.add(i))
    }
  }
  const scans=q?books.filter(permitted).flatMap(b=>b.images.filter(i=>landmarks[i]&&(linked.has(i)||landmarks[i].toLowerCase().includes(q)))):[]
  const i=Number(q.replace(/^img_/,'').replace(/\.heic$/,''))
  return (byPhoto(i)&&permitted(byPhoto(i))?button('scan:'+i,icon('book')+'Open '+imgName(i),'btn primary'):'')+
    found.map(b=>link('books/'+b.id,`${icon('book')} ${esc(b.name)}`,'entry')).join('')+
    (scans.length?`<div class="micro rule">${scans.length} matching scan${scans.length===1?'':'s'}</div>${destinations(scans)}`:'')+
    `<p class="micro rule">${matches.length} selected passages</p>`+matches.map(r=>entry(r,!!q)).join('')
}
function citation(){
  const t=`${cite(active)}\n${txt(active,'zh')}\n${txt(active,'en')}\n${latest(active,'en')?'Edited archive translation':'Draft archive translation'} · #read/${active.id}`
  popup('Cite this passage',`<textarea id="citation" rows="9" readonly>${esc(t)}</textarea>
    <p class="fine">The English above is an archive translation. The print edition has its own wording where available.</p>
    ${button('copy','Copy citation','btn primary')}`)
}
function diff(before,after){
  const a=Array.from(before),b=Array.from(after)
  let start=0,end=0
  while(start<Math.min(a.length,b.length)&&a[start]===b[start])start++
  while(end<Math.min(a.length,b.length)-start&&a[a.length-1-end]===b[b.length-1-end])end++
  return esc(a.slice(0,start).join(''))+'<del>'+esc(a.slice(start,a.length-end).join(''))+'</del> <ins>'+esc(b.slice(start,b.length-end).join(''))+'</ins>'+esc(a.slice(a.length-end).join(''))
}
function reviewPage(which){
  const current=byId[which]
  const list=current?historyOf(current):reviews
  const work=current?[current]:rows.filter(r=>!latest(r,'en'))
  const desc=offline?'Suggestions stay in this browser. Export a JSON copy for an editor.':'All suggestions are visible to readers of this server. Only the archive editor can change the reading text.'
  return `<div class="wrap">${reviewBanner()}${intro(offline?'Local notebook':'Shared queue',current?'Passage history':'Translation review',desc)}
    <div class="flex">${current?link('review',icon('left')+' All edits','btn'):''}${list.length?button('export',icon('download')+'Export suggestions','btn primary'):''}
    ${offline?'':button('refresh',icon('turn')+'Refresh','btn')}${current?passage(current.id,'Read passage ↗'):''}</div>
    ${storageError?'<p class="warn">Review storage is unavailable. Keep this tab open and export your work.</p>':''}
    <div class="rule"><h3>${list.length?list.length+' suggestions':'No suggestions yet'}</h3></div>
    ${[...list].reverse().map(record=>{
      const r=byId[record.passage]
      return `<section class="rule"><div class="between"><span class="tag">#${record.id} · ${esc(record.status)}</span><small>${esc(record.author)} · ${esc(record.created)}</small></div>
        <p class="spaced">${labels[record.field]} · ${esc(cite(r))}</p>
        <p class="chinese">${readable(r)}</p>
        <div class="history spaced">${diff(record.base,record.replacement)}</div>
        <p class="spaced">${esc(record.reason)}</p>
        <div class="flex spaced">${button('zoom:'+r.img,'Check source · p. '+r.page,'btn')}${passage(r.id,'Read passage ↗')}</div></section>`
    }).join('')}
    ${current?'':`<h2 class="rule">Awaiting review</h2><p class="fine spaced">Choose a draft, check the highlighted source and suggest changes.</p>
      <div class="entries">${work.map(r=>passage(r.id,`<div class="between"><strong>${esc(r.titleEn)}</strong><span class="micro">${esc(r.speaker)} · p. ${r.page}</span></div><p>${esc(txt(r,'en'))}</p>`,'entry')).join('')}</div>`}
    </div>`
}
async function loadReviews(){
  try{
    if(offline)reviews=JSON.parse(localStorage.getItem(dbKey)||'[]')
    else{
      const response=await fetch('/reviews')
      if(!response.ok)throw Error('Could not load review history.')
      reviews=await response.json()
    }
    storageError=false
  }catch{storageError=true}
}
async function saveProposal(form){
  const data=Object.fromEntries(new FormData(form))
  const r=active
  data.passage=r.id
  data.author=data.author.trim()||'Anonymous'
  data.base=txt(r,data.field)
  data.replacement=data.replacement.trim()
  if(!data.replacement||data.replacement===data.base||!data.reason.trim()){
    $('#error').textContent='Please revise the wording and explain your change.'
    return
  }
  const submit=form.querySelector('button[type=submit]')
  submit.disabled=true
  try{
    if(offline){
      if(!storageError){
        try{reviews=JSON.parse(localStorage.getItem(dbKey)||'[]')}
        catch{storageError=true}
      }
      reviews.push({...data,id:reviews.length+1,created:new Date().toISOString(),status:'pending'})
      try{localStorage.setItem(dbKey,JSON.stringify(reviews))}catch{storageError=true}
    }else{
      const res=await fetch('/reviews',{method:'POST',headers:{'Content-Type':'application/json','X-Archive':'edit'},body:JSON.stringify(data)})
      if(!res.ok)throw Error((await res.json()).error||'Could not save edit.')
      await loadReviews()
    }
    if(form.isConnected)go('review/'+r.id)
    notify(storageError?'Export a copy before closing this tab.':offline?'Saved in this browser.':'Submitted for review.')
  }catch(err){
    form.querySelector('#error').textContent=err.message
    submit.disabled=false
  }
}
function download(){
  const id=location.hash.split('/')[1]
  const data=(byId[id]?historyOf(byId[id]):reviews).map(e=>({...e,citation:cite(byId[e.passage]),source:byId[e.passage].zh}))
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  a.download='yang-translation-edits.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
function about(){
  popup('About the archive',`<p>This bilingual archive links ${rows.length} curated readings with the original photographs. ${selection?'This selection contains a sample of the photographs.':'The seven collections contain 174 source records on 1,005 photographed pages. Titles are grouped with their texts and section dividers open in the contents. The text index covers 5,313 entries. Another 64 markers flag possible gaps.'} Work boundaries, page numbers, titles, credits and highlights can be imprecise. Check the scan before quoting.</p>
    <p>Chinese is transcribed as printed, including simplified and traditional characters. Some interviews credit Chinese translators. The language on a page need not be the language in which an interview was conducted.</p>
    <p>The selected drafts and the imported edition are separate AI-assisted readings. Check them independently. Printed English excerpts are independent evidence. Corrections change the archive reading while retaining the source photograph and history.</p>
    <p>The links, topic labels and paths are editorial suggestions. A critic’s interpretation or an interviewee’s recollection should be attributed to its speaker.</p>
    <p class="fine">${hosted?'Bookmarks and edits stay in your browser. To share your changes, use History &amp; export in Review.':portable?'This offline edition opens the scans from the pages folder. Export your suggestions from Review before moving it.':offline?'This self-contained edition includes selected scans. Local suggestions can be exported.':'This is a trusted workshop server. Names are self-reported and edits are visible to everyone with access.'}</p>`)
}
function go(route){
  if(location.hash==='#'+route)render()
  else location.hash=route
}
function render(){
  dialog.close()
  disconnectReading()
  activeWork=null
  const [route,key,value,unit]=location.hash.slice(1).split('?')[0].split('/')
  const record=route==='work'&&!selection&&workById.get(organization.resolve(key,value)),proof=route==='proof'&&!selection
  const divider=record&&titles[record.work_id]?.divider
  const full=divider?null:record
  if(record)session.book=bookFor(record).id
  else if((route==='books'||proof)&&volume(key))session.book=key
  else if(route==='read'&&byId[key])session.book=byId[key].volume
  remember()
  const pages={books:1,connections:2,trail:2,review:3,proof:3}
  const area=divider?1:route? (Object.hasOwn(pages,route)?pages[route]:0) : (offline&&!portable?0:1)
  editing=false; showPrint=false; focusMode=false
  let body
  if(full)body='<div id="longform"><p class="fine spaced">Opening the text…</p></div>'
  else if(proof)body='<div id="proof"></div>'
  else if(area===1)body=divider?bookView(bookFor(record)):key==='saved'?marksPage():volume(key)?bookView(volume(key),value):library()
  else if(area===2){
    let query=''
    try{query=decodeURIComponent(value||'')}catch{query=''}
    body=route==='trail'?trail(key):connections(key,query)
  }
  else if(area===3)body=reviewPage(key)
  else{
    active=byId[key]||rows[0]
    session.reading=null
    remember()
    body=reader(active)
  }
  header(area)
  main.innerHTML=body+(proof?'':`<footer class="between">${countText()}${button('about','About the archive '+icon('up',15))}</footer>`)
  document.title=(main.querySelector('h1')?.textContent||'Reader')+' · Edward Yang Archive'
  reflow()
  window.scrollTo(0,0)
  if(area===2&&!selection)research.bind(main)
  if(area===1){catalog.bind(main);restoreGrid();bindDividers(divider?readingId(record.work_id):null)}
  const node=$('#longform')||$('#proof')
  if(node){
    const loaded=full?readFull(node,full,value,+unit):openProof(node,key,value,unit)
    loaded.catch(e=>{node.textContent=e.message;console.error(e)})
  }
  if($('#corpusLinks'))moreConnections($('#corpusLinks'),key,main.querySelector('h1').textContent)
}
function updateReader(){
  const content=document.createElement('template')
  content.innerHTML=reader(active)
  $('.reader').replaceWith(content.content.querySelector('.reader'))
  reflow()
}
async function action(act){
  const [cmd,arg]=act.split(':')
  switch(cmd){
    case 'search':return search()
    case 'pair':return research.pin(arg)
    case 'organize':return organizePage(arg)
    case 'changes':return catalogChanges()
    case 'about':return about()
    case 'cite':return citation()
    case 'copy':{
      const input=$('#citation')
      input.select()
      try{await navigator.clipboard.writeText(input.value);dialog.close();notify('Copied citation.')}
      catch{$('[data-action="copy"]').textContent='Selected · use your device’s Copy command'}
      return
    }
    case 'close':return dialog.close()
    case 'scan':case 'zoom':return pageViewer(+arg,cmd==='zoom')
    case 'focus':focusMode=!focusMode;$('.source').innerHTML=source(active);return reflow()
    case 'print':showPrint=!showPrint;focusMode=false;updateReader();return
    case 'edit':
      showPrint=false;editing=true;focusMode=true;updateReader()
      $('#replacement').focus({preventScroll:true})
      $('#proposal').scrollIntoView({block:'start'})
      return
    case 'cancel':editing=false;focusMode=false;updateReader();return
    case 'refresh':await loadReviews();return render()
    case 'export':return download()
    case 'log':return downloadLog()
    case 'matches':return popup('Selected passages',rows.filter(r=>crosswalk[r.id]?.[1]===arg).map(r=>entry(r)).join(''))
  }
}
window.addEventListener('storage',async event=>{
  if(!offline||event.key!==dbKey||storageError)return
  await loadReviews()
  if(!dialog.open&&location.hash.startsWith('#review'))render()
})
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-action]')
  const a=event.target.closest('a')
  if(b&&!bookAction(b.dataset.action))action(b.dataset.action)

  if(a&&dialog.open)dialog.close()
  if(a&&a.hash===location.hash)render()
  if(event.target===dialog){
    const rect=dialog.getBoundingClientRect()
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close()
  }
})
document.addEventListener('submit',e=>{if(e.target.id==='proposal'){e.preventDefault();saveProposal(e.target)}})
document.addEventListener('input',e=>{if(selection&&e.target.id==='query')find(e.target.value)})
document.addEventListener('change',e=>{
  if(e.target.id==='field'){
    const input=$('#replacement')
    input.dataset[input.dataset.prev||'en']=input.value
    input.dataset.prev=e.target.value
    input.value=input.dataset[e.target.value]??txt(active,e.target.value)
  }

  if(e.target.id==='readIndex'&&e.target.value){dialog.close();go('read/'+e.target.value)}
})
window.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!dialog.open){e.preventDefault();search();return}
  if(e.ctrlKey||e.metaKey||e.altKey||e.target.matches('textarea, input, select'))return
  if(e.key==='/'&&!dialog.open){e.preventDefault();search()}
  const by=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0
  if(!by)return
  if(dialog.open)return
  if($('.reader')&&!editing)go('read/'+rows[(rows.indexOf(active)+by+rows.length)%rows.length].id)
})
window.addEventListener('hashchange',render)
Promise.all([loadReviews(),initEdition()]).then(render).catch(e=>{main.textContent=e.message;console.error(e)})
