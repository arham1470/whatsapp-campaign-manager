(() => {
  const { showToast, initShared } = window.WAManager;

  const filterBtns = Array.from(document.querySelectorAll('.docs-pill-btn[data-topic]'));
  const searchInput = document.getElementById('docsSearchInput');
  const sections = Array.from(document.querySelectorAll('.docs-section[data-topic]'));
  const tocLinks = Array.from(document.querySelectorAll('.docs-toc-link'));
  const emptyState = document.getElementById('docsEmptyState');
  const resetBtn = document.getElementById('docsResetFilterBtn');
  const previewBubble = document.getElementById('docsVariablePreview');

  let activeTopic = 'all';

  function applyFilters() {
    const query = (searchInput?.value || '').trim().toLowerCase();
    let visibleCount = 0;

    sections.forEach((sec) => {
      const topicMatch = activeTopic === 'all' || sec.dataset.topic === activeTopic;
      const textMatch = !query || sec.textContent.toLowerCase().includes(query);
      const visible = topicMatch && textMatch;
      sec.hidden = !visible;
      if (visible) visibleCount += 1;
    });

    if (emptyState) {
      emptyState.hidden = visibleCount > 0;
    }
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTopic = btn.dataset.topic || 'all';
      filterBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      applyFilters();
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', applyFilters);
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      activeTopic = 'all';
      if (searchInput) searchInput.value = '';
      filterBtns.forEach((b) => {
        const active = b.dataset.topic === 'all';
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      applyFilters();
    });
  }

  // Copy code snippet buttons
  document.querySelectorAll('.docs-copy-btn[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target) return;
      const text = target.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        const prev = btn.textContent;
        btn.textContent = 'Copied!';
        showToast('Snippet copied to clipboard.');
        window.setTimeout(() => {
          btn.textContent = prev;
        }, 1600);
      } catch {
        showToast('Could not copy automatically — select and copy manually.', 'error');
      }
    });
  });

  // Interactive variable preview chips
  const sampleMessages = {
    '{{name}}': 'Hi <strong>John</strong>, our Summer Sale is live — grab your exclusive offer today!',
    '{{phone}}': 'Confirmed for <strong>+919876543210</strong> — your order update is ready.',
    '{{offer}}': 'Hi John, use code <strong>SUMMER50</strong> at checkout for 50% off!',
    '{{company}}': 'Hello from <strong>Acme Studio</strong> — thanks for subscribing to updates.',
  };

  document.querySelectorAll('.docs-var-chip[data-var]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const key = chip.dataset.var;
      if (previewBubble && sampleMessages[key]) {
        previewBubble.innerHTML = sampleMessages[key];
      }
    });
  });

  // Active TOC highlight on scroll
  if ('IntersectionObserver' in window && tocLinks.length) {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting);
        if (!visible) return;
        const id = visible.target.id;
        tocLinks.forEach((link) => {
          link.classList.toggle('is-active', link.getAttribute('href') === `#${id}`);
        });
      },
      { rootMargin: '-20% 0px -65% 0px', threshold: 0.05 }
    );
    sections.forEach((sec) => observer.observe(sec));
  }

  initShared();
})();
