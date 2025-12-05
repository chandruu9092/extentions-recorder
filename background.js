chrome.commands.onCommand.addListener((command) => {
    if (command === "toggle-recording") {
      chrome.tabs.query({}, (tabs) => {
        for (const tab of tabs) {
          // We use a callback to suppress "Receiving end does not exist" errors
          // for tabs that are not the recorder.
          chrome.tabs.sendMessage(tab.id, { action: "toggleRecording" }, () => {
            if (chrome.runtime.lastError) {
              // Intentionally ignore errors from tabs that don't have our listener
            }
          });
        }
      });
    }
  });