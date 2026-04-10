const asIsEl = document.getElementById('asIs');
const toBeEl = document.getElementById('toBe');
const autoPreviewEl = document.getElementById('autoPreview');
const applyBtn = document.getElementById('applyBtn');

function isSupportedUrl(url) {
  if (!url) return false;
  return /^https:\/\/(.+\.)?myshopify\.com\//i.test(url) || /^https:\/\/admin\.shopify\.com\//i.test(url);
}

async function loadSaved() {
  const data = await chrome.storage.sync.get(['asIs', 'toBe', 'autoPreview']);
  if (typeof data.asIs === 'string') asIsEl.value = data.asIs;
  if (typeof data.toBe === 'string') toBeEl.value = data.toBe;
  if (typeof data.autoPreview === 'boolean') autoPreviewEl.checked = data.autoPreview;
}

async function saveState() {
  await chrome.storage.sync.set({
    asIs: asIsEl.value,
    toBe: toBeEl.value,
    autoPreview: autoPreviewEl.checked
  });
}

async function ensureContentScript(tabId) {
  // content.js를 주입해 수신자 생성
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });
  } catch (e) {
    // 이미 주입되어 있거나 권한 문제일 수 있음 → 무시하고 재시도는 상위에서 처리
  }
}

applyBtn.addEventListener('click', async () => {
  const asIs = asIsEl.value;
  const toBe = toBeEl.value;
  const autoPreview = autoPreviewEl.checked;
  const firstOnly = true; // 사용자가 원하는 "지정 부분만" 치환 기본 동작
  if (!toBe.trim()) {
    alert('to-be 코드를 입력해주세요.');
    return;
  }
  await saveState();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    alert('활성 탭을 찾지 못했습니다.');
    return;
  }
  if (!isSupportedUrl(tab.url)) {
    alert('이 확장 프로그램은 Shopify 페이지( admin.shopify.com / *.myshopify.com )에서만 동작합니다.\n해당 페이지로 이동 후 다시 시도해주세요.');
    return;
  }
  try {
    let resp = await chrome.tabs.sendMessage(tab.id, {
      type: 'SHOPIFY_HTML_REPLACE',
      payload: { asIs, toBe, autoPreview, firstOnly }
    });
    // 컨텐츠 스크립트 미주입 시 재주입 후 재시도
    if (!resp) {
      await ensureContentScript(tab.id);
      resp = await chrome.tabs.sendMessage(tab.id, {
        type: 'SHOPIFY_HTML_REPLACE',
        payload: { asIs, toBe, autoPreview, firstOnly }
      });
    }
    if (resp?.ok) {
      alert('적용 완료! (필요 시 페이지 내 저장/적용 버튼을 눌러 반영하세요)');
      window.close();
    } else {
      alert(`적용 실패: ${resp?.error || '알 수 없는 오류'}`);
    }
  } catch (e) {
    // 첫 전송 실패 시 주입 후 재시도
    try {
      await ensureContentScript(tab.id);
      const resp = await chrome.tabs.sendMessage(tab.id, {
        type: 'SHOPIFY_HTML_REPLACE',
        payload: { asIs, toBe, autoPreview, firstOnly }
      });
      if (resp?.ok) {
        alert('적용 완료! (필요 시 페이지 내 저장/적용 버튼을 눌러 반영하세요)');
        window.close();
        return;
      }
      alert(`적용 실패: ${resp?.error || '알 수 없는 오류'}`);
    } catch (e2) {
      alert(`메시지 전송 실패: ${e2?.message || e2}\n페이지를 새로고침한 뒤 다시 시도해 주세요.`);
    }
  }
});

loadSaved();

// (삭제) 전체 소스 콘솔 출력 버튼 로직 제거
