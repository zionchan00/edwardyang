// Reading position and bookmarks live on this device, separately from editorial suggestions.
const libraryKey='yang-books-v1'
const session={last:0,positions:{},marks:[],angles:{},strip:true}
let volatile=false
try{
  const data=JSON.parse(localStorage.getItem(libraryKey))
  if(data)Object.assign(session,data)
}catch{volatile=true}
session.marks=session.marks.filter(i=>byPhoto(i))
window.addEventListener('storage',e=>{
  if(e.key!==libraryKey||!e.newValue)return
  const {marks,positions,angles}=JSON.parse(e.newValue)
  Object.assign(session,{marks,positions,angles})
})
function remember(){
  try{localStorage.setItem(libraryKey,JSON.stringify(session))}
  catch{volatile=true}
}
Object.assign(symbols,{
  bookmark:'M5 3H19V21L12 16L5 21Z',
  marked:'M5 3H19V21L12 16L5 21Z M9 9l2 2 4-4',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  spread:'M2 4h20v16H2zM12 4v16',
  strip:'M2 5h20v14H2zM7 5v14m10-14v14',
  fit:'M3 4v16M21 4v16M5 12h14m-4-4 4 4-4 4M9 8l-4 4 4 4'
})
const selection=offline&&!portable
const thumb=i=>selection?url(i):portable?`thumbs/${i}.jpg`:`/thumb/${i}`
const saved=i=>session.marks.includes(i)
const resumePoint=b=>b.images.includes(session.positions[b.id])?session.positions[b.id]:0
const ordinal=i=>byPhoto(i).images.indexOf(i)+1
const howMany=books.reduce((total,b)=>total+b.images.length,0)
const sourcePage=i=>{
  const nums=byPhoto(i)?.pages.filter(([pid,n])=>n&&frameOf(pid)===i).map(([,n])=>n)
  if(nums?.length)return 'p. '+nums.join(' / ')
  const r=texts(i)[0]
  return r?`p. ${r.img===i?r.page:r.pubPage}`:''
}
const titleAt=i=>landmarks[i]||sourcePage(i)||`IMG_${i}`
function tilePages(images){
  return images.map(i=>{
    const loc=ordinal(i), linked=texts(i).length
    return button('scan:'+i,
      `<span class="leaf"><img src="${thumb(i)}" alt="" decoding="async" loading="lazy">
        ${saved(i)?`<b class="flag">${icon('marked',17)}</b>`:''}
        ${linked?`<small title="Includes a translation">文 / EN</small>`:''}</span>
        <span class="tileInfo"><b>${fmt(loc)}</b><span>${esc(titleAt(i))}</span></span>`,
      'pageTile'+(resumePoint(byPhoto(i))===i?' current':''),`Scan ${loc} · ${titleAt(i)} · ${imgName(i)}`)
  }).join('')
}
function marksPage(){
  const ordered=books.filter(b=>b.images.some(saved))
  return `<div class="spaced">${link('books',icon('left')+' All books')}</div>
    ${intro('Saved on this device','Bookmarks',ordered.length?'Return to the pages you marked in each book.':'Use the bookmark in the page viewer to save a scan here.')}
    ${ordered.map(b=>`<div class="between rule"><h2>${esc(b.name)}</h2>${link('books/'+b.id,'Open book '+icon('up',14))}</div>
     <div class="pageGrid spaced">${tilePages(b.images.filter(saved))}</div>`).join('')}`
}
function library(){
  const last=byPhoto(session.last)
  return `<div class="shelfIntro"><div>
    <div class="micro"><span class="tag">${fmt(books.length)} volumes</span> &nbsp; ${selection?howMany+' photographs':readingCount+' readings'} &nbsp; / &nbsp; ${selection?rows.length+' translations':'1,005 pages'}</div>
    <h1>Books <i>&amp; programmes</i></h1></div>
    <div class="flex">${link('books/saved',icon('bookmark')+'Bookmarks'+(session.marks.length?' · '+session.marks.length:''),'btn')}
    ${session.reading&&workById.has(session.reading.work)?link(currentReading(),'Resume reading '+icon('right'),'btn primary'):last?button('scan:'+session.last,'Resume · '+fmt(ordinal(session.last))+' / '+last.images.length+icon('right'),'btn primary','Continue '+last.name):link('read/'+active.id,'Selected readings '+icon('right'),'btn primary')}</div>
  </div>
  ${selection?'<p class="fine spaced">This single-file edition includes selected scans. The full ZIP includes every indexed photograph.</p>':''}
  ${volatile?'<p class="warn">This browser has disabled storage. Bookmarks and positions last until you close or reload this tab.</p>':''}
  ${selection?'':catalog.panel()}
  <section class="shelf">${books.map((b,j)=>{
    const p=resumePoint(b)
    return link('books/'+b.id,`<div class="cover"><span class="coverIndex">${fmt(j+1)}</span>
      <img src="${url(b.cover)}" alt="${esc(b.name)} cover or sample"><span class="openBook">${icon('up',20)}</span>
      ${p?`<div class="readLine" style="width:${100*ordinal(p)/b.images.length}%"></div>`:''}</div>
      <span class="micro">${selection?b.images.length+' scans':b.readings.length+' readings · '+b.pages.length+' pages'}</span>
      <h3>${esc(b.name)}</h3><span lang="zh-Hant" class="fine">${b.zh}</span>`,'')
  }).join('')}</section>`
}
let gridTarget=0
function bookView(b,tab){
  const rr=rows.filter(r=>r.volume===b.id).sort((a,b)=>Number(a.page)-Number(b.page))
  const last=resumePoint(b), key='books/'+b.id
  const marked=b.images.filter(saved), list=tab==='saved'?marked:b.images
  const chapters=b.images.filter(i=>landmarks[i])
  const tabs=selection?[['','All scans',b.images.length],['translations','Readings',rr.length],['saved','Bookmarks',marked.length]]:
    [['','Contents',b.readings.length],['scans','Scans',b.images.length],...(rr.length?[['translations','Selections',rr.length]]:[]),['saved','Bookmarks',marked.length]]
  return `<div class="between bookCrumb">${link('books',icon('left')+' All books')}
    <span class="micro">Volume ${fmt(books.indexOf(b)+1)} / ${fmt(books.length)}</span></div>
  <div class="volume">
    <aside class="bookInfo"><div>
      <div class="by" lang="zh-Hant">${b.zh}</div><h1>${esc(b.name)}</h1>
      <div class="bookActions">${button('scan:'+(last||b.cover),icon('book')+(last?'Continue · '+ordinal(last)+' / '+b.images.length:'Browse scans')+icon('right'),'btn primary')}</div>
      <div class="fine bookDesc">${selection?'Only selected scans are included here. ':''}${selection?'':'<span class="workHint">'+b.pages.length+' pages · '+b.images.length+' photographs</span>'} Printed page numbers appear where known.
      ${selection?'':link('proof/'+b.id,'Review this book '+icon('right',14))}</div>
    </div>
    ${chapters.length?`<details ${wide()?'open':''} class="landmarks"><summary>Inside this book</summary>${chapters.map(i=>button('scan:'+i,`<span>${esc(landmarks[i])}</span><span class="number">${fmt(ordinal(i))}</span>`,'jumpScan')).join('')}</details>`:''}
    </aside>
    <section class="index">
      <div class="bookTabs">${tabs.map(([id,name,n])=>link(key+(id?'/'+id:''),`${name} <small>${n}</small>`,(tab||'')===id?'active':'')).join('')}</div>
      ${!tab&&!selection?catalog.panel(b)+contentsList(b):tab==='translations'?rr.map(r=>entry(r,true)).join('')||'<p class="fine spaced">There are no translated excerpts from this book yet. All its available scans are under All scans.</p>':
      !list.length?'<p class="fine spaced">Open a scan and use the bookmark to keep it here.</p>':
      `<div class="pageGrid">${tilePages(list)}</div>`}
    </section>
  </div>`
}
function restoreGrid(){
  if(!gridTarget)return
  const el=$(`.pageTile[data-action="scan:${gridTarget}"]`)
  if(el){el.scrollIntoView({block:'center'});el.focus({preventScroll:true})}
  gridTarget=0
}
let tray=0, spread=false, sizeMode='fit', scale=1
const inViewer=()=>dialog.open&&dialog.classList.contains('viewer')
const wide=()=>window.innerWidth>820
function stepIds(){
  const b=byPhoto(tray)
  return b.images.slice(ordinal(tray)-1,ordinal(tray)+(spread&&wide()?1:0))
}
function pageViewer(i,magnify=false,turn=false){
  const b=byPhoto(i)
  if(!b)return
  if(!turn){
    scale=1;sizeMode='fit';spread=false
  }
  const focus=document.activeElement?.dataset.action
  const old=turn&&tray===i&&$('.canvas')
  const center=old&&old.scrollWidth&&[(old.scrollLeft+old.clientWidth/2)/old.scrollWidth,(old.scrollTop+old.clientHeight/2)/old.scrollHeight]
  tray=i
  if(!activeWork)session.reading=null
  session.book=b.id
  session.last=i
  session.positions[b.id]=i
  remember()
  const current=ordinal(i),pages=stepIds(), rr=pages.flatMap(id=>[...texts(id),...workOn(id)])
  const step=(dir,txt,ic,disabled)=>`<button data-action="${dir}" class="navArrow" aria-label="${txt}" ${disabled?'disabled':''}>${icon(ic,22)}</button>`
  const section=b.images.slice(0,current).reverse().find(id=>landmarks[id])
  const context=landmarks[i]||sourcePage(i)||(landmarks[section]==='Cover'?b.zh:landmarks[section])||b.zh
  const head=`<span class="viewTitle">${esc(b.name)}</span><span class="viewPlace">${esc(context)} · IMG_${i}</span>`
  const start=Math.max(0,Math.min(current-7,b.images.length-13))
  const bar=b.images.slice(start,start+13).map(n=>button('scanTo:'+n,
    `<img src="${thumb(n)}" alt="">${saved(n)?'<b></b>':''}<span>${ordinal(n)}</span>`,
    'miniPage'+(pages.includes(n)?' here':''),`Scan ${ordinal(n)} · ${titleAt(n)}`)).join('')
  popup(head,`<div class="study">
      <div class="desktopRail">${step('prevScan','Previous scan','left',current===1)}</div>
      <div class="canvas" tabindex="0" aria-label="Book scans. Use arrow keys to turn pages.">
        <div class="paperStack">${pages.map(id=>`<div class="paper" data-i="${id}"><img src="${url(id)}" alt="${esc(titleAt(id))} · ${imgName(id)}" draggable="false"></div>`).join('')}</div>
      </div>
      <div class="desktopRail">${step('nextScan','Next scan','right',current+pages.length>b.images.length)}</div>
    </div>
    <div class="rail" ${session.strip?'':'hidden'}>${bar}</div>
    <div class="viewerTools">
      <div class="flex">
        ${button('grid',icon('grid')+'<span>All scans</span>','vtool','All scans in this volume')}
        ${button('strip',icon('strip'),'vtool'+(session.strip?' pressed':''),'Toggle thumbnail strip (T)')}
        ${button('bookmark',icon(saved(i)?'marked':'bookmark')+'<span>'+(saved(i)?'Saved':'Save')+'</span>','vtool'+(saved(i)?' marked':''),saved(i)?'Remove bookmark (B)':'Bookmark scan (B)')}
        ${selection?'':research.pinButton('scan-'+i,'vtool')}
        ${selection?'':b.pages.filter(([pid])=>frameOf(pid)===i).map(([pid])=>button('organize:'+pid,'Organize'+(pid.endsWith('_S')?'':pid.endsWith('_L')?' left':' right'),'vtool')).join('')}
        ${rr.length?button('translations','文 / EN','vtool translate','Open a linked translation'):''}
      </div>
      <div class="flex position">${step('prevScan','Previous scan','left',current===1)}
        <input type="number" id="jump" aria-label="Scan number" min="1" max="${b.images.length}" value="${current}"><span>/ ${b.images.length}</span>
        ${step('nextScan','Next scan','right',current+pages.length>b.images.length)}
      </div>
      <div class="flex scaling">
        ${button('spread',icon('spread'),'vtool desktop'+(spread?' pressed':''),'Toggle two scans (D)')}
        ${button('rotate',icon('turn'),'vtool','Rotate current scan (R)')}
        ${button('shrink',icon('minus'),'vtool','Zoom out (−)')}
        ${button('magnify',icon('fit')+'<span>Fit width</span>','vtool','Fit width or whole page (W)')}
        ${button('enlarge',icon('plus'),'vtool','Zoom in (+)')}
        ${document.fullscreenEnabled?button('fullscreen',icon('expand'),'vtool','Toggle fullscreen (F)'):''}
      </div>
    </div>
    <div class="viewProgress"><i style="width:${100*(current+pages.length-1)/b.images.length}%"></i></div>`, 'viewer')
  if(volatile)$('#dialogTitle').insertAdjacentHTML('beforeend','<small>Session only</small>')
  const canvas=$('.canvas')
  const ids=[...canvas.querySelectorAll('img')]
  const show=()=>{
    if(!canvas.isConnected||ids.some(img=>!img.naturalWidth))return
    if(magnify){
      const box=active.pubImg===i&&showPrint?active.pubBox:active.img===i?active.box:active.pubImg===i?active.pubBox:null
      sizeMode='manual'
      scale=wide()?2.6:3.5
      if(box&&!session.angles[i]){
        const [x,y,w,h]=box
        arrangePages((x+w/2)/100,(y+h/2)/100)
      }else arrangePages()
    }else if(center)arrangePages(...center)
    else arrangePages(.5,0)
  }
  for(const img of ids){
    img.onerror=()=>{canvas.textContent=portable?scanError:'This scan is unavailable. Check the original photograph.'}
    img.onload=show
  }
  show()
  centerStrip()
  const target=turn&&focus&&dialog.querySelector(`[data-action="${focus}"]:not(:disabled)`)
  ;(target||canvas).focus({preventScroll:true})
  canvas.onpointerdown=e=>{
    if(e.pointerType!=='mouse')return
    canvas.setPointerCapture(e.pointerId)
    const x=e.clientX,y=e.clientY,sx=canvas.scrollLeft,sy=canvas.scrollTop
    canvas.onpointermove=evt=>canvas.scrollTo(sx+x-evt.clientX,sy+y-evt.clientY)
    canvas.onpointerup=evt=>{
      canvas.onpointermove=null
      if(Math.hypot(x-evt.clientX,y-evt.clientY)<5){
        const rect=canvas.getBoundingClientRect()
        const px=(x-rect.left+sx)/canvas.scrollWidth,py=(y-rect.top+sy)/canvas.scrollHeight
        sizeMode=sizeMode==='fit'?'manual':'fit'
        scale=sizeMode==='fit'?1:2.4
        arrangePages(px,py)
      }
    }
    canvas.onpointercancel=()=>{canvas.onpointermove=null}
  }
  let finger
  canvas.ontouchstart=e=>{finger=e.touches.length===1?e.touches[0]:null}
  canvas.ontouchend=e=>{
    if(!finger||sizeMode!=='fit'||window.visualViewport?.scale>1)return
    const dx=e.changedTouches[0].clientX-finger.clientX,dy=e.changedTouches[0].clientY-finger.clientY
    if(Math.abs(dx)>Math.max(50,Math.abs(dy)*1.6))scanStep(dx<0?1:-1)
  }
  $('#jump').onfocus=e=>e.target.select()
  $('#jump').onchange=e=>{
    const num=e.target.valueAsNumber
    if(Number.isInteger(num)&&num>0&&num<=b.images.length)pageViewer(b.images[num-1],false,true)
    else e.target.value=current
  }
  $('#jump').onkeydown=e=>{if(e.key==='Enter')e.target.blur()}
}
function centerStrip(){
  const rail=$('.rail'),here=$('.here')
  if(rail&&here)rail.scrollLeft=here.offsetLeft-rail.clientWidth/2+here.clientWidth/2
}
function arrangePages(px=.5,py=.5){
  const canvas=$('.canvas')
  if(!canvas||!inViewer())return
  const leaves=[...canvas.querySelectorAll('.paper')]
  if(!leaves.length||leaves.some(el=>!el.firstChild.naturalWidth))return
  const ratios=leaves.map(el=>{
    const img=el.firstChild, ratio=img.naturalWidth/img.naturalHeight
    return session.angles[el.dataset.i]%2?1/ratio:ratio
  })
  const availableW=canvas.clientWidth-24-(leaves.length-1)*10
  const fitW=availableW/ratios.reduce((sum,x)=>sum+x,0)
  const fitH=Math.min(canvas.clientHeight-24,fitW)
  const height=sizeMode==='width'?fitW:sizeMode==='fit'?fitH:fitH*scale
  scale=height/fitH
  leaves.forEach((el,j)=>{
    const img=el.firstChild,angle=session.angles[el.dataset.i]||0,w=height*ratios[j]
    el.style.width=w+'px';el.style.height=height+'px'
    img.style.width=(angle%2?height:w)+'px'
    img.style.height=(angle%2?w:height)+'px'
    img.style.transform=`translate(-50%,-50%) rotate(${90*angle}deg)`
  })
  canvas.classList.toggle('zoom',scale>1.02)
  $('[data-action=magnify] span').textContent=scale>1.02?'Fit page':'Fit width'
  canvas.scrollTo(px*canvas.scrollWidth-canvas.clientWidth/2,py*canvas.scrollHeight-canvas.clientHeight/2)
}
function scanStep(d){
  const b=byPhoto(tray)
  const now=ordinal(tray)-1
  if(d>0&&now+stepIds().length===b.images.length)return
  const next=Math.max(0,Math.min(b.images.length-1,now+d*(wide()&&spread?2:1)))
  if(now!==next)pageViewer(b.images[next],false,true)
}
function bookAction(act){
  const [cmd,arg]=act.split(':')
  if(!inViewer())return false
  switch(cmd){
    case 'scanTo':pageViewer(+arg,false,true);break
    case 'prevScan':scanStep(-1);break
    case 'nextScan':scanStep(1);break
    case 'grid':
      gridTarget=tray
      tray=0
      dialog.close()
      if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})
      go('books/'+byPhoto(gridTarget).id+(selection?'':'/scans'))
      break
    case 'strip':
      session.strip=!session.strip
      remember()
      pageViewer(tray,false,true)
      break
    case 'bookmark':
      session.marks=saved(tray)?session.marks.filter(id=>id!==tray):[...session.marks,tray]
      remember()
      pageViewer(tray,false,true)
      break
    case 'translations':fromScan(stepIds());break
    case 'rotate':
      session.angles[tray]=((session.angles[tray]||0)+1)%4
      if(!selection)saveEdits([{target_key:'frame:IMG_'+tray,rotation_cw:((baseAngles[tray]||0)+session.angles[tray]*90)%360}]).catch(e=>notify(e.message))
      remember()
      arrangePages()
      break
    case 'spread':
      if(wide()){spread=!spread;pageViewer(tray,false,true)}
      break
    case 'magnify':
      sizeMode=scale>1.02?'fit':'width'
      arrangePages(.5,0)
      break
    case 'enlarge':case 'shrink':{
      const c=$('.canvas')
      scale=Math.min(8,Math.max(1,scale*(cmd==='enlarge'?1.35:1/1.35)))
      sizeMode=scale===1?'fit':'manual'
      arrangePages((c.scrollLeft+c.clientWidth/2)/c.scrollWidth,(c.scrollTop+c.clientHeight/2)/c.scrollHeight)
      break
    }
    case 'fullscreen':
      if(document.fullscreenElement)document.exitFullscreen()
      else if(document.fullscreenEnabled)document.documentElement.requestFullscreen().catch(()=>{})
      break
    default:return false
  }
  return true
}
dialog.addEventListener('close',()=>{
  if(!tray||dialog.open)return
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})
  if(catalog.resume()){tray=0;return}
  const [route,key]=location.hash.slice(1).split('/')
  if(route==='books'||(!route&&!selection)){
    const page=tray
    const offset=window.scrollY
    render()
    window.scrollTo(0,offset)
    if(key&&key!=='saved'&&byPhoto(page).id===key) {
      const tile=$(`.pageTile[data-action="scan:${page}"]`)
      tile?.scrollIntoView({block:'nearest'})
      tile?.focus({preventScroll:true})
    }
  }
  tray=0
})
window.addEventListener('resize',()=>{
  if(!inViewer())return
  if($('.paper')&&document.querySelectorAll('.paper').length!==stepIds().length)pageViewer(tray,false,true)
  else arrangePages()
  centerStrip()
})
window.addEventListener('keydown',e=>{
  if(!inViewer()||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('input, select, textarea'))return
  const act={ArrowLeft:'prevScan',ArrowRight:'nextScan',b:'bookmark',d:'spread',r:'rotate',t:'strip',f:'fullscreen',w:'magnify','=':'enlarge','+':'enlarge','-':'shrink'}[e.key]
  if(act){e.preventDefault();bookAction(act)}
})
