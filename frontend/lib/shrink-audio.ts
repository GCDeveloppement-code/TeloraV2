// Un son ou une vidéo de plus de 10 Mo ne passe pas jusqu'au serveur : le navigateur en
// garde seulement le son, en WAV 8 kHz mono. En dessous, le fichier part tel quel et c'est
// le serveur qui convertit (backend/src/config/audio.ts, même durée au plus).
export const MAX_SEND = 10 * 1024 * 1024;
const MAX_READ = 200 * 1024 * 1024, MAX_SECONDS = 10 * 60, RATE = 8000;

export async function shrinkAudio(file: File): Promise<Blob> {
  if (file.size <= MAX_SEND) return file;
  if (file.size > MAX_READ) throw new Error('Ce fichier dépasse 200 Mo');
  let b: AudioBuffer;
  // decodeAudioData rend déjà le son à la fréquence du contexte.
  try { b = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer()); }
  catch { throw new Error('Fichier de plus de 10 Mo que le navigateur ne sait pas lire : envoie-le en MP3 ou en MP4'); }
  if (b.duration > MAX_SECONDS) throw new Error('Ce son dépasse 10 minutes, raccourcis-le');
  const n = b.length, v = new DataView(new ArrayBuffer(44 + n * 2));
  const txt = (p: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
  txt(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); txt(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); txt(36, 'data'); v.setUint32(40, n * 2, true);
  const ch = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
  for (let i = 0; i < n; i++) { let x = 0; for (const c of ch) x += c[i]; v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x / ch.length)) * 32767, true); }
  return new Blob([v.buffer], { type: 'audio/wav' });
}
