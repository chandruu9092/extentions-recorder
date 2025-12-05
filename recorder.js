// recorder.js

// --- GLOBAL VARIABLES ---
let screenRecorder, webcamRecorder, mergedRecorder;
let screenChunks = [], webcamChunks = [], mergedChunks = [];
let camStream;
let animationFrameId;
let waitingForHotkey = false;
let recordingActive = false;
let audioContext, audioDestination;

// Global streams
let globalScreenStream;
let globalMicStream;

// UI State
let camPosition = "bottom-right";
let camPercent = 20;

// DOM Elements
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");
const statusDiv = document.getElementById("status");
const micSelect = document.getElementById("micSelect");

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

// --- INITIALIZATION ---
async function init() {
    await populateMicrophoneList();
    if (includeWebcam.checked) {
        await initWebcam();
    } else {
        webcamControls.style.display = 'none';
    }
    updateStatus("Ready to record!", false);
    updatePreview();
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
    updateStatus("Recording started! Press ALT + S to STOP.", false);

    // Prepare Mixed Audio (System + Mic)
    const mixedAudioStream = mixAudioStreams(globalScreenStream, globalMicStream);

    if (includeWebcam.checked && recordSeparately.checked)
        await recordSeparateFiles(globalScreenStream, globalMicStream, mixedAudioStream);
    else if (includeWebcam.checked && !recordSeparately.checked)
        await recordMergedFile(globalScreenStream, globalMicStream, mixedAudioStream);
    else
        await recordScreenOnly(globalScreenStream, mixedAudioStream);
}

// Setup Button
startBtn.onclick = async () => {
    const selectedMicId = micSelect.value;

    // UI Reset
    downloadLink.style.display = 'none';
    downloadContainer.style.display = 'none';

    try {
        // Get Screen Permission
        const screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: { cursor: "always" },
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

        updateStatus("Press ALT + S to START recording...", false);
        waitingForHotkey = true;
        recordingActive = false;

        // Listen for local hotkey as backup
        document.addEventListener("keydown", localHotkeyHandler);

    } catch (err) {
        console.error(err);
        updateStatus("Error: " + err.message, false);
    }
};

const localHotkeyHandler = (e) => {
    if (e.altKey && e.key.toLowerCase() === "s") {
         if (waitingForHotkey && !recordingActive) triggerStartRecording();
         else if (recordingActive) stopBtn.click();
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
    downloadScreenLink.download = `screen-recording.webm`;
    downloadContainer.style.display = 'flex';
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
      downloadWebcamLink.download = `webcam-recording.webm`;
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
    downloadLink.download = 'merged-recording.webm';
    downloadLink.style.display = 'block';

    if (audioContext) audioContext.close();
    finalStream.getTracks().forEach(t => t.stop());
  };

  mergedRecorder.start();
  setRecordingState(true);
}

async function recordScreenOnly(screenStream, mixedAudio) {
    updateStatus("Recording screen only...", true);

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
        downloadLink.download = 'screen-only-recording.webm';
        downloadLink.style.display = 'block';
        if (audioContext) audioContext.close();
    };
    mergedRecorder.start();
    setRecordingState(true);
}

stopBtn.onclick = () => {
  if (screenRecorder && screenRecorder.state === 'recording') screenRecorder.stop();
  if (webcamRecorder && webcamRecorder.state === 'recording') webcamRecorder.stop();
  if (mergedRecorder && mergedRecorder.state === 'recording') mergedRecorder.stop();

  setRecordingState(false);
  updateStatus("Recording stopped. Ready to download.", false);
  document.removeEventListener("keydown", localHotkeyHandler);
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

  // Create circular clipping region
  ctx.beginPath();
  ctx.arc(x + camSize / 2, y + camSize / 2, camSize / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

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
    if (isError) {
        startBtn.disabled = false;
        stopBtn.disabled = true;
    }
}

// LISTEN for ALT+S from Chrome Extension
chrome.runtime?.onMessage.addListener((msg) => {
    if (!msg || msg.action !== "toggleRecording") return;
    if (waitingForHotkey && !recordingActive) {
        triggerStartRecording();
    } else if (recordingActive) {
        stopBtn.click();
    }
});