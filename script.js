// Audio Player State
const player = {
    audio: document.getElementById('audio-player'),
    currentTrackIndex: 0,
    isPlaying: false,
    playlist: [],
    queue: [],
    likedSongs: new Set(),
    shuffle: false,
    repeatMode: 0, // 0: no repeat, 1: repeat all, 2: repeat one
    volume: 0.7,
    filteredQueue: []
};

// IndexedDB setup
const DB_NAME = 'audio-player-db';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';

function openDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('name', 'name', { unique: false });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function idbPut(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const r = store.put(record);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

async function idbGetAll() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const r = store.getAll();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

async function idbGet(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const r = store.get(id);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

// DOM Elements
const playBtn = document.getElementById('play-btn');
const prevBtn = document.getElementById('prev-btn');
const nextBtn = document.getElementById('next-btn');
const shuffleBtn = document.getElementById('shuffle-btn');
const repeatBtn = document.getElementById('repeat-btn');
const likeBtn = document.getElementById('like-btn');
const fileInput = document.getElementById('file-input');
const progressBar = document.getElementById('progress-bar');
const volumeSlider = document.getElementById('volume-slider');
const currentTimeEl = document.getElementById('current-time');
const durationEl = document.getElementById('duration');
const playerTrackTitle = document.getElementById('player-track-title');
const playerTrackDuration = document.getElementById('player-track-duration');
const playlistList = document.getElementById('playlist-list');
const queueList = document.getElementById('queue-list');
const likedList = document.getElementById('liked-list');
const currentTrackName = document.getElementById('current-track-name');
const currentTrackTime = document.getElementById('current-track-time');

// Navigation
const navItems = document.querySelectorAll('.nav-item');
const sections = document.querySelectorAll('.section');

// Initialize
async function init() {
    await loadTracksFromStorage();
    loadLikedSongsFromStorage();
    setupEventListeners();
    updateAllUI();
    player.volume = volumeSlider.value / 100;
    player.audio.volume = player.volume;
}

// Event Listeners
function setupEventListeners() {
    playBtn.addEventListener('click', togglePlay);
    prevBtn.addEventListener('click', previousTrack);
    nextBtn.addEventListener('click', nextTrack);
    shuffleBtn.addEventListener('click', toggleShuffle);
    repeatBtn.addEventListener('click', toggleRepeat);
    likeBtn.addEventListener('click', toggleLike);
    fileInput.addEventListener('change', handleFileUpload);
    progressBar.addEventListener('change', seekTrack);
    progressBar.addEventListener('input', handleProgressChange);
    volumeSlider.addEventListener('input', changeVolume);

    player.audio.addEventListener('timeupdate', updateProgress);
    player.audio.addEventListener('ended', handleTrackEnd);
    player.audio.addEventListener('loadedmetadata', () => { updateDuration(); persistCurrentTrackDuration(); });

    // Navigation
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            navItems.forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            const sectionId = item.dataset.section;
            sections.forEach(s => s.classList.remove('active'));
            document.getElementById(sectionId).classList.add('active');
        });
    });
}

// File Upload Handler
// File Upload Handler
async function handleFileUpload(e) {
    const files = Array.from(e.target.files);
    for (const file of files) {
        const id = Date.now() + Math.random();
        const record = {
            id: id,
            name: file.name.replace(/\.[^/.]+$/, ''),
            duration: 0,
            blob: file
        };
        // save file blob to IndexedDB
        await idbPut(record);
        // create URL for playback
        const url = URL.createObjectURL(file);
        const track = {
            id: record.id,
            name: record.name,
            duration: 0,
            url: url
        };
        player.playlist.push(track);
        // Try to read embedded picture (cover) using jsmediatags
        try {
            if (window.jsmediatags) {
                jsmediatags.read(file, {
                    onSuccess: async function(tag) {
                        try {
                            const picture = tag.tags.picture;
                            if (picture && picture.data) {
                                const byteArray = new Uint8Array(picture.data);
                                const blob = new Blob([byteArray], { type: picture.format || 'image/jpeg' });
                                // update record with art blob
                                const rec = await idbGet(id);
                                if (rec) {
                                    rec.artBlob = blob;
                                    await idbPut(rec);
                                }
                                // update in-memory playlist
                                const t = player.playlist.find(p => p.id === id);
                                if (t) {
                                    t.artUrl = URL.createObjectURL(blob);
                                    updateAllUI();
                                }
                            }
                        } catch (err) {
                            console.warn('Failed to extract artwork', err);
                        }
                    },
                    onError: function(error) {
                        // ignore tag read errors
                    }
                });
            }
        } catch (err) {
            console.warn('jsmediatags error', err);
        }
    }
    buildQueue();
    updateAllUI();
    fileInput.value = '';
}

// Playback Controls
function togglePlay() {
    if (player.playlist.length === 0) return;

    if (player.isPlaying) {
        player.audio.pause();
        playBtn.innerHTML = '<i class="fas fa-play"></i>';
        player.isPlaying = false;
    } else {
        if (!player.audio.src) {
            loadTrack(player.currentTrackIndex);
        }
        player.audio.play();
        playBtn.innerHTML = '<i class="fas fa-pause"></i>';
        player.isPlaying = true;
    }
}

function nextTrack() {
    if (player.playlist.length === 0) return;
    
    if (player.shuffle) {
        player.currentTrackIndex = Math.floor(Math.random() * player.playlist.length);
    } else {
        player.currentTrackIndex = (player.currentTrackIndex + 1) % player.playlist.length;
    }
    
    loadTrack(player.currentTrackIndex);
    if (player.isPlaying) {
        player.audio.play();
    }
    updateAllUI();
}

function previousTrack() {
    if (player.playlist.length === 0) return;
    
    if (player.audio.currentTime > 3) {
        player.audio.currentTime = 0;
    } else {
        player.currentTrackIndex = (player.currentTrackIndex - 1 + player.playlist.length) % player.playlist.length;
        loadTrack(player.currentTrackIndex);
    }
    
    if (player.isPlaying) {
        player.audio.play();
    }
    updateAllUI();
}

function handleTrackEnd() {
    if (player.repeatMode === 2) {
        // Repeat one
        player.audio.currentTime = 0;
        player.audio.play();
    } else {
        nextTrack();
    }
}

// Track Loading
function loadTrack(index) {
    if (index >= player.playlist.length || index < 0) return;
    
    player.currentTrackIndex = index;
    const track = player.playlist[index];
    player.audio.src = track.url;
    
    updateAllUI();
}

// Like/Unlike
function toggleLike() {
    if (player.playlist.length === 0) return;
    
    const track = player.playlist[player.currentTrackIndex];
    if (player.likedSongs.has(track.id)) {
        player.likedSongs.delete(track.id);
        likeBtn.classList.remove('liked');
        likeBtn.innerHTML = '<i class="far fa-heart"></i>';
    } else {
        player.likedSongs.add(track.id);
        likeBtn.classList.add('liked');
        likeBtn.innerHTML = '<i class="fas fa-heart"></i>';
    }
    saveLikedSongsToStorage();
    updateAllUI();
}

// Shuffle and Repeat
function toggleShuffle() {
    player.shuffle = !player.shuffle;
    shuffleBtn.classList.toggle('active', player.shuffle);
}

function toggleRepeat() {
    player.repeatMode = (player.repeatMode + 1) % 3;
    
    if (player.repeatMode === 0) {
        repeatBtn.classList.remove('active');
        repeatBtn.innerHTML = '<i class="fas fa-redo"></i>';
    } else if (player.repeatMode === 1) {
        repeatBtn.classList.add('active');
        repeatBtn.innerHTML = '<i class="fas fa-redo"></i>';
    } else {
        repeatBtn.classList.add('active');
        repeatBtn.innerHTML = '<i class="fas fa-redo"></i><span style="font-size: 0.6em; position: absolute; margin-left: 12px; margin-top: 8px;">1</span>';
    }
}

// Progress and Volume
function updateProgress() {
    const current = player.audio.currentTime;
    const duration = player.audio.duration;
    
    if (duration) {
        progressBar.value = (current / duration) * 100;
        currentTimeEl.textContent = formatTime(current);
    }
}

function handleProgressChange() {
    const duration = player.audio.duration;
    if (duration) {
        const newTime = (progressBar.value / 100) * duration;
        player.audio.currentTime = newTime;
    }
}

function seekTrack(e) {
    const duration = player.audio.duration;
    if (duration) {
        player.audio.currentTime = (e.target.value / 100) * duration;
    }
}

function updateDuration() {
    const duration = player.audio.duration;
    if (duration) {
        durationEl.textContent = formatTime(duration);
    }
}

// When metadata loads, persist duration back to IDB for the current track
async function persistCurrentTrackDuration() {
    const duration = player.audio.duration;
    if (!duration || !player.playlist[player.currentTrackIndex]) return;
    const id = player.playlist[player.currentTrackIndex].id;
    // update in-memory
    player.playlist[player.currentTrackIndex].duration = duration;
    // update DB record if exists
    try {
        const rec = await idbGet(id);
        if (rec) {
            rec.duration = duration;
            await idbPut(rec);
        }
    } catch (err) {
        console.warn('Failed to persist duration', err);
    }
}

function changeVolume(e) {
    player.volume = e.target.value / 100;
    player.audio.volume = player.volume;
}

// Queue Management
function buildQueue() {
    player.queue = [...player.playlist];
}

// UI Updates
function updateAllUI() {
    updatePlayerInfo();
    updatePlayButton();
    updateLikeButton();
    updatePlaylistView();
    updateQueueView();
    updateLikedView();
    updateNowPlayingDisplay();
    setNowPlayingArt(player.playlist[player.currentTrackIndex]);
}

function updatePlayerInfo() {
    if (player.playlist.length === 0) {
        playerTrackTitle.textContent = 'No track';
        playerTrackDuration.textContent = '0:00';
        return;
    }
    
    const track = player.playlist[player.currentTrackIndex];
    playerTrackTitle.textContent = track.name;
    playerTrackDuration.textContent = formatTime(player.audio.duration || 0);
}

function updatePlayButton() {
    if (player.isPlaying) {
        playBtn.innerHTML = '<i class="fas fa-pause"></i>';
    } else {
        playBtn.innerHTML = '<i class="fas fa-play"></i>';
    }
}

function updateLikeButton() {
    if (player.playlist.length === 0) {
        likeBtn.innerHTML = '<i class="far fa-heart"></i>';
        likeBtn.classList.remove('liked');
        return;
    }
    
    const track = player.playlist[player.currentTrackIndex];
    if (player.likedSongs.has(track.id)) {
        likeBtn.innerHTML = '<i class="fas fa-heart"></i>';
        likeBtn.classList.add('liked');
    } else {
        likeBtn.innerHTML = '<i class="far fa-heart"></i>';
        likeBtn.classList.remove('liked');
    }
}

function updatePlaylistView() {
    if (player.playlist.length === 0) {
        playlistList.innerHTML = '<p class="empty-message">No tracks added yet</p>';
        return;
    }
    
    playlistList.innerHTML = player.playlist.map((track, index) => `
        <div class="track-item ${index === player.currentTrackIndex ? 'active' : ''} ${player.likedSongs.has(track.id) ? 'liked' : ''}">
            <div class="track-item-info" onclick="selectTrack(${index})">
                <span class="track-index">${index + 1}</span>
                <span class="track-name">${track.name}</span>
            </div>
            <div class="track-controls">
                <span class="track-time">${formatTime(track.duration)}</span>
                <span class="like-icon ${player.likedSongs.has(track.id) ? 'liked' : ''}" onclick="toggleLikeTrack(${index})">
                    ${player.likedSongs.has(track.id) ? '<i class="fas fa-heart"></i>' : '<i class="far fa-heart"></i>'}
                </span>
            </div>
        </div>
    `).join('');
}

function updateQueueView() {
    if (player.queue.length === 0) {
        queueList.innerHTML = '<p class="empty-message">Queue is empty</p>';
        return;
    }
    
    queueList.innerHTML = player.queue.map((track, index) => `
        <div class="track-item ${player.queue[index]?.id === player.playlist[player.currentTrackIndex]?.id ? 'active' : ''}">
            <div class="track-item-info" onclick="selectTrack(${player.playlist.indexOf(track)})">
                <span class="track-index">${index + 1}</span>
                <span class="track-name">${track.name}</span>
            </div>
            <span class="track-time">${formatTime(track.duration)}</span>
        </div>
    `).join('');
}

function updateLikedView() {
    const liked = player.playlist.filter(track => player.likedSongs.has(track.id));
    
    if (liked.length === 0) {
        likedList.innerHTML = '<p class="empty-message">No liked songs yet</p>';
        return;
    }
    
    likedList.innerHTML = liked.map((track, index) => `
        <div class="track-item ${player.playlist.indexOf(track) === player.currentTrackIndex ? 'active' : ''} liked">
            <div class="track-item-info" onclick="selectTrack(${player.playlist.indexOf(track)})">
                <span class="track-index">${index + 1}</span>
                <span class="track-name">${track.name}</span>
            </div>
            <div class="track-controls">
                <span class="track-time">${formatTime(track.duration)}</span>
                <span class="like-icon liked" onclick="toggleLikeTrack(${player.playlist.indexOf(track)})">
                    <i class="fas fa-heart"></i>
                </span>
            </div>
        </div>
    `).join('');
}

function updateNowPlayingDisplay() {
    if (player.playlist.length === 0) {
        currentTrackName.textContent = 'No track loaded';
        currentTrackTime.textContent = '0:00 / 0:00';
        return;
    }
    
    const track = player.playlist[player.currentTrackIndex];
    currentTrackName.textContent = track.name;
    currentTrackTime.textContent = `${formatTime(player.audio.currentTime)} / ${formatTime(player.audio.duration || 0)}`;
}

// Now-playing art helper (updates central album art image)
function setNowPlayingArt(track) {
    const nowPlayingImg = document.getElementById('nowplaying-art');
    const albumArtContainer = document.getElementById('album-art');
    if (!nowPlayingImg || !albumArtContainer) return;
    if (track && track.artUrl) {
        nowPlayingImg.src = track.artUrl;
        albumArtContainer.classList.add('has-art');
    } else {
        nowPlayingImg.src = '';
        albumArtContainer.classList.remove('has-art');
    }
}

// Helper Functions
function selectTrack(index) {
    loadTrack(index);
    player.audio.play();
    player.isPlaying = true;
    updateAllUI();
}

function toggleLikeTrack(index) {
    const track = player.playlist[index];
    if (player.likedSongs.has(track.id)) {
        player.likedSongs.delete(track.id);
    } else {
        player.likedSongs.add(track.id);
    }
    saveLikedSongsToStorage();
    updateAllUI();
}

function formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return '0:00';
    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${minutes}:${secs < 10 ? '0' : ''}${secs}`;
}

// Local Storage
// Persisting tracks is handled by IndexedDB. Load all records from DB on startup.
async function loadTracksFromStorage() {
    try {
        const records = await idbGetAll();
        if (!records || records.length === 0) {
            player.playlist = [];
            buildQueue();
            return;
        }
        // Map records to playlist entries with object URLs (audio + optional art)
        player.playlist = records.map(rec => ({
            id: rec.id,
            name: rec.name,
            duration: rec.duration || 0,
            url: URL.createObjectURL(rec.blob),
            artUrl: rec.artBlob ? URL.createObjectURL(rec.artBlob) : undefined
        }));
        buildQueue();
    } catch (err) {
        console.error('Failed to load tracks from IndexedDB', err);
    }
}

function saveLikedSongsToStorage() {
    localStorage.setItem('audioPlayerLiked', JSON.stringify(Array.from(player.likedSongs)));
}

function loadLikedSongsFromStorage() {
    const stored = localStorage.getItem('audioPlayerLiked');
    if (stored) {
        player.likedSongs = new Set(JSON.parse(stored));
    }
}

// Update now-playing display during playback
setInterval(() => {
    if (player.isPlaying) {
        updateNowPlayingDisplay();
    }
}, 100);

// Initialize on load
document.addEventListener('DOMContentLoaded', init);
