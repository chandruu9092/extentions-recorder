document.getElementById("openRecorder").onclick = () => {
  chrome.tabs.create({ url: "recorder.html" });
};