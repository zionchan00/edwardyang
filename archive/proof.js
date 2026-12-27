// Proofing is a view of the same page shards and append-only overlay as the reader.
;(() => {
  const languages = { en: 'English', zh: 'Mandarin' }
  const drafts = new Map()
  let mode = 'en', queue = 'pending', size = 1.16, split = 37, stackedSplit = 33
  let dispose, busy = false, generation = 0
  const key = (id, l) => 'unit_' + l + '_verified:' + id
  const approved = (id, l, pid) => humanEdits[key(id,l)]?.verified ??
    (humanEdits['page_' + l + '_verified:' + pid]?.verified || humanEdits['page_verified:' + pid]?.verified || false)
  const langs = () => mode === 'both' ? ['en','zh'] : [mode]
  const done = (id, pid) => langs().every(l => approved(id,l,pid))
  const field = (u,l) => humanEdits['trans:'+u.unit_id]?.[l+'_text'] ?? u[l+'_text'] ?? ''
  const draftKey = (u,l) => u.unit_id + ':' + l
  const value = (u,l) => drafts.get(draftKey(u,l)) ?? field(u,l)
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v))
  const label = p => (p.printed_folio ? 'p. ' + p.printed_folio : (p.page_role||'Page').replaceAll('_',' '))
  const btn = (action, text, cls='', options='') =>
    `<button type="button" class="${cls}" data-proof="${action}" ${options}>${text}</button>`
  const option = (v,t,active) => `<option value="${esc(v)}"${active===v?' selected':''}>${esc(t)}</option>`
  const empty = s => !s ? '<i>Omitted</i>' : esc(s)
  const prose = text => {
    if (!text) return empty(text)
    // Display-only breaks. Keep the actual OCR and the editor value unmodified.
    let n=0
    const breaks = typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(text), p=>p.segment)
      : text.split(/(?<=[。！？])|(?<=[.!?])(?=\s)/)
    return breaks.map(s=>{
      n+=s.length
      if(n<370 || /(?:\b(?:Mrs?|Dr|St|No|pp?)|\b[A-Z])\.\s*$/i.test(s)) return esc(s)
      n=0
      return esc(s)+'<br><br>'
    }).join('')
  }
  function differences(items) {
    if (!items.length) return ''
    const diffs = items.map(d=>{
      const left=d.gemini||'', right=d.claude||''
      if(d.kind==='extra_block'||Math.max(left.length,right.length)>100)
        return `<details class="pf-macro"><summary>Long passage · ${left.length} / ${right.length} characters</summary>
          <h4>First reading</h4><p>${prose(left)}</p><h4>Second reading</h4><p>${prose(right)}</p></details>`
      return `<div class="pf-micro">${esc(d.left_ctx||'')}<del>${empty(left)}</del> ⇄ <ins>${empty(right)}</ins>${esc(d.right_ctx||'')}</div>`
    }).join('')
    return `<details class="pf-diffs" ${queue==='diffs'?'open':''}><summary>OCR differences · ${items.length}</summary>
      <p class="fine">Compare the two transcriptions against the scan. <del>First reading</del> ⇄ <ins>Second reading</ins></p>${diffs}</details>`
  }
  function grow(el) {
    el.style.height='auto'
    el.style.height=el.scrollHeight+3+'px'
  }
  window.addEventListener('beforeunload',e=>{
    if (drafts.size || busy) { e.preventDefault(); e.returnValue='' }
  })

  window.openProof = async (node,bookId,pageId,unitId) => {
    dispose?.()
    const serial = ++generation
    const current = () => serial===generation && node.isConnected
    const book=volume(bookId)||books[0]
    const get = q=>node.querySelector(q)
    const all = q=>Array.from(node.querySelectorAll(q))
    const route = p => 'proof/'+book.id+(p?'/'+p.page_id:'')
    node.innerHTML='<p class="fine spaced" role="status">Opening the review queue…</p>'
    async function shard(name){
      try {
        return await edition(name)
      } catch (error) {
        if(current()){
          node.innerHTML='<p class="warn spaced" role="alert">'+esc(error.message)+'</p><div class="flex spaced">'+
            btn('retry','Try again','btn primary')+'<a class="inline" href="#books">Return to books</a></div>'
          get('[data-proof=retry]').onclick=()=>window.openProof(node,bookId,pageId,unitId)
        }
        return null
      }
    }
    const index = await shard('review_index')
    if (!current()||!index) return
    // Archive gap notices have no photographed text to attest.
    const meta = index.ocr_meta.pages.filter(p=>p.assigned_book===book.corpus)
      .map(p=>({...p, unit_ids:p.unit_ids.filter(id=>!id.endsWith('_hiatus'))}))
    const byPage = new Map(meta.map(p=>[p.page_id,p]))
    const order = index.aligned_by_book[book.corpus]
    const pages = order?.length ? order.map(p=>byPage.get(p.page_id)).filter(Boolean) : meta
    const pagesOf = new Map()
    for(const p of pages) for (const id of p.unit_ids) {
      if (!pagesOf.has(id)) pagesOf.set(id,[])
      pagesOf.get(id).push(p)
    }
    const pending = p=>p.unit_ids.some(id=>!done(id,p.page_id))
    const options = {
      pending:['Needs review',pages.filter(pending)],
      all:['All pages',pages],
      diffs:['OCR differences',pages.filter(p=>p.disputed_chars || p.sample_diffs?.length)],
      joins:['Across pages',pages.filter(p=>p.unit_ids.some(id=>pagesOf.get(id).length>1))]
    }
    const requested=byPage.get(pageId)
    if(requested&&!options[queue][1].includes(requested)) queue='all'
    const list=options[queue][1]
    const page=requested||list[0]
    const pos=list.indexOf(page)
    const pid=page?.page_id
    const prev=list[pos-1], next=list[pos+1]
    const deck = `<div class="pf-nav">
      <div class="pf-book"><h1>Proofing</h1>
        <select aria-label="Volume" data-pick="book">${books.map(b=>option(b.id,b.name,book.id)).join('')}</select>
      </div>
      <div class="pf-controls">
        <select aria-label="Reviewer language" data-pick="mode">
          ${option('en','EN · I read English',mode)}${option('zh','ZH · I read Mandarin',mode)}${option('both','Both · Bilingual',mode)}
        </select>
        <select aria-label="Review queue" data-pick="queue">
          ${Object.entries(options).map(([id,[name,items]])=>option(id,name+' · '+items.length,queue)).join('')}
        </select>
        ${pid?button('organize:'+pid,'Organize page','inline'):''}
        <a href="#review" class="inline" aria-label="History and export"><span>History &amp; </span>export</a>
      </div>
    </div>`
    node.onchange=e=>{
      const kind=e.target.dataset.pick, val=e.target.value
      if(kind==='book'){queue='pending'; go('proof/'+val)}
      if(kind==='queue'){queue=val; go(route())}
      if(kind==='mode'){
        mode=val
        if(page && (queue!=='pending'||pending(page))) go(route(page))
        else go(route())
      }
      if(kind==='page')go(route(byPage.get(val)))
    }
    if(!page){
      node.innerHTML=deck+`<div class="pf-finish"><h2>${queue==='pending'?'Review complete':'No matching pages'}</h2>
        <p>Choose All pages to check this volume or undo an approval.</p></div>`
      return
    }
    const detail=await shard('rapid_page/'+pid)
    if (!current()||!detail) return
    const items=detail.matched_units.filter(m=>m.unit.role!=='archive_hiatus')
    const diffs=detail.double_key_metrics?.dispute_windows||[]
    const complete=i=>done(items[i].unit.unit_id,pid)
    const start=items.findIndex(m=>m.unit.unit_id===unitId)
    let shown=start>=0&&complete(start) || items.length>0&&items.every((m,i)=>complete(i))
    let active=start>=0?start:Math.max(0,items.findIndex((m,i)=>!complete(i)))
    node.innerHTML=deck+`<div class="pf-tools">
      <div class="pf-paging">
        ${btn('prev',icon('left',16),'','aria-label="Previous page" title="Previous page (K)" '+(prev?'':'disabled'))}
        <select aria-label="Page in queue" data-pick="page">${list.map((p,i)=>option(p.page_id,(i+1)+' / '+list.length+' · '+label(p),pid)).join('')}</select>
        ${btn('next',icon('right',16),'','aria-label="Next page" title="Next page (J)" '+(next?'':'disabled'))}
      </div>
      <span class="pf-count micro" aria-live="polite"></span>
      <div class="pf-controls">
        ${btn('show','','inline')}
        ${btn('smaller','A−','','aria-label="Smaller text"')}${btn('larger','A+','','aria-label="Larger text"')}
      </div>
    </div>
    <div class="pf-split">
      <aside class="pf-scan" aria-label="Page scan">
        <div class="pf-pan" tabindex="0"><div class="pf-stage">
          <div class="pf-sheet"><img alt="${esc(book.name)} · ${esc(label(page))}" draggable="false"><span hidden></span></div>
        </div></div>
        <div class="pf-zoom">
          <span class="micro">${esc(pid)}</span>
          ${btn('minus',icon('minus',14),'','aria-label="Zoom out"')}
          ${btn('fit','Fit')}${btn('plus',icon('plus',14),'','aria-label="Zoom in"')}
          ${btn('focus','Focus','','title="Frame the active excerpt"')}
        </div>
      </aside>
      <div class="pf-divider" role="separator" tabindex="0" aria-label="Resize scan pane" aria-valuemin="22" aria-valuemax="62" title="Drag or use arrow keys. Double-click to reset."></div>
      <div class="pf-list" role="region" aria-label="Excerpts for review" tabindex="0">
        ${differences(diffs)}<div class="pf-stack"></div><div class="pf-finish"></div>
      </div>
    </div>`
    const pan=get('.pf-pan'), sheet=get('.pf-sheet'), stage=get('.pf-stage'), mark=get('.pf-sheet span')
    const img=get('.pf-sheet img'), stack=get('.pf-stack'), divider=get('.pf-divider')
    const resizeText=()=>all('textarea').forEach(grow)
    function editor(u,l,i){
      const name=languages[l], ok=approved(u.unit_id,l,pid)
      const unsaved=drafts.has(draftKey(u,l))
      return `<div class="pf-field" data-lang="${l}">
        <label for="pf-${i}-${l}">${name} ${ok?'<span class="status ok">Approved</span>':''}</label>
        <textarea id="pf-${i}-${l}" lang="${l==='en'?'en':book.corpus==='book2_singapore_yellow_2011'?'zh-Hans':'zh-Hant'}" rows="1" ${ok?'readonly':''}></textarea>
        <div class="pf-actions">
          ${ok?btn('undo','Undo '+name+' approval','inline'):btn('approve','✓ Approve '+name,'btn primary','title="Save and approve '+name+' only (Ctrl or ⌘ + Enter)"')}
          ${ok?'':btn('save','Save edit','btn',unsaved?'':'hidden')+btn('reset','Revert','inline',unsaved?'':'hidden')}
        </div>
      </div>`
    }
    function card(m,i){
      const u=m.unit
      const others=pagesOf.get(u.unit_id)?.filter(p=>p!==page)||[]
      const work=organization.owner(m.work_id,u.unit_id)
      const title=workTitle(work)||m.work_title
      return `<section class="pf-card" data-index="${i}" tabindex="-1" ${complete(i)&&!shown?'hidden':''}>
        <div class="pf-heading"><span class="micro">${String(i+1).padStart(2,'0')} · ${esc(u.role.replaceAll('_',' '))}</span>
          <a href="#work/${esc(work)}/${esc(u.unit_id)}" title="Read in context">${esc(title)} ↗</a>
        </div>
        ${u.lang==='en'?'<div class="pf-printed">Printed in English on scan</div>':''}
        ${others.length?`<p class="fine">Continues across pages · ${others.map(p=>`<a class="inline" href="#${route(p)}/${esc(u.unit_id)}">${esc(label(p))} ↗</a>`).join(' ')}</p>`:''}
        <div class="pf-pair">
          <div class="pf-inline-crop">${m.bbox_1000?btn('focus','<canvas></canvas><span>'+(humanEdits['crop:'+pid+':'+m.block_index]?.bbox_1000?'Saved crop':'Approximate crop')+' ↗</span>' ,'pf-crop','aria-label="Focus excerpt '+(i+1)+' on the scan"'):'<span class="fine">Full page</span>'}
            ${btn('adjust','Adjust crop','inline')}
          </div>
          <div class="pf-editors">
            ${langs().map(l=>editor(u,l,i)).join('')}
            ${mode==='en'&&u.lang!=='en'?`<details><summary>Chinese reference</summary><p lang="zh">${esc(field(u,'zh'))}</p></details>`:''}
          </div>
        </div>
      </section>`
    }
    const cards=()=>all('.pf-card')
    function updateCount(){
      const n=items.filter((m,i)=>complete(i)).length
      get('.pf-count').textContent=(items.length-n)+' of '+items.length+' left on page'
      const toggle=get('[data-proof=show]')
      toggle.hidden=!n
      toggle.textContent=shown?'Hide approved':'Show '+n+' approved / Undo'
      get('.pf-list .pf-finish').innerHTML=items.length>n?'':`<h3>${n?'Page complete':'No text to review'}</h3>
        ${next?btn('next','Next page '+icon('right'),'btn primary'):btn('all','See all pages','btn')}`
      const nPending=pages.filter(pending).length
      get('[data-pick=queue] option[value=pending]').textContent='Needs review · '+nPending
    }

    // One decoded image supplies both the left pane and every inline crop.
    let zoom=1, focus=true, point=[.5,.5], master=false
    const fast=media(page.fast_page_webp||detail.fast_page_webp)
    const full=media(page.page_webp||detail.page_webp)
    function drawCrops(){
      if(!img.naturalWidth)return
      for (const cv of all('.pf-crop canvas')){
        const [top,left,bottom,right]=items[cv.closest('.pf-card').dataset.index].bbox_1000
        const x=img.naturalWidth/1000, y=img.naturalHeight/1000
        const w=Math.max(1,(right-left)*x), h=Math.max(1,(bottom-top)*y)
        const ratio=Math.min(1,850/w,1200/h)
        cv.width=Math.ceil(w*ratio);cv.height=Math.ceil(h*ratio)
        cv.getContext('2d').drawImage(img,left*x,top*y,w,h,0,0,cv.width,cv.height)
      }
    }
    function paint(){
      if(!current()||!img.naturalWidth)return
      const w=pan.clientWidth, h=pan.clientHeight
      if(!w||!h)return
      const ratio=img.naturalHeight/img.naturalWidth
      const base=Math.max(1,Math.min(w-26,(h-26)/ratio))
      const box=items[active]?.bbox_1000
      mark.hidden=!box
      if(box){
        const [y,x,y2,x2]=box
        const bw=(x2-x)/1000, bh=(y2-y)/1000
        mark.style.cssText=`left:${x/10}%;top:${y/10}%;width:${bw*100}%;height:${bh*100}%`
        if(focus){
          point=[(x+x2)/2000,(y+y2)/2000]
          zoom=clamp(Math.min((w-42)/bw,(h-42)/ratio/bh)/base,1,6)
        }
      }else if(focus){ zoom=1; point=[.5,.5] }
      get('[data-proof=minus]').disabled=zoom<=1
      get('[data-proof=plus]').disabled=zoom>=10
      get('[data-proof=focus]').disabled=!box
      const W=base*zoom,H=W*ratio
      stage.style.width=Math.max(w,W+26)+'px'
      stage.style.height=Math.max(h,H+26)+'px'
      sheet.style.width=W+'px'
      sheet.style.height=H+'px'
      pan.scrollTo((point[0]-.5)*W+(stage.offsetWidth-w)/2,(point[1]-.5)*H+(stage.offsetHeight-h)/2)
      if(!master&&zoom>1.15&&fast!==full){
        master=true
        const hi=new Image()
        hi.onload=()=>{ if(current())img.src=full }
        hi.onerror=()=>{ if(current())notify('Full resolution unavailable. Showing the preview.') }
        hi.src=full
      }
    }
    // Keep a deep-linked excerpt stationary when the preview or sharper scan decodes.
    function preserveExcerpt(fn){
      const card=cards()[active],list=get('.pf-list')
      const y=card?.getBoundingClientRect().top
      const visible=y!=null&&y>=list.getBoundingClientRect().top-6&&y<list.getBoundingClientRect().bottom
      fn()
      if(visible)list.scrollTop+=card.getBoundingClientRect().top-y
    }
    img.onload=()=>{if(current())preserveExcerpt(()=>{drawCrops();paint()})}
    img.onerror=()=>{ if(current())notify('Scan unavailable. Check the local image files.') }
    function activate(i,move=false) {
      const list=cards()
      active=i
      list.forEach((card,k)=>card.classList.toggle('pf-active',k===i))
      focus=true
      paint()
      if(move && list[i]&&!list[i].hidden){
        list[i].focus({preventScroll:true})
        const panel=get('.pf-list')
        panel.scrollTop+=list[i].getBoundingClientRect().top-panel.getBoundingClientRect().top
      }
    }
    function buildCards(){
      stack.innerHTML=items.map(card).join('')
      // Assign values directly to retain any leading newlines in the transcription.
      for(const area of all('textarea')){
        const u=items[area.closest('.pf-card').dataset.index].unit
        area.value=value(u,area.closest('.pf-field').dataset.lang)
      }
      updateCount()
      resizeText()
      drawCrops()
    }
    const vertical=()=>window.innerWidth<800
    function dimensions(){
      if(!current()){ observer.disconnect(); return }
      node.style.setProperty('--pf-top',document.querySelector('header').offsetHeight+'px')
      node.style.setProperty('--pf-font',size+'rem')
      const tall=vertical(), pct=tall?stackedSplit:split
      node.style.setProperty('--pf-split',pct+'%')
      divider.setAttribute('aria-valuenow',Math.round(pct))
      divider.setAttribute('aria-orientation',tall?'horizontal':'vertical')
      resizeText()
      paint()
    }
    const observer=new ResizeObserver(()=>preserveExcerpt(dimensions))
    dimensions()
    buildCards()
    activate(active,start>0)
    img.src=fast
    observer.observe(document.querySelector('header'))
    observer.observe(get('.pf-split'))
    dispose=()=>observer.disconnect()
    function drag(el,begin,move){
      el.onpointerdown=e=>{
        if(e.button!==0||el===pan&&e.pointerType==='touch')return
        el.setPointerCapture(e.pointerId)
        const origin=begin()
        el.onpointermove=ev=>move(origin,ev.clientX-e.clientX,ev.clientY-e.clientY)
        el.onlostpointercapture=()=>{el.onpointermove=null}
      }
    }
    drag(pan,()=>[pan.scrollLeft,pan.scrollTop],([x,y],dx,dy)=>{
      focus=false
      pan.scrollTo(x-dx,y-dy)
    })
    const percentage=()=>vertical()?stackedSplit:split
    function setSplit(v){
      if(vertical())stackedSplit=clamp(v,22,62)
      else split=clamp(v,22,62)
      dimensions()
    }
    drag(divider,percentage,(pct,x,y)=>{
      const area=get('.pf-split')
      setSplit(pct+100*(vertical()?y/area.clientHeight:x/area.clientWidth))
    })
    divider.ondblclick=()=>setSplit(vertical()?33:37)
    divider.onkeydown=e=>{
      const d={ArrowLeft:-2,ArrowUp:-2,ArrowRight:2,ArrowDown:2}[e.key]
      if(d){e.preventDefault();setSplit(percentage()+d)}
    }
    stack.onfocusin=e=>{
      const row=e.target.closest('.pf-card')
      if(row&&(!focus||active!==+row.dataset.index))activate(+row.dataset.index)
    }
    stack.oninput=e=>{
      const el=e.target, fieldEl=el.closest('.pf-field')
      if(!fieldEl)return
      const u=items[el.closest('.pf-card').dataset.index].unit,l=fieldEl.dataset.lang
      const dirty=el.value!==field(u,l)
      if(dirty)drafts.set(draftKey(u,l),el.value)
      else drafts.delete(draftKey(u,l))
      fieldEl.querySelectorAll('[data-proof=save],[data-proof=reset]').forEach(b=>b.hidden=!dirty)
      grow(el)
    }
    stack.onkeydown=e=>{
      if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&e.target.matches('textarea:not([readonly])')){
        e.preventDefault()
        e.target.closest('.pf-field').querySelector('[data-proof=approve]').click()
      }
    }
    async function change(i,l,cmd){
      if(busy)return
      const u=items[i].unit,id=u.unit_id,k=draftKey(u,l)
      if(cmd==='reset'){
        drafts.delete(k)
        const el=cards()[i].querySelector('[data-lang='+l+'] textarea')
        el.value=field(u,l)
        el.dispatchEvent(new Event('input',{bubbles:true}))
        el.focus()
        return
      }
      const entries=[]
      if(drafts.has(k)&&cmd!=='undo'){
        if(!value(u,l).trim()){notify('Enter the wording before saving.');return}
        // Only this field changed. A different reviewer may have edited the other language.
        entries.push({target_key:'trans:'+id,[l+'_text']:value(u,l)})
      }
      if(cmd!=='save')entries.push({target_key:key(id,l),verified:cmd==='approve'})
      if(!entries.length)return
      busy=true
      stack.inert=true
      try{
        await saveEdits(entries)
        if(cmd!=='undo')drafts.delete(k)
        if(!current())return
        stack.inert=false
        const hide=cmd==='approve'&&complete(i)
        if(hide)shown=false
        if(cmd==='undo')shown=false
        buildCards()
        if(hide){
          const upcoming=items.findIndex((m,k)=>k>i&&!complete(k))
          const target=upcoming>=0?upcoming:items.findIndex((m,k)=>!complete(k))
          if(target>=0)activate(target,true)
          else{
            activate(-1)
            const action=get('.pf-list .pf-finish button')
            action?.focus({preventScroll:true})
            get('.pf-list').scrollTop=0
          }
        }else activate(i,true)
        const feedback = cmd==='undo'?'Approval undone':cmd==='save'?'Edit saved':languages[l]+' approved'
        notify(typeof portable!=='undefined'&&portable&&volatile
          ? feedback+' in this tab. Export your review log before closing.'
          : feedback)
      }catch(error){
        notify(error.message||'Could not save. Your wording is still here.')
      }finally{
        busy=false
        stack.inert=false
      }
    }
    // The crop is a reversible annotation in upright page coordinates. Never rewrite the scan.
    function adjustCrop(i) {
      const m=items[i], key='crop:'+pid+':'+m.block_index
      const original=m.original_box===undefined ? m.bbox_1000 : m.original_box
      const modal=document.createElement('dialog')
      modal.className='pf-adjust'
      modal.setAttribute('aria-labelledby','pf-adjust-title')
      modal.innerHTML=`<div class="pf-adjust-top">
        <h3 id="pf-adjust-title">Adjust crop · excerpt ${i+1}</h3>
        <p class="fine" role="status">Drag a rectangle around the text on the full page.</p>
      </div>
      <div class="pf-frame"><div><img alt="${esc(pid)}" draggable="false"><span></span></div></div>
      <div class="pf-coords">${['Top','Left','Bottom','Right'].map(name=>
        `<label>${name}<input type="number" min="0" max="1000" step="any" aria-label="${name} edge out of 1000"></label>`
      ).join('')}</div>
      <div class="pf-adjust-bar">
        ${btn('restore','Restore original','inline',humanEdits[key]?.bbox_1000?'':'hidden')}
        ${btn('cancel','Cancel','btn')}${btn('save','Save crop','btn primary','disabled')}
      </div>`
      node.append(modal)
      const frame=modal.querySelector('.pf-frame div'), photo=frame.querySelector('img'), rect=frame.querySelector('span')
      const inputs=[...modal.querySelectorAll('input')], status=modal.querySelector('p')
      const save=modal.querySelector('[data-proof=save]')
      let box=m.bbox_1000, start, pointer
      function preview(next,fromInputs=false){
        box=next
        if(!fromInputs)inputs.forEach((el,n)=>el.value=box?.[n]??'')
        const [y,x,t,r]=box||[]
        const valid=y>=0&&x>=0&&t<=1000&&r<=1000&&t-y>=1&&r-x>=1
        save.disabled=!valid || JSON.stringify(box)===JSON.stringify(m.bbox_1000)
        rect.hidden=!valid
        if(valid)rect.style.cssText=`left:${x/10}%;top:${y/10}%;width:${(r-x)/10}%;height:${(t-y)/10}%`
        if(fromInputs)status.textContent=valid?'Edges are measured in thousandths of this page.':'Check the bounds. Top and left must precede bottom and right (0–1000).'
      }
      preview(box)
      modal.oninput=()=>preview(inputs.map(el=>el.valueAsNumber),true)
      modal.onclose=()=>modal.remove()
      modal.onkeydown=e=>e.stopPropagation()
      modal.oncancel=e=>{ if(busy)e.preventDefault() }
      modal.showModal()
      photo.src=img.currentSrc||fast
      photo.onerror=()=>status.textContent='This scan could not be loaded.'
      const coords=e=>{
        const b=photo.getBoundingClientRect()
        return [Math.round(clamp((e.clientY-b.top)/b.height,0,1)*1000),
          Math.round(clamp((e.clientX-b.left)/b.width,0,1)*1000)]
      }
      frame.onpointerdown=e=>{
        if(e.button!==0||!e.isPrimary||busy||!photo.naturalWidth)return
        frame.setPointerCapture(e.pointerId)
        pointer=e.pointerId
        start=coords(e)
      }
      frame.onpointermove=e=>{
        if(e.pointerId!==pointer)return
        const [y,x]=start,[t,r]=coords(e)
        preview([Math.min(y,t),Math.min(x,r),Math.max(y,t),Math.max(x,r)])
      }
      frame.onlostpointercapture=()=>{pointer=null}
      modal.onclick=async e=>{
        e.stopPropagation()
        const cmd=e.target.closest('[data-proof]')?.dataset.proof
        if(!cmd||busy)return
        if(cmd==='cancel'){modal.close();return}
        if(cmd==='save'&&save.disabled)return
        const annotation=cmd==='restore'?null:box
        try{
          busy=true
          modal.inert=true
          await saveEdits([{target_key:key,bbox_1000:annotation}])
          if(!current())return
          m.original_box=original
          m.bbox_1000=annotation??original
          modal.close()
          buildCards()
          activate(i,true)
          notify(typeof portable!=='undefined'&&portable&&volatile?'Export your review log before closing this tab.':annotation?'Crop saved':'Original crop restored')
        }catch(error){
          status.textContent=error.message||'Could not save this crop. Try again.'
        }finally{
          busy=false
          modal.inert=false
        }
      }
    }
    node.onkeydown=e=>{
      if(e.metaKey||e.altKey||e.ctrlKey||e.target.matches('select, input, textarea'))return
      if(e.key==='j'&&next)go(route(next))
      if(e.key==='k'&&prev)go(route(prev))
    }
    node.onclick=e=>{
      const row=e.target.closest('.pf-card'), i=row?+row.dataset.index:active
      if(row&&(!focus||i!==active))activate(i)
      const cmd=e.target.closest('[data-proof]')?.dataset.proof
      if(!cmd)return
      switch(cmd){
        case 'prev':if(prev)go(route(prev));break
        case 'next':if(next)go(route(next));break
        case 'all':queue='all';go(route(page));break
        case 'show':
          shown=!shown
          buildCards()
          activate(active<0||cards()[active]?.hidden?cards().findIndex(c=>!c.hidden):active)
          break
        case 'smaller':case 'larger':
          size=clamp(size+(cmd==='larger' ? 0.1 : -0.1),1.05,2)
          dimensions();break
        case 'adjust':adjustCrop(i);break
        case 'focus':activate(i);break
        case 'fit':focus=false;zoom=1;paint();break
        case 'plus':case 'minus':
          focus=false
          point=[.5+(pan.scrollLeft-(stage.offsetWidth-pan.clientWidth)/2)/(sheet.offsetWidth||1),
            .5+(pan.scrollTop-(stage.offsetHeight-pan.clientHeight)/2)/(sheet.offsetHeight||1)]
          zoom=clamp(zoom*(cmd==='plus'?1.4:1/1.4),1,10)
          paint();break
        case 'approve':case 'undo':case 'save':case 'reset':
          change(i,e.target.closest('.pf-field').dataset.lang,cmd);break
      }
    }
  }
})()
