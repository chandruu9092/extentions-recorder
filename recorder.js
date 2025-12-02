// Recorders and Chunks
let screenRecorder, webcamRecorder, mergedRecorder;
let screenChunks = [], webcamChunks = [], mergedChunks = [];
let camStream;
let animationFrameId;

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
const separateFilesToggle = document.getElementById("separateFilesToggle");
const webcamPreview = document.getElementById("webcamPreview");
const sizeSlider = document.getElementById("sizeSlider");
const sizeValue = document.getElementById("sizeValue");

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

async function initWebcam() { /* ... same as before ... */ }
async function populateMicrophoneList() { /* ... same as before ... */ }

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

// --- UI Event Listeners ---
document.querySelectorAll(".pos").forEach(btn => {
  btn.onclick = () => { camPosition = btn.dataset.pos; updatePreview(); };
});
sizeSlider.oninput = () => {
  camPercent = parseInt(sizeSlider.value);
  sizeValue.innerText = `${camPercent}%`;
  updatePreview();
};

// --- CORE RECORDING LOGIC ---
startBtn.onclick = async () => {
  const selectedMicId = micSelect.value;
  if (!selectedMicId || !micSelect.options.length) {
    updateStatus("Error: No microphone selected.\n goto => Settings => Privacy and Security => Site settings => Screen + Webcam... => Microphone or Camera => allow => reload page ", false);
    return;
  }

  // Hide previous download links
  downloadLink.style.display = 'none';
  downloadContainer.style.display = 'none';

  // Get base streams
  const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: "always" }, audio: true });
  const micStream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: selectedMicId } } });

  // --- BRANCHING LOGIC BASED ON CHECKBOXES ---

  if (includeWebcam.checked && recordSeparately.checked) {
    // --- MODE 1: Two Separate Files ---
    await recordSeparateFiles(screenStream, micStream);
  } else if (includeWebcam.checked && !recordSeparately.checked) {
    // --- MODE 2: One Merged File (Picture-in-Picture) ---
    await recordMergedFile(screenStream, micStream);
  } else {
    // --- MODE 3: Screen Only ---
    await recordScreenOnly(screenStream, micStream);
  }
};

// --- RECORDING MODES ---

async function recordSeparateFiles(screenStream, micStream) {
  updateStatus("Recording in separate files...", true);

  // 1. Setup Screen Recorder
  const screenRecordingStream = new MediaStream([...screenStream.getVideoTracks(), ...screenStream.getAudioTracks(), ...micStream.getAudioTracks()]);
  screenRecorder = new MediaRecorder(screenRecordingStream);
  screenChunks = [];
  screenRecorder.ondataavailable = e => e.data.size > 0 && screenChunks.push(e.data);
  screenRecorder.onstop = () => {
    const blob = new Blob(screenChunks, { type: "video/webm" });
    downloadScreenLink.href = URL.createObjectURL(blob);
    downloadScreenLink.download = `screen-recording.webm`;
    downloadContainer.style.display = 'flex';
  };

  // 2. Setup Webcam Recorder
  if (camStream) {
    const webcamRecordingStream = new MediaStream([...camStream.getVideoTracks(), ...micStream.getAudioTracks()]);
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

async function recordMergedFile(screenStream, micStream) {
  updateStatus("Recording merged video...", true);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const { width, height } = screenStream.getVideoTracks()[0].getSettings();
  canvas.width = width;
  canvas.height = height;
  const screenVideo = createVideoElement(screenStream);
  await screenVideo.play();

  function drawLoop() {
    ctx.drawImage(screenVideo, 0, 0, width, height);
    if (camStream) {
      drawWebcamOverlay(ctx, webcamPreview, width, height);
    }
    animationFrameId = requestAnimationFrame(drawLoop);
  }
  drawLoop();

  const canvasStream = canvas.captureStream(30);
  const finalStream = new MediaStream([...canvasStream.getVideoTracks(), ...micStream.getAudioTracks(), ...screenStream.getAudioTracks()]);

  mergedRecorder = new MediaRecorder(finalStream);
  mergedChunks = [];
  mergedRecorder.ondataavailable = e => e.data.size > 0 && mergedChunks.push(e.data);
  mergedRecorder.onstop = () => {
    cancelAnimationFrame(animationFrameId);
    const blob = new Blob(mergedChunks, { type: "video/webm" });
    downloadLink.href = URL.createObjectURL(blob);
    downloadLink.download = 'merged-recording.webm';
    downloadLink.style.display = 'block';
  };

  mergedRecorder.start();
  setRecordingState(true);
}

async function recordScreenOnly(screenStream, micStream) {
    updateStatus("Recording screen only...", true);
    const finalStream = new MediaStream([...screenStream.getVideoTracks(), ...screenStream.getAudioTracks(), ...micStream.getAudioTracks()]);
    mergedRecorder = new MediaRecorder(finalStream); // Re-use mergedRecorder for simplicity
    mergedChunks = [];
    mergedRecorder.ondataavailable = e => e.data.size > 0 && mergedChunks.push(e.data);
    mergedRecorder.onstop = () => {
        const blob = new Blob(mergedChunks, { type: "video/webm" });
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.download = 'screen-only-recording.webm';
        downloadLink.style.display = 'block';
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
};

// --- HELPER FUNCTIONS ---
// (populateMicrophoneList, updatePreview, drawWebcamOverlay, etc. are here)
// Make sure to copy them from the previous version as they are unchanged.
async function initWebcam() {
    if (!includeWebcam.checked) return;
    try {
        camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        webcamPreview.srcObject = camStream;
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
            micSelect.innerHTML = '<option>No microphones found</option>';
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
        statusDiv.textContent = "Error: Could not list microphones.";
    }
}
function updatePreview() {
    if (!includeWebcam.checked) return;
    const minPreviewSize = 80, maxPreviewSize = 150;
    const sizeRange = maxPreviewSize - minPreviewSize, sliderRange = 40 - 10;
    const newSize = minPreviewSize + ((camPercent - 10) / sliderRange) * sizeRange;
    webcamPreview.style.width = `${newSize}px`;
    webcamPreview.style.height = `${newSize}px`;

    const margin = '10px';
    webcamPreview.style.top = webcamPreview.style.bottom = webcamPreview.style.left = webcamPreview.style.right = '';

    switch (camPosition) {
        case 'top-left': webcamPreview.style.top = margin; webcamPreview.style.left = margin; break;
        case 'top-right': webcamPreview.style.top = margin; webcamPreview.style.right = margin; break;
        case 'bottom-left': webcamPreview.style.bottom = margin; webcamPreview.style.left = margin; break;
        default: webcamPreview.style.bottom = margin; webcamPreview.style.right = margin; break;
    }
}
function drawWebcamOverlay(ctx, camVideo, screenWidth, screenHeight) {
  const camSize = Math.floor(screenWidth * (camPercent / 100));
  const margin = 20;
  let x, y;

  switch (camPosition) {
    case "bottom-left": x = margin; y = screenHeight - camSize - margin; break;
    case "top-right":   x = screenWidth - camSize - margin; y = margin; break;
    case "top-left":    x = margin; y = margin; break;
    default:            x = screenWidth - camSize - margin; y = screenHeight - camSize - margin;
  }

  ctx.save();
  ctx.scale(-1, 1);
  ctx.translate(-screenWidth, 0);

  let flippedX = screenWidth - x - camSize;

  ctx.beginPath();
  ctx.arc(flippedX + camSize / 2, y + camSize / 2, camSize / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(camVideo, flippedX, y, camSize, camSize);
  ctx.restore();
}
function createVideoElement(stream) {
  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  return video;
}
function setRecordingState(isRecording, isError = false) {
    startBtn.disabled = isRecording || isError;
    stopBtn.disabled = !isRecording || isError;
    if (isError) {
        startBtn.disabled = false;
        stopBtn.disabled = true;
    }
}
function updateStatus(message, isRecording) {
    statusDiv.innerHTML = isRecording
        ? `<div class="recording-dot"></div> ${message}`
        : message;
}