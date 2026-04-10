(function () {
  function traverse(root, visit, depth) {
    depth = depth || 0;
    if (!root || depth > 10) return;
    try { visit(root); } catch (_) {}
    if (root.shadowRoot) traverse(root.shadowRoot, visit, depth + 1);
    var children = root.children || [];
    for (var i = 0; i < children.length; i++) traverse(children[i], visit, depth + 1);
  }
  function readView(el) {
    try {
      var v = (el.cmView && el.cmView.view) || el.cmView || el.view || (el.cm && el.cm.view) || null;
      return v || null;
    } catch (_) { return null; }
  }
  function smoothScroll(dom) {
    try {
      var maxGuard = 400, guard = 0;
      var step = Math.max(200, Math.floor((dom.clientHeight || 600) * 0.9));
      dom.focus && dom.focus();
      dom.scrollTop = 0;
      dom.dispatchEvent(new Event('scroll', { bubbles: true }));
      while (dom.scrollTop + dom.clientHeight < dom.scrollHeight - 2 && guard++ < maxGuard) {
        try { dom.dispatchEvent(new WheelEvent('wheel', { deltaY: step, bubbles: true })); } catch (_) {}
        dom.scrollTop = Math.min(dom.scrollTop + step, dom.scrollHeight);
        dom.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
      dom.scrollTop = dom.scrollHeight;
      dom.dispatchEvent(new Event('scroll', { bubbles: true }));
    } catch (_) {}
  }
  try {
    var done = false;
    traverse(document, function (node) {
      if (done) return;
      if (!(node instanceof Element)) return;
      if (!node.classList || !node.classList.contains('cm-editor')) return;
      var v = readView(node);
      if (!v) return;
      var targets = [];
      if (v.scrollDOM) targets.push(v.scrollDOM);
      var sc = node.querySelector('.cm-scroller'); if (sc) targets.push(sc);
      var ct = node.querySelector('.cm-content'); if (ct) targets.push(ct);
      // 고유화
      var map = {}; var uniq = [];
      for (var i=0;i<targets.length;i++){ var t=targets[i]; if(t && !map[t]){ map[t]=1; uniq.push(t);} }
      for (var j=0;j<uniq.length;j++) smoothScroll(uniq[j]);
      done = true;
    });
  } catch (_) {}
  // 완료 통지
  try { window.postMessage({ __SHOPIFY_CM_SCROLL_DONE: true }, '*'); } catch (_) {}
  window.dispatchEvent(new CustomEvent('SHOPIFY_CM_SCROLL_DONE', { detail: { ok: true } }));
})();

