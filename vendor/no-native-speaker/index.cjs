// SAMATVA only uses the browser SDK. Fail closed if a Node caller tries to play audio.
module.exports = class DisabledSpeaker {
  constructor() {
    throw new Error("Native audio playback is disabled. Use the browser audio interface.");
  }
};
