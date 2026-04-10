(() => {
  const SELECTOR_IFRAME = '#product-description-rof_ifr'; // TinyMCE 등 iframe 기반 편집기
  const SELECTOR_CM_EDITOR = '.cm-editor'; // CodeMirror 컨테이너
  const SELECTOR_CM_CONTENT = '.cm-lineWrapping'; // CodeMirror 편집 영역

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function waitForSelector(selector, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const check = () => {
        const el = document.querySelector(selector);
        if (el) return resolve(el);
        if (Date.now() - start > timeoutMs) return reject(new Error(`Timeout: ${selector}`));
        requestAnimationFrame(check);
      };
      check();
    });
  }

  function waitForAny(selectors, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const check = () => {
        for (const selector of selectors) {
          const el = document.querySelector(selector);
          if (el) return resolve({ selector, el });
        }
        if (Date.now() - start > timeoutMs) return reject(new Error(`Timeout: ${selectors.join(', ')}`));
        requestAnimationFrame(check);
      };
      check();
    });
  }

  function traverseAllNodes(root, visit, maxDepth = 5, depth = 0) {
    if (!root || depth > maxDepth) return;
    visit(root);
    // shadow root
    if (root.shadowRoot) {
      traverseAllNodes(root.shadowRoot, visit, maxDepth, depth + 1);
    }
    // children
    const children = root.children || [];
    for (const child of children) {
      traverseAllNodes(child, visit, maxDepth, depth + 1);
    }
  }

  function findElementByAriaLabel(labels, contains = true) {
    let found = null;
    const lowered = labels.map(s => s.toLowerCase());
    traverseAllNodes(document, (node) => {
      if (found) return;
      if (!(node instanceof Element)) return;
      const al = node.getAttribute('aria-label');
      if (!al) return;
      const val = al.trim().toLowerCase();
      if (contains) {
        if (lowered.some(k => val.includes(k))) found = node;
      } else {
        if (lowered.some(k => val === k)) found = node;
      }
    });
    return found;
  }

  async function clickByAriaLabel(labelOrLabels, timeoutMs = 8000) {
    const labels = Array.isArray(labelOrLabels) ? labelOrLabels : [labelOrLabels];
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const el =
        findElementByAriaLabel(labels, true) || // 부분일치 우선 (다국어/확장)
        Array.from(document.querySelectorAll('[aria-label]'))
          .find(e => {
            const v = e.getAttribute('aria-label')?.trim().toLowerCase();
            return v && labels.map(s => s.toLowerCase()).includes(v);
          });
      if (el) {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
      }
      await wait(200);
    }
    return false;
  }

  function replaceAll(source, search, replacement) {
    if (!search) return replacement;
    // Escape regex special chars in 'search'
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return source.replace(new RegExp(escaped, 'g'), replacement);
  }

  function buildLooseWhitespaceRegex(sample) {
    // 공백/개행 차이를 허용하는 정규식 생성
    // 1) 특수문자 이스케이프
    const escaped = sample.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 2) 공백 뭉텅이를 \\s+ 로 치환
    const wsNormalized = escaped.replace(/\s+/g, '\\s+');
    try {
      return new RegExp(wsNormalized, 'gms');
    } catch (_) {
      return null;
    }
  }

  function decodeHtmlEntities(str) {
    try {
      const div = document.createElement('div');
      div.innerHTML = str;
      return div.textContent || div.innerText || '';
    } catch (_) {
      return str;
    }
  }

  function encodeHtmlEntities(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 비교용: 공백·탭·줄바꿈·NBSP 등을 모두 제거한 문자열 (태그/텍스트 공백 무시) */
  function stripAllWhitespaceForCompare(s) {
    return String(s).replace(/[\s\u00A0\uFEFF]+/g, '');
  }

  /**
   * 원문 source에서 as-is와 “공백 무시”로 동일한 첫 구간의 [start,end) 인덱스.
   */
  function findWhitespaceStrippedRange(source, asIs) {
    const s = String(source);
    const needleRaw = String(asIs);
    const hay = stripAllWhitespaceForCompare(s);
    const needle = stripAllWhitespaceForCompare(needleRaw);
    if (!needle.length) return null;
    const ni = hay.indexOf(needle);
    if (ni === -1) return null;

    let nonWsBefore = 0;
    let start = -1;
    for (let i = 0; i < s.length; i++) {
      if (/[\s\u00A0\uFEFF]/.test(s[i])) continue;
      if (nonWsBefore === ni) {
        start = i;
        break;
      }
      nonWsBefore++;
    }
    if (start === -1) return null;

    let matched = 0;
    let end = start;
    for (let i = start; i < s.length && matched < needle.length; i++) {
      if (/[\s\u00A0\uFEFF]/.test(s[i])) continue;
      matched++;
      end = i + 1;
    }
    if (matched < needle.length) return null;
    return { start, end, kind: 'ignore-all-whitespace' };
  }

  function replaceAllWhitespaceStripped(source, asIs, toBe) {
    let result = String(source);
    let guard = 0;
    while (guard++ < 5000) {
      const range = findWhitespaceStrippedRange(result, asIs);
      if (!range) break;
      result = result.slice(0, range.start) + toBe + result.slice(range.end);
    }
    return result;
  }

  /**
   * 클립보드/에디터 본문과 as-is 문자열이 줄바꿈·공백만 다를 때 매칭.
   * 순서: 완전 일치 → 공백/개행 느슨 → HTML 태그 주변 여백 느슨 → 공백·줄바꿈 전부 무시
   */
  function findAsIsRangeInSource(source, asIs) {
    const s = String(source);
    const needle = String(asIs);
    if (!needle.length) return null;

    const exactIdx = s.indexOf(needle);
    if (exactIdx !== -1) {
      return { start: exactIdx, end: exactIdx + needle.length, kind: 'exact' };
    }

    const looseWs = buildLooseWhitespaceRegex(needle);
    if (looseWs) {
      try {
        looseWs.lastIndex = 0;
        const m = looseWs.exec(s);
        if (m) {
          return { start: m.index, end: m.index + m[0].length, kind: 'loose-ws' };
        }
      } catch (_) {}
    }

    const htmlLoose = buildHtmlAwareRegex(needle);
    if (htmlLoose) {
      try {
        htmlLoose.lastIndex = 0;
        const m = htmlLoose.exec(s);
        if (m) {
          return { start: m.index, end: m.index + m[0].length, kind: 'loose-html' };
        }
      } catch (_) {}
    }

    const wsIgnored = findWhitespaceStrippedRange(s, needle);
    if (wsIgnored) return wsIgnored;

    return null;
  }

  function replaceAllAsIsMatches(source, asIs, toBe) {
    const s = String(source);
    const needle = String(asIs);
    if (!needle.length) return s;

    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(escaped).test(s)) {
      return s.replace(new RegExp(escaped, 'g'), () => toBe);
    }

    const looseWs = buildLooseWhitespaceRegex(needle);
    if (looseWs) {
      try {
        const re = new RegExp(looseWs.source, looseWs.flags);
        looseWs.lastIndex = 0;
        if (re.test(s)) {
          return s.replace(new RegExp(looseWs.source, looseWs.flags), () => toBe);
        }
      } catch (_) {}
    }

    const htmlLoose = buildHtmlAwareRegex(needle);
    if (htmlLoose) {
      try {
        if (new RegExp(htmlLoose.source, htmlLoose.flags).test(s)) {
          return s.replace(new RegExp(htmlLoose.source, htmlLoose.flags), () => toBe);
        }
      } catch (_) {}
    }

    const wsOut = replaceAllWhitespaceStripped(s, needle, toBe);
    if (wsOut !== s) return wsOut;

    return s;
  }

  function buildHtmlAwareRegex(htmlSample) {
    try {
      // as-is가 HTML 블록일 때, 속성/개행/여백/따옴표 차이를 느슨하게 허용하는 정규식 생성
      let s = decodeHtmlEntities(htmlSample);
      s = s.replace(/\r\n?/g, '\n').split('\n').map(l => l.trim()).join('\n').trim();
      s = s.replace(/\u00A0/g, ' ');

      let esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      esc = esc
        .replace(/\\<\\//g, '</')
        .replace(/\\</g, '<')
        .replace(/\\>/g, '>')
        .replace(/</g, '\\s*<')
        .replace(/>/g, '>\\s*');
      esc = esc.replace(/\\s*=\\s*/g, '\\s*=\\s*');
      esc = esc.replace(/\\s+/g, '\\s+');
      esc = esc.replace(/\\"/g, '["]').replace(/\\'/g, "['\"]");

      return new RegExp(esc, 'gms');
    } catch (_) {
      return null;
    }
  }

  function logLargeText(label, text) {
    try {
      const s = String(text ?? '');
      console.log(`${label} length:`, s.length);
      console.log(s);
    } catch (e) {
      console.warn('logLargeText failed:', e);
    }
  }

  function selectAllAndLog(container, label = 'CM_SELECTION') {
    try {
      const sel = (container.ownerDocument || document).getSelection
        ? (container.ownerDocument || document).getSelection()
        : window.getSelection();
      if (!sel) return;
      const range = (container.ownerDocument || document).createRange();
      range.selectNodeContents(container);
      sel.removeAllRanges();
      sel.addRange(range);
      const text = container.innerText || container.textContent || '';
      logLargeText(label, text);
    } catch (e) {
      console.warn('selectAllAndLog failed:', e);
    }
  }

  function createTextWalker(root) {
    return document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  }

  function getTextLength(root) {
    let len = 0;
    const walker = createTextWalker(root);
    let node = walker.nextNode();
    while (node) {
      len += node.nodeValue?.length || 0;
      node = walker.nextNode();
    }
    return len;
  }

  function locateOffset(root, targetOffset) {
    // root 내부 텍스트 기준 targetOffset 위치의 (node, offset) 반환
    let acc = 0;
    const walker = createTextWalker(root);
    let node = walker.nextNode();
    while (node) {
      const textLen = node.nodeValue?.length || 0;
      if (acc + textLen >= targetOffset) {
        return { node, offset: targetOffset - acc };
      }
      acc += textLen;
      node = walker.nextNode();
    }
    return null;
  }

  function findMatchRanges(root, pattern) {
    // pattern: RegExp (global) 또는 string
    const sourceText = root.textContent || '';
    let ranges = [];
    if (typeof pattern === 'string') {
      const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pattern = new RegExp(escaped, 'g');
    }
    if (!pattern.global) {
      pattern = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
    }
    let m;
    while ((m = pattern.exec(sourceText)) !== null) {
      const start = m.index;
      const end = m.index + m[0].length;
      const startLoc = locateOffset(root, start);
      const endLoc = locateOffset(root, end);
      if (startLoc && endLoc) {
        ranges.push({
          startNode: startLoc.node,
          startOffset: startLoc.offset,
          endNode: endLoc.node,
          endOffset: endLoc.offset
        });
      }
      // 무한루프 방지
      if (m.index === pattern.lastIndex) pattern.lastIndex++;
    }
    return ranges;
  }

  async function replaceRangeWithInput(root, rangeInfo, replacement) {
    const selection = window.getSelection();
    const range = document.createRange();
    range.setStart(rangeInfo.startNode, rangeInfo.startOffset);
    range.setEnd(rangeInfo.endNode, rangeInfo.endOffset);
    selection.removeAllRanges();
    selection.addRange(range);
    root.focus?.();

    // 1) insertText
    let ok = document.execCommand('insertText', false, replacement);
    // 2) paste fallback
    if (!ok) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', replacement);
        const pasteEvent = new ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true
        });
        ok = root.dispatchEvent(pasteEvent);
      } catch (_) {}
    }
    // 3) beforeinput/input
    if (!ok) {
      const beforeInput = new InputEvent('beforeinput', {
        inputType: 'insertFromPaste',
        data: replacement,
        bubbles: true,
        cancelable: true
      });
      root.dispatchEvent(beforeInput);
      const inputEvt = new InputEvent('input', {
        inputType: 'insertFromPaste',
        data: replacement,
        bubbles: true,
        cancelable: true
      });
      root.dispatchEvent(inputEvt);
    }
    await wait(30);
  }

  function tryCmViewFromElement(el) {
    if (!el) return null;
    const raw = el.cmView || el._cmView;
    const v = raw && (raw.view || (raw.state && raw.state.doc ? raw : null));
    return v?.state?.doc ? v : null;
  }

  /** 문서·iframe·섀도 DOM에서 .cm-* 후보를 모아 cmView를 찾는다 */
  function findCodeMirrorViewAcrossDocs() {
    function getAllDocs(rootDoc) {
      const out = [];
      const queue = [rootDoc || document];
      const seen = new Set();
      while (queue.length) {
        const doc = queue.shift();
        if (!doc || seen.has(doc)) continue;
        seen.add(doc);
        out.push(doc);
        try {
          const ifr = doc.querySelectorAll('iframe');
          for (const f of ifr) {
            try {
              if (f.contentDocument) queue.push(f.contentDocument);
            } catch (_) {}
          }
        } catch (_) {}
      }
      return out;
    }

    function walkElements(root, visit, depth = 0) {
      if (!root || depth > 12) return;
      try {
        visit(root);
      } catch (_) {}
      if (root.shadowRoot) walkElements(root.shadowRoot, visit, depth + 1);
      const ch = root.children;
      if (ch) {
        for (let i = 0; i < ch.length; i++) walkElements(ch[i], visit, depth + 1);
      }
    }

    const docs = getAllDocs(document);
    for (const d of docs) {
      try {
        const top = d.documentElement || d.body;
        if (!top) continue;

        const tryOrder = [];
        walkElements(top, (node) => {
          if (!node || node.nodeType !== 1) return;
          if (
            node.classList &&
            (node.classList.contains('cm-lineWrapping') ||
              node.classList.contains('cm-editor') ||
              node.classList.contains('cm-content'))
          ) {
            tryOrder.push(node);
          }
        });

        for (const el of tryOrder) {
          const v = tryCmViewFromElement(el);
          if (v) return v;
        }

        const wrap = d.querySelector('.cm-lineWrapping');
        const v1 = tryCmViewFromElement(wrap);
        if (v1) return v1;
        const ed = d.querySelector('.cm-editor');
        const v2 = tryCmViewFromElement(ed);
        if (v2) return v2;

        let cur = d.querySelector('.cm-content');
        while (cur) {
          const v3 = tryCmViewFromElement(cur);
          if (v3) return v3;
          cur = cur.parentElement;
        }
      } catch (_) {}
    }
    return null;
  }

  async function setCodeMirrorDocumentText(newText) {
    const text = String(newText ?? '');
    const view = findCodeMirrorViewAcrossDocs();
    if (view) {
      const doc = view.state.doc;
      view.dispatch({
        changes: { from: 0, to: doc.length, insert: text }
      });
      await wait(30);
      return true;
    }

    console.warn(
      '[SHOPIFY_HTML_REPLACE] CodeMirror view API를 찾지 못해 contenteditable(execCommand/붙여넣기) 경로로 전체 교체합니다.'
    );
    await setCodeMirrorContentHtml(text);
    return true;
  }

  function getEditableRoot() {
    // 1) iframe 기반 편집기 우선
    const iframe = document.querySelector(SELECTOR_IFRAME);
    if (iframe && iframe.contentDocument) {
      const doc = iframe.contentDocument;
      // TinyMCE 등은 body가 편집 루트인 경우가 많음
      if (doc.body) return doc.body;
    }
    // 2) CodeMirror contenteditable
    let cmContent = document.querySelector(SELECTOR_CM_CONTENT);
    
    
    if (!cmContent) {
      // 섀도우 DOM 내부 탐색
      const candidates = [];
      (function collect(root, depth = 0) {
        if (depth > 5 || !root) return;
        if (root.querySelector) {
          const found = root.querySelector(SELECTOR_CM_CONTENT);
          if (found) candidates.push(found);
        }
        if (root.children) {
          for (const ch of root.children) collect(ch, depth + 1);
        }
        if (root.shadowRoot) collect(root.shadowRoot, depth + 1);
      })(document);
      cmContent = candidates[0] || null;
    }
    if (cmContent) return cmContent;
    return null;
  }

  async function setCodeMirrorContentHtml(newHtml) {
    // 편집 루트(auto-detect)
    // - iframe 기반: iframe.contentDocument.body
    // - CodeMirror: .cm-content[contenteditable="true"]
    // 두 경우 모두에 대해 동일한 입력 시뮬레이션 사용
    // 루트 준비될 때까지 대기
    await waitForAny([SELECTOR_IFRAME, SELECTOR_CM_CONTENT, SELECTOR_CM_EDITOR], 10000).catch(() => {});
    const contentEl = getEditableRoot();
    if (!contentEl) throw new Error('편집 가능한 영역을 찾지 못했습니다.');
    contentEl.focus();

    // 전체 선택
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(contentEl);
    selection.removeAllRanges();
    selection.addRange(range);

    // 1차: execCommand로 삽입
    let ok = document.execCommand('insertText', false, newHtml);

    // 2차: 붙여넣기 시뮬레이션 (CodeMirror가 paste를 선호하는 환경용)
    if (!ok) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', newHtml);
        const pasteEvent = new ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true
        });
        ok = contentEl.dispatchEvent(pasteEvent);
      } catch (_) {}
    }

    // 3차: beforeinput/input 시뮬레이션
    if (!ok) {
      const beforeInput = new InputEvent('beforeinput', {
        inputType: 'insertFromPaste',
        data: newHtml,
        bubbles: true,
        cancelable: true
      });
      contentEl.dispatchEvent(beforeInput);
      const inputEvt = new InputEvent('input', {
        inputType: 'insertFromPaste',
        data: newHtml,
        bubbles: true,
        cancelable: true
      });
      contentEl.dispatchEvent(inputEvt);
    }
    // 변경 안정화 대기
    await wait(200);

    // 저장/변경 감지를 위한 추가 이벤트
    const events = ['change', 'keyup', 'keydown', 'blur'];
    for (const type of events) {
      contentEl.dispatchEvent(new Event(type, { bubbles: true }));
    }

    return true;
  }

  function getLikelyEditorDocument() {
    // 접근 가능한 iframes 중에서 에디터가 있을 가능성이 가장 높은 문서를 선택
    let best = document;
    let bestScore = -1;
    try {
      const iframes = Array.from(document.querySelectorAll('iframe'));
      for (const iframe of iframes) {
        try {
          const doc = iframe.contentDocument;
          if (!doc) continue;
          const cmCount = doc.querySelectorAll('.cm-editor').length;
          const bodyLen = (doc.body && doc.body.innerText) ? doc.body.innerText.length : 0;
          const score = cmCount * 1000000 + bodyLen; // 에디터 개수 우선, 그 다음 텍스트 길이
          if (score > bestScore) {
            bestScore = score;
            best = doc;
          }
        } catch (_) {}
      }
    } catch (_) {}
    return best;
  }

  function findElementByIdAcrossDocs(id, rootDoc = document, maxDepth = 3) {
    try {
      const visited = new Set();
      function search(doc, depth) {
        if (!doc || depth > maxDepth || visited.has(doc)) return null;
        visited.add(doc);
        try {
          const direct = doc.getElementById(id);
          if (direct) return direct;
        } catch (_) {}
        // shadow roots
        try {
          const all = doc.querySelectorAll('*');
          for (const el of all) {
            if (el && el.shadowRoot) {
              const found = search(el.shadowRoot, depth + 1);
              if (found) return found;
            }
          }
        } catch (_) {}
        // iframes
        try {
          const iframes = doc.querySelectorAll('iframe');
          for (const iframe of iframes) {
            try {
              const childDoc = iframe.contentDocument;
              const found = search(childDoc, depth + 1);
              if (found) return found;
            } catch (_) {}
          }
        } catch (_) {}
        return null;
      }
      return search(rootDoc, 0);
    } catch (_) { return null; }
  }

  async function getCodeMirrorText() {
    async function readStableFromDoc(doc, attempts = 20, delayMs = 50) {
      let last = '';
      let stable = 0;
      for (let i = 0; i < attempts; i++) {
        try {
          // 우선순위: .cm-lineWrapping → .cm-editor
          const wrap = doc.querySelector('.cm-lineWrapping');
          let txt = wrap?.cmView?.view?.state?.doc?.toString?.();
          if (typeof txt !== 'string' || txt.length === 0) {
            const ed = doc.querySelector('.cm-editor');
            txt = ed?.cmView?.view?.state?.doc?.toString?.();
          }
          if (typeof txt === 'string') {
            if (txt === last) {
              stable += 1;
              if (stable >= 2) return txt; // 2회 연속 동일 → 안정 상태
            } else {
              stable = 0;
              last = txt;
            }
          }
        } catch (_) {}
        await wait(delayMs);
      }
      return last || '';
    }
    function getAllDocs(rootDoc) {
      const out = [];
      const queue = [rootDoc || document];
      const seen = new Set();
      while (queue.length) {
        const doc = queue.shift();
        if (!doc || seen.has(doc)) continue;
        seen.add(doc);
        out.push(doc);
        // depth-limited iframe traversal
        try {
          const iframes = Array.from(doc.querySelectorAll('iframe'));
          for (const iframe of iframes) {
            try {
              if (iframe.contentDocument) queue.push(iframe.contentDocument);
            } catch (_) {}
          }
        } catch (_) {}
      }
      return out;
    }
    function readFromDoc(doc) {
      try {
        // 1순위: .cm-lineWrapping 경로 (사용자 요청)
        const wrap = doc.querySelector('.cm-lineWrapping');
        const txt1 = wrap?.cmView?.view?.state?.doc?.toString?.();
        if (typeof txt1 === 'string' && txt1.length > 0) return txt1;
        // 2순위: .cm-editor 경로
        const ed = doc.querySelector('.cm-editor');
        const txt2 = ed?.cmView?.view?.state?.doc?.toString?.();
        if (typeof txt2 === 'string' && txt2.length > 0) return txt2;
      } catch (_) {}
      return '';
    }
    try {
      const docs = getAllDocs(document);
      for (const d of docs) {
        // 먼저 안정적으로 동일 값이 2회 연속 관측될 때까지 대기
        const got = await readStableFromDoc(d);
        if (got) return got;
        // 폴백: 즉시 읽기
        const now = readFromDoc(d);
        if (now) return now;
      }
    } catch (_) {}

    return '';
  }

  /**
   * .cm-content.cm-lineWrapping 클릭 → Ctrl/Cmd+A → Ctrl/Cmd+C 후 클립보드에 실린 값만 읽어 로그.
   * (CodeMirror state/doc 등 소스 API로 읽지 않음)
   */
  async function clickCmLineWrappingAndCopyLog() {
    function getAllDocs(root) {
      const out = [];
      const q = [root || document];
      const seen = new Set();
      while (q.length) {
        const d = q.shift();
        if (!d || seen.has(d)) continue;
        seen.add(d);
        out.push(d);
        try {
          for (const f of d.querySelectorAll('iframe')) {
            try {
              if (f.contentDocument) q.push(f.contentDocument);
            } catch (_) {}
          }
        } catch (_) {}
      }
      return out;
    }
    const docs = getAllDocs(document);
    let targetEl = null;
    let targetDoc = null;
    for (const d of docs) {
      const el = d.querySelector('.cm-content.cm-lineWrapping');
      if (!el) continue;
      targetEl = el;
      targetDoc = d;
      break;
    }

    if (!targetEl) {
      console.warn('clickCmLineWrappingAndCopyLog: .cm-content.cm-lineWrapping 없음');
      return '';
    }

    const view = targetDoc.defaultView || window;
    const isMac = /Mac|iPhone|iPod|iPad/i.test(navigator.platform || '');

    function dispatchModifierLetter(letter, code, keyCode) {
      const opts = {
        key: letter,
        code,
        keyCode,
        which: keyCode,
        bubbles: true,
        cancelable: true,
        view,
        ctrlKey: !isMac,
        metaKey: isMac
      };
      targetEl.dispatchEvent(new KeyboardEvent('keydown', opts));
      targetEl.dispatchEvent(new KeyboardEvent('keyup', opts));
    }

    try {
      const rect = targetEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const mouseOpts = {
        bubbles: true,
        cancelable: true,
        clientX: cx,
        clientY: cy,
        view,
        button: 0,
        buttons: 1
      };
      targetEl.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
      targetEl.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 }));
      targetEl.dispatchEvent(new MouseEvent('click', { ...mouseOpts, buttons: 0 }));
      targetEl.focus?.();
    } catch (e) {
      console.warn('clickCmLineWrappingAndCopyLog click failed:', e);
    }

    await wait(120);

    dispatchModifierLetter('a', 'KeyA', 65);
    await wait(80);

    dispatchModifierLetter('c', 'KeyC', 67);
    try {
      targetDoc.execCommand('copy');
    } catch (_) {}

    await wait(120);

    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch (e) {
      console.warn('[Show HTML flow] clipboard.readText 실패 (clipboardRead 권한·포커스·보안):', e);
    }

    logLargeText('CM_CLIPBOARD_AFTER_CTRL_C', text);
    console.log('[Show HTML flow] Ctrl+C 클립보드 문자열 길이:', text.length);
    return text;
  }

  function logLineWrappingAcrossDocs() {
    function getAllDocs(root) {
      const out = [], q = [root || document], seen = new Set();
      while (q.length) {
        const d = q.shift();
        if (!d || seen.has(d)) continue;
        seen.add(d);
        out.push(d);
        try {
          const iframes = d.querySelectorAll('iframe');
          for (const f of iframes) {
            try { if (f.contentDocument) q.push(f.contentDocument); } catch (_) {}
          }
        } catch (_) {}
      }
      return out;
    }
    const docs = getAllDocs(document);
    let any = false;
    for (let i = 0; i < docs.length; i++) {
      try {
        const el = docs[i].querySelector('.cm-content.cm-lineWrapping');
        if (!el) continue;
        any = true;
        const txt = el.innerText || el.textContent || '';
        console.log(`cm-lineWrapping[doc#${i}] length:`, txt.length);
        const chunk = 8000;
        for (let p = 0; p < txt.length; p += chunk) {
          console.log(`cm-lineWrapping[doc#${i}] [${p}-${Math.min(p + chunk, txt.length)}]:`, txt.slice(p, p + chunk));
        }
      } catch (_) {}
    }
    if (!any) console.warn('cm-content cm-lineWrapping 요소를 찾지 못했습니다.');
  }

  // 문자열 오프셋 하이라이트(단순 LCP/LCSuffix 기반)
  function computeOffsetDiff(oldText, newText) {
    const a = String(oldText ?? '');
    const b = String(newText ?? '');
    // 공통 접두사
    let p = 0;
    const maxPref = Math.min(a.length, b.length);
    while (p < maxPref && a.charCodeAt(p) === b.charCodeAt(p)) p++;
    // 공통 접미사 (접두사 뒤에 남은 범위 한정)
    let s = 0;
    const aRemain = a.length - p;
    const bRemain = b.length - p;
    const maxSuf = Math.min(aRemain, bRemain);
    while (
      s < maxSuf &&
      a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)
    ) {
      s++;
    }
    const oldStart = p;
    const oldEnd = a.length - s;
    const newStart = p;
    const newEnd = b.length - s;
    const oldChunk = a.slice(oldStart, oldEnd);
    const newChunk = b.slice(newStart, newEnd);
    return { oldStart, oldEnd, newStart, newEnd, oldChunk, newChunk };
  }

  // (삭제) dumpFullSourceAcrossDocs - 버튼 제거에 따라 비활성화

  async function performFlow(asIs, toBe, autoPreview, firstOnly) {
    // 1) aria-label="Show HTML" 에 해당하는 컨트롤 클릭
    const toggled = await clickByAriaLabel(['Show HTML', 'HTML', '코드', 'HTML 보기', '소스']);
    if (!toggled) throw new Error('aria-label="Show HTML" 버튼을 찾지 못했습니다.');
    await wait(350);
    // 편집기 등장 대기 (iframe 또는 CodeMirror)
    await waitForAny([SELECTOR_IFRAME, SELECTOR_CM_EDITOR, SELECTOR_CM_CONTENT], 8000);

    // 2) 클릭 → Ctrl+A → Ctrl+C 후 클립보드만 로그 (소스/API 직접 읽기 없음)
    let current = await clickCmLineWrappingAndCopyLog();
    if (!current) {
      current = await getCodeMirrorText();
      if (current) logLargeText('CM_FULL_TEXT_FALLBACK_CM_API', current);
    }

    // 3) 클립보드 로그(current)와 as-is 비교 → 일치 구간이 있으면 to-be로 치환
    const source = String(current ?? '');
    console.log(
      '[SHOPIFY_HTML_REPLACE] 비교: 로그(클립보드) 길이=%d, as-is 길이=%d',
      source.length,
      asIs ? String(asIs).length : 0
    );

    let nextHtml;

    if (asIs && String(asIs).length > 0) {
      let replaced;
      if (firstOnly) {
        const range = findAsIsRangeInSource(source, asIs);
        if (!range) {
          console.warn(
            '[SHOPIFY_HTML_REPLACE] 클립보드/로그 본문에 as-is 구간이 없어 치환하지 않습니다. (에디터 원문 유지)'
          );
          console.warn(
            '[SHOPIFY_HTML_REPLACE] 힌트: 앞 단계(느슨·HTML)까지 실패 시, 공백/줄바꿈 전부 무시 비교(ignore-all-whitespace)도 시도됩니다. 그래도 안 되면 에디터에서 해당 블록을 그대로 복사해 as-is에 넣어 보세요.'
          );
          nextHtml = source;
        } else {
          if (range.kind !== 'exact') {
            console.log(
              '[SHOPIFY_HTML_REPLACE] 정확 일치는 아니었으나 공백/개행/HTML 여백 허용 패턴으로 일치 (%s)',
              range.kind
            );
          }
          replaced =
            source.slice(0, range.start) + toBe + source.slice(range.end);
          const beforeCloseDiv = (source.match(/<\/div>/g) || []).length;
          const afterCloseDiv = (replaced.match(/<\/div>/g) || []).length;
          if (afterCloseDiv >= beforeCloseDiv) {
            nextHtml = replaced;
            console.log(
              '[SHOPIFY_HTML_REPLACE] as-is 구간 발견(offset=%d), to-be로 치환 후 길이=%d',
              range.start,
              nextHtml.length
            );
          } else {
            console.warn(
              '[SHOPIFY_HTML_REPLACE] Safety abort: </div> 개수 감소로 치환 취소, 원문 유지'
            );
            nextHtml = source;
          }
        }
      } else {
        replaced = replaceAllAsIsMatches(source, asIs, toBe);
        if (replaced === source) {
          console.warn(
            '[SHOPIFY_HTML_REPLACE] 클립보드/로그 본문에 as-is 구간이 없어 치환하지 않습니다. (에디터 원문 유지)'
          );
          console.warn(
            '[SHOPIFY_HTML_REPLACE] 힌트: 공백/줄바꿈 무시 비교까지 실패했습니다. as-is를 에디터에서 직접 복사했는지 확인하세요.'
          );
          nextHtml = source;
        } else {
          const beforeCloseDiv = (source.match(/<\/div>/g) || []).length;
          const afterCloseDiv = (replaced.match(/<\/div>/g) || []).length;
          if (afterCloseDiv >= beforeCloseDiv) {
            nextHtml = replaced;
            console.log(
              '[SHOPIFY_HTML_REPLACE] as-is 전역 치환 완료, 길이=%d',
              nextHtml.length
            );
          } else {
            console.warn(
              '[SHOPIFY_HTML_REPLACE] Safety abort: </div> 개수 감소로 치환 취소, 원문 유지'
            );
            nextHtml = source;
          }
        }
      }
    } else {
      // as-is 미지정: 전체 문서를 to-be로 교체
      nextHtml = toBe;
      console.log('[SHOPIFY_HTML_REPLACE] as-is 없음 → 전체를 to-be로 설정합니다.');
    }

    const root = getEditableRoot();
    if (!root) throw new Error('편집 가능한 영역을 찾지 못했습니다.');

    // 느슨/HTML-aware 치환은 마크업 훼손 위험이 있어 비활성화

    // 4) 에디터 내용 설정
    // DOM 편집 대신 CodeMirror 트랜잭션으로 전체 문서를 한 번에 교체
    await setCodeMirrorDocumentText(nextHtml);

    // 5) Show editor 로 복귀 (주석 처리/비활성화)
    // const toggledBack = await clickByAriaLabel(['Show editor', '에디터', '편집기', 'Show HTML']);
    // if (!toggledBack) {
    //   await clickByAriaLabel(['Preview on Online Store', '미리보기', 'Preview']);
    // }

    // 6) 요청시 미리보기 열기
    if (autoPreview) {
      await wait(300);
      await clickByAriaLabel(['Preview on Online Store', '미리보기', 'Preview']);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'SHOPIFY_HTML_REPLACE') {
      const { asIs, toBe, autoPreview, firstOnly } = msg.payload || {};
      (async () => {
        try {
          await performFlow(asIs, toBe, !!autoPreview, !!firstOnly);
          sendResponse({ ok: true });
        } catch (e) {
          sendResponse({ ok: false, error: String(e?.message || e) });
        }
      })();
      return true; // async response
    }
  });
})();

