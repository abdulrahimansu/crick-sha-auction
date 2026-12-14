    const revealPhoto = document.getElementById('reveal-photo');
    function showPortrait() {
      if (!revealPhoto.naturalWidth) return;
      revealPhoto.parentElement.hidden = false;
      nameReveal.classList.add('has-portrait');
    }
    revealPhoto.addEventListener('load', showPortrait);
    showPortrait();

    const portraitForm = document.getElementById('portrait-upload');
    if (portraitForm) {
      portraitForm.addEventListener('submit', async event => {
        event.preventDefault();
        const file = document.getElementById('portrait-file').files[0];
        const status = document.getElementById('portrait-status');
        const button = portraitForm.querySelector('button');
        if (!file || file.size > 1024 * 1024) {
          status.textContent = 'Choose a JPG photo of 1 MB or less.';
          return;
        }
        button.disabled = true;
        status.textContent = 'Saving photo…';
        try {
          const photo = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          const response = await fetch('/api/admin/surprise/portrait', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ photo })
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save the photo.');
          revealPhoto.src = '/api/admin/surprise/portrait?t=' + Date.now();
          status.textContent = 'Photo saved.';
        } catch (error) {
          status.textContent = error.message || 'Could not save the photo.';
        } finally {
          button.disabled = false;
        }
      });
    }

