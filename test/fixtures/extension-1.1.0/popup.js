'use strict';

const urlEl = document.getElementById('url');
const titleEl = document.getElementById('title');
const textEl = document.getElementById('text');
const imageNoteEl = document.getElementById('imageNote');
const targetEl = document.getElementById('target');
const clipBtn = document.getElementById('clipBtn');
const statusEl = document.getElementById('status');

let selectedImageUrl = null;

function setStatus(message, kind = '') {
  statusEl.textContent = message;
  statusEl.className = `status ${kind}`.trim();
}

function extractSelectionInPage() {
  const selection = window.getSelection();
  const text = selection ? selection.toString().trim() : '';
  let imageUrl = null;
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    const fragment = range.cloneContents();
    const img = fragment.querySelector('img');
    if (img?.src) {
      imageUrl = img.currentSrc || img.src;
    } else if (range.commonAncestorContainer?.nodeType === 1) {
      const el = range.commonAncestorContainer;
      if (el.tagName === 'IMG' && (el.currentSrc || el.src)) imageUrl = el.currentSrc || el.src;
    }
  }
  return {
    url: location.href,
    title: document.title || '',
    text,
    imageUrl,
  };
}

async function init() {
  clipBtn.disabled = true;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    urlEl.textContent = tab?.url || 'Unsupported page';
    setStatus('Only http and https pages can be clipped.', 'error');
    return;
  }

  urlEl.textContent = tab.url;
  titleEl.value = tab.title || '';

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractSelectionInPage,
    });
    const extracted = results?.[0]?.result;
    if (extracted) {
      urlEl.textContent = extracted.url || tab.url;
      titleEl.value = extracted.title || tab.title || '';
      textEl.value = extracted.text || '';
      selectedImageUrl = extracted.imageUrl || null;
      if (selectedImageUrl) {
        imageNoteEl.hidden = false;
        imageNoteEl.textContent = 'Selected image detected (will be attached if <= 2 MiB).';
      }
    }
  } catch {
    setStatus('Permission denied on this page. Cannot read selection.', 'error');
    return;
  }

  const response = await chrome.runtime.sendMessage({ popupAction: 'desktops.list' }).catch(() => null);
  const desktops = response?.desktops || [];
  targetEl.textContent = '';
  if (desktops.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Offline Inbox (import when Phygineer opens)';
    targetEl.append(opt);
  } else {
    for (const d of desktops) {
      const opt = document.createElement('option');
      opt.value = JSON.stringify({ tabId: d.tabId, desktopId: d.desktopId || null });
      opt.textContent = d.label || d.title || `Phygineer Tab #${d.tabId}`;
      targetEl.append(opt);
    }
  }
  clipBtn.disabled = false;
}

clipBtn.addEventListener('click', async () => {
  clipBtn.disabled = true;
  setStatus('Saving clip locally…');
  let target = {};
  if (targetEl.value) {
    try { target = JSON.parse(targetEl.value); } catch { target = {}; }
  }
  const reply = await chrome.runtime.sendMessage({
    popupAction: 'clip.capture',
    draft: {
      url: urlEl.textContent,
      title: titleEl.value,
      text: textEl.value,
      imageUrl: selectedImageUrl,
    },
    targetTabId: target.tabId || null,
    targetDesktopId: target.desktopId || null,
  }).catch((err) => ({ ok: false, error: err?.message || 'Failed to save clip.' }));

  if (!reply?.ok) {
    setStatus(reply?.error || 'Failed to save clip.', 'error');
    clipBtn.disabled = false;
    return;
  }
  setStatus(target.tabId ? 'Clipped to desktop Inbox.' : 'Saved locally for offline Inbox import.', 'ok');
  setTimeout(() => window.close(), 700);
});

init();
