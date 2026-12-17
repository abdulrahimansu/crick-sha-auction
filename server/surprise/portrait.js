    const revealPhoto = document.getElementById('reveal-photo');
    function showPortrait() {
      if (!revealPhoto.naturalWidth) return;
      revealPhoto.parentElement.hidden = false;
      nameReveal.classList.add('has-portrait');
    }
    revealPhoto.addEventListener('load', showPortrait);
    showPortrait();

    const photoBase = revealPhoto.getAttribute('src').replace(/portrait$/, '');
    const pausePortraits = document.getElementById('pause-portraits');
    const photoInterval = 5000;
    let photoIds = [];
    let photoIndex = 0;
    let photoTimer;
    let nextPhoto;
    let slideshowPaused = false;
    let quizOpened = false;

    function prepareNextPhoto() {
      if (photoIds.length < 2) return;
      const index = (photoIndex + 1) % photoIds.length;
      const image = new Image();
      image.src = photoBase + photoIds[index];
      nextPhoto = { index, image };
    }

    function updateSlideshow() {
      clearInterval(photoTimer);
      if (nameReveal.hidden || intro.classList.contains('celebrating') || quizOpened
          || slideshowPaused || document.hidden || photoIds.length < 2) return;
      photoTimer = setInterval(() => {
        if (!nextPhoto.image.complete) return;
        photoIndex = nextPhoto.index;
        if (nextPhoto.image.naturalWidth) {
          revealPhoto.src = nextPhoto.image.src;
          revealPhoto.classList.remove('photo-enter');
          void revealPhoto.offsetWidth;
          revealPhoto.classList.add('photo-enter');
        }
        prepareNextPhoto();
      }, photoInterval);
    }

    async function loadSlideshow() {
      try {
        const response = await fetch(photoBase + 'slideshow');
        if (!response.ok) return;
        photoIds = await response.json();
        photoIndex = 0;
        if (photoIds.length && photoIds[0] !== 'portrait') revealPhoto.src = photoBase + photoIds[0];
        pausePortraits.hidden = photoIds.length < 2;
        prepareNextPhoto();
        updateSlideshow();
      } catch {
        // The countdown portrait can still display if the slideshow list is unavailable.
      }
    }

    const revealObserver = new MutationObserver(updateSlideshow);
    revealObserver.observe(nameReveal, { attributes: true, attributeFilter: ['hidden'] });
    revealObserver.observe(intro, { attributes: true, attributeFilter: ['class'] });
    wishes.addEventListener('click', () => { quizOpened = true; updateSlideshow(); });
    document.getElementById('replay').addEventListener('click', () => { quizOpened = false; updateSlideshow(); });
    document.addEventListener('visibilitychange', updateSlideshow);
    pausePortraits.addEventListener('click', () => {
      slideshowPaused = !slideshowPaused;
      pausePortraits.textContent = slideshowPaused ? 'Play slideshow' : 'Pause slideshow';
      updateSlideshow();
    });
    loadSlideshow();

    if ('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window) {
      const speaker = window.speechSynthesis;
      const voiceButton = document.createElement('button');
      voiceButton.type = 'button';
      voiceButton.className = 'birthday-voice';
      voiceButton.textContent = 'Hear birthday wish';
      wishes.insertAdjacentElement('afterend', voiceButton);
      const message = 'Happy twentieth birthday, Shaiba! I hope these photos make you smile as much as you make me smile. Here’s to our first year together and all the memories still ahead of us. With love, Shakir.';
      let wishStarted = false;
      let currentWish;
      let wishPlaying = false;

      function stopBirthdayWish() {
        if (!currentWish) return;
        currentWish = undefined;
        wishPlaying = false;
        speaker.cancel();
        voiceButton.textContent = 'Hear birthday wish';
      }

      function playBirthdayWish() {
        const wish = new SpeechSynthesisUtterance(message);
        wish.lang = 'en-IN';
        wish.rate = 0.91;
        const voices = speaker.getVoices();
        const englishVoice = voices.find(voice => voice.lang.toLowerCase() === 'en-in')
          || voices.find(voice => /^en(?:-|$)/i.test(voice.lang));
        if (englishVoice) {
          wish.voice = englishVoice;
          wish.lang = englishVoice.lang;
        }
        currentWish = wish;
        wish.onstart = () => {
          if (currentWish !== wish) return;
          wishPlaying = true;
          voiceButton.textContent = 'Stop birthday wish';
        };
        wish.onend = wish.onerror = () => {
          if (currentWish !== wish) return;
          currentWish = undefined;
          wishPlaying = false;
          voiceButton.textContent = 'Hear birthday wish';
        };
        speaker.speak(wish);
      }

      voiceButton.addEventListener('click', () => {
        const wasPlaying = wishPlaying;
        stopBirthdayWish();
        if (!wasPlaying) playBirthdayWish();
      });
      const wishObserver = new MutationObserver(() => {
        if (wishStarted || nameReveal.hidden || intro.classList.contains('celebrating') || quizOpened) return;
        wishStarted = true;
        playBirthdayWish();
      });
      wishObserver.observe(nameReveal, { attributes: true, attributeFilter: ['hidden'] });
      wishObserver.observe(intro, { attributes: true, attributeFilter: ['class'] });
      wishes.addEventListener('click', stopBirthdayWish);
      document.getElementById('replay').addEventListener('click', () => {
        stopBirthdayWish();
        wishStarted = false;
      });
      window.addEventListener('pagehide', stopBirthdayWish);
    }

    const portraitForm = document.getElementById('portrait-upload');
    if (portraitForm) {
      portraitForm.addEventListener('submit', async event => {
        event.preventDefault();
        const file = document.getElementById('portrait-file').files[0];
        const status = document.getElementById('portrait-status');
        const photoId = document.getElementById('portrait-slot').value;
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
            body: JSON.stringify({ photo, photoId })
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save the photo.');
          if (photoId === 'portrait') revealPhoto.src = photoBase + 'portrait?t=' + Date.now();
          await loadSlideshow();
          status.textContent = 'Photo saved.';
        } catch (error) {
          status.textContent = error.message || 'Could not save the photo.';
        } finally {
          button.disabled = false;
        }
      });
    }

