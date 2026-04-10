(function () {
  function traverse(root, visit, depth) {
    depth = depth || 0;
    if (!root || depth > 10) return;
    try { visit(root); } catch (_) {}
    if (root.shadowRoot) traverse(root.shadowRoot, visit, depth + 1);
    var children = root.children || [];
    for (var i = 0; i < children.length; i++) {
      traverse(children[i], visit, depth + 1);
    }
  }
  function readView(el) {
    try {
      var v = (el.cmView && el.cmView.view) || el.cmView || el.view || (el.cm && el.cm.view) || null;
      if (v && v.state && v.state.doc && typeof v.state.doc.toString === 'function') {
        var s = String(v.state.doc.toString() || '');
        if (s.length > 0) return s;
      }
    } catch (_) {}
    return '';
  }
  try {
    var texts = [];
    traverse(document, function (node) {
      if (node instanceof Element && node.classList && node.classList.contains('cm-editor')) {
        var t = readView(node);
        if (t) texts.push(t);
      }
    });
    // 폴백: 가장 긴 문서를 선택
    var out = texts.sort(function (a, b) { return b.length - a.length; })[0] || '';
    window.dispatchEvent(new CustomEvent('SHOPIFY_CM_FULLTEXT', { detail: { fullText: out } }));
    try { window.postMessage({ __SHOPIFY_CM_FULLTEXT: true, fullText: out }, '*'); } catch (_) {}
  } catch (e) {
    window.dispatchEvent(new CustomEvent('SHOPIFY_CM_FULLTEXT', { detail: { fullText: '' } }));
    try { window.postMessage({ __SHOPIFY_CM_FULLTEXT: true, fullText: '' }, '*'); } catch (_) {}
  }
})();

