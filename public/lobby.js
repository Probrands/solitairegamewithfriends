(function () {
  const nameInput = document.getElementById('name');
  const createBtn = document.getElementById('create');
  const joinForm  = document.getElementById('joinForm');
  const codeInput = document.getElementById('roomCode');
  const status    = document.getElementById('status');
  const hostNote  = document.getElementById('hostNote');

  hostNote.textContent = location.origin;

  // Remember the name across sessions for convenience.
  nameInput.value = localStorage.getItem('solitaire.name') || '';
  nameInput.addEventListener('input', () => {
    localStorage.setItem('solitaire.name', nameInput.value);
  });

  // Auto-uppercase the room code.
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  });

  // If a room code is already in the URL (?room=XYZ), pre-fill it.
  const params = new URLSearchParams(location.search);
  if (params.get('room')) codeInput.value = params.get('room').toUpperCase();

  function setStatus(msg, isErr) {
    status.textContent = msg || '';
    status.classList.toggle('err', !!isErr);
  }

  function ensureName() {
    const n = (nameInput.value || '').trim();
    if (!n) {
      setStatus('Pick a name first so your friend can see who they are racing.', true);
      nameInput.focus();
      return null;
    }
    return n;
  }

  createBtn.addEventListener('click', async () => {
    const name = ensureName();
    if (!name) return;
    setStatus('Setting up a winnable deal…');
    createBtn.disabled = true;
    try {
      const r = await fetch('/api/create-room', { method: 'POST' });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error || `Server returned ${r.status}`);
      }
      const { roomId } = await r.json();
      const url = new URL('/game.html', location.href);
      url.searchParams.set('room', roomId);
      url.searchParams.set('name', name);
      location.href = url.toString();
    } catch (e) {
      setStatus(e.message, true);
      createBtn.disabled = false;
    }
  });

  joinForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = ensureName();
    if (!name) return;
    const code = (codeInput.value || '').trim().toUpperCase();
    if (code.length < 4) {
      setStatus('Enter the 5-character room code your friend sent you.', true);
      codeInput.focus();
      return;
    }
    const url = new URL('/game.html', location.href);
    url.searchParams.set('room', code);
    url.searchParams.set('name', name);
    location.href = url.toString();
  });
})();
