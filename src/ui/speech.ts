// Optional pronunciation via the Web Speech API with a ja-JP voice when the device has one.

let voice: SpeechSynthesisVoice | null | undefined;

function japaneseVoice(): SpeechSynthesisVoice | null {
  if (voice !== undefined && voice !== null) return voice;
  const voices = typeof speechSynthesis !== "undefined" ? speechSynthesis.getVoices() : [];
  voice = voices.find((v) => v.lang === "ja-JP") ?? voices.find((v) => v.lang.startsWith("ja")) ?? null;
  return voice;
}

if (typeof speechSynthesis !== "undefined") speechSynthesis.addEventListener?.("voiceschanged", () => (voice = undefined));

export const canSpeak = (): boolean => typeof speechSynthesis !== "undefined" && japaneseVoice() !== null;

export function speak(text: string): void {
  if (typeof speechSynthesis === "undefined") return;
  const v = japaneseVoice();
  if (!v) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = v;
  utterance.lang = v.lang;
  utterance.rate = 0.8;
  speechSynthesis.speak(utterance);
}
