(() => {
  const form = document.querySelector('#bootstrap-form');
  const notice = document.querySelector('#setup-notice');
  const submit = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    submit.disabled = true;
    submit.textContent = 'Creating account…';
    notice.innerHTML = '';
    try {
      const response = await fetch(window.APP_CONFIG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'bootstrap',
          bootstrapSecret: values.get('bootstrapSecret'),
          username: values.get('username'),
          displayName: values.get('displayName'),
          password: values.get('password'),
        }),
      });
      const result = await response.json();
      if (!response.ok || result.ok === false) throw new Error(result.error || 'BOOTSTRAP_FAILED');
      form.reset();
      notice.className = 'notice success';
      notice.textContent = 'Admin account created. Sign in with the username and password you entered.';
      submit.textContent = 'Setup complete';
      submit.disabled = true;
      return;
    } catch (error) {
      notice.className = 'notice error';
      notice.textContent = error.message || 'Could not create the Admin account. Check the one-time secret and try again.';
    }
    submit.disabled = false;
    submit.textContent = 'Create first Admin';
  });
})();
