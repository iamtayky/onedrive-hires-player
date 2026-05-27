const playlistEl = document.querySelector('#playlist');
const addForm = document.querySelector('#addForm');
const titleInput = document.querySelector('#titleInput');
const urlInput = document.querySelector('#urlInput');
const audio = document.querySelector('#audio');
const nowTitle = document.querySelector('#nowTitle');
const nowUrl = document.querySelector('#nowUrl');
const message = document.querySelector('#message');
const codecStatus = document.querySelector('#codecStatus');
const prevBtn = document.querySelector('#prevBtn');
const nextBtn = document.querySelector('#nextBtn');
const clearBtn = document.querySelector('#clearBtn');
const copyBtn = document.querySelector('#copyBtn');

const STORAGE_KEY = 'onedrive-hires-playlist-v1';
let playlist = loadPlaylist();
let currentIndex = playlist.length ? 0 : -1;

const flacSupport = audio.canPlayType('audio/flac') || audio.canPlayType('audio/x-flac');
codecStatus.textContent = flacSupport ? 'Trình duyệt có hỗ trợ FLAC' : 'Trình duyệt có thể không hỗ trợ FLAC. Nên dùng Chrome/Edge/Firefox desktop.';

renderPlaylist();
if (currentIndex >= 0) selectTrack(currentIndex, false);

addForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const url = urlInput.value.trim();
  if (!url) return;
  const title = titleInput.value.trim() || inferTitle(url);
  playlist.push({ title, url, addedAt: new Date().toISOString() });
  savePlaylist();
  titleInput.value = '';
  urlInput.value = '';
  renderPlaylist();
  selectTrack(playlist.length - 1, false);
});

prevBtn.addEventListener('click', () => {
  if (!playlist.length) return;
  selectTrack((currentIndex - 1 + playlist.length) % playlist.length, true);
});

nextBtn.addEventListener('click', () => playNext());
audio.addEventListener('ended', () => playNext());
audio.addEventListener('error', () => {
  message.textContent = 'Không phát được audio. Kiểm tra link OneDrive công khai, codec FLAC, hoặc log server.';
});

clearBtn.addEventListener('click', () => {
  playlist = [];
  currentIndex = -1;
  savePlaylist();
  audio.removeAttribute('src');
  audio.load();
  nowTitle.textContent = 'Chưa chọn bài';
  nowUrl.textContent = 'Thêm một link OneDrive để bắt đầu.';
  renderPlaylist();
});

copyBtn.addEventListener('click', async () => {
  if (currentIndex < 0) return;
  const streamUrl = absoluteStreamUrl(playlist[currentIndex].url);
  await navigator.clipboard.writeText(streamUrl);
  message.textContent = 'Đã sao chép stream URL.';
});

function selectTrack(index, autoplay) {
  currentIndex = index;
  const track = playlist[index];
  nowTitle.textContent = track.title;
  nowUrl.textContent = track.url;
  audio.src = streamUrl(track.url);
  audio.load();
  message.textContent = 'Đang chuẩn bị stream từ OneDrive…';
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: 'OneDrive',
      album: 'Hi-Res Library'
    });
  }
  renderPlaylist();
  if (autoplay) audio.play().catch(() => {});
}

function playNext() {
  if (!playlist.length) return;
  selectTrack((currentIndex + 1) % playlist.length, true);
}

function renderPlaylist() {
  playlistEl.innerHTML = '';
  if (!playlist.length) {
    playlistEl.innerHTML = '<li class="muted">Playlist trống.</li>';
    return;
  }
  playlist.forEach((track, index) => {
    const li = document.createElement('li');
    li.className = `track ${index === currentIndex ? 'active' : ''}`;

    const info = document.createElement('div');
    info.innerHTML = `<strong></strong><span></span>`;
    info.querySelector('strong').textContent = track.title;
    info.querySelector('span').textContent = track.url;

    const playButton = document.createElement('button');
    playButton.textContent = index === currentIndex ? 'Đang chọn' : 'Phát';
    playButton.addEventListener('click', () => selectTrack(index, true));

    const removeButton = document.createElement('button');
    removeButton.className = 'danger';
    removeButton.textContent = 'Xóa';
    removeButton.addEventListener('click', () => removeTrack(index));

    li.append(info, playButton, removeButton);
    playlistEl.append(li);
  });
}

function removeTrack(index) {
  playlist.splice(index, 1);
  if (!playlist.length) currentIndex = -1;
  else if (currentIndex >= playlist.length) currentIndex = playlist.length - 1;
  savePlaylist();
  renderPlaylist();
}

function streamUrl(url) {
  return `/api/stream?url=${encodeURIComponent(url)}`;
}

function absoluteStreamUrl(url) {
  return `${location.origin}${streamUrl(url)}`;
}

function loadPlaylist() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); }
  catch { return []; }
}

function savePlaylist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(playlist));
}

function inferTitle(url) {
  try {
    const parsed = new URL(url);
    return decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname);
  } catch {
    return 'Bài nhạc OneDrive';
  }
}
