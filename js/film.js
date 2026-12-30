(() => {
    const player = document.querySelector('.film-player');
    if (!player) return;
    const find = selector => player.querySelector(selector);
    const poster = find('.film-poster');
    const controls = find('.film-controls');
    const play = find('[data-film-play]');
    const cc = find('[data-film-cc]');
    const full = find('[data-film-full]');
    const clock = find('[data-film-clock]');
    const seek = find('.film-seek input');
    const mute = find('[data-film-mute]');
    const volume = find('[data-film-volume]');
    const captions = find('.film-captions');
    const message = find('.film-message');
    const movie = find('.film-poster video') || document.createElement('video');
    const webm = movie.canPlayType('video/webm; codecs="vp9, opus"');
    const mp4 = movie.canPlayType('video/mp4; codecs="avc1.640029, mp4a.40.2"');
    if (!mp4 && !webm) return;
    movie.playsInline = true;
    movie.setAttribute('aria-label', 'Engineering overview by Roman Di Domizio, narrated');
    movie.width = 1920;
    movie.height = 1080;
    const track = document.createElement('track');
    track.kind = 'captions';
    track.srclang = 'en';
    track.label = 'English';

    function updateSound() {
        const level = movie.muted ? 0 : Math.round(movie.volume * 100);
        mute.textContent = level ? 'Mute' : 'Unmute';
        volume.value = level;
        volume.setAttribute('aria-valuetext', level + '%');
    }

    function setupSound() {
        // Keep mute available on phones with read-only volume.
        const prior = movie.volume;
        try {
            movie.volume = prior > 0.5 ? 0.25 : 0.75;
            volume.hidden = movie.volume === prior;
            if (!volume.hidden) movie.volume = prior;
        } catch { volume.hidden = true; }
        if (volume.hidden) find('.film-volume span').textContent = 'Use device volume';
        updateSound();
        movie.addEventListener('volumechange', updateSound);
        mute.addEventListener('click', () => {
            if (!movie.volume && !volume.hidden) {
                movie.volume = 1;
                movie.muted = false;
            } else movie.muted = !movie.muted;
            updateSound();
        });
        volume.addEventListener('input', () => {
            // At zero, preserve the last audible level for Unmute.
            const level = Number(volume.value);
            if (level) movie.volume = level / 100;
            movie.muted = !level;
            updateSound();
        });
    }

    let resumeFrom = 0;
    function updatePosition() {
        if (movie.currentTime > resumeFrom) resumeFrom = 0;
        const time = atEnd() ? 60 : Math.floor(movie.currentTime);
        clock.textContent = (time < 60 ? '0:' + String(time).padStart(2, '0') : '1:00') + ' / 1:00';
        seek.value = time;
        seek.setAttribute('aria-valuetext', `${time} seconds of 60`);
    }

    function updateCaptions() {
        captions.textContent = Array.from(track.track.activeCues || [], cue => cue.text).join(' ');
    }

    function atEnd() {
        return movie.ended || (movie.paused && movie.currentTime >= 59.96);
    }

    function updateAction() {
        play.textContent = atEnd() ? 'Replay' : movie.paused ? 'Play' : 'Pause';
    }

    async function start() {
        message.textContent = '';
        if (movie.error) {
            if (mp4) movie.src = poster.href;
            movie.load();
        }
        else if (atEnd()) movie.currentTime = 0;
        resumeFrom = movie.currentTime;
        try {
            await movie.play();
        } catch (error) {
            if (error.name === 'NotAllowedError') message.textContent = 'Playback paused. Press Play to continue.';
            else if (error.name !== 'AbortError') showError();
        }
    }

    let slow, recovery, lastRecovery = -2;
    function resumeBuffered() {
        const time = movie.currentTime;
        // Unstick a fully buffered decoder once, without skipping frames.
        if (movie.paused || movie.ended || movie.error || movie.seeking || document.hidden ||
            !message.dataset.waiting || movie.readyState >= 3 || Math.abs(time - lastRecovery) < 1 ||
            movie.buffered.length !== 1 || movie.buffered.start(0) > 0.04 ||
            movie.buffered.end(0) < 59.96) return;
        lastRecovery = time;
        movie.pause();
        movie.currentTime = time;
        start();
    }
    function stopWaiting() {
        clearTimeout(slow);
        clearTimeout(recovery);
        if (message.dataset.waiting) {
            delete message.dataset.waiting;
            message.textContent = '';
        }
    }

    function showError() {
        stopWaiting();
        seek.disabled = true;
        play.textContent = 'Retry';
        message.textContent = 'The film could not load. Retry or read the transcript.';
    }

    function toggle() {
        if (movie.paused || movie.error || movie.ended) {
            lastRecovery = -2;
            start();
        } else movie.pause();
    }

    poster.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (!poster.hidden) activate();
    });
    function activate() {
        poster.hidden = true;
        setupSound();
        movie.removeAttribute('aria-hidden');
        poster.after(movie);
        controls.hidden = captions.hidden = false;
        play.focus({ preventScroll: true });
        if (play.getBoundingClientRect().bottom > innerHeight) {
            player.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
        movie.src = webm && (player.clientWidth < 720 || !mp4)
            ? '/videos/engineering-overview-mobile.webm' : poster.href;
        movie.preload = 'auto';
        track.src = '/videos/engineering-overview.vtt';
        movie.append(track);
        track.track.mode = 'hidden';
        seek.disabled = true;
        start();
    }

    // Defer the latest chapter until seeks can survive a metadata load.
    let chapter;
    function seekChapter() {
        if (chapter === undefined || !movie.readyState) return;
        resumeFrom = 0;
        movie.currentTime = chapter;
        chapter = undefined;
        updatePosition();
    }
    movie.addEventListener('loadedmetadata', () => {
        seek.disabled = false;
        seekChapter();
    });
    for (const jump of document.querySelectorAll('[data-film-at]')) {
        jump.hidden = false;
        jump.addEventListener('click', () => {
            chapter = Number(jump.dataset.filmAt);
            if (!poster.hidden) activate();
            else {
                if (!movie.error) seekChapter();
                if (movie.paused || movie.error || movie.ended) start();
            }
            play.focus({ preventScroll: true });
            player.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
    }
    movie.addEventListener('click', () => { if (poster.hidden) toggle(); });
    play.addEventListener('click', toggle);
    movie.addEventListener('error', () => { if (poster.hidden) showError(); });
    movie.addEventListener('waiting', () => {
        if (movie.paused || movie.error) return;
        stopWaiting();
        message.dataset.waiting = 'true';
        message.textContent = 'Loading film…';
        recovery = setTimeout(resumeBuffered, 800);
        slow = setTimeout(() => {
            message.textContent = 'Still buffering. You can pause, use the transcript or open the ';
            const link = document.createElement('a');
            link.href = poster.href;
            link.textContent = 'MP4 directly';
            message.append(link, '.');
        }, 8000);
    });
    movie.addEventListener('playing', () => {
        stopWaiting();
        message.textContent = cc.hidden ? 'Captions unavailable. The descriptive transcript includes every scene.' : '';
    });
    for (const type of ['play', 'pause', 'ended']) {
        movie.addEventListener(type, () => {
            if (movie.error) return showError();
            if (movie.paused) stopWaiting();
            updateAction();
        });
    }
    movie.addEventListener('timeupdate', updatePosition);
    movie.addEventListener('seeked', () => {
        // Correct one WebKit rewind after resuming near the end.
        if (resumeFrom >= 1 && !movie.paused && movie.currentTime < 0.1) {
            movie.currentTime = resumeFrom;
            resumeFrom = 0;
        }
        updateAction();
        updateCaptions();
    });
    track.addEventListener('cuechange', updateCaptions);
    track.addEventListener('error', () => {
        if (document.activeElement === cc) play.focus({ preventScroll: true });
        captions.hidden = cc.hidden = true;
        message.textContent = 'Captions unavailable. The descriptive transcript includes every scene.';
    });
    seek.addEventListener('input', () => {
        lastRecovery = -2;
        resumeFrom = 0;
        const position = Number(seek.value);
        // Seek to the last frame to avoid WebKit firing 'ended' after Replay.
        if (position === 60) movie.pause();
        movie.currentTime = position === 60 ? 59.967 : position;
        updatePosition();
        updateAction();
    });
    cc.addEventListener('click', () => {
        captions.hidden = !captions.hidden;
        cc.setAttribute('aria-pressed', String(!captions.hidden));
    });
    if (document.fullscreenEnabled && player.requestFullscreen) {
        full.hidden = false;
        document.addEventListener('fullscreenchange', () => {
            full.querySelector('span').textContent = full.title =
                document.fullscreenElement === player ? 'Exit full screen' : 'Full screen';
        });
        full.addEventListener('click', async () => {
            try {
                if (document.fullscreenElement === player) await document.exitFullscreen();
                else await player.requestFullscreen();
            } catch { message.textContent = 'Full screen unavailable. You can keep watching here.'; }
        });
    }
    function suspend() {
        if (!poster.hidden) return;
        stopWaiting();
        movie.pause();
    }
    window.addEventListener('pagehide', suspend);
    document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
})();
