(() => {
  const form = document.getElementById('loginForm');
  const errorBox = document.getElementById('loginError');
  const submitBtn = document.getElementById('loginBtn');
  const usernameEl = document.getElementById('username');
  const passwordEl = document.getElementById('password');
  const togglePasswordBtn = document.getElementById('togglePasswordBtn');

  if (togglePasswordBtn && passwordEl) {
    togglePasswordBtn.addEventListener('click', () => {
      const showing = passwordEl.type === 'text';
      passwordEl.type = showing ? 'password' : 'text';
      togglePasswordBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      togglePasswordBtn.title = showing ? 'Show password' : 'Hide password';
    });
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  function getSafeNextUrl() {
    const params = new URLSearchParams(window.location.search);
    const next = params.get('next') || '/dashboard';
    // Prevent open redirects: only allow relative same-origin paths.
    if (!next.startsWith('/') || next.startsWith('//')) {
      return '/dashboard';
    }
    return next;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: usernameEl.value,
          password: passwordEl.value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Invalid credentials.');
      }
      window.location.assign(getSafeNextUrl());
    } catch (err) {
      showError(err.message || 'Sign in failed.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign in';
    }
  });
})();
