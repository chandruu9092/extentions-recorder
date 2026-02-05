chrome.commands.onCommand.addListener((command) => {
    let action = "";
    if (command === "toggle-recording") action = "toggleRecording";
    if (command === "toggle-pause") action = "togglePause";

    if (action) {
      chrome.tabs.query({}, (tabs) => {
        for (const tab of tabs) {
          chrome.tabs.sendMessage(tab.id, { action: action }, () => {
            if (chrome.runtime.lastError) {
              // Ignore errors
            }
          });
        }
      });
    }
});