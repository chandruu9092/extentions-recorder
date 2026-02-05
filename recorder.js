// recorder.js

// --- GLOBAL VARIABLES ---
let screenRecorder, webcamRecorder, mergedRecorder;
let screenChunks = [], webcamChunks = [], mergedChunks = [];
let camStream;
let animationFrameId;
let waitingForHotkey = false;
let recordingActive = false;
let recordingPaused = false;
let audioContext, audioDestination;

// Global streams
let globalScreenStream;
let globalMicStream;

// UI State
let camPosition = "bottom-right";
let camPercent = 10;
let camShape = "circle";
let camFilter = "none";

// Text Overlay State
let textOverlayEnabled = false;
let textContent = "";
let textFontSize = 24;
let textPositionX = 5; // percentage from left (start near top-left)
let textPositionY = 5; // percentage from top

// Watermark State
let watermarkEnabled = false;
let watermarkImage = null;
let watermarkOpacity = 0.5;
let watermarkSizePercent = 15;

// DOM Elements
const startBtn = document.getElementById("start");
const pauseBtn = document.getElementById("pause");
const stopBtn = document.getElementById("stop");
const statusDiv = document.getElementById("status");
const micSelect = document.getElementById("micSelect");
const qualitySelect = document.getElementById("qualitySelect");
const countdownOverlay = document.getElementById("countdownOverlay");
const countdownValue = document.getElementById("countdownValue");
const visualizerCanvas = document.getElementById("audioVisualizer");
const visualizerCtx = visualizerCanvas ? visualizerCanvas.getContext("2d") : null;
let visualizerAnimationId;

// Download Links
const downloadLink = document.getElementById("downloadLink");
const downloadContainer = document.getElementById("downloadContainer");
const downloadScreenLink = document.getElementById("downloadScreen");
const downloadWebcamLink = document.getElementById("downloadWebcam");

// Webcam Controls
const includeWebcam = document.getElementById("includeWebcam");
const recordSeparately = document.getElementById("recordSeparately");
const webcamControls = document.getElementById("webcamControls");
const webcamPreview = document.getElementById("webcamPreview");
const sizeSlider = document.getElementById("sizeSlider");
const sizeValue = document.getElementById("sizeValue");
const webcamFilterSelect = document.getElementById("webcamFilter");
const themeToggle = document.getElementById("themeToggle");

// Text Overlay Controls
const includeText = document.getElementById("includeText");
const textControls = document.getElementById("textControls");
const overlayTextInput = document.getElementById("overlayText");
const textSizeSlider = document.getElementById("textSize");
const textSizeValue = document.getElementById("textSizeValue");
const textOverlayPreview = document.getElementById("textOverlayPreview");
const previewContainer = document.getElementById("previewContainer");
const highlightClicksCheckbox = document.getElementById("highlightClicks");
const pipBtn = document.getElementById("pipBtn");
const pttModeCheckbox = document.getElementById("pttMode");

// Watermark DOM Elements
const includeWatermark = document.getElementById("includeWatermark");
const watermarkControls = document.getElementById("watermarkControls");
const watermarkUpload = document.getElementById("watermarkUpload");
const watermarkOpacitySlider = document.getElementById("watermarkOpacity");
const watermarkSizeSlider = document.getElementById("watermarkSize");

// Trim UI Elements
const trimSection = document.getElementById("trimSection");
const trimPreview = document.getElementById("trimPreview");
const trimStartInput = document.getElementById("trimStart");
const trimEndInput = document.getElementById("trimEnd");
const trimBtn = document.getElementById("trimBtn");
const trimStatus = document.getElementById("trimStatus");

let lastRecordedBlob = null;

pipBtn.onclick = async () => {
    try {
        if (document.pictureInPictureElement) {
            await document.exitPictureInPicture();
        } else {
            if (webcamPreview && webcamPreview.readyState >= 2) {
                await webcamPreview.requestPictureInPicture();
            } else {
                updateStatus("Webcam not ready for PiP", false);
            }
        }
    } catch (error) {
        console.error("PiP Error:", error);
    }
};

async function startCountdown(seconds = 3) {
    return new Promise(resolve => {
        countdownOverlay.style.display = 'flex';
        let count = seconds;
        countdownValue.textContent = count;

        const interval = setInterval(() => {
            count--;
            if (count > 0) {
                countdownValue.textContent = count;
            } else {
                clearInterval(interval);
                countdownOverlay.style.display = 'none';
                resolve();
            }
        }, 1000);
    });
}

// --- TRIM LOGIC ---
function showTrimUI(blob) {
    lastRecordedBlob = blob;
    const url = URL.createObjectURL(blob);
    trimPreview.src = url;
    trimSection.style.display = 'block';

    trimPreview.onloadedmetadata = () => {
        trimStartInput.value = 0;
        trimEndInput.value = trimPreview.duration.toFixed(1);
        trimEndInput.max = trimPreview.duration;
        trimStartInput.max = trimPreview.duration;
    };
}

trimBtn.onclick = async () => {
    const start = parseFloat(trimStartInput.value);
    const end = parseFloat(trimEndInput.value);

    if (start >= end) {
        alert("Start time must be less than end time");
        return;
    }

    trimBtn.disabled = true;
    trimStatus.textContent = "Processing trim (re-recording segment)...";

    try {
        const trimmedBlob = await processTrim(lastRecordedBlob, start, end);
        const url = URL.createObjectURL(trimmedBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = getFilename('trimmed-recording');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        trimStatus.textContent = "Trim complete! Downloading...";
    } catch (err) {
        console.error(err);
        trimStatus.textContent = "Trim failed.";
    } finally {
        trimBtn.disabled = false;
    }
};

async function processTrim(blob, start, end) {
    return new Promise(async (resolve) => {
        const video = document.createElement('video');
        video.src = URL.createObjectURL(blob);
        video.muted = true;
        await video.play();
        video.pause();
        video.currentTime = start;

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        video.onseeked = async () => {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;

            const stream = canvas.captureStream(30);
            const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
            const chunks = [];

            recorder.ondataavailable = e => chunks.push(e.data);
            recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));

            recorder.start();
            await video.play();

            const drawInterval = setInterval(() => {
                if (video.currentTime >= end || video.paused || video.ended) {
                    clearInterval(drawInterval);
                    recorder.stop();
                    video.pause();
                } else {
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                }
            }, 1000 / 30);
        };
    });
}

// --- INITIALIZATION ---
async function init() {
    // Load saved theme
    const savedTheme = localStorage.getItem('theme') || 'dark';
    document.documentElement.setAttribute('data-theme', savedTheme);
    updateThemeButton(savedTheme);

    await populateMicrophoneList();
    if (includeWebcam.checked) {
        await initWebcam();
    } else {
        webcamControls.style.display = 'none';
    }

    // Initial visualizer setup
    if (micSelect.value) {
        setupVisualizer(micSelect.value);
    }

    updateStatus("Ready to record!", false);
    updatePreview();
}

micSelect.onchange = () => {
    setupVisualizer(micSelect.value);
};

async function setupVisualizer(deviceId) {
    if (visualizerAnimationId) {
        cancelAnimationFrame(visualizerAnimationId);
    }

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { deviceId: { exact: deviceId } }
        });

        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const analyser = audioCtx.createAnalyser();
        const source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);

        analyser.fftSize = 256;
        const bufferLength = analyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);

        function draw() {
            visualizerAnimationId = requestAnimationFrame(draw);
            analyser.getByteFrequencyData(dataArray);

            if (visualizerCtx) {
                visualizerCtx.fillStyle = '#222';
                visualizerCtx.fillRect(0, 0, visualizerCanvas.width, visualizerCanvas.height);

                const barWidth = (visualizerCanvas.width / bufferLength) * 2.5;
                let barHeight;
                let x = 0;

                for (let i = 0; i < bufferLength; i++) {
                    barHeight = dataArray[i] / 4; // Scale down
                    visualizerCtx.fillStyle = '#3498db';
                    visualizerCtx.fillRect(x, visualizerCanvas.height - barHeight, barWidth, barHeight);
                    x += barWidth + 1;
                }
            }
        }
        draw();
    } catch (err) {
        console.error("Visualizer error:", err);
    }
}

themeToggle.onclick = () => {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
    const newTheme = currentTheme === 'dark' ? 'light' : 'dark';

    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('theme', newTheme);
    updateThemeButton(newTheme);
};

function updateThemeButton(theme) {
    themeToggle.textContent = theme === 'dark' ? '☀️ Light Mode' : '🌙 Dark Mode';
}

window.onload = init;
navigator.mediaDevices.ondevicechange = populateMicrophoneList;

// --- UI Logic ---
includeWebcam.onchange = () => {
    const isChecked = includeWebcam.checked;
    webcamControls.style.display = isChecked ? 'block' : 'none';
    if (isChecked) {
        initWebcam();
    } else {
        if (camStream) {
            camStream.getTracks().forEach(track => track.stop());
            camStream = null;
        }
    }
};

document.querySelectorAll(".pos").forEach(btn => {
  btn.onclick = () => { camPosition = btn.dataset.pos; updatePreview(); };
});

sizeSlider.oninput = () => {
  camPercent = parseInt(sizeSlider.value);
  sizeValue.innerText = `${camPercent}%`;
  updatePreview();
};

document.querySelectorAll(".shape-btn").forEach(btn => {
  btn.onclick = () => {
    camShape = btn.dataset.shape;
    if (camShape === "square") {
      webcamPreview.classList.add("square");
    } else {
      webcamPreview.classList.remove("square");
    }
    updatePreview();
  };
});

webcamFilterSelect.onchange = () => {
  camFilter = webcamFilterSelect.value;
  webcamPreview.style.filter = camFilter;
};

// Text Overlay UI Logic
includeText.onchange = () => {
  textOverlayEnabled = includeText.checked;
  textControls.style.display = textOverlayEnabled ? 'block' : 'none';
  textOverlayPreview.style.display = textOverlayEnabled ? 'block' : 'none';
  if (textOverlayEnabled) {
    // Set initial position in preview
    const containerRect = previewContainer.getBoundingClientRect();
    textOverlayPreview.style.left = `${(textPositionX / 100) * containerRect.width}px`;
    textOverlayPreview.style.top = `${(textPositionY / 100) * containerRect.height}px`;
    updateTextOverlayPreview();
  }
};

overlayTextInput.oninput = () => {
  textContent = overlayTextInput.value;
  textOverlayPreview.textContent = textContent || "Sample Text";
};

textSizeSlider.oninput = () => {
  textFontSize = parseInt(textSizeSlider.value);
  textSizeValue.innerText = `${textFontSize}px`;
  updateTextOverlayPreview();
};

// Make text overlay draggable
let isDragging = false;
let dragOffsetX = 0;
let dragOffsetY = 0;

textOverlayPreview.addEventListener('mousedown', (e) => {
  isDragging = true;
  const rect = textOverlayPreview.getBoundingClientRect();
  dragOffsetX = e.clientX - rect.left;
  dragOffsetY = e.clientY - rect.top;
  e.preventDefault();
});

document.addEventListener('mousemove', (e) => {
  if (!isDragging) return;

  const containerRect = previewContainer.getBoundingClientRect();
  const previewRect = textOverlayPreview.getBoundingClientRect();

  let newX = e.clientX - containerRect.left - dragOffsetX;
  let newY = e.clientY - containerRect.top - dragOffsetY;

  // Constrain within container
  newX = Math.max(0, Math.min(newX, containerRect.width - previewRect.width));
  newY = Math.max(0, Math.min(newY, containerRect.height - previewRect.height));

  // Store as percentage for canvas drawing
  textPositionX = (newX / containerRect.width) * 100;
  textPositionY = (newY / containerRect.height) * 100;

  textOverlayPreview.style.left = `${newX}px`;
  textOverlayPreview.style.top = `${newY}px`;
});

document.addEventListener('mouseup', () => {
  isDragging = false;
});

function updateTextOverlayPreview() {
  if (!textOverlayEnabled) return;
  textOverlayPreview.style.fontSize = `${textFontSize * 0.5}px`; // Scale down for preview
  textOverlayPreview.textContent = textContent || "Sample Text";

  // Always update position based on percentage
  const containerRect = previewContainer.getBoundingClientRect();
  const previewRect = textOverlayPreview.getBoundingClientRect();

  // Calculate position
  let posX = (textPositionX / 100) * containerRect.width;
  let posY = (textPositionY / 100) * containerRect.height;

  // Clamp within container bounds
  posX = Math.max(0, Math.min(posX, containerRect.width - previewRect.width));
  posY = Math.max(0, Math.min(posY, containerRect.height - previewRect.height));

  textOverlayPreview.style.left = `${posX}px`;
  textOverlayPreview.style.top = `${posY}px`;
}

// Watermark UI Logic
includeWatermark.onchange = () => {
  watermarkEnabled = includeWatermark.checked;
  watermarkControls.style.display = watermarkEnabled ? 'block' : 'none';
};

watermarkUpload.onchange = (e) => {
  const file = e.target.files[0];
  if (file) {
    const reader = new FileReader();
    reader.onload = (event) => {
      watermarkImage = new Image();
      watermarkImage.src = event.target.result;
    };
    reader.readAsDataURL(file);
  }
};

watermarkOpacitySlider.oninput = () => {
  watermarkOpacity = watermarkOpacitySlider.value / 100;
};

watermarkSizeSlider.oninput = () => {
  watermarkSizePercent = parseInt(watermarkSizeSlider.value);
};

// --- CORE LOGIC ---

async function triggerStartRecording() {
    if (!globalScreenStream || !globalMicStream) {
        console.error("Streams not ready. Click Start first.");
        updateStatus("Error: Streams lost. Please reload.", false);
        return;
    }

    // Check if streams are still active
    if (!globalScreenStream.active) {
        updateStatus("Error: Screen sharing was cancelled. Click Start again.", false);
        setRecordingState(false);
        return;
    }

    recordingActive = true;
    waitingForHotkey = false;

    // Start Highlight Clicks if enabled
    if (highlightClicksCheckbox.checked) {
        await startHighlighting();
    }

    // Start Countdown
    await startCountdown(3);

    // Initial PTT state
    if (pttModeCheckbox.checked && globalMicStream) {
        globalMicStream.getAudioTracks().forEach(track => track.enabled = false);
        updateStatus("Recording started (PTT Active - Hold 'V' to talk)", false);
    } else {
        updateStatus("Recording started! Press Alt + S to STOP.", false);
    }

    // Prepare Mixed Audio (System + Mic)
    const mixedAudioStream = mixAudioStreams(globalScreenStream, globalMicStream);

    if (includeWebcam.checked && recordSeparately.checked)
        await recordSeparateFiles(globalScreenStream, globalMicStream, mixedAudioStream);
    else if (includeWebcam.checked && !recordSeparately.checked)
        await recordMergedFile(globalScreenStream, globalMicStream, mixedAudioStream);
    else
        await recordScreenOnly(globalScreenStream, mixedAudioStream);
}

async function startHighlighting() {
    try {
        // Query for the active tab (the one the user is likely recording)
        // Note: This might not be perfect if they record a different window/tab
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: false });
        if (!tab) return;

        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
                if (window.clickHighlighterActive) return;
                window.clickHighlighterActive = true;

                const style = document.createElement('style');
                style.id = 'click-highlighter-style';
                style.textContent = `
                    .click-ripple {
                        position: fixed;
                        width: 40px;
                        height: 40px;
                        background: rgba(231, 76, 60, 0.4);
                        border: 2px solid #e74c3c;
                        border-radius: 50%;
                        pointer-events: none;
                        z-index: 999999;
                        transform: translate(-50%, -50%) scale(0);
                        animation: click-ripple-anim 0.6s ease-out;
                    }
                    @keyframes click-ripple-anim {
                        to { transform: translate(-50%, -50%) scale(2); opacity: 0; }
                    }
                `;
                document.head.appendChild(style);

                const clickHandler = (e) => {
                    const ripple = document.createElement('div');
                    ripple.className = 'click-ripple';
                    ripple.style.left = e.clientX + 'px';
                    ripple.style.top = e.clientY + 'px';
                    document.body.appendChild(ripple);
                    setTimeout(() => ripple.remove(), 600);
                };

                document.addEventListener('mousedown', clickHandler, true);
                window.stopClickHighlighter = () => {
                    document.removeEventListener('mousedown', clickHandler, true);
                    style.remove();
                    window.clickHighlighterActive = false;
                };
            }
        });
    } catch (err) {
        console.error("Failed to inject highlight script:", err);
    }
}

async function stopHighlighting() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: false });
        if (!tab) return;

        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
                if (window.stopClickHighlighter) {
                    window.stopClickHighlighter();
                }
            }
        });
    } catch (err) {
        console.error("Failed to stop highlight script:", err);
    }
}

// Setup Button
startBtn.onclick = async () => {
    const selectedMicId = micSelect.value;
    const quality = parseInt(qualitySelect.value);

    // Resolution map
    const resolutions = {
        720: { width: 1280, height: 720 },
        1080: { width: 1920, height: 1080 },
        1440: { width: 2560, height: 1440 },
        2160: { width: 3840, height: 2160 }
    };

    const targetRes = resolutions[quality] || resolutions[1080];

    // UI Reset
    downloadLink.style.display = 'none';
    downloadContainer.style.display = 'none';

    try {
        // Get Screen Permission
        const screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            cursor: "always",
            width: { ideal: targetRes.width },
            height: { ideal: targetRes.height },
            frameRate: { ideal: 30 }
          },
          audio: true // Request System Audio
        });

        // Get Mic Permission
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: selectedMicId ? { exact: selectedMicId } : undefined }
        });

        globalScreenStream = screenStream;
        globalMicStream = micStream;

        // Handle user clicking "Stop Sharing" on the browser native bar
        screenStream.getVideoTracks()[0].onended = () => {
            if (recordingActive) stopBtn.click();
            else updateStatus("Screen sharing cancelled.", false);
        };

        updateStatus("Press Alt + S to START recording...", false);
        waitingForHotkey = true;
        recordingActive = false;

        // Listen for local hotkey as backup
        document.addEventListener("keydown", localHotkeyHandler);

        // Push-to-Talk Key Listeners
        document.addEventListener("keydown", (e) => {
            if (pttModeCheckbox.checked && recordingActive && e.key.toLowerCase() === 'v') {
                if (globalMicStream) {
                    globalMicStream.getAudioTracks().forEach(track => track.enabled = true);
                    updateStatus("🎤 Mic ON (PTT)", true);
                }
            }
        });

        document.addEventListener("keyup", (e) => {
            if (pttModeCheckbox.checked && recordingActive && e.key.toLowerCase() === 'v') {
                if (globalMicStream) {
                    globalMicStream.getAudioTracks().forEach(track => track.enabled = false);
                    updateStatus("🔇 Mic OFF (PTT)", true);
                }
            }
        });
    } catch (err) {
        console.error(err);
        updateStatus("Error: " + err.message, false);
    }
};

const localHotkeyHandler = (e) => {
    // Start/Stop: Alt + S
    if (e.altKey && e.key.toLowerCase() === "s") {
         if (waitingForHotkey && !recordingActive) triggerStartRecording();
         else if (recordingActive) stopBtn.click();
    }
    // Pause/Resume: Alt + P
    if (e.altKey && e.key.toLowerCase() === "p") {
         if (recordingActive) pauseBtn.click();
    }
};

// --- AUDIO MIXING UTILITY ---
function mixAudioStreams(screenStream, micStream) {
    audioContext = new AudioContext();
    audioDestination = audioContext.createMediaStreamDestination();

    // Add Mic Audio
    if (micStream.getAudioTracks().length > 0) {
        const micSource = audioContext.createMediaStreamSource(micStream);
        micSource.connect(audioDestination);
    }

    // Add System Audio
    if (screenStream.getAudioTracks().length > 0) {
        const sysSource = audioContext.createMediaStreamSource(screenStream);
        sysSource.connect(audioDestination);
    }

    return audioDestination.stream;
}

// --- RECORDING FUNCTIONS ---

function getFilename(prefix) {
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0]; // YYYY-MM-DD
    const timeStr = now.toTimeString().split(' ')[0].replace(/:/g, '-'); // HH-MM-SS
    return `${prefix}_${dateStr}_${timeStr}.webm`;
}

async function recordSeparateFiles(screenStream, micStream, mixedAudio) {
  updateStatus("Recording separate files...", true);

  // Screen File gets Mixed Audio
  const screenRecordingStream = new MediaStream([
      ...screenStream.getVideoTracks(),
      ...mixedAudio.getAudioTracks()
  ]);

  screenRecorder = new MediaRecorder(screenRecordingStream);
  screenChunks = [];
  screenRecorder.ondataavailable = e => e.data.size > 0 && screenChunks.push(e.data);
  screenRecorder.onstop = () => {
    const blob = new Blob(screenChunks, { type: "video/webm" });
    downloadScreenLink.href = URL.createObjectURL(blob);
    downloadScreenLink.download = getFilename('screen-recording');
    downloadContainer.style.display = 'flex';
    showTrimUI(blob); // Enable trim for screen recording
  };

  if (camStream) {
    // Webcam File gets Mic Audio only (usually preferred for PIP editing)
    const webcamRecordingStream = new MediaStream([
        ...camStream.getVideoTracks(),
        ...micStream.getAudioTracks()
    ]);
    webcamRecorder = new MediaRecorder(webcamRecordingStream);
    webcamChunks = [];
    webcamRecorder.ondataavailable = e => e.data.size > 0 && webcamChunks.push(e.data);
    webcamRecorder.onstop = () => {
      const blob = new Blob(webcamChunks, { type: "video/webm" });
      downloadWebcamLink.href = URL.createObjectURL(blob);
      downloadWebcamLink.download = getFilename('webcam-recording');
      downloadWebcamLink.style.display = 'block';
    };
    webcamRecorder.start();
  }

  screenRecorder.start();
  setRecordingState(true);
}

async function recordMergedFile(screenStream, micStream, mixedAudio) {
  updateStatus("Recording merged video...", true);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  const videoTrack = screenStream.getVideoTracks()[0];
  const { width, height } = videoTrack.getSettings();

  canvas.width = width || 1920;
  canvas.height = height || 1080;

  const screenVideo = createVideoElement(screenStream);
  await screenVideo.play();

  function drawLoop() {
    ctx.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);

    // Draw text overlay
    drawTextOverlay(ctx, canvas.width, canvas.height);

    // Draw watermark
    drawWatermark(ctx, canvas.width, canvas.height);

    // Only draw webcam if stream exists and video is ready
    if (camStream && webcamPreview && webcamPreview.readyState === 4) {
      drawWebcamOverlay(ctx, webcamPreview, canvas.width, canvas.height);
    }
    animationFrameId = requestAnimationFrame(drawLoop);
  }
  drawLoop();

  const canvasStream = canvas.captureStream(30);
  const finalStream = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...mixedAudio.getAudioTracks()
  ]);

  mergedRecorder = new MediaRecorder(finalStream);
  mergedChunks = [];
  mergedRecorder.ondataavailable = e => e.data.size > 0 && mergedChunks.push(e.data);
  mergedRecorder.onstop = () => {
    cancelAnimationFrame(animationFrameId);
    const blob = new Blob(mergedChunks, { type: "video/webm" });
    downloadLink.href = URL.createObjectURL(blob);
    downloadLink.download = getFilename('merged-recording');
    downloadLink.style.display = 'block';
    showTrimUI(blob);

    if (audioContext) audioContext.close();
    finalStream.getTracks().forEach(t => t.stop());
  };

  mergedRecorder.start();
  setRecordingState(true);
}

async function recordScreenOnly(screenStream, mixedAudio) {
    updateStatus("Recording screen only...", true);

    // If text overlay or watermark is enabled, use canvas
    if ((textOverlayEnabled && textContent) || (watermarkEnabled && watermarkImage)) {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");

        const videoTrack = screenStream.getVideoTracks()[0];
        const { width, height } = videoTrack.getSettings();

        canvas.width = width || 1920;
        canvas.height = height || 1080;

        const screenVideo = createVideoElement(screenStream);
        await screenVideo.play();

        function drawLoop() {
            ctx.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);
            drawTextOverlay(ctx, canvas.width, canvas.height);
            drawWatermark(ctx, canvas.width, canvas.height);
            animationFrameId = requestAnimationFrame(drawLoop);
        }
        drawLoop();

        const canvasStream = canvas.captureStream(30);
        const finalStream = new MediaStream([
            ...canvasStream.getVideoTracks(),
            ...mixedAudio.getAudioTracks()
        ]);

        mergedRecorder = new MediaRecorder(finalStream);
        mergedChunks = [];
        mergedRecorder.ondataavailable = e => e.data.size > 0 && mergedChunks.push(e.data);
        mergedRecorder.onstop = () => {
            cancelAnimationFrame(animationFrameId);
            const blob = new Blob(mergedChunks, { type: "video/webm" });
            downloadLink.href = URL.createObjectURL(blob);
            downloadLink.download = getFilename('screen-only-recording');
            downloadLink.style.display = 'block';
            showTrimUI(blob);
            if (audioContext) audioContext.close();
            finalStream.getTracks().forEach(t => t.stop());
        };
        mergedRecorder.start();
        setRecordingState(true);
    } else {
        // No text overlay, direct recording
        const finalStream = new MediaStream([
            ...screenStream.getVideoTracks(),
            ...mixedAudio.getAudioTracks()
        ]);

        mergedRecorder = new MediaRecorder(finalStream);
        mergedChunks = [];
        mergedRecorder.ondataavailable = e => e.data.size > 0 && mergedChunks.push(e.data);
        mergedRecorder.onstop = () => {
            const blob = new Blob(mergedChunks, { type: "video/webm" });
            downloadLink.href = URL.createObjectURL(blob);
            downloadLink.download = getFilename('screen-only-recording');
            downloadLink.style.display = 'block';
            showTrimUI(blob);
            if (audioContext) audioContext.close();
        };
        mergedRecorder.start();
        setRecordingState(true);
    }
}

stopBtn.onclick = () => {
  if (screenRecorder && (screenRecorder.state === 'recording' || screenRecorder.state === 'paused')) screenRecorder.stop();
  if (webcamRecorder && (webcamRecorder.state === 'recording' || webcamRecorder.state === 'paused')) webcamRecorder.stop();
  if (mergedRecorder && (mergedRecorder.state === 'recording' || mergedRecorder.state === 'paused')) mergedRecorder.stop();

  if (highlightClicksCheckbox.checked) {
    stopHighlighting();
  }

  setRecordingState(false);
  updateStatus("Recording stopped. Ready to download.", false);
  document.removeEventListener("keydown", localHotkeyHandler);
};

pauseBtn.onclick = () => {
  if (!recordingActive) return;

  if (!recordingPaused) {
    // PAUSE
    if (screenRecorder && screenRecorder.state === 'recording') screenRecorder.pause();
    if (webcamRecorder && webcamRecorder.state === 'recording') webcamRecorder.pause();
    if (mergedRecorder && mergedRecorder.state === 'recording') mergedRecorder.pause();

    recordingPaused = true;
    pauseBtn.textContent = "▶ Resume";
    updateStatus("Recording paused.", true);
  } else {
    // RESUME
    if (screenRecorder && screenRecorder.state === 'paused') screenRecorder.resume();
    if (webcamRecorder && webcamRecorder.state === 'paused') webcamRecorder.resume();
    if (mergedRecorder && mergedRecorder.state === 'paused') mergedRecorder.resume();

    recordingPaused = false;
    pauseBtn.textContent = "⏸ Pause";
    updateStatus("Recording resumed!", true);
  }
};

// --- HELPER FUNCTIONS ---
async function initWebcam() {
    if (!includeWebcam.checked) return;
    try {
        camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        webcamPreview.srcObject = camStream;
        // Ensure the preview plays so the canvas can read it
        await webcamPreview.play();
    } catch (error) {
        console.error("Error accessing webcam:", error);
        statusDiv.textContent = "Error: Could not access webcam.";
        includeWebcam.checked = false;
        webcamControls.style.display = 'none';
    }
}

async function populateMicrophoneList() {
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices.filter(device => device.kind === 'audioinput');
        micSelect.innerHTML = '';
        if (mics.length === 0) {
            const opt = document.createElement('option');
            opt.text = "No microphones found";
            micSelect.appendChild(opt);
            return;
        }
        mics.forEach(mic => {
            const option = document.createElement('option');
            option.value = mic.deviceId;
            option.textContent = mic.label || `Microphone ${micSelect.options.length + 1}`;
            micSelect.appendChild(option);
        });
    } catch (error) {
        console.error("Error enumerating devices:", error);
    }
}

function updatePreview() {
    if (!includeWebcam.checked) return;
    const minPreviewSize = 80, maxPreviewSize = 150;
    const sizeRange = maxPreviewSize - minPreviewSize, sliderRange = 40 - 10;
    const newSize = minPreviewSize + ((camPercent - 10) / sliderRange) * sizeRange;

    webcamPreview.style.width = `${newSize}px`;
    webcamPreview.style.height = `${newSize}px`;
    webcamPreview.style.position = "absolute";

    // CSS Reset
    webcamPreview.style.top = "auto";
    webcamPreview.style.bottom = "auto";
    webcamPreview.style.left = "auto";
    webcamPreview.style.right = "auto";

    const margin = '15px';
    if (camPosition === 'top-left') { webcamPreview.style.top = margin; webcamPreview.style.left = margin; }
    if (camPosition === 'top-right') { webcamPreview.style.top = margin; webcamPreview.style.right = margin; }
    if (camPosition === 'bottom-left') { webcamPreview.style.bottom = margin; webcamPreview.style.left = margin; }
    if (camPosition === 'bottom-right') { webcamPreview.style.bottom = margin; webcamPreview.style.right = margin; }
}

function drawTextOverlay(ctx, screenWidth, screenHeight) {
  if (!textOverlayEnabled || !textContent) return;

  ctx.save();

  // Set font
  ctx.font = `${textFontSize}px 'Segoe UI', Tahoma, sans-serif`;

  // Measure text for background
  const metrics = ctx.measureText(textContent);
  const textWidth = metrics.width;
  const textHeight = textFontSize;
  const padding = 12;
  const borderRadius = 10;

  const bgWidth = textWidth + padding * 2;
  const bgHeight = textHeight + padding * 1.5;

  // Calculate position and clamp to screen bounds
  let x = (textPositionX / 100) * screenWidth;
  let y = (textPositionY / 100) * screenHeight;

  // Ensure text box stays within screen
  const margin = 10;
  x = Math.max(margin, Math.min(x, screenWidth - bgWidth - margin));
  y = Math.max(margin, Math.min(y, screenHeight - bgHeight - margin));

  // Draw rounded rectangle background (black)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
  ctx.beginPath();
  ctx.roundRect(x, y, bgWidth, bgHeight, borderRadius);
  ctx.fill();

  // Draw text (white)
  ctx.fillStyle = 'white';
  ctx.textBaseline = 'top';
  ctx.fillText(textContent, x + padding, y + padding * 0.75);

  ctx.restore();
}

function drawWatermark(ctx, screenWidth, screenHeight) {
  if (!watermarkEnabled || !watermarkImage || !watermarkImage.complete) return;

  ctx.save();
  ctx.globalAlpha = watermarkOpacity;

  const aspectRatio = watermarkImage.width / watermarkImage.height;
  const targetWidth = screenWidth * (watermarkSizePercent / 100);
  const targetHeight = targetWidth / aspectRatio;

  const margin = 20;
  // Position: Bottom Right
  const x = screenWidth - targetWidth - margin;
  const y = screenHeight - targetHeight - margin;

  ctx.drawImage(watermarkImage, x, y, targetWidth, targetHeight);
  ctx.restore();
}

function drawWebcamOverlay(ctx, camVideo, screenWidth, screenHeight) {
  // Calculate size based on % of screen width
  const camSize = Math.floor(screenWidth * (camPercent / 100));
  const margin = 40;

  let x, y;

  // Calculate coordinates based on position
  switch (camPosition) {
    case "bottom-left": x = margin; y = screenHeight - camSize - margin; break;
    case "top-right":   x = screenWidth - camSize - margin; y = margin; break;
    case "top-left":    x = margin; y = margin; break;
    default:            x = screenWidth - camSize - margin; y = screenHeight - camSize - margin;
  }

  ctx.save();

  // Apply Filter
  ctx.filter = camFilter;

  if (camShape === "circle") {
    // Create circular clipping region
    ctx.beginPath();
    ctx.arc(x + camSize / 2, y + camSize / 2, camSize / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
  } else {
    // Create rounded square clipping region
    const radius = 20;
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + camSize - radius, y);
    ctx.quadraticCurveTo(x + camSize, y, x + camSize, y + radius);
    ctx.lineTo(x + camSize, y + camSize - radius);
    ctx.quadraticCurveTo(x + camSize, y + camSize, x + camSize - radius, y + camSize);
    ctx.lineTo(x + radius, y + camSize);
    ctx.quadraticCurveTo(x, y + camSize, x, y + camSize - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    ctx.clip();
  }

  // Draw and Mirror the Webcam (Flip Horizontally)
  // Translate to the center of the image, scale, then draw
  ctx.translate(x + camSize/2, y + camSize/2);
  ctx.scale(-1, 1);
  ctx.drawImage(camVideo, -camSize/2, -camSize/2, camSize, camSize);

  ctx.restore();
}

function createVideoElement(stream) {
  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  return video;
}

function updateStatus(msg, isRecording) {
    statusDiv.textContent = msg;
    statusDiv.style.color = isRecording ? "red" : "#333";
}

function setRecordingState(isRecording, isError = false) {
    startBtn.disabled = isRecording || isError;
    stopBtn.disabled = !isRecording || isError;
    pauseBtn.disabled = !isRecording || isError;

    if (!isRecording) {
        recordingPaused = false;
        pauseBtn.textContent = "⏸ Pause / Resume";
    }

    if (isError) {
        startBtn.disabled = false;
        stopBtn.disabled = true;
        pauseBtn.disabled = true;
    }
}

// LISTEN for Global Hotkeys from background.js
chrome.runtime?.onMessage.addListener((msg) => {
    if (!msg) return;

    if (msg.action === "toggleRecording") {
        if (waitingForHotkey && !recordingActive) {
            triggerStartRecording();
        } else if (recordingActive) {
            stopBtn.click();
        }
    } else if (msg.action === "togglePause") {
        if (recordingActive) {
            pauseBtn.click();
        }
    }
});