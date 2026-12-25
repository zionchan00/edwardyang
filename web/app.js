/* Edward Yang Archival Digital Edition — Turbo Sharded Client, Progressive Pyramid, ⌘K FTS5 Search & 0ms Optimistic Review */
(function () {
  const BOOK_LABELS = {
    book5_cinedossier: 'Book 5 · 《電影檔案 CINEDOSSIER：楊德昌》',
    book1a_retrospective_2023: 'Book 1A · 《一一重構：楊德昌》回顧展圖錄 (2023)',
    book1b_selected_writings: 'Book 1B · 《楊德昌文稿選輯》Selected Writings',
    book2_singapore_yellow_2011: 'Book 2 · 《杨德昌回顾影展》In His Time (2011)',
    book3_hkiff_one_and_only: 'Book 3 · 《一一重現：楊德昌》One and Only (2007)',
    book4_revisited_red: 'Book 4 · 《再見楊德昌》Edward Yang Revisited',
    tfai_brochure_or_sketch: 'Brochure · TFAI Special Exhibition & Sketches',
    outliers_non_book: 'Outliers · Non-Book Captures'
  };

  const state = {
    initData: null,
    books: [],
    catalog: null,
    ocrMeta: null,
    seamsIndex: [],
    goldCer: {},
    humanEdits: {},
    worksCache: {},           // work_id -> full work payload
    worksInflight: {},        // work_id -> Promise
    rapidPageCache: {},       // page_id -> pre-joined rapid_page payload
    rapidInflight: {},        // page_id -> Promise
    preloadCache: {},         // url -> HTMLImageElement
    pendingSaves: 0,

    currentBookId: null,
    currentWorkId: null,
    highlightUnitId: null,
    langMode: 'parallel',     // 'zh' | 'en' | 'parallel'
    viewMode: 'reader',       // 'reader' | 'rapid' | 'disputes' | 'catalog'
    reviewerLang: localStorage.getItem('ey_reviewer_lang') || 'en', // 'en' | 'zh' | 'both'
    rapidFilter: 'book_attention', // 'book_attention' | 'ocr_disputes' | 'book_seq' | 'all_attention' | 'seams'
    rapidIdx: 0,
    rapidZoom: 100,
    rapidFullSpread: false,
    rapidLeftPct: Math.min(72, Math.max(22, Number(localStorage.getItem('ey_rapid_split_pct')) || 38)),
    rapidCollapseLeft: false,
    rapidFontSizeRem: Math.min(1.4, Math.max(0.88, Number(localStorage.getItem('ey_rapid_font_rem')) || 1.06)),
    rapidInlineCrops: localStorage.getItem('ey_rapid_inline_crops') !== '0',
    rapidAutoFollow: localStorage.getItem('ey_rapid_auto_follow') !== '0',
    rapidShowApproved: false,
    rapidActiveUnitId: null,
    sorterBookFilter: 'book5_cinedossier',
    sorterReverse1B: true,

    selectedUnit: null,
    selectedPageId: null,
    drawerOpen: false,
    showFullSpread: false,
    zoomPct: 100,
    drawerFastUrl: '',
    drawerMasterUrl: '',

    searchOpen: false,
    searchResults: [],
    searchActiveIdx: 0,
    searchTimer: null
  };

  const els = {
    bookSelect: document.getElementById('book-selector'),
    statusLabel: document.getElementById('edition-status-label'),
    workspace: document.getElementById('main-workspace'),
    tocRail: document.getElementById('left-toc-rail'),
    coverageCard: document.getElementById('book-coverage-card'),
    tocContainer: document.getElementById('toc-items-container'),
    stageContent: document.getElementById('stage-content'),
    drawer: document.getElementById('right-scan-drawer'),
    drawerTitle: document.getElementById('drawer-scan-title'),
    drawerTierPill: document.getElementById('drawer-tier-pill'),
    drawerImg: document.getElementById('drawer-scan-img'),
    drawerBody: document.getElementById('drawer-inspector-body'),
    btnFullSpread: document.getElementById('btn-toggle-full-spread'),
    btnZoomIn: document.getElementById('btn-zoom-in'),
    btnZoomOut: document.getElementById('btn-zoom-out'),
    btnZoomReset: document.getElementById('btn-zoom-reset'),
    btnCloseDrawer: document.getElementById('btn-close-drawer'),

    btnOpenSearch: document.getElementById('btn-open-search'),
    searchModal: document.getElementById('search-modal'),
    searchInput: document.getElementById('search-input'),
    searchBookFilter: document.getElementById('search-book-filter'),
    searchMetaBar: document.getElementById('search-meta-bar'),
    searchResultsList: document.getElementById('search-results-list'),
    btnCloseSearch: document.getElementById('btn-close-search')
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightQueryHtml(str, q) {
    const safe = escapeHtml(str);
    if (!q || !q.trim()) return safe;
    const escapedQ = escapeHtml(q.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return safe.replace(new RegExp(`(${escapedQ})`, 'gi'), '<mark class="search-hl">$1</mark>');
    } catch (_) {
      return safe;
    }
  }

  function formatDiplomaticHtml(str) {
    let safe = escapeHtml(str);
    safe = safe.replace(/&lt;del&gt;([\s\S]*?)&lt;\/del&gt;/g, '<del style="color: var(--accent-vermilion); opacity: 0.78;">$1</del>');
    safe = safe.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    safe = safe.replace(/\[\?\]/g, '<mark style="background: var(--tier-amber-bg); color: var(--tier-amber); padding: 0 3px;">[?]</mark>');
    return safe;
  }

  const EN_ABBREV_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|No|Vol|Fig|Jr|Sr|vs|etc|al|approx|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec|p|pp|ed|eds|trans|dir|ca|cf|e\.g|i\.e|U\.S|U\.K|[A-Z])\.$/;

  function detectMostlyCjk(str) {
    if (!str) return false;
    const cjk = (str.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
    return cjk > Math.max(12, str.length * 0.18);
  }

  function splitLongUnbrokenParagraph(para, isCjk) {
    if (para.includes('\n')) return [para];
    if (isCjk) {
      if (para.length <= 460) return [para];
      const chunks = [];
      let start = 0;
      const target = 280;
      const minTail = 95;
      for (let i = 0; i < para.length; i++) {
        const ch = para[i];
        if (ch === '。' || ch === '！' || ch === '？') {
          let end = i + 1;
          while (end < para.length && '」』”’）)】'.includes(para[end])) end++;
          if (end - start >= target && para.length - end >= minTail) {
            chunks.push(para.slice(start, end).trim());
            start = end;
            i = end - 1;
          }
        }
      }
      if (start < para.length) {
        const rem = para.slice(start).trim();
        if (rem) chunks.push(rem);
      }
      return chunks.length ? chunks : [para];
    }

    // Latin / English long monologue splitting
    if (para.length <= 900) return [para];
    const chunks = [];
    let start = 0;
    const target = 520;
    const minTail = 160;
    const boundaryRe = /[.!?]["”’')\]]*\s+(?=[A-Z“"‘'0-9])/g;
    let match;
    while ((match = boundaryRe.exec(para)) !== null) {
      const punctEnd = match.index + match[0].trimEnd().length;
      const nextStart = match.index + match[0].length;
      const prefix = para.slice(Math.max(start, punctEnd - 14), punctEnd);
      if (EN_ABBREV_RE.test(prefix)) continue;
      if (punctEnd - start >= target && para.length - nextStart >= minTail) {
        chunks.push(para.slice(start, punctEnd).trim());
        start = nextStart;
      }
    }
    if (start < para.length) {
      const rem = para.slice(start).trim();
      if (rem) chunks.push(rem);
    }
    return chunks.length ? chunks : [para];
  }

  function formatReadableProseHtml(rawText, langHint, role) {
    const clean = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!clean) return '';
    const isCjk = langHint === 'zh' ? detectMostlyCjk(clean) : (langHint === 'en' ? false : detectMostlyCjk(clean));
    const canSplitLong = !role || ['paragraph', 'qa_answer', 'pull_quote', 'manuscript_diplomatic', 'extra_block'].includes(role);
    const rawParas = clean.split(/\n{2,}/);
    const finalParas = [];
    rawParas.forEach((rp) => {
      const trimmed = rp.trim();
      if (!trimmed) return;
      if (canSplitLong) {
        splitLongUnbrokenParagraph(trimmed, isCjk).forEach((sp) => finalParas.push(sp));
      } else {
        finalParas.push(trimmed);
      }
    });
    return finalParas.map((p) => `<p class="prose-para">${formatDiplomaticHtml(p)}</p>`).join('');
  }

  function countWordsOrChars(txt) {
    const s = String(txt || '').trim();
    if (!s) return '0 chars';
    if (detectMostlyCjk(s)) return `${s.replace(/\s+/g, '').length.toLocaleString()} CJK chars`;
    const words = s.split(/\s+/).filter(Boolean).length;
    return `${words.toLocaleString()} words (${s.length.toLocaleString()} chars)`;
  }

  function renderDisputeWindowsHtml(disputes, opts) {
    const options = Object.assign({ interactive: false, maxMicro: 20 }, opts || {});
    if (!disputes || !disputes.length) {
      return `<div style="color:var(--tier-green); font-family:var(--font-mono); font-size:0.74rem; margin-bottom:0.65rem;">✓ 100.00% consensus on substantive characters</div>`;
    }
    const micro = [];
    const macro = [];
    disputes.forEach((d, idx) => {
      const maxLen = Math.max((d.gemini || '').length, (d.claude || '').length);
      if (d.kind === 'extra_block' || maxLen > 100) {
        macro.push({ d, idx });
      } else {
        micro.push({ d, idx });
      }
    });

    let html = '';
    if (micro.length) {
      html += micro.slice(0, options.maxMicro).map(({ d, idx }) => {
        const pickBtns = options.interactive
          ? `
            <span style="display:inline-flex; gap:0.25rem; margin-left:0.35rem; vertical-align:middle;">
              <button class="mini-pick-btn" data-didx="${idx}" data-pick-side="gemini" title="Apply Key 1 (G) reading">Use G</button>
              <button class="mini-pick-btn" data-didx="${idx}" data-pick-side="claude" title="Apply Key 2 (C) reading">Use C</button>
            </span>`
          : '';
        return `
          <div class="dispute-chip" data-didx="${idx}">
            <span class="dispute-ctx">…${escapeHtml(d.left_ctx || '')}</span><span class="diff-g">G: ${escapeHtml(d.gemini || '∅')}</span> vs <span class="diff-c">C: ${escapeHtml(d.claude || '∅')}</span><span class="dispute-ctx">${escapeHtml(d.right_ctx || '')}…</span>${pickBtns}
          </div>
        `;
      }).join('');
      if (micro.length > options.maxMicro) {
        html += `<div style="font-family:var(--font-mono); font-size:0.72rem; color:var(--ink-muted); margin-bottom:0.55rem;">+ ${micro.length - options.maxMicro} additional minor character differences on this page</div>`;
      }
    }

    if (macro.length) {
      html += macro.map(({ d, idx }) => {
        const gTxt = (d.gemini || '').trim();
        const cTxt = (d.claude || '').trim();
        const oneSided = !gTxt || !cTxt;
        const activeSide = gTxt.length >= cTxt.length ? 'Key 1 (G)' : 'Key 2 (C)';
        const activeTxt = gTxt.length >= cTxt.length ? gTxt : cTxt;
        const isCjk = detectMostlyCjk(activeTxt);
        const label = oneSided
          ? `Secondary / Background Facsimile Text (${activeSide}: ${countWordsOrChars(activeTxt)})`
          : `Extended Block Difference (G: ${countWordsOrChars(gTxt)} vs C: ${countWordsOrChars(cTxt)})`;

        let bodyInner = '';
        if (oneSided) {
          bodyInner = `
            <div style="font-family:var(--font-mono); font-size:0.72rem; color:var(--ink-secondary); margin-bottom:0.5rem;">
              One OCR pass transcribed background/marginal print (e.g. newspaper clipping or magazine facsimile) while the primary pass omitted it. Formatted text below:
            </div>
            <div class="macro-diff-prose ${isCjk ? 'is-cjk' : ''}">
              ${formatReadableProseHtml(activeTxt, isCjk ? 'zh' : 'en', 'extra_block')}
            </div>
            ${options.interactive ? `
              <div style="margin-top:0.55rem; display:flex; justify-content:flex-end;">
                <button class="icon-btn btn-append-macro-block" data-didx="${idx}">+ Append Formatted Block to Page Editor</button>
              </div>
            ` : ''}
          `;
        } else {
          bodyInner = `
            <div class="block-editor-grid">
              <div>
                <div class="rail-section-label">Key 1 (G)</div>
                <div class="macro-diff-prose ${detectMostlyCjk(gTxt) ? 'is-cjk' : ''}">${formatReadableProseHtml(gTxt, null, 'extra_block')}</div>
              </div>
              <div>
                <div class="rail-section-label">Key 2 (C)</div>
                <div class="macro-diff-prose ${detectMostlyCjk(cTxt) ? 'is-cjk' : ''}">${formatReadableProseHtml(cTxt, null, 'extra_block')}</div>
              </div>
            </div>
          `;
        }

        return `
          <details class="macro-diff-card" data-didx="${idx}">
            <summary class="macro-diff-summary">
              <span>▸ ${escapeHtml(label)}</span>
              <span style="color:var(--accent-vermilion); font-size:0.7rem;">Click to expand readable text</span>
            </summary>
            <div class="macro-diff-body">${bodyInner}</div>
          </details>
        `;
      }).join('');
    }
    return html;
  }

  function applyDisputePickToTextareas(textareas, dispute, pickSide) {
    if (!dispute) return false;
    const toTxt = pickSide === 'gemini' ? (dispute.gemini || '') : (dispute.claude || '');
    const fromTxt = pickSide === 'gemini' ? (dispute.claude || '') : (dispute.gemini || '');
    const lCtx = dispute.left_ctx || '';
    const rCtx = dispute.right_ctx || '';

    for (const ta of textareas) {
      const val = ta.value;
      // 1. Exact context-anchored replacement (handles empty ∅ insertions and deletions cleanly!)
      if (lCtx || rCtx) {
        const fullTarget = `${lCtx}${fromTxt}${rCtx}`;
        if (fullTarget && val.includes(fullTarget)) {
          ta.value = val.replace(fullTarget, `${lCtx}${toTxt}${rCtx}`);
          return true;
        }
        const shortL = lCtx.slice(-6);
        const shortR = rCtx.slice(0, 6);
        const shortTarget = `${shortL}${fromTxt}${shortR}`;
        if (shortTarget && (shortL || shortR) && val.includes(shortTarget)) {
          ta.value = val.replace(shortTarget, `${shortL}${toTxt}${shortR}`);
          return true;
        }
      }
      // 2. Fallback direct non-empty substring replacement
      if (fromTxt && val.includes(fromTxt)) {
        ta.value = val.replace(fromTxt, toTxt);
        return true;
      }
    }
    return false;
  }

  function fastPagePath(rel) {
    if (!rel) return '';
    if (rel.includes('pages_1150') || rel.includes('spreads_1200')) return rel;
    if (rel.includes('pages_2800/')) return rel.replace('pages_2800/', 'pages_1150/');
    if (rel.includes('spreads_2400/')) return rel.replace('spreads_2400/', 'spreads_1200/');
    return rel;
  }

  function isTruthyVerifyEntry(key) {
    const entry = state.humanEdits[key];
    return Boolean(entry && entry.verified !== false);
  }

  function isPageVerified(pageId) {
    return Boolean(pageId && isTruthyVerifyEntry(`page_verified:${pageId}`));
  }

  function isPageEnVerified(pageId) {
    return Boolean(pageId && (isPageVerified(pageId) || isTruthyVerifyEntry(`page_en_verified:${pageId}`)));
  }

  function isPageZhVerified(pageId) {
    return Boolean(pageId && (isPageVerified(pageId) || isTruthyVerifyEntry(`page_zh_verified:${pageId}`)));
  }

  function isUnitEnVerified(unitId, pageId) {
    if (!unitId) return false;
    const explicit = state.humanEdits[`unit_en_verified:${unitId}`];
    if (explicit !== undefined) return explicit.verified !== false;
    return isPageEnVerified(pageId);
  }

  function isUnitZhVerified(unitId, pageId) {
    if (!unitId) return false;
    const explicit = state.humanEdits[`unit_zh_verified:${unitId}`];
    if (explicit !== undefined) return explicit.verified !== false;
    return isPageZhVerified(pageId);
  }

  function isUnitApprovedForReviewer(unitId, pageId) {
    if (state.reviewerLang === 'en') return isUnitEnVerified(unitId, pageId);
    if (state.reviewerLang === 'zh') return isUnitZhVerified(unitId, pageId);
    return isUnitEnVerified(unitId, pageId) && isUnitZhVerified(unitId, pageId);
  }

  function isPageNeedsReviewer(pageSummary) {
    if (!pageSummary) return false;
    const pid = pageSummary.page_id;
    const uids = pageSummary.unit_ids || [];
    if (state.reviewerLang === 'en') {
      if (!uids.length) return false;
      if (isPageEnVerified(pid) && !uids.some((u) => state.humanEdits[`unit_en_verified:${u}`] && state.humanEdits[`unit_en_verified:${u}`].verified === false)) {
        return false;
      }
      return uids.some((uid) => !isUnitEnVerified(uid, pid));
    }
    if (state.reviewerLang === 'zh') {
      if (isPageZhVerified(pid)) return false;
      if (uids.length && uids.every((uid) => isUnitZhVerified(uid, pid))) return false;
      return pageSummary.review_tier !== 'green_exact_consensus';
    }
    // 'both'
    const needsEn = uids.length > 0 && uids.some((uid) => !isUnitEnVerified(uid, pid));
    const needsZh = !isPageZhVerified(pid) && pageSummary.review_tier !== 'green_exact_consensus' && (!uids.length || uids.some((uid) => !isUnitZhVerified(uid, pid)));
    return needsEn || needsZh;
  }

  function tierBadge(tier, pageId, unitId) {
    if (unitId) {
      const enOk = isUnitEnVerified(unitId, pageId);
      const zhOk = isUnitZhVerified(unitId, pageId);
      if (enOk && zhOk) return '<span class="badge badge-green">✓ ZH + EN Verified</span>';
      if (enOk) {
        const zhPart = tier === 'green_exact_consensus'
          ? '<span class="badge badge-green">● ZH Dual-Key Match</span>'
          : '<span class="badge badge-amber">◐ ZH Unverified</span>';
        return `<span class="badge badge-green">✓ EN Verified</span> ${zhPart}`;
      }
      if (zhOk) return '<span class="badge badge-green">✓ ZH Verified</span>';
    }
    if (pageId && isPageVerified(pageId)) return '<span class="badge badge-green">✓ Page Verified</span>';
    if (pageId && isPageEnVerified(pageId) && state.reviewerLang === 'en') return '<span class="badge badge-green">✓ EN Page Verified</span>';
    if (pageId && isPageZhVerified(pageId) && state.reviewerLang === 'zh') return '<span class="badge badge-green">✓ ZH Page Verified</span>';
    if (tier === 'human_verified') return '<span class="badge badge-green">✓ Human Verified</span>';
    if (tier === 'green_exact_consensus') return '<span class="badge badge-green">● Exact Dual-Key Match</span>';
    if (tier === 'amber_adjudicated') return '<span class="badge badge-amber">◐ Adjudicated</span>';
    if (tier === 'red_needs_human') return '<span class="badge badge-red">▲ Needs Human Check</span>';
    return '';
  }

  /* Off-thread pre-decoder so next page scans render at 60fps with zero white flash */
  function preloadAndDecodeImages(urls) {
    let delay = 20;
    urls.forEach((u) => {
      if (!u || state.preloadCache[u]) return;
      state.preloadCache[u] = true;
      setTimeout(() => {
        const img = new Image();
        img.decoding = 'async';
        img.src = u;
        if (img.decode) img.decode().catch(() => {});
        state.preloadCache[u] = img;
      }, delay);
      delay += 90;
    });
  }

  /* Async background write queue for 0ms optimistic edits & page verification */
  function queueEditsSave(payload) {
    state.pendingSaves += 1;
    updateMastheadSummary();
    fetch('/api/edits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .catch((err) => console.error('Save error:', err))
      .finally(() => {
        state.pendingSaves = Math.max(0, state.pendingSaves - 1);
        updateMastheadSummary();
      });
  }

  async function fetchWork(workId) {
    if (!workId) return null;
    if (state.worksCache[workId]) return state.worksCache[workId];
    if (state.worksInflight[workId]) return state.worksInflight[workId];
    const p = fetch(`/api/work/${encodeURIComponent(workId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        delete state.worksInflight[workId];
        if (d) state.worksCache[workId] = d;
        return d;
      })
      .catch(() => {
        delete state.worksInflight[workId];
        return null;
      });
    state.worksInflight[workId] = p;
    return p;
  }

  function prefetchAdjacentWorks(book, workId) {
    if (!book || !book.works) return;
    const idx = book.works.findIndex((w) => w.work_id === workId);
    if (idx < 0) return;
    const neighbors = [book.works[idx + 1], book.works[idx - 1], book.works[idx + 2]].filter(Boolean);
    const runner = window.requestIdleCallback || ((cb) => setTimeout(cb, 120));
    runner(() => {
      neighbors.forEach((nw) => {
        if (!state.worksCache[nw.work_id]) fetchWork(nw.work_id);
      });
    });
  }

  async function fetchRapidPage(pageId) {
    if (!pageId) return null;
    if (state.rapidPageCache[pageId]) return state.rapidPageCache[pageId];
    if (state.rapidInflight[pageId]) return state.rapidInflight[pageId];
    const p = fetch(`/api/rapid_page/${encodeURIComponent(pageId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        delete state.rapidInflight[pageId];
        if (d) state.rapidPageCache[pageId] = d;
        return d;
      })
      .catch(() => {
        delete state.rapidInflight[pageId];
        return null;
      });
    state.rapidInflight[pageId] = p;
    return p;
  }

  function parseUrlHash() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    const params = new URLSearchParams(raw);
    return {
      book: params.get('book'),
      work: params.get('work'),
      unit: params.get('unit'),
      view: params.get('view')
    };
  }

  function updateUrlHash() {
    const params = new URLSearchParams();
    if (state.currentBookId) params.set('book', state.currentBookId);
    if (state.currentWorkId && state.viewMode === 'reader') params.set('work', state.currentWorkId);
    if (state.viewMode !== 'reader') params.set('view', state.viewMode);
    history.replaceState(null, '', `#${params.toString()}`);
  }

  let reviewIndexPromise = null;
  async function ensureReviewIndexLoaded() {
    if (state.ocrMeta && state.ocrMeta.pages && state.ocrMeta.pages.length > 0) return;
    if (!reviewIndexPromise) {
      reviewIndexPromise = fetch('/api/review_index')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) {
            state.ocrMeta = d.ocr_meta || { pages: [] };
            state.seamsIndex = d.seams_index || [];
            const alignedMap = d.aligned_by_book || {};
            state.books.forEach((b) => {
              if (alignedMap[b.book_id]) b.aligned_pages_summary = alignedMap[b.book_id];
            });
            updateMastheadSummary();
          }
        })
        .catch(() => {});
    }
    await reviewIndexPromise;
  }

  async function init() {
    const res = await fetch('/api/init');
    const data = await res.json();
    state.initData = data;
    state.books = data.books || [];
    state.catalog = data.catalog || {};
    state.ocrMeta = null;
    state.seamsIndex = [];
    state.goldCer = data.gold_cer || {};
    state.humanEdits = data.human_edits || {};

    els.bookSelect.innerHTML = state.books
      .map((b) => {
        const label = BOOK_LABELS[b.book_id] || b.book_id;
        return `<option value="${escapeHtml(b.book_id)}">${escapeHtml(label)} (${b.coverage.logical_page_count}p)</option>`;
      })
      .join('');

    els.searchBookFilter.innerHTML =
      `<option value="all">All 7 Volumes (1,005p)</option>` +
      state.books
        .map((b) => `<option value="${escapeHtml(b.book_id)}">${escapeHtml(BOOK_LABELS[b.book_id] || b.book_id)}</option>`)
        .join('');

    const hash = parseUrlHash();
    const initialBook =
      state.books.find((b) => b.book_id === hash.book) ||
      state.books.find((b) => b.book_id === 'book5_cinedossier') ||
      state.books[0];

    if (initialBook) {
      state.currentBookId = initialBook.book_id;
      state.sorterBookFilter = initialBook.book_id;
      els.bookSelect.value = initialBook.book_id;
      const requestedWork = initialBook.works.find((w) => w.work_id === hash.work) || initialBook.works[0];
      state.currentWorkId = requestedWork ? requestedWork.work_id : null;
    }
    if (hash.view && ['reader', 'rapid', 'disputes', 'catalog'].includes(hash.view)) {
      state.viewMode = hash.view;
      document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === state.viewMode));
    }
    if (hash.unit) {
      state.highlightUnitId = hash.unit;
    }

    updateMastheadSummary();
    bindEvents();
    await renderAll();

    // Background pre-warm review index 180ms after first paint so Rapid Review & CER open in 0ms
    setTimeout(() => ensureReviewIndexLoaded(), 180);
  }

  function updateMastheadSummary() {
    const totalCount = (state.ocrMeta && state.ocrMeta.pages && state.ocrMeta.pages.length) || (state.initData && state.initData.published_pages) || 1005;
    const verifiedCount = Object.keys(state.humanEdits).filter((k) => k.startsWith('page_verified:') && state.humanEdits[k].verified).length;
    const syncNote = state.pendingSaves > 0 ? ' · SYNCING…' : '';
    els.statusLabel.textContent = `${(state.initData && state.initData.mode || 'ALL').toUpperCase()} · ${totalCount} PAGES · ${verifiedCount}/${totalCount} VERIFIED${syncNote}`;
  }

  function syncHeaderHeight() {
    const mh = document.getElementById('top-masthead');
    if (mh) {
      document.documentElement.style.setProperty('--header-h', `${mh.offsetHeight}px`);
    }
  }

  function closeDrawer() {
    state.drawerOpen = false;
    els.stageContent.querySelectorAll('.unit-row.selected').forEach((r) => r.classList.remove('selected'));
    updateDrawerVisibility();
  }

  function setDrawerProgressiveImage(fastRel, masterRel) {
    state.drawerFastUrl = fastRel ? `/media/${fastRel}` : '';
    state.drawerMasterUrl = masterRel ? `/media/${masterRel}` : state.drawerFastUrl;
    const useMaster = state.zoomPct > 120;
    els.drawerImg.src = useMaster ? state.drawerMasterUrl : (state.drawerFastUrl || state.drawerMasterUrl);
    if (els.drawerTierPill) {
      els.drawerTierPill.textContent = useMaster ? '2800px Master' : 'Fast Preview';
    }
  }

  function setZoom(pct) {
    state.zoomPct = pct;
    els.btnZoomReset.textContent = `${pct}%`;
    els.drawerImg.style.transform = `scale(${pct / 100})`;
    if (pct > 120 && state.drawerMasterUrl && els.drawerImg.getAttribute('src') !== state.drawerMasterUrl) {
      els.drawerImg.src = state.drawerMasterUrl;
      if (els.drawerTierPill) els.drawerTierPill.textContent = '2800px Master';
    }
  }

  /* =========================================================================
   * INSTANT ⌘K / '/' CROSS-ARCHIVE FTS5 SEARCH PALETTE
   * ========================================================================= */
  function openSearchModal() {
    state.searchOpen = true;
    els.searchModal.hidden = false;
    els.searchInput.focus();
    els.searchInput.select();
    if (els.searchInput.value.trim()) {
      runSearchQuery();
    }
  }

  function closeSearchModal() {
    state.searchOpen = false;
    els.searchModal.hidden = true;
  }

  async function runSearchQuery() {
    const q = els.searchInput.value.trim();
    const book = els.searchBookFilter.value || 'all';
    if (!q) {
      state.searchResults = [];
      els.searchMetaBar.innerHTML = `<span>SQLite FTS5 Trigram Index · 5,377 bilingual units across 7 volumes</span><span>↑↓ Navigate · Enter Jump · Esc Close</span>`;
      els.searchResultsList.innerHTML = `<div style="padding:1.5rem; text-align:center; font-family:var(--font-mono); font-size:0.76rem; color:var(--ink-muted);">Type any Chinese or English phrase, collaborator name, film title, or printed folio number…</div>`;
      return;
    }

    const r = await fetch(`/api/search?q=${encodeURIComponent(q)}&book=${encodeURIComponent(book)}&limit=40`);
    if (!r.ok) return;
    const data = await r.json();
    state.searchResults = data.results || [];
    state.searchActiveIdx = 0;
    els.searchMetaBar.innerHTML = `<span>Found <strong>${state.searchResults.length}</strong> matches in <strong>${data.took_ms} ms</strong></span><span>↑↓ Navigate · Enter Jump</span>`;
    renderSearchResults(q);
  }

  function renderSearchResults(q) {
    if (!state.searchResults.length) {
      els.searchResultsList.innerHTML = `<div style="padding:1.5rem; text-align:center; font-family:var(--font-mono); font-size:0.76rem; color:var(--ink-muted);">No matching units found for "${escapeHtml(q)}".</div>`;
      return;
    }
    els.searchResultsList.innerHTML = state.searchResults
      .map((item, idx) => {
        const bookShort = (BOOK_LABELS[item.book_id] || item.book_id).split('·')[0].trim();
        const folioLabel = item.folio ? `p. ${item.folio}` : item.source_image_id || '';
        return `
          <button class="search-result-item ${idx === state.searchActiveIdx ? 'active' : ''}" data-sidx="${idx}">
            <div class="search-result-head">
              <span class="search-result-title">${highlightQueryHtml(item.work_title, q)}</span>
              <span>${escapeHtml(bookShort)} · ${escapeHtml(folioLabel)}</span>
            </div>
            ${item.zh_snippet ? `<div class="search-snippet-zh">${highlightQueryHtml(item.zh_snippet, q)}</div>` : ''}
            ${item.en_snippet ? `<div class="search-snippet-en">${highlightQueryHtml(item.en_snippet, q)}</div>` : ''}
          </button>
        `;
      })
      .join('');

    els.searchResultsList.querySelectorAll('.search-result-item').forEach((btn) => {
      btn.addEventListener('click', () => jumpToSearchResult(Number(btn.dataset.sidx)));
    });
  }

  async function jumpToSearchResult(idx) {
    const item = state.searchResults[idx];
    if (!item) return;
    closeSearchModal();
    state.currentBookId = item.book_id;
    state.sorterBookFilter = item.book_id;
    els.bookSelect.value = item.book_id;
    state.currentWorkId = item.work_id;
    state.highlightUnitId = item.unit_id;
    state.viewMode = 'reader';
    document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === 'reader'));
    await renderAll();
  }

  function bindEvents() {
    window.addEventListener('resize', syncHeaderHeight);
    setTimeout(syncHeaderHeight, 50);

    window.addEventListener(
      'error',
      (ev) => {
        const el = ev.target;
        if (el && el.tagName === 'IMG' && el.getAttribute('src') && el.getAttribute('src').includes('/media/')) {
          const tries = Number(el.dataset.retryCount || '0');
          if (tries < 2) {
            el.dataset.retryCount = String(tries + 1);
            const base = el.getAttribute('src').split('?')[0];
            setTimeout(() => {
              el.src = `${base}?r=${tries + 1}`;
            }, 220 * (tries + 1));
          }
        }
      },
      true
    );

    els.btnOpenSearch.addEventListener('click', openSearchModal);
    els.btnCloseSearch.addEventListener('click', closeSearchModal);
    els.searchModal.addEventListener('click', (e) => {
      if (e.target === els.searchModal) closeSearchModal();
    });
    els.searchInput.addEventListener('input', () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(runSearchQuery, 80);
    });
    els.searchBookFilter.addEventListener('change', runSearchQuery);

    els.bookSelect.addEventListener('change', async (e) => {
      state.currentBookId = e.target.value;
      state.sorterBookFilter = e.target.value;
      state.rapidIdx = 0;
      const b = getCurrentBook();
      state.currentWorkId = b && b.works.length ? b.works[0].work_id : null;
      await renderAll();
    });

    document.querySelectorAll('[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.langMode = btn.dataset.lang;
        document.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('active', b === btn));
        renderCenter();
      });
    });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.viewMode = btn.dataset.view;
        if (state.viewMode !== 'reader') {
          state.drawerOpen = false;
        }
        document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b === btn));
        await renderAll();
        syncHeaderHeight();
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
    });

    els.btnCloseDrawer.addEventListener('click', (e) => {
      e.stopPropagation();
      closeDrawer();
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const isTyping = tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT';

      // Cmd/Ctrl + K opens Cross-Archive Search from anywhere
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (state.searchOpen) closeSearchModal();
        else openSearchModal();
        return;
      }

      if (state.searchOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeSearchModal();
        } else if (e.key === 'ArrowDown' && state.searchResults.length) {
          e.preventDefault();
          state.searchActiveIdx = (state.searchActiveIdx + 1) % state.searchResults.length;
          renderSearchResults(els.searchInput.value.trim());
          const activeEl = els.searchResultsList.querySelector('.search-result-item.active');
          if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'ArrowUp' && state.searchResults.length) {
          e.preventDefault();
          state.searchActiveIdx = (state.searchActiveIdx - 1 + state.searchResults.length) % state.searchResults.length;
          renderSearchResults(els.searchInput.value.trim());
          const activeEl = els.searchResultsList.querySelector('.search-result-item.active');
          if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && state.searchResults.length) {
          e.preventDefault();
          jumpToSearchResult(state.searchActiveIdx);
        }
        return;
      }

      if (e.key === 'Escape' && state.drawerOpen) {
        closeDrawer();
        return;
      }

      // Cmd/Ctrl + Enter inside Rapid Review approves the focused excerpt card (or page if not inside a card)!
      if (state.viewMode === 'rapid' && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        const focusedCard = e.target && e.target.closest && e.target.closest('.block-editor-card');
        const cardApprove = focusedCard && focusedCard.querySelector('.approve-check-btn[data-primary-approve="1"]');
        if (cardApprove) {
          cardApprove.click();
          return;
        }
        const activeApprove = els.stageContent.querySelector('.block-editor-card.is-active-excerpt .approve-check-btn[data-primary-approve="1"]');
        if (activeApprove) {
          activeApprove.click();
          return;
        }
        const saveBtn = document.getElementById('btn-rapid-verify-next');
        if (saveBtn) saveBtn.click();
        return;
      }

      if (isTyping) return;

      if (e.key === '/') {
        e.preventDefault();
        openSearchModal();
        return;
      }

      if (state.viewMode === 'rapid') {
        if (e.key === 'j' || e.key === 'ArrowRight') {
          e.preventDefault();
          stepRapid(1);
        } else if (e.key === 'k' || e.key === 'ArrowLeft') {
          e.preventDefault();
          stepRapid(-1);
        } else if (e.key === 'Enter' || e.key === 'a' || e.key === 'A') {
          const activeApprove = els.stageContent.querySelector('.block-editor-card.is-active-excerpt .approve-check-btn[data-primary-approve="1"]')
            || els.stageContent.querySelector('.block-editor-card:not([hidden]) .approve-check-btn[data-primary-approve="1"]');
          if (activeApprove) {
            e.preventDefault();
            activeApprove.click();
          }
        } else if (e.key === 'v' || e.key === 'V' || e.key === ' ') {
          e.preventDefault();
          const saveBtn = document.getElementById('btn-rapid-verify-next');
          if (saveBtn) saveBtn.click();
        } else if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          state.rapidFullSpread = !state.rapidFullSpread;
          renderRapidStudio();
        }
      }
    });

    els.btnFullSpread.addEventListener('click', () => {
      state.showFullSpread = !state.showFullSpread;
      els.btnFullSpread.textContent = state.showFullSpread ? 'Single Page' : 'Full Spread';
      if (state.selectedUnit) {
        openUnitDrawer(state.selectedUnit);
      } else if (state.selectedPageId) {
        openPageScanById(state.selectedPageId);
      }
    });

    els.btnZoomIn.addEventListener('click', () => setZoom(state.zoomPct + 35));
    els.btnZoomOut.addEventListener('click', () => setZoom(Math.max(50, state.zoomPct - 35)));
    els.btnZoomReset.addEventListener('click', () => setZoom(100));
  }

  function updateDrawerVisibility() {
    const fullCanvas = state.viewMode === 'rapid' || state.viewMode === 'catalog';
    els.workspace.classList.toggle('full-canvas', fullCanvas);
    els.workspace.classList.toggle('is-rapid-view', state.viewMode === 'rapid');
    els.drawer.hidden = !state.drawerOpen;
    els.drawer.style.display = state.drawerOpen ? 'flex' : 'none';
    els.workspace.classList.toggle('drawer-open', state.drawerOpen && !fullCanvas);
  }

  function getCurrentBook() {
    if (!state.books.length) return null;
    return state.books.find((b) => b.book_id === state.currentBookId) || state.books[0];
  }

  function getOrderedBookPages(book, pages) {
    const byId = {};
    pages.forEach((p) => { byId[p.page_id] = p; });
    if (book && book.aligned_pages_summary && book.aligned_pages_summary.length) {
      return book.aligned_pages_summary.map((s) => byId[s.page_id] || s);
    }
    const bid = book ? book.book_id : state.currentBookId;
    return pages.filter((p) => !bid || p.assigned_book === bid);
  }

  function getRapidQueue() {
    const pages = (state.ocrMeta && state.ocrMeta.pages) || [];
    if (state.rapidFilter === 'seams') {
      return state.seamsIndex;
    }
    const book = getCurrentBook();
    const bookId = book ? book.book_id : state.currentBookId;
    const orderedBookPages = getOrderedBookPages(book, pages);

    if (state.rapidFilter === 'book_seq') {
      return orderedBookPages;
    }
    if (state.rapidFilter === 'ocr_disputes') {
      return pages
        .filter((p) => (!bookId || p.assigned_book === bookId) && !isPageZhVerified(p.page_id) && p.review_tier !== 'green_exact_consensus')
        .sort((a, b) => (b.disputed_chars || 0) - (a.disputed_chars || 0));
    }
    if (state.rapidFilter === 'all_attention') {
      const filtered = pages.filter((p) => isPageNeedsReviewer(p));
      if (state.reviewerLang === 'zh') {
        return filtered.sort((a, b) => (b.disputed_chars || 0) - (a.disputed_chars || 0));
      }
      return filtered;
    }
    // Default ('book_attention'): Needs Review for current reviewer's language in the selected book!
    // For English reviewers, keep natural reading order (p. 1 -> N) so essays read sequentially!
    const bookFiltered = orderedBookPages.filter((p) => isPageNeedsReviewer(p));
    if (state.reviewerLang === 'zh') {
      return bookFiltered.slice().sort((a, b) => (b.disputed_chars || 0) - (a.disputed_chars || 0));
    }
    return bookFiltered;
  }

  function stepRapid(delta) {
    const q = getRapidQueue();
    if (!q.length) return;
    state.rapidActiveUnitId = null;
    state.rapidIdx = Math.max(0, Math.min(q.length - 1, state.rapidIdx + delta));
    renderRapidStudio();
  }

  async function renderAll() {
    updateUrlHash();
    updateDrawerVisibility();
    if (state.viewMode === 'reader' || state.viewMode === 'disputes') {
      renderTocRail();
    }
    await renderCenter();
  }

  function renderTocRail() {
    const book = getCurrentBook();
    if (!book) return;
    const cov = book.coverage;
    const missingStr = cov.missing_folio_ranges_between_captured && cov.missing_folio_ranges_between_captured.length
      ? cov.missing_folio_ranges_between_captured.join(', ')
      : 'None between captured folios';

    els.coverageCard.innerHTML = `
      <div class="book-meta-title">${escapeHtml(BOOK_LABELS[book.book_id] || book.book_id)}</div>
      <div class="book-meta-stat"><span>Captured Pages</span><span>${cov.logical_page_count}</span></div>
      <div class="book-meta-stat"><span>Folio Span</span><span>${cov.min_visible_folio || '—'} – ${cov.max_visible_folio || '—'}</span></div>
      <div class="book-meta-stat"><span>Layout</span><span>${cov.predominant_direction === 'vertical_rtl' ? 'Vertical 直排' : 'Horizontal 橫排'}</span></div>
      <div style="margin-top:0.45rem; font-family:var(--font-mono); font-size:0.68rem; color:var(--ink-muted);">
        Gaps: ${escapeHtml(missingStr)}
      </div>
    `;

    els.tocContainer.innerHTML = book.works
      .map((w) => {
        const folios = w.folio_span && w.folio_span.length
          ? `p. ${w.folio_span[0]}${w.folio_span.length > 1 ? '–' + w.folio_span[w.folio_span.length - 1] : ''}`
          : `${w.source_pages_count || 1} scan(s)`;
        const active = state.viewMode === 'reader' && w.work_id === state.currentWorkId ? 'active' : '';
        return `
          <button class="toc-item ${active}" data-wid="${escapeHtml(w.work_id)}">
            ${escapeHtml(w.title)}
            <span class="toc-folio">${escapeHtml(folios)}${w.byline ? ' · ' + escapeHtml(w.byline) : ''}</span>
          </button>
        `;
      })
      .join('');

    els.tocContainer.querySelectorAll('.toc-item').forEach((btn) => {
      const wid = btn.dataset.wid;
      // Hover prefetch so clicking renders in 0ms from memory!
      btn.addEventListener('mouseenter', () => {
        if (!state.worksCache[wid]) fetchWork(wid);
      });
      btn.addEventListener('click', async () => {
        state.currentWorkId = wid;
        state.viewMode = 'reader';
        document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === 'reader'));
        await renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  async function renderCenter() {
    if (state.viewMode === 'rapid') {
      await ensureReviewIndexLoaded();
      await renderRapidStudio();
      return;
    }
    if (state.viewMode === 'disputes') {
      await ensureReviewIndexLoaded();
      renderDisputesAndCerView();
      return;
    }
    if (state.viewMode === 'catalog') {
      await renderCatalogSorterView();
      return;
    }
    await renderReaderView();
  }

  function autoGrowTextarea(ta) {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(62, ta.scrollHeight + 4)}px`;
  }

  /* =========================================================================
   * 1. EXCERPT-CENTRIC RAPID REVIEW STUDIO (SIDE-BY-SIDE CROPS + PER-LANG ✓)
   * ========================================================================= */
  async function renderRapidStudio() {
    if (state.rapidFilter === 'attention') state.rapidFilter = 'book_attention';
    const queue = getRapidQueue();
    if (state.rapidIdx >= queue.length) state.rapidIdx = Math.max(0, queue.length - 1);

    const allPages = (state.ocrMeta && state.ocrMeta.pages) || [];
    const curBook = getCurrentBook();
    const curBookId = curBook ? curBook.book_id : state.currentBookId;
    const seamsTotal = state.seamsIndex.length;

    const bookOrdered = getOrderedBookPages(curBook, allPages);
    const bookNeedsCount = bookOrdered.filter((p) => isPageNeedsReviewer(p)).length;
    const bookOcrDiffsCount = allPages.filter((p) => (!curBookId || p.assigned_book === curBookId) && !isPageZhVerified(p.page_id) && p.review_tier !== 'green_exact_consensus').length;
    const allNeedsCount = allPages.filter((p) => isPageNeedsReviewer(p)).length;

    // Count verified blocks by language across the active book
    let bookTotalUnits = 0;
    let bookEnOkUnits = 0;
    let bookZhOkUnits = 0;
    bookOrdered.forEach((p) => {
      (p.unit_ids || []).forEach((uid) => {
        bookTotalUnits += 1;
        if (isUnitEnVerified(uid, p.page_id)) bookEnOkUnits += 1;
        if (isUnitZhVerified(uid, p.page_id) || p.review_tier === 'green_exact_consensus') bookZhOkUnits += 1;
      });
    });

    const roleLabelShort = state.reviewerLang === 'en' ? 'EN' : (state.reviewerLang === 'zh' ? 'ZH' : 'ZH+EN');

    const toolbarHtml = `
      <div class="rapid-toolbar">
        <div style="display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap;">
          <div class="segmented-group" title="Choose which language(s) you can read &amp; verify">
            <button class="seg-btn ${state.reviewerLang === 'en' ? 'active' : ''}" data-revlang="en">EN · I Read English</button>
            <button class="seg-btn ${state.reviewerLang === 'zh' ? 'active' : ''}" data-revlang="zh">ZH · I Read Mandarin</button>
            <button class="seg-btn ${state.reviewerLang === 'both' ? 'active' : ''}" data-revlang="both">Both · Bilingual</button>
          </div>

          <div class="segmented-group">
            <button class="seg-btn ${state.rapidFilter === 'book_attention' ? 'active' : ''}" data-rfilter="book_attention">Needs ${roleLabelShort} Review (${bookNeedsCount}p)</button>
            <button class="seg-btn ${state.rapidFilter === 'ocr_disputes' ? 'active' : ''}" data-rfilter="ocr_disputes">OCR Diffs (${bookOcrDiffsCount})</button>
            <button class="seg-btn ${state.rapidFilter === 'book_seq' ? 'active' : ''}" data-rfilter="book_seq">All Pages (1→N)</button>
            <button class="seg-btn ${state.rapidFilter === 'all_attention' ? 'active' : ''}" data-rfilter="all_attention">All 7 Books (${allNeedsCount}p)</button>
            <button class="seg-btn ${state.rapidFilter === 'seams' ? 'active' : ''}" data-rfilter="seams">Stitches (${seamsTotal})</button>
          </div>

          <span style="font-family:var(--font-mono); font-size:0.71rem; color:var(--tier-green); font-weight:500;">
            Book EN: ✓ ${bookEnOkUnits}/${bookTotalUnits} · ZH: ✓ ${bookZhOkUnits}/${bookTotalUnits}
          </span>
        </div>

        <div style="display:flex; gap:0.35rem; align-items:center; flex-wrap:wrap;">
          <button class="icon-btn" id="rapid-font-dec" title="Smaller review text">A−</button>
          <button class="icon-btn" id="rapid-font-inc" title="Larger review text">A+</button>
          <button class="icon-btn ${state.rapidInlineCrops ? 'active' : ''}" id="rapid-toggle-crops" title="Show cropped scan excerpt side-by-side inside each card" style="${state.rapidInlineCrops ? 'border-color:var(--accent-vermilion); color:var(--accent-vermilion);' : ''}">
            ${state.rapidInlineCrops ? '▣ Side-by-Side Excerpts: ON' : '▢ Side-by-Side Excerpts: OFF'}
          </button>
          <span class="kbd-hint" title="Approve active card">Enter / ⌘↵ ✓ Card</span>
          <span class="kbd-hint">J/K Page</span>
          <button class="icon-btn" id="rapid-prev-btn" ${state.rapidIdx <= 0 ? 'disabled' : ''}>← Prev</button>
          <span style="font-family:var(--font-mono); font-size:0.75rem; padding:0 0.25rem;">
            ${queue.length ? (state.rapidIdx + 1) + ' / ' + queue.length : '0 / 0'}
          </span>
          <button class="icon-btn" id="rapid-next-btn" ${state.rapidIdx >= queue.length - 1 ? 'disabled' : ''}>Next →</button>
        </div>
      </div>
    `;

    if (!queue.length) {
      els.stageContent.innerHTML = `
        <div class="rapid-shell">
          ${toolbarHtml}
          <div class="book-meta-box" style="text-align:center; padding:2.5rem;">
            <strong>Queue clear for ${escapeHtml(roleLabelShort)} in this volume!</strong> Switch to <em>All Pages (1→N)</em>, <em>All 7 Books</em>, or select another volume above.
          </div>
        </div>
      `;
      bindRapidToolbarEvents();
      return;
    }

    if (state.rapidFilter === 'seams') {
      const seamItem = queue[state.rapidIdx];
      const u = seamItem.unit;
      const pA = u.provenance[0];
      const pB = u.provenance[1];
      const nextUrls = [];
      queue.slice(state.rapidIdx + 1, state.rapidIdx + 4).forEach((s) => {
        s.unit.provenance.forEach((pr) => nextUrls.push(`/media/${pr.fast_page_webp || fastPagePath(pr.page_webp)}`));
      });
      preloadAndDecodeImages(nextUrls);

      const showZhSeam = state.reviewerLang !== 'en';
      const showEnSeam = state.reviewerLang !== 'zh';

      els.stageContent.innerHTML = `
        <div class="rapid-shell" style="--rapid-font-size:${state.rapidFontSizeRem}rem;">
          ${toolbarHtml}
          <div class="rapid-editor-pane">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.65rem; flex-wrap:wrap; gap:0.5rem;">
              <div>
                <span class="badge badge-seam">⇄ Cross-Page Stitch</span>
                <strong style="margin-left:0.5rem;">${escapeHtml(seamItem.work_title)}</strong>
                <span style="font-family:var(--font-mono); font-size:0.74rem; color:var(--ink-muted); margin-left:0.5rem;">
                  ${escapeHtml(pA.page_id)} (p.${escapeHtml(pA.folio || '?')}) → ${escapeHtml(pB.page_id)} (p.${escapeHtml(pB.folio || '?')})
                </span>
              </div>
              <button class="approve-check-btn" id="btn-rapid-verify-next">✓ Approve ${escapeHtml(roleLabelShort)} Stitch &amp; Next</button>
            </div>
            <div class="seam-dual-scans">
              <div>
                <div style="color:#fff; font-family:var(--font-mono); font-size:0.7rem; margin-bottom:0.3rem;">Ending of ${escapeHtml(pA.page_id)}</div>
                <img src="/media/${escapeHtml(pA.fast_page_webp || fastPagePath(pA.page_webp))}" alt="First page of stitch" />
              </div>
              <div>
                <div style="color:#fff; font-family:var(--font-mono); font-size:0.7rem; margin-bottom:0.3rem;">Continuation on ${escapeHtml(pB.page_id)}</div>
                <img src="/media/${escapeHtml(pB.fast_page_webp || fastPagePath(pB.page_webp))}" alt="Second page of stitch" />
              </div>
            </div>
            <div class="${showZhSeam && showEnSeam ? 'block-editor-grid' : ''}">
              ${showZhSeam ? `
                <div>
                  <label class="rail-section-label">Stitched Source Mandarin</label>
                  <textarea class="auto-grow-ta is-zh-ta" id="seam-zh-input">${escapeHtml(u.zh_text || u.text)}</textarea>
                </div>
              ` : ''}
              ${showEnSeam ? `
                <div>
                  <label class="rail-section-label">Stitched English</label>
                  <textarea class="auto-grow-ta is-en-ta" id="seam-en-input">${escapeHtml(u.en_text || '')}</textarea>
                </div>
              ` : ''}
            </div>
          </div>
        </div>
      `;
      bindRapidToolbarEvents();
      els.stageContent.querySelectorAll('.auto-grow-ta').forEach((ta) => {
        autoGrowTextarea(ta);
        ta.addEventListener('input', () => autoGrowTextarea(ta));
      });
      document.getElementById('btn-rapid-verify-next').addEventListener('click', () => {
        const zhEl = document.getElementById('seam-zh-input');
        const enEl = document.getElementById('seam-en-input');
        const newZh = zhEl ? zhEl.value : (u.zh_text || u.text);
        const newEn = enEl ? enEl.value : (u.en_text || '');
        u.zh_text = newZh;
        u.text = newZh;
        u.en_text = newEn;
        const entries = [{ target_key: `trans:${u.unit_id}`, zh_text: newZh, en_text: newEn }];
        if (state.reviewerLang === 'en' || state.reviewerLang === 'both') {
          state.humanEdits[`unit_en_verified:${u.unit_id}`] = { verified: true };
          entries.push({ target_key: `unit_en_verified:${u.unit_id}`, verified: true });
        }
        if (state.reviewerLang === 'zh' || state.reviewerLang === 'both') {
          state.humanEdits[`unit_zh_verified:${u.unit_id}`] = { verified: true };
          entries.push({ target_key: `unit_zh_verified:${u.unit_id}`, verified: true });
        }
        if (state.worksCache[seamItem.work_id]) {
          const cachedU = state.worksCache[seamItem.work_id].units.find((x) => x.unit_id === u.unit_id);
          if (cachedU) Object.assign(cachedU, { zh_text: newZh, text: newZh, en_text: newEn });
        }
        queueEditsSave({ entries });
        stepRapid(1);
      });
      return;
    }

    // Page-level Excerpt-Centric Rapid Review Studio
    const pageSummary = queue[state.rapidIdx];
    const pid = pageSummary.page_id;

    const upcoming = queue.slice(state.rapidIdx + 1, state.rapidIdx + 5);
    preloadAndDecodeImages(
      upcoming.map((p) => `/media/${state.rapidFullSpread ? (p.fast_spread_webp || fastPagePath(p.full_scan_webp)) : (p.fast_page_webp || fastPagePath(p.page_webp))}`)
    );
    upcoming.slice(0, 3).forEach((p) => {
      if (!state.rapidPageCache[p.page_id]) fetchRapidPage(p.page_id);
    });

    const renderSeq = (state.rapidRenderSeq = (state.rapidRenderSeq || 0) + 1);
    const detail = await fetchRapidPage(pid);
    if (renderSeq !== state.rapidRenderSeq) return;
    const matchedUnits = (detail && detail.matched_units) || [];
    const fastPageRel = pageSummary.fast_page_webp || fastPagePath(pageSummary.page_webp);
    const masterPageRel = pageSummary.page_webp;
    const fastRel = state.rapidFullSpread
      ? (pageSummary.fast_spread_webp || fastPagePath(pageSummary.full_scan_webp))
      : fastPageRel;
    const masterRel = state.rapidFullSpread ? pageSummary.full_scan_webp : masterPageRel;
    const imgSrc = `/media/${(state.rapidZoom > 115 || state.rapidAutoFollow) ? masterRel : fastRel}`;

    const disputes = (detail && detail.double_key_metrics && detail.double_key_metrics.dispute_windows) || [];
    const agreePct = detail && detail.double_key_metrics
      ? (detail.double_key_metrics.substantive_agreement_rate * 100).toFixed(2)
      : '100.00';
    const pageBookLabel = BOOK_LABELS[pageSummary.assigned_book] || pageSummary.assigned_book || '';

    // Determine initial active unit (first unapproved unit for this reviewer role)
    const unapprovedUnits = matchedUnits.filter((m) => !isUnitApprovedForReviewer(m.unit.unit_id, pid));
    const approvedCount = matchedUnits.length - unapprovedUnits.length;
    if (!state.rapidActiveUnitId || !matchedUnits.some((m) => m.unit.unit_id === state.rapidActiveUnitId)) {
      state.rapidActiveUnitId = unapprovedUnits.length
        ? unapprovedUnits[0].unit.unit_id
        : (matchedUnits[0] ? matchedUnits[0].unit.unit_id : null);
    }

    // Only show raw OCR disputes prominently when reviewing Mandarin / Both (tuck away in EN-only translation mode unless printed in English)
    const hasEnglishPrinted = matchedUnits.some((m) => m.unit.lang === 'en');
    const showOcrDisputesOpen = state.reviewerLang !== 'en' || hasEnglishPrinted;
    const disputeInnerHtml = renderDisputeWindowsHtml(disputes, { interactive: state.reviewerLang !== 'en', maxMicro: 16 });
    const disputeSectionHtml = !disputes.length
      ? ''
      : (showOcrDisputesOpen
          ? `<div class="rail-section-label">OCR Disputed Spans &amp; Secondary Facsimile Diffs</div>${disputeInnerHtml}`
          : `<details class="macro-diff-card" style="margin-bottom:0.75rem;">
               <summary class="macro-diff-summary">
                 <span>▸ Mandarin Double-Key OCR Diffs (${disputes.length} span${disputes.length > 1 ? 's' : ''} · for Mandarin reviewers)</span>
                 <span style="color:var(--ink-muted); font-size:0.68rem;">Click to inspect</span>
               </summary>
               <div class="macro-diff-body">${disputeInnerHtml}</div>
             </details>`);

    const unitCardsHtml = matchedUnits.length
      ? matchedUnits.map((m, uIdx) => {
          const unit = m.unit;
          const uid = unit.unit_id;
          const enOk = isUnitEnVerified(uid, pid);
          const zhOk = isUnitZhVerified(uid, pid);
          const isApprovedForRole = isUnitApprovedForReviewer(uid, pid);
          const isHidden = isApprovedForRole && !state.rapidShowApproved;
          const isActive = uid === state.rapidActiveUnitId;
          const bbox = m.bbox_1000 || null;
          const bboxAttr = bbox ? escapeHtml(JSON.stringify(bbox)) : '';
          const printedInEn = unit.lang === 'en';

          let statusPills = '';
          if (enOk) statusPills += '<span class="badge badge-green">✓ EN Approved</span> ';
          if (zhOk) statusPills += '<span class="badge badge-green">✓ ZH Approved</span> ';
          if (printedInEn) statusPills += '<span class="badge badge-seam" style="background:hsla(210,70%,45%,0.12); color:hsl(210,72%,35%);">Printed in English on Scan</span> ';
          if (unit.stitched_across_pages) statusPills += '<span class="badge badge-seam">⇄ Cross-Page Stitch</span> ';

          let actionBtnsHtml = '';
          if (isApprovedForRole) {
            actionBtnsHtml = `
              <button class="icon-btn btn-undo-approve" data-uid="${escapeHtml(uid)}" data-lang="${escapeHtml(state.reviewerLang)}" title="Put this excerpt back in the unapproved review stack">
                ↺ Undo ${escapeHtml(roleLabelShort)} Approval
              </button>
            `;
          } else if (state.reviewerLang === 'en') {
            actionBtnsHtml = `
              <button class="approve-check-btn" data-primary-approve="1" data-approve-lang="en" data-uid="${escapeHtml(uid)}" title="Mark English verified and dismiss this card (Enter or ⌘+Enter)">
                ✓ Approve English
              </button>
            `;
          } else if (state.reviewerLang === 'zh') {
            actionBtnsHtml = `
              <button class="approve-check-btn" data-primary-approve="1" data-approve-lang="zh" data-uid="${escapeHtml(uid)}" title="Mark Mandarin OCR verified and dismiss this card (Enter or ⌘+Enter)">
                ✓ Approve Mandarin
              </button>
            `;
          } else {
            actionBtnsHtml = `
              <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
                ${!enOk ? `<button class="approve-check-btn secondary-check" data-approve-lang="en" data-uid="${escapeHtml(uid)}">✓ EN Only</button>` : ''}
                ${!zhOk ? `<button class="approve-check-btn secondary-check" data-approve-lang="zh" data-uid="${escapeHtml(uid)}">✓ ZH Only</button>` : ''}
                <button class="approve-check-btn" data-primary-approve="1" data-approve-lang="both" data-uid="${escapeHtml(uid)}">✓ Approve Both</button>
              </div>
            `;
          }

          const cropColHtml = (state.rapidInlineCrops && bbox)
            ? `
              <div class="excerpt-crop-box" data-focus-uid="${escapeHtml(uid)}" title="Click to spotlight &amp; zoom this region on the full page scan">
                <canvas class="excerpt-crop-canvas" data-bbox="${bboxAttr}" width="360" height="140"></canvas>
                <div class="excerpt-crop-hint">
                  <span>Excerpt #${uIdx + 1}</span>
                  <span>🔍 Zoom on Scan</span>
                </div>
              </div>
            `
            : '';

          let editorsHtml = '';
          if (state.reviewerLang === 'en') {
            editorsHtml = `
              <div>
                <textarea class="auto-grow-ta is-en-ta rapid-en-area" aria-label="English text for excerpt ${uIdx + 1}">${escapeHtml(unit.en_text || (printedInEn ? unit.text : ''))}</textarea>
                <textarea class="rapid-zh-area" hidden>${escapeHtml(unit.zh_text || unit.text)}</textarea>
                ${!printedInEn && (unit.zh_text || unit.text) ? `
                  <details class="source-ref-peek">
                    <summary>Source Mandarin reference (${(unit.zh_text || unit.text).length} chars · ${zhOk ? '✓ ZH Verified' : 'ZH reviewed separately'})</summary>
                    <div class="source-ref-peek-body">${escapeHtml(unit.zh_text || unit.text)}</div>
                  </details>
                ` : ''}
              </div>
            `;
          } else if (state.reviewerLang === 'zh') {
            editorsHtml = `
              <div>
                <textarea class="auto-grow-ta is-zh-ta rapid-zh-area" aria-label="Mandarin source text for excerpt ${uIdx + 1}">${escapeHtml(unit.zh_text || unit.text)}</textarea>
                <textarea class="rapid-en-area" hidden>${escapeHtml(unit.en_text || '')}</textarea>
              </div>
            `;
          } else {
            editorsHtml = `
              <div style="display:flex; flex-direction:column; gap:0.55rem;">
                <div>
                  <div style="font-family:var(--font-mono); font-size:0.66rem; color:var(--ink-muted); margin-bottom:0.18rem;">SOURCE MANDARIN (AS PRINTED)</div>
                  <textarea class="auto-grow-ta is-zh-ta rapid-zh-area">${escapeHtml(unit.zh_text || unit.text)}</textarea>
                </div>
                <div>
                  <div style="font-family:var(--font-mono); font-size:0.66rem; color:var(--ink-muted); margin-bottom:0.18rem;">ENGLISH TRANSLATION</div>
                  <textarea class="auto-grow-ta is-en-ta rapid-en-area">${escapeHtml(unit.en_text || '')}</textarea>
                </div>
              </div>
            `;
          }

          return `
            <div
              class="block-editor-card ${isActive ? 'is-active-excerpt' : ''} ${isApprovedForRole ? 'is-approved-card' : ''}"
              data-uid="${escapeHtml(uid)}"
              data-uindex="${uIdx}"
              data-bidx="${m.block_index ?? uIdx}"
              data-bbox="${bboxAttr}"
              ${isHidden ? 'hidden' : ''}
            >
              <div class="block-card-header">
                <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap; font-family:var(--font-mono); font-size:0.71rem; color:var(--ink-secondary);">
                  <strong>#${uIdx + 1}</strong>
                  <span>${escapeHtml(unit.role)}</span>
                  <span style="color:var(--ink-muted);">· ${escapeHtml(m.work_title)}</span>
                  ${statusPills}
                </div>
                ${actionBtnsHtml}
              </div>
              <div class="excerpt-side-by-side ${(state.rapidInlineCrops && bbox) ? '' : 'no-inline-crop'}">
                ${cropColHtml}
                ${editorsHtml}
              </div>
            </div>
          `;
        }).join('')
      : `<div style="font-family:var(--font-mono); font-size:0.8rem; color:var(--ink-muted); padding:1.25rem 0;">Visual plate / divider page (0 body text excerpts on this page).</div>`;

    const approveAllLabel = state.reviewerLang === 'en'
      ? `✓ Approve All ${unapprovedUnits.length || matchedUnits.length} English on Page → Next`
      : (state.reviewerLang === 'zh'
          ? `✓ Approve All ${unapprovedUnits.length || matchedUnits.length} Mandarin on Page → Next`
          : `✓ Approve Entire Page (ZH + EN) → Next`);

    els.stageContent.innerHTML = `
      <div class="rapid-shell" id="rapid-shell-root" style="--rapid-left-pct:${state.rapidLeftPct}%; --rapid-font-size:${state.rapidFontSizeRem}rem;">
        ${toolbarHtml}
        <div class="rapid-split" id="rapid-split-container">
          <div class="rapid-scan-pane ${state.rapidCollapseLeft ? 'is-collapsed' : ''}" id="rapid-left-pane">
            <div class="rapid-scan-bar">
              <span>${escapeHtml(pid)} · p.${escapeHtml(pageSummary.printed_folio || '—')} <span id="rapid-tier-label" style="opacity:0.68;">(${(state.rapidZoom > 115 || state.rapidAutoFollow) ? '2800px Master' : 'Fast Preview'})</span></span>
              <div style="display:flex; gap:0.28rem; align-items:center; flex-wrap:wrap;">
                <button class="icon-btn" id="rapid-btn-autofollow" title="Automatically zoom &amp; pan to whichever excerpt card you are reviewing" style="${state.rapidAutoFollow ? 'background:var(--accent-vermilion); color:#fff; border-color:var(--accent-vermilion);' : ''}">
                  ${state.rapidAutoFollow ? '🎯 Auto-Zoom: ON' : '🎯 Auto-Zoom: OFF'}
                </button>
                <button class="icon-btn" id="rapid-btn-spread">${state.rapidFullSpread ? 'Single Page (F)' : 'Spread (F)'}</button>
                <button class="icon-btn" id="rapid-zoom-out">−</button>
                <button class="icon-btn" id="rapid-zoom-reset">${state.rapidZoom}%</button>
                <button class="icon-btn" id="rapid-zoom-in">+</button>
              </div>
            </div>
            <div class="rapid-scan-scroll" id="rapid-scan-scroll">
              <div class="rapid-scan-canvas" id="rapid-scan-canvas">
                <img id="rapid-scan-img" src="${escapeHtml(imgSrc)}" width="${pageSummary.fast_w || 900}" height="${pageSummary.fast_h || 1180}" alt="Page scan ${escapeHtml(pid)}" />
                <div class="rapid-bbox-overlay" id="rapid-bbox-overlay" hidden></div>
              </div>
            </div>
          </div>

          <div class="rapid-resizer" id="rapid-divider-handle" title="Drag left/right to resize split panes (double-click to reset)" ${state.rapidCollapseLeft ? 'hidden' : ''}></div>

          <div class="rapid-editor-pane" id="rapid-right-pane">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.65rem; flex-wrap:wrap;">
              <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
                <button class="icon-btn" id="rapid-toggle-left-pane" title="Hide or show the full-page left scan pane">
                  ${state.rapidCollapseLeft ? '⇤ Show Full Page Scan' : '⇥ Hide Left Pane'}
                </button>
                <strong style="font-family:var(--font-mono); font-size:0.88rem;">${escapeHtml(pid)}</strong>
                ${pageBookLabel ? `<span class="volume-pill">${escapeHtml(pageBookLabel)}</span>` : ''}
                <span>${tierBadge(pageSummary.review_tier, pid)}</span>
                <span style="font-family:var(--font-mono); font-size:0.71rem; color:var(--ink-muted);">
                  OCR Consensus: ${agreePct}%
                </span>
              </div>
              <button class="primary-btn" id="btn-rapid-verify-next">${escapeHtml(approveAllLabel)}</button>
            </div>

            ${disputeSectionHtml}

            ${matchedUnits.length ? `
              <div class="rapid-stream-bar" id="rapid-stream-bar">
                <span id="rapid-remaining-label">
                  <strong>${unapprovedUnits.length}</strong> ${escapeHtml(roleLabelShort)} excerpt${unapprovedUnits.length === 1 ? '' : 's'} remaining on this page
                  · <span style="color:var(--tier-green);">✓ ${approvedCount} Approved</span>
                </span>
                <div style="display:flex; gap:0.4rem; align-items:center;">
                  ${approvedCount > 0 ? `
                    <button class="icon-btn" id="rapid-toggle-show-approved">
                      ${state.rapidShowApproved ? `Hide ${approvedCount} Approved` : `Show ${approvedCount} Approved / Undo`}
                    </button>
                  ` : ''}
                </div>
              </div>
            ` : ''}

            <div id="rapid-cards-list">
              ${unitCardsHtml}
            </div>
          </div>
        </div>
      </div>
    `;

    bindRapidToolbarEvents();

    const shellRoot = document.getElementById('rapid-shell-root');
    const scanScroll = document.getElementById('rapid-scan-scroll');
    const scanCanvas = document.getElementById('rapid-scan-canvas');
    const scanImg = document.getElementById('rapid-scan-img');
    const bboxOverlay = document.getElementById('rapid-bbox-overlay');

    // 1. Auto-size all visible textareas so ZERO tiny scrollbars appear!
    function refreshAllTextareaHeights() {
      els.stageContent.querySelectorAll('.block-editor-card:not([hidden]) .auto-grow-ta').forEach((ta) => autoGrowTextarea(ta));
    }
    refreshAllTextareaHeights();
    requestAnimationFrame(refreshAllTextareaHeights);
    els.stageContent.querySelectorAll('.auto-grow-ta').forEach((ta) => {
      ta.addEventListener('input', () => autoGrowTextarea(ta));
    });

    // 2. Render crisp cropped scan excerpts into each card's <canvas> (fast tier immediately -> 2800px master upgrade!)
    function paintExcerptCanvases(sourceImage) {
      if (!sourceImage || !sourceImage.naturalWidth) return;
      const nw = sourceImage.naturalWidth;
      const nh = sourceImage.naturalHeight;
      els.stageContent.querySelectorAll('canvas.excerpt-crop-canvas').forEach((cv) => {
        let bbox;
        try {
          bbox = JSON.parse(cv.dataset.bbox || 'null');
        } catch (_) {
          bbox = null;
        }
        if (!bbox || bbox.length !== 4) return;
        const [y0, x0, y1, x1] = bbox;
        const sx = Math.max(0, Math.floor((x0 / 1000) * nw));
        const sy = Math.max(0, Math.floor((y0 / 1000) * nh));
        const sw = Math.max(24, Math.min(nw - sx, Math.ceil(((x1 - x0) / 1000) * nw)));
        const sh = Math.max(18, Math.min(nh - sy, Math.ceil(((y1 - y0) / 1000) * nh)));
        const targetW = Math.min(1100, Math.max(260, sw));
        const targetH = Math.max(36, Math.round(targetW * (sh / sw)));
        cv.width = targetW;
        cv.height = targetH;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(sourceImage, sx, sy, sw, sh, 0, 0, targetW, targetH);
        }
      });
    }

    if (state.rapidInlineCrops && matchedUnits.length) {
      const fastCropImg = new Image();
      fastCropImg.decoding = 'async';
      fastCropImg.onload = () => paintExcerptCanvases(fastCropImg);
      fastCropImg.src = `/media/${fastPageRel}`;

      const masterCropImg = new Image();
      masterCropImg.decoding = 'async';
      masterCropImg.onload = () => paintExcerptCanvases(masterCropImg);
      masterCropImg.src = `/media/${masterPageRel}`;
    }

    // 3. Pinned Left Full-Page Scan Zoom & Auto-Focus Spotlight on Active Excerpt!
    function applyRapidZoom(newZ, centerBbox, smoothScroll) {
      state.rapidZoom = Math.max(50, Math.min(280, Math.round(newZ)));
      const resetBtn = document.getElementById('rapid-zoom-reset');
      if (resetBtn) resetBtn.textContent = `${state.rapidZoom}%`;
      if (!scanScroll || !scanCanvas || !scanImg) return;

      if (state.rapidZoom > 115) {
        const masterUrl = `/media/${masterRel}`;
        if (scanImg.getAttribute('src') !== masterUrl) scanImg.src = masterUrl;
        const lbl = document.getElementById('rapid-tier-label');
        if (lbl) lbl.textContent = '(2800px Master)';
      }

      const availW = Math.max(200, scanScroll.clientWidth - 24);
      const targetPxW = Math.round(availW * (state.rapidZoom / 100));
      scanCanvas.style.width = `${targetPxW}px`;
      scanImg.style.maxWidth = 'none';
      scanImg.style.width = '100%';

      if (centerBbox && centerBbox.length === 4 && !state.rapidFullSpread) {
        const [y0, x0, y1, x1] = centerBbox;
        const aspect = (scanImg.naturalHeight && scanImg.naturalWidth)
          ? (scanImg.naturalHeight / scanImg.naturalWidth)
          : ((pageSummary.fast_h || 1180) / (pageSummary.fast_w || 900));
        const targetPxH = targetPxW * aspect;
        const cx = ((x0 + x1) / 2000) * targetPxW;
        const cy = ((y0 + y1) / 2000) * targetPxH;
        const sLeft = Math.max(0, cx - scanScroll.clientWidth / 2 + 12);
        const sTop = Math.max(0, cy - scanScroll.clientHeight * 0.42 + 12);
        scanScroll.scrollTo({
          left: sLeft,
          top: sTop,
          behavior: smoothScroll ? 'smooth' : 'auto'
        });
      }
    }

    function spotlightCardOnScan(cardEl, smoothScroll) {
      if (!cardEl) return;
      els.stageContent.querySelectorAll('.block-editor-card').forEach((c) => c.classList.toggle('is-active-excerpt', c === cardEl));
      state.rapidActiveUnitId = cardEl.dataset.uid;

      let bbox = null;
      try {
        bbox = JSON.parse(cardEl.dataset.bbox || 'null');
      } catch (_) {
        bbox = null;
      }

      if (!bbox || bbox.length !== 4 || state.rapidFullSpread) {
        if (bboxOverlay) bboxOverlay.hidden = true;
        return;
      }

      const [y0, x0, y1, x1] = bbox;
      if (bboxOverlay) {
        bboxOverlay.hidden = false;
        bboxOverlay.style.top = `${y0 / 10}%`;
        bboxOverlay.style.left = `${x0 / 10}%`;
        bboxOverlay.style.height = `${Math.max(1.5, (y1 - y0) / 10)}%`;
        bboxOverlay.style.width = `${Math.max(3, (x1 - x0) / 10)}%`;
      }

      if (state.rapidAutoFollow && !state.rapidCollapseLeft) {
        // Compute ideal readable zoom so narrow newspaper columns zoom in ~175% while wide full-page lines zoom ~118%
        const boxFracW = Math.max(0.18, (x1 - x0) / 1000);
        const idealZoom = Math.min(205, Math.max(115, Math.round((0.82 / boxFracW) * 100)));
        applyRapidZoom(idealZoom, bbox, smoothScroll);
      }
    }

    // Initial spotlight on first active card once image dimensions settle
    const initialActiveCard = els.stageContent.querySelector(`.block-editor-card[data-uid="${CSS.escape(state.rapidActiveUnitId || '')}"]:not([hidden])`)
      || els.stageContent.querySelector('.block-editor-card:not([hidden])');
    if (initialActiveCard) {
      requestAnimationFrame(() => spotlightCardOnScan(initialActiveCard, false));
      scanImg.addEventListener('load', () => spotlightCardOnScan(initialActiveCard, false), { once: true });
    } else {
      applyRapidZoom(state.rapidZoom, null, false);
    }

    // Clicking or focusing inside any card spotlights & auto-zooms that excerpt on the left scan!
    els.stageContent.querySelectorAll('.block-editor-card').forEach((card) => {
      card.addEventListener('focusin', () => spotlightCardOnScan(card, true));
      card.addEventListener('click', (ev) => {
        if (ev.target.closest('.approve-check-btn') || ev.target.closest('.btn-undo-approve')) return;
        if (ev.target.closest('.excerpt-crop-box') && state.rapidCollapseLeft) {
          state.rapidCollapseLeft = false;
          document.getElementById('rapid-left-pane').classList.remove('is-collapsed');
          document.getElementById('rapid-divider-handle').hidden = false;
          document.getElementById('rapid-toggle-left-pane').textContent = '⇥ Hide Left Pane';
        }
        spotlightCardOnScan(card, true);
      });
    });

    // 4. Draggable Middle Divider!
    const resizer = document.getElementById('rapid-divider-handle');
    const splitContainer = document.getElementById('rapid-split-container');
    if (resizer && splitContainer) {
      resizer.addEventListener('dblclick', () => {
        state.rapidLeftPct = 38;
        localStorage.setItem('ey_rapid_split_pct', '38');
        shellRoot.style.setProperty('--rapid-left-pct', '38%');
        refreshAllTextareaHeights();
      });
      resizer.addEventListener('mousedown', (e) => {
        e.preventDefault();
        resizer.classList.add('dragging');
        const onMove = (ev) => {
          const rect = splitContainer.getBoundingClientRect();
          if (rect.width <= 0) return;
          const pct = Math.min(74, Math.max(20, Math.round(((ev.clientX - rect.left) / rect.width) * 100)));
          state.rapidLeftPct = pct;
          shellRoot.style.setProperty('--rapid-left-pct', `${pct}%`);
          refreshAllTextareaHeights();
        };
        const onUp = () => {
          resizer.classList.remove('dragging');
          localStorage.setItem('ey_rapid_split_pct', String(state.rapidLeftPct));
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          const curCard = els.stageContent.querySelector('.block-editor-card.is-active-excerpt');
          if (curCard) spotlightCardOnScan(curCard, false);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }

    // 5. Left Scan Controls & Top Toggles
    document.getElementById('rapid-btn-autofollow').addEventListener('click', () => {
      state.rapidAutoFollow = !state.rapidAutoFollow;
      localStorage.setItem('ey_rapid_auto_follow', state.rapidAutoFollow ? '1' : '0');
      renderRapidStudio();
    });
    document.getElementById('rapid-toggle-left-pane').addEventListener('click', () => {
      state.rapidCollapseLeft = !state.rapidCollapseLeft;
      renderRapidStudio();
    });
    const showAppBtn = document.getElementById('rapid-toggle-show-approved');
    if (showAppBtn) {
      showAppBtn.addEventListener('click', () => {
        state.rapidShowApproved = !state.rapidShowApproved;
        renderRapidStudio();
      });
    }
    document.getElementById('rapid-btn-spread').addEventListener('click', () => {
      state.rapidFullSpread = !state.rapidFullSpread;
      renderRapidStudio();
    });
    document.getElementById('rapid-zoom-in').addEventListener('click', () => {
      state.rapidAutoFollow = false;
      applyRapidZoom(state.rapidZoom + 35, null, false);
    });
    document.getElementById('rapid-zoom-out').addEventListener('click', () => {
      state.rapidAutoFollow = false;
      applyRapidZoom(Math.max(50, state.rapidZoom - 35), null, false);
    });
    document.getElementById('rapid-zoom-reset').addEventListener('click', () => {
      applyRapidZoom(100, null, false);
    });

    // 6. 1-Click Per-Card Per-Language Checkmark Approval & Instant Dismissal!
    function saveSingleCardApproval(cardEl, approveLang, isUndo) {
      const uid = cardEl.dataset.uid;
      const uIdx = Number(cardEl.dataset.uindex);
      const bidx = Number(cardEl.dataset.bidx);
      const zhTa = cardEl.querySelector('.rapid-zh-area');
      const enTa = cardEl.querySelector('.rapid-en-area');
      const m = matchedUnits[uIdx];
      const zhVal = zhTa ? zhTa.value : (m ? (m.unit.zh_text || m.unit.text) : '');
      const enVal = enTa ? enTa.value : (m ? (m.unit.en_text || '') : '');

      const entries = [];
      if (!isUndo) {
        entries.push({ target_key: `trans:${uid}`, zh_text: zhVal, en_text: enVal });
        if (approveLang === 'zh' || approveLang === 'both') {
          entries.push({ target_key: `block:${pid}:${bidx}`, edited_text: zhVal });
        }
        if (m) {
          Object.assign(m.unit, { zh_text: zhVal, text: zhVal, en_text: enVal });
          if (state.worksCache[m.work_id]) {
            const cu = state.worksCache[m.work_id].units.find((x) => x.unit_id === uid);
            if (cu) Object.assign(cu, { zh_text: zhVal, text: zhVal, en_text: enVal });
          }
        }
      }

      const flagVal = !isUndo;
      if (approveLang === 'en' || approveLang === 'both') {
        state.humanEdits[`unit_en_verified:${uid}`] = { verified: flagVal };
        entries.push({ target_key: `unit_en_verified:${uid}`, verified: flagVal });
      }
      if (approveLang === 'zh' || approveLang === 'both') {
        state.humanEdits[`unit_zh_verified:${uid}`] = { verified: flagVal };
        entries.push({ target_key: `unit_zh_verified:${uid}`, verified: flagVal });
      }
      queueEditsSave({ entries });

      // Check how many unapproved units remain on this page for the current reviewer role
      const stillRemaining = matchedUnits.filter((item) => !isUnitApprovedForReviewer(item.unit.unit_id, pid));

      if (!isUndo && stillRemaining.length === 0 && matchedUnits.length > 0) {
        // Entire page's excerpts are now approved for this reviewer's language -> mark page & advance!
        const pageEntries = [];
        if (state.reviewerLang === 'en' || state.reviewerLang === 'both') {
          state.humanEdits[`page_en_verified:${pid}`] = { verified: true };
          pageEntries.push({ target_key: `page_en_verified:${pid}`, verified: true });
        }
        if (state.reviewerLang === 'zh' || state.reviewerLang === 'both') {
          state.humanEdits[`page_zh_verified:${pid}`] = { verified: true };
          pageEntries.push({ target_key: `page_zh_verified:${pid}`, verified: true });
        }
        if (state.reviewerLang === 'both') {
          state.humanEdits[`page_verified:${pid}`] = { verified: true };
          pageEntries.push({ target_key: `page_verified:${pid}`, verified: true });
        }
        queueEditsSave({ entries: pageEntries });
        state.rapidActiveUnitId = null;
        if (!['book_attention', 'all_attention', 'ocr_disputes'].includes(state.rapidFilter)) {
          state.rapidIdx = Math.min(queue.length - 1, state.rapidIdx + 1);
        }
        renderRapidStudio();
        return;
      }

      // Smoothly dismiss this card in-place without flashing the page, and auto-zoom to the next unapproved card!
      if (!isUndo && !state.rapidShowApproved && isUnitApprovedForReviewer(uid, pid)) {
        // Find next visible card right below (or first remaining)
        const visibleBefore = Array.from(els.stageContent.querySelectorAll('.block-editor-card:not([hidden])'));
        const curPos = visibleBefore.indexOf(cardEl);
        cardEl.hidden = true;
        cardEl.classList.remove('is-active-excerpt');
        cardEl.classList.add('is-approved-card');

        const nextCard = visibleBefore[curPos + 1] || visibleBefore[curPos - 1] || null;
        if (nextCard) {
          spotlightCardOnScan(nextCard, true);
        }

        // Update stream counter bar & top book counter cleanly
        const newApproved = matchedUnits.length - stillRemaining.length;
        const streamBar = document.getElementById('rapid-stream-bar');
        if (streamBar) {
          streamBar.innerHTML = `
            <span id="rapid-remaining-label">
              <strong>${stillRemaining.length}</strong> ${escapeHtml(roleLabelShort)} excerpt${stillRemaining.length === 1 ? '' : 's'} remaining on this page
              · <span style="color:var(--tier-green);">✓ ${newApproved} Approved</span>
            </span>
            <div style="display:flex; gap:0.4rem; align-items:center;">
              <button class="icon-btn" id="rapid-toggle-show-approved">
                Show ${newApproved} Approved / Undo
              </button>
            </div>
          `;
          document.getElementById('rapid-toggle-show-approved').addEventListener('click', () => {
            state.rapidShowApproved = true;
            renderRapidStudio();
          });
        }
        const approveAllBtn = document.getElementById('btn-rapid-verify-next');
        if (approveAllBtn && state.reviewerLang !== 'both') {
          approveAllBtn.textContent = `✓ Approve All ${stillRemaining.length} ${state.reviewerLang === 'en' ? 'English' : 'Mandarin'} on Page → Next`;
        }
        return;
      }

      renderRapidStudio();
    }

    els.stageContent.querySelectorAll('.approve-check-btn[data-approve-lang]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const card = btn.closest('.block-editor-card');
        if (card) saveSingleCardApproval(card, btn.dataset.approveLang, false);
      });
    });

    els.stageContent.querySelectorAll('.btn-undo-approve').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const card = btn.closest('.block-editor-card');
        if (card) saveSingleCardApproval(card, btn.dataset.lang || state.reviewerLang, true);
      });
    });

    // 7. Dispute 1-Click Patch & Macro Block Append
    els.stageContent.querySelectorAll('.mini-pick-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dIdx = Number(btn.dataset.didx);
        const pickSide = btn.dataset.pickSide;
        const textareas = Array.from(els.stageContent.querySelectorAll('.rapid-zh-area'));
        if (applyDisputePickToTextareas(textareas, disputes[dIdx], pickSide)) {
          btn.textContent = 'Applied ✓';
          refreshAllTextareaHeights();
        }
      });
    });

    els.stageContent.querySelectorAll('.btn-append-macro-block').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dIdx = Number(btn.dataset.didx);
        const d = disputes[dIdx];
        if (!d) return;
        const extraTxt = ((d.gemini || '').length >= (d.claude || '').length ? d.gemini : d.claude || '').trim();
        if (!extraTxt) return;
        const areas = Array.from(els.stageContent.querySelectorAll('.rapid-zh-area'));
        if (areas.length) {
          const lastTa = areas[areas.length - 1];
          lastTa.value = (lastTa.value.trim() ? `${lastTa.value.trim()}\n\n${extraTxt}` : extraTxt);
          if (!detectMostlyCjk(extraTxt)) {
            const enAreas = Array.from(els.stageContent.querySelectorAll('.rapid-en-area'));
            if (enAreas.length) {
              const lastEn = enAreas[enAreas.length - 1];
              lastEn.value = (lastEn.value.trim() ? `${lastEn.value.trim()}\n\n${extraTxt}` : extraTxt);
            }
          }
          refreshAllTextareaHeights();
          btn.textContent = 'Appended to Last Block ✓';
          btn.disabled = true;
        }
      });
    });

    // 8. Approve All Remaining Excerpts on Page (Scoped strictly to Reviewer's Language!) & Advance
    document.getElementById('btn-rapid-verify-next').addEventListener('click', () => {
      const entries = [];
      const cards = els.stageContent.querySelectorAll('.block-editor-card');
      cards.forEach((card) => {
        const uid = card.dataset.uid;
        const uIdx = Number(card.dataset.uindex);
        const bidx = Number(card.dataset.bidx);
        const zhTa = card.querySelector('.rapid-zh-area');
        const enTa = card.querySelector('.rapid-en-area');
        const m = matchedUnits[uIdx];
        const zhVal = zhTa ? zhTa.value : (m ? (m.unit.zh_text || m.unit.text) : '');
        const enVal = enTa ? enTa.value : (m ? (m.unit.en_text || '') : '');

        entries.push({ target_key: `trans:${uid}`, zh_text: zhVal, en_text: enVal });
        if (state.reviewerLang === 'en' || state.reviewerLang === 'both') {
          state.humanEdits[`unit_en_verified:${uid}`] = { verified: true };
          entries.push({ target_key: `unit_en_verified:${uid}`, verified: true });
        }
        if (state.reviewerLang === 'zh' || state.reviewerLang === 'both') {
          state.humanEdits[`unit_zh_verified:${uid}`] = { verified: true };
          entries.push({ target_key: `unit_zh_verified:${uid}`, verified: true });
          entries.push({ target_key: `block:${pid}:${bidx}`, edited_text: zhVal });
        }
        if (m) {
          Object.assign(m.unit, { zh_text: zhVal, text: zhVal, en_text: enVal });
          if (state.worksCache[m.work_id]) {
            const cu = state.worksCache[m.work_id].units.find((x) => x.unit_id === uid);
            if (cu) Object.assign(cu, { zh_text: zhVal, text: zhVal, en_text: enVal });
          }
        }
      });

      if (state.reviewerLang === 'en' || state.reviewerLang === 'both') {
        state.humanEdits[`page_en_verified:${pid}`] = { verified: true };
        entries.push({ target_key: `page_en_verified:${pid}`, verified: true });
      }
      if (state.reviewerLang === 'zh' || state.reviewerLang === 'both') {
        state.humanEdits[`page_zh_verified:${pid}`] = { verified: true };
        entries.push({ target_key: `page_zh_verified:${pid}`, verified: true });
      }
      if (state.reviewerLang === 'both') {
        state.humanEdits[`page_verified:${pid}`] = { verified: true };
        entries.push({ target_key: `page_verified:${pid}`, verified: true });
      }

      queueEditsSave({ entries });
      state.rapidActiveUnitId = null;
      if (!['book_attention', 'all_attention', 'ocr_disputes', 'attention'].includes(state.rapidFilter)) {
        state.rapidIdx = Math.min(queue.length - 1, state.rapidIdx + 1);
      }
      renderRapidStudio();
    });
  }

  function bindRapidToolbarEvents() {
    els.stageContent.querySelectorAll('[data-revlang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.reviewerLang = btn.dataset.revlang;
        localStorage.setItem('ey_reviewer_lang', state.reviewerLang);
        state.rapidIdx = 0;
        state.rapidActiveUnitId = null;
        renderRapidStudio();
      });
    });
    els.stageContent.querySelectorAll('[data-rfilter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.rapidFilter = btn.dataset.rfilter;
        state.rapidIdx = 0;
        state.rapidActiveUnitId = null;
        renderRapidStudio();
      });
    });
    const fontDec = document.getElementById('rapid-font-dec');
    const fontInc = document.getElementById('rapid-font-inc');
    if (fontDec) {
      fontDec.addEventListener('click', () => {
        state.rapidFontSizeRem = Math.max(0.88, Math.round((state.rapidFontSizeRem - 0.08) * 100) / 100);
        localStorage.setItem('ey_rapid_font_rem', String(state.rapidFontSizeRem));
        renderRapidStudio();
      });
    }
    if (fontInc) {
      fontInc.addEventListener('click', () => {
        state.rapidFontSizeRem = Math.min(1.42, Math.round((state.rapidFontSizeRem + 0.08) * 100) / 100);
        localStorage.setItem('ey_rapid_font_rem', String(state.rapidFontSizeRem));
        renderRapidStudio();
      });
    }
    const toggleCrops = document.getElementById('rapid-toggle-crops');
    if (toggleCrops) {
      toggleCrops.addEventListener('click', () => {
        state.rapidInlineCrops = !state.rapidInlineCrops;
        localStorage.setItem('ey_rapid_inline_crops', state.rapidInlineCrops ? '1' : '0');
        renderRapidStudio();
      });
    }
    const prev = document.getElementById('rapid-prev-btn');
    const next = document.getElementById('rapid-next-btn');
    if (prev) prev.addEventListener('click', () => stepRapid(-1));
    if (next) next.addEventListener('click', () => stepRapid(1));
  }

  /* =========================================================================
   * 2. READING ROOM VIEW (ON-DEMAND WORK SHARDS + PROGRESSIVE PLATES)
   * ========================================================================= */
  async function renderReaderView() {
    const book = getCurrentBook();
    if (!book || !book.works.length) return;
    const workSummary = book.works.find((w) => w.work_id === state.currentWorkId) || book.works[0];
    state.currentWorkId = workSummary.work_id;

    if (!state.worksCache[workSummary.work_id]) {
      els.stageContent.innerHTML = `<p style="font-family:var(--font-mono); font-size:0.8rem; color:var(--ink-muted);">Loading ${escapeHtml(workSummary.title)}…</p>`;
    }
    const work = await fetchWork(workSummary.work_id);
    if (!work) return;

    prefetchAdjacentWorks(book, work.work_id);

    const containerClass = state.langMode === 'parallel' ? 'essay-container mode-parallel' : 'essay-container';
    const folioHeader = work.folio_span && work.folio_span.length
      ? `Printed Pages ${work.folio_span[0]}–${work.folio_span[work.folio_span.length - 1]}`
      : `${(work.source_pages || []).length} Archival Page(s)`;

    const figsByPage = {};
    (work.figures || []).forEach((f) => {
      (figsByPage[f.source_page_id] = figsByPage[f.source_page_id] || []).push(f);
    });
    const renderedFigPages = new Set();

    let html = `
      <article class="${containerClass}">
        <header class="work-header">
          <div class="work-kicker">${escapeHtml(BOOK_LABELS[book.book_id] || book.book_id)} · ${escapeHtml(folioHeader)}</div>
          <h1 class="work-h1">${escapeHtml(work.title)}</h1>
          ${work.byline ? `<div class="work-byline">${escapeHtml(work.byline)}</div>` : ''}
        </header>
    `;

    work.units.forEach((u, idx) => {
      if (u.role === 'archive_hiatus') {
        html += `<div class="hiatus-banner">${escapeHtml(u.text)}</div>`;
        return;
      }

      const prov = (u.provenance && u.provenance[0]) || {};
      const pageId = prov.page_id;

      if (pageId && figsByPage[pageId] && !renderedFigPages.has(pageId)) {
        renderedFigPages.add(pageId);
        figsByPage[pageId].forEach((fig) => {
          const plateRel = fig.fast_plate_webp || fig.plate_webp;
          const whAttr = (fig.width && fig.height) ? `width="${fig.width}" height="${fig.height}" style="height:auto;"` : '';
          html += `
            <figure class="plate-figure" data-plate-page="${escapeHtml(fig.source_page_id)}">
              <img src="/media/${escapeHtml(plateRel)}" ${whAttr} alt="${escapeHtml(fig.caption_text || fig.figure_type)}" loading="lazy" decoding="async" />
              <figcaption class="plate-caption">
                <span>${escapeHtml(fig.caption_text || fig.figure_type.replace(/_/g, ' '))}</span>
                <span class="plate-credit">${escapeHtml(fig.credit_text || ('Scan ' + fig.source_image_id))}</span>
              </figcaption>
            </figure>
          `;
        });
      }

      const folios = (u.provenance || []).map((p) => p.folio ? `p.${p.folio}` : p.source_image_id).join(' → ');
      const seamBadge = u.stitched_across_pages ? '<span class="badge badge-seam">⇄ Cross-Page Stitch</span>' : '';
      const draftBadge = (state.langMode !== 'zh' && u.translation_status === 'unreviewed_machine_draft' && !isUnitEnVerified(u.unit_id, pageId))
        ? '<span class="badge badge-draft">Draft Translation</span>'
        : '';

      let bodyHtml = '';
      if (state.langMode === 'zh') {
        bodyHtml = `<div class="zh-prose">${formatReadableProseHtml(u.zh_text || u.text, 'zh', u.role)}</div>`;
      } else if (state.langMode === 'en') {
        bodyHtml = `<div class="en-prose">${formatReadableProseHtml(u.en_text || u.text, 'en', u.role)}</div>`;
      } else {
        bodyHtml = `
          <div class="unit-content-parallel">
            <div class="zh-prose">${formatReadableProseHtml(u.zh_text || u.text, 'zh', u.role)}</div>
            <div class="en-prose">${formatReadableProseHtml(u.en_text || '', 'en', u.role)}</div>
          </div>
        `;
      }

      html += `
        <div class="unit-row unit-role-${escapeHtml(u.role)}" data-unit-idx="${idx}" id="unit-${escapeHtml(u.unit_id)}">
          <div class="unit-meta-bar">
            <span class="folio-pill" title="Click to inspect original camera scan">${escapeHtml(folios)}</span>
            ${tierBadge(u.review_tier, pageId, u.unit_id)}
            ${seamBadge}
            ${draftBadge}
          </div>
          ${bodyHtml}
        </div>
      `;
    });

    html += `</article>`;
    els.stageContent.innerHTML = html;

    els.stageContent.querySelectorAll('.unit-row').forEach((row) => {
      row.addEventListener('click', () => {
        els.stageContent.querySelectorAll('.unit-row').forEach((r) => r.classList.remove('selected'));
        row.classList.add('selected');
        const u = work.units[Number(row.dataset.unitIdx)];
        openUnitDrawer(u);
      });
    });

    els.stageContent.querySelectorAll('.plate-figure').forEach((figEl) => {
      figEl.addEventListener('click', () => openPageScanById(figEl.dataset.platePage));
    });

    if (state.highlightUnitId) {
      const targetEl = document.getElementById(`unit-${state.highlightUnitId}`);
      state.highlightUnitId = null;
      if (targetEl) {
        targetEl.classList.add('flash-target');
        setTimeout(() => targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40);
      }
    }
  }

  async function openUnitDrawer(unit) {
    state.selectedUnit = unit;
    state.selectedPageId = null;
    state.drawerOpen = true;
    state.zoomPct = 100;
    els.btnZoomReset.textContent = '100%';
    els.drawerImg.style.transform = 'scale(1)';
    updateDrawerVisibility();

    const prov = (unit.provenance && unit.provenance[0]) || {};
    const fastRel = state.showFullSpread
      ? (prov.fast_spread_webp || fastPagePath(prov.full_scan_webp))
      : (prov.fast_page_webp || fastPagePath(prov.page_webp));
    const masterRel = state.showFullSpread ? prov.full_scan_webp : prov.page_webp;

    els.drawerTitle.textContent = `${prov.source_image_id || ''} · ${prov.page_id || ''}${prov.folio ? ' (p.' + prov.folio + ')' : ''}`;
    setDrawerProgressiveImage(fastRel, masterRel);

    const pageDetail = prov.page_id ? await fetchRapidPage(prov.page_id) : null;
    const disputes = (pageDetail && pageDetail.double_key_metrics && pageDetail.double_key_metrics.dispute_windows) || [];
    const agreePct = pageDetail && pageDetail.double_key_metrics
      ? (pageDetail.double_key_metrics.substantive_agreement_rate * 100).toFixed(2)
      : '100.00';

    const disputeHtml = renderDisputeWindowsHtml(disputes, { interactive: false, maxMicro: 20 });

    els.drawerBody.innerHTML = `
      <div style="margin-bottom: 0.75rem;">
        <div class="rail-section-label">Double-Keying Agreement: ${agreePct}%</div>
        ${disputeHtml}
      </div>

      <div class="rail-section-label">Verify / Save Human Overlay Edit</div>
      <label style="font-family:var(--font-mono); font-size:0.7rem; display:block; margin-bottom:0.2rem;">Source Text (As Printed)</label>
      <textarea class="edit-textarea" id="edit-zh-box">${escapeHtml(unit.zh_text || unit.text)}</textarea>

      <label style="font-family:var(--font-mono); font-size:0.7rem; display:block; margin-bottom:0.2rem;">English Translation</label>
      <textarea class="edit-textarea" id="edit-en-box">${escapeHtml(unit.en_text || '')}</textarea>

      <div style="display:flex; gap:0.5rem; align-items:center;">
        <button class="primary-btn" id="btn-save-overlay">Save &amp; Mark Verified</button>
        <span id="save-feedback" style="font-family:var(--font-mono); font-size:0.72rem; color:var(--tier-green);"></span>
      </div>
    `;

    document.getElementById('btn-save-overlay').addEventListener('click', () => {
      const newZh = document.getElementById('edit-zh-box').value;
      const newEn = document.getElementById('edit-en-box').value;
      unit.zh_text = newZh;
      unit.text = newZh;
      unit.en_text = newEn;
      unit.review_tier = 'human_verified';
      unit.translation_status = 'human_verified';
      queueEditsSave({
        unit_id: unit.unit_id,
        page_id: prov.page_id,
        block_index: prov.block_index,
        edited_zh: newZh,
        edited_en: newEn
      });
      document.getElementById('save-feedback').textContent = 'Saved ✓';
      renderCenter();
    });
  }

  async function openPageScanById(pageId) {
    state.selectedUnit = null;
    state.selectedPageId = pageId;
    state.drawerOpen = true;
    state.zoomPct = 100;
    els.btnZoomReset.textContent = '100%';
    els.drawerImg.style.transform = 'scale(1)';
    updateDrawerVisibility();

    const p = await fetchRapidPage(pageId);
    if (!p) return;
    els.drawerTitle.textContent = `${p.source_image_id} · ${p.page_id}`;
    const fastRel = state.showFullSpread ? p.fast_spread_webp : p.fast_page_webp;
    const masterRel = state.showFullSpread ? p.full_scan_webp : p.page_webp;
    setDrawerProgressiveImage(fastRel, masterRel);

    const disputes = (p.double_key_metrics && p.double_key_metrics.dispute_windows) || [];
    const agreePct = p.double_key_metrics
      ? (p.double_key_metrics.substantive_agreement_rate * 100).toFixed(2)
      : '100.00';
    const disputeHtml = renderDisputeWindowsHtml(disputes, { interactive: false, maxMicro: 25 });

    els.drawerBody.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.65rem;">
        <span style="font-family:var(--font-mono); font-size:0.75rem;">Folio: <strong>${escapeHtml(p.printed_folio || '—')}</strong> · ${tierBadge(p.review_tier, pageId)}</span>
        <button class="primary-btn" id="btn-jump-rapid">Edit in ⚡ Rapid Review</button>
      </div>
      <div class="rail-section-label">Double-Keying Agreement: ${agreePct}% (${disputes.length} dispute spans)</div>
      ${disputeHtml}
    `;

    document.getElementById('btn-jump-rapid').addEventListener('click', () => {
      closeDrawer();
      state.viewMode = 'rapid';
      if (p.assigned_book) {
        state.currentBookId = p.assigned_book;
        els.bookSelect.value = p.assigned_book;
      }
      state.rapidFilter = 'book_attention';
      const q = getRapidQueue();
      const idx = q.findIndex((item) => item.page_id === pageId);
      if (idx >= 0) {
        state.rapidIdx = idx;
      } else {
        state.rapidFilter = 'book_seq';
        const bq = getRapidQueue();
        state.rapidIdx = Math.max(0, bq.findIndex((item) => item.page_id === pageId));
      }
      document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === 'rapid'));
      renderAll();
    });
  }

  /* =========================================================================
   * 3. PROOFING & GOLD CER TELEMETRY VIEW
   * ========================================================================= */
  function renderDisputesAndCerView() {
    const summary = state.ocrMeta || {};
    const strata = summary.stratum_disagreement_stats || {};
    const tiers = summary.review_tier_counts || {};
    const pages = summary.pages || [];

    const strataRows = Object.entries(strata)
      .map(([st, v]) => {
        const agree = (100 - (v.disagreement_rate_pct || 0)).toFixed(3);
        return `
          <tr>
            <td><strong>${escapeHtml(st)}</strong></td>
            <td>${v.pages}</td>
            <td>${v.total_chars.toLocaleString()}</td>
            <td>${v.disputed_chars}</td>
            <td>${v.disagreement_rate_pct}%</td>
            <td><strong>${agree}%</strong></td>
          </tr>
        `;
      })
      .join('');

    const flaggedPages = pages
      .filter((p) => p.review_tier !== 'green_exact_consensus')
      .sort((a, b) => (b.disputed_chars || 0) - (a.disputed_chars || 0));

    const pageRows = flaggedPages
      .map((p) => {
        const dw = (p.sample_diffs || [])
          .map((d) => `<span class="diff-g">${escapeHtml(String(d.g || '∅').replace(/\s+/g, ' '))}</span>/<span class="diff-c">${escapeHtml(String(d.c || '∅').replace(/\s+/g, ' '))}</span>`)
          .join(' · ');
        return `
          <tr data-pid="${escapeHtml(p.page_id)}" style="cursor:pointer;">
            <td><code>${escapeHtml(p.page_id)}</code></td>
            <td>${escapeHtml(p.pilot_stratum || p.assigned_book)}</td>
            <td>${escapeHtml(p.printed_folio || '—')}</td>
            <td>${tierBadge(p.review_tier, p.page_id)}</td>
            <td>${p.disputed_chars || 0} / ${p.total_chars || 0}</td>
            <td>${dw || 'Diplomatic / folio check'}</td>
          </tr>
        `;
      })
      .join('');

    const gCer = state.goldCer || {};
    const goldRows = (gCer.pages || [])
      .map((r) => `
        <tr>
          <td><code>${escapeHtml(r.page_id)}</code></td>
          <td>${escapeHtml(r.stratum)}</td>
          <td>${r.gold_substantive_chars.toLocaleString()}</td>
          <td>${r.gemini_4_neon.cer_pct}% (${r.gemini_4_neon.errors})</td>
          <td>${r.claude_sonnet_5_5.cer_pct}% (${r.claude_sonnet_5_5.errors})</td>
          <td><strong>${r.reconciled_canonical.cer_pct}% (${r.reconciled_canonical.errors})</strong></td>
        </tr>
      `)
      .join('');

    els.stageContent.innerHTML = `
      <div class="ledger-wrap">
        <header class="work-header">
          <div class="work-kicker">Empirical Double-Keying Telemetry · 1,005 Archival Pages</div>
          <h1 class="work-h1">Measured CER &amp; Exception Triage Queue</h1>
          <div class="work-byline">
            Exact Consensus (Green): ${tiers.green_exact_consensus || 0} pages ·
            Adjudicated (Amber): ${tiers.amber_adjudicated || 0} pages ·
            Needs Human Check (Red): ${tiers.red_needs_human || 0} pages
          </div>
        </header>

        ${goldRows ? `
          <h2 class="rail-section-label">Human-Proofread Gold Set Character Error Rate (CER) — ${gCer.printed_gold_substantive_chars || 0} Printed Chars: ${gCer.printed_reconciled_double_key_cer_pct}% CER</h2>
          <table class="ledger-table">
            <thead>
              <tr>
                <th>Gold Page</th>
                <th>Stratum</th>
                <th>Gold Chars</th>
                <th>Gemini 4 Neon CER</th>
                <th>Claude Sonnet 5.5 CER</th>
                <th>Reconciled CER</th>
              </tr>
            </thead>
            <tbody>${goldRows}</tbody>
          </table>
        ` : ''}

        <h2 class="rail-section-label">Measured Agreement by Volume / Content Stratum</h2>
        <table class="ledger-table">
          <thead>
            <tr>
              <th>Volume / Stratum</th>
              <th>Pages</th>
              <th>Substantive Chars</th>
              <th>Disputed Chars</th>
              <th>Raw Disagreement %</th>
              <th>Consensus %</th>
            </tr>
          </thead>
          <tbody>${strataRows}</tbody>
        </table>

        <h2 class="rail-section-label">Prioritized Red &amp; Amber Queue (Click Any Row to Inspect Scan or Edit in ⚡ Rapid Review)</h2>
        <table class="ledger-table" id="flagged-pages-table">
          <thead>
            <tr>
              <th>Page ID</th>
              <th>Volume</th>
              <th>Folio</th>
              <th>Tier</th>
              <th>Disputed Chars</th>
              <th>Sample Character Diffs (G / C)</th>
            </tr>
          </thead>
          <tbody>${pageRows}</tbody>
        </table>
      </div>
    `;

    document.querySelectorAll('#flagged-pages-table tr[data-pid]').forEach((tr) => {
      tr.addEventListener('click', () => openPageScanById(tr.dataset.pid));
    });
  }

  /* =========================================================================
   * 4. VISUAL 933-FRAME BOOK SPLITTER & PAGE ORDER SORTER
   * ========================================================================= */
  async function renderCatalogSorterView() {
    const cat = state.catalog || {};
    const counts = cat.book_frame_counts || {};
    const allBuckets = Object.keys(BOOK_LABELS).filter((k) => counts[k] !== undefined);
    if (!allBuckets.includes(state.sorterBookFilter)) {
      state.sorterBookFilter = allBuckets[0] || 'book5_cinedossier';
    }

    els.stageContent.innerHTML = `<p style="font-family:var(--font-mono); color:var(--ink-muted);">Loading visual filmstrip for ${escapeHtml(state.sorterBookFilter)}…</p>`;
    const r = await fetch(`/api/catalog_frames/${encodeURIComponent(state.sorterBookFilter)}`);
    const payload = await r.json();
    let frames = payload.frames || [];

    if (state.sorterBookFilter === 'book1b_selected_writings' && state.sorterReverse1B) {
      frames = frames.slice().reverse();
    }

    const bucketOptions = allBuckets
      .map((b) => `<option value="${escapeHtml(b)}" ${b === state.sorterBookFilter ? 'selected' : ''}>${escapeHtml(BOOK_LABELS[b] || b)} (${counts[b]} frames)</option>`)
      .join('');

    const cardsHtml = frames
      .map((f) => {
        const rot = Number(f.rotation_cw || 0);
        const scaleFix = (rot === 90 || rot === 270) ? 'scale(0.76)' : 'scale(1)';
        const fol = (f.visible_folios || []).join(',');
        return `
          <div class="sorter-card ${f.is_primary_take ? '' : 'is-retake'}" data-fid="${escapeHtml(f.image_id)}">
            <div class="sorter-thumb-box">
              <img src="/media/${escapeHtml(f.triage_jpg)}" alt="${escapeHtml(f.image_id)}" loading="lazy" decoding="async" style="transform: rotate(${rot}deg) ${scaleFix};" />
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong>${escapeHtml(f.image_id)}</strong>
              <span class="badge ${f.page_role.includes('cover') ? 'badge-seam' : 'badge-draft'}">${escapeHtml(f.page_role)}</span>
            </div>
            <div style="color:var(--ink-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
              ${fol ? 'p.' + escapeHtml(fol) + ' · ' : ''}${escapeHtml(f.header_clue || f.framing)}
            </div>
            <div style="display:flex; gap:0.3rem; margin-top:auto;">
              <button class="icon-btn btn-rot-frame" data-fid="${escapeHtml(f.image_id)}" data-rot="${rot}" title="Rotate 90° CW">↻ ${rot}°</button>
              <button class="icon-btn btn-toggle-take" data-fid="${escapeHtml(f.image_id)}" data-prim="${f.is_primary_take ? '1' : '0'}">
                ${f.is_primary_take ? '✓ Primary' : 'Alt Retake'}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    els.stageContent.innerHTML = `
      <div class="rapid-shell">
        <div class="rapid-toolbar">
          <div style="display:flex; gap:0.65rem; align-items:center; flex-wrap:wrap;">
            <strong style="font-family:var(--font-mono); font-size:0.78rem;">Inspect Volume Split &amp; Order:</strong>
            <select id="sorter-bucket-select" class="book-select">${bucketOptions}</select>
            ${state.sorterBookFilter === 'book1b_selected_writings' ? `
              <button class="icon-btn" id="btn-toggle-1b-dir">
                ${state.sorterReverse1B ? 'Showing Reading Order (Cover → p.59)' : 'Showing Raw Camera Order (p.59 → Cover)'}
              </button>
            ` : ''}
          </div>
          <div style="font-family:var(--font-mono); font-size:0.74rem; color:var(--ink-secondary);">
            ${frames.length} frames in volume · Click ↻ to fix any rotation or toggle Primary/Retake
          </div>
        </div>

        <div class="sorter-grid">${cardsHtml}</div>
      </div>
    `;

    document.getElementById('sorter-bucket-select').addEventListener('change', (e) => {
      state.sorterBookFilter = e.target.value;
      renderCatalogSorterView();
    });

    const btn1b = document.getElementById('btn-toggle-1b-dir');
    if (btn1b) {
      btn1b.addEventListener('click', () => {
        state.sorterReverse1B = !state.sorterReverse1B;
        renderCatalogSorterView();
      });
    }

    els.stageContent.querySelectorAll('.btn-rot-frame').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fid = btn.dataset.fid;
        const nextRot = (Number(btn.dataset.rot) + 90) % 360;
        queueEditsSave({ entries: [{ target_key: `frame:${fid}`, rotation_cw: nextRot }] });
        setTimeout(renderCatalogSorterView, 60);
      });
    });

    els.stageContent.querySelectorAll('.btn-toggle-take').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fid = btn.dataset.fid;
        const nextPrim = btn.dataset.prim !== '1';
        queueEditsSave({ entries: [{ target_key: `frame:${fid}`, is_primary_take: nextPrim }] });
        setTimeout(renderCatalogSorterView, 60);
      });
    });
  }

  function bindFlightKitModal() {
    const openBtn = document.getElementById('btn-open-flight');
    const closeBtn = document.getElementById('btn-close-flight');
    const modal = document.getElementById('flight-modal');
    const fileInput = document.getElementById('flight-import-input');
    const statusEl = document.getElementById('flight-import-status');
    const progBox = document.getElementById('flight-dl-progress-box');
    const progText = document.getElementById('flight-dl-status-text');
    const progBar = document.getElementById('flight-dl-bar');
    if (!openBtn || !modal) return;

    openBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      modal.hidden = false;
    });
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        modal.hidden = true;
      });
    }
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.hidden) {
        modal.hidden = true;
      }
    });

    let dlInFlight = false;
    modal.querySelectorAll('[data-flight-dl]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        if (dlInFlight) return;
        dlInFlight = true;
        const url = btn.dataset.flightDl;
        const filename = btn.dataset.flightName || 'edward_yang_flight_bundle';
        const estMb = Math.max(0.1, Number(btn.dataset.flightMb) || 10);

        if (progBox) progBox.hidden = false;
        if (progBar) progBar.style.width = '3%';
        if (progText) progText.textContent = `Packaging & streaming ${filename} (0.0 MB / ~${estMb} MB)… Keep this modal open.`;

        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const reader = res.body && res.body.getReader ? res.body.getReader() : null;
          let blob;
          if (reader) {
            const chunks = [];
            let received = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              chunks.push(value);
              received += value.byteLength;
              const mb = (received / (1024 * 1024)).toFixed(1);
              const pct = Math.min(98, Math.round((received / (estMb * 1024 * 1024)) * 100));
              if (progBar) progBar.style.width = `${Math.max(4, pct)}%`;
              if (progText) progText.textContent = `Streaming ${filename}: ${mb} MB / ~${estMb} MB (${pct}%)…`;
            }
            blob = new Blob(chunks, { type: res.headers.get('Content-Type') || 'application/octet-stream' });
          } else {
            blob = await res.blob();
          }

          if (progBar) progBar.style.width = '100%';
          const finalMb = (blob.size / (1024 * 1024)).toFixed(1);
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = filename;
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          setTimeout(() => {
            document.body.removeChild(a);
            URL.revokeObjectURL(blobUrl);
          }, 15000);
          if (progText) {
            progText.textContent = `✓ Ready (${finalMb} MB)! Check your browser Downloads folder (if the embedded Preview pane blocks downloads, open in an external tab or ask in chat to push to your GitHub repo).`;
          }
        } catch (err) {
          if (progText) progText.textContent = `Download error (${err.message}). If the Preview proxy timed out on a large archive, ask in chat to publish it to your private GitHub repo for instant download.`;
        } finally {
          dlInFlight = false;
        }
      });
    });

    if (fileInput) {
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        if (statusEl) statusEl.textContent = 'Importing…';
        try {
          const text = await f.text();
          const res = await fetch('/api/import_edits', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-ndjson' },
            body: text
          });
          const data = await res.json();
          const initRes = await fetch('/api/init');
          const initJson = await initRes.json();
          state.humanEdits = initJson.human_edits || {};
          state.worksCache = {};
          state.rapidPageCache = {};
          updateMastheadSummary();
          await renderAll();
          if (statusEl) statusEl.textContent = `✓ Imported ${data.imported_entries || 0} flight edits!`;
        } catch (err) {
          if (statusEl) statusEl.textContent = 'Import failed — check .jsonl file';
        }
        fileInput.value = '';
      });
    }
  }

  bindFlightKitModal();
  init();
})();
