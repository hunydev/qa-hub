// Copy buttons next to the prompt to paste into a coding agent.
for (const button of document.querySelectorAll('[data-copy]')) {
  const label = button.textContent;
  const done = document.documentElement.lang === 'ko' ? '복사됨' : 'Copied';
  button.addEventListener('click', async () => {
    const text = document.getElementById(button.dataset.copy).textContent.trim();
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = done;
    } catch {
      const range = document.createRange();
      range.selectNodeContents(document.getElementById(button.dataset.copy));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }
    setTimeout(() => (button.textContent = label), 1600);
  });
}
