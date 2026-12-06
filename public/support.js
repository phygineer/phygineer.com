import { refreshHealth } from './ui.js';

const copyBtn = document.getElementById('copy-email-btn');

copyBtn?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('support@phygineer.com');
    copyBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyBtn.textContent = 'Copy Address';
    }, 1800);
  } catch {
    copyBtn.textContent = 'support@phygineer.com';
  }
});

refreshHealth();
