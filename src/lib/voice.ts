// Annonces vocales façon assistant (synthèse vocale du système, désactivable).

const KEY = "pulsedeck.voice";

export const voiceEnabled = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

export const setVoiceEnabled = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* stockage indisponible */
  }
  if (!on) window.speechSynthesis?.cancel();
};

export function say(text: string) {
  window.dispatchEvent(new CustomEvent("pulsedeck-say", { detail: text }));
  if (!voiceEnabled() || !("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "fr-FR";
  const fr = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith("fr"));
  if (fr) u.voice = fr;
  u.rate = 1.05;
  window.speechSynthesis.speak(u);
}
