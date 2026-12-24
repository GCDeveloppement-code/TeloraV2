import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Ce que la téléphonie lit : un WAV PCM 16 bits, mono, 8 kHz. Wazo refuse une musique
// d'attente stéréo ou au-delà de 16 kHz, et prend une annonce telle quelle : elle reste
// alors muette à l'appel. Tout fichier envoyé est donc converti ici avant de partir.
// 9,6 Mo une fois converti : sous les 10 Mo que laisse passer Apache quand c'est le navigateur
// qui allège un gros fichier (frontend/lib/shrink-audio.ts, même durée).
export const MAX_SECONDS = 10 * 60;
// Sons déjà dans Wazo : seule compte sa propre limite, 16 Mo.
export const MAX_STORED = 16 * 60;

export interface AudioInfo { fmt: string; dur: number | null; ok: boolean }

// Formats reconnus. La liste ferme aussi la porte aux « listes de lecture » (m3u8, concat)
// qui feraient lire à ffmpeg d'autres fichiers ou des adresses du réseau.
const DEMUX = 'wav,w64,aiff,au,caf,mp3,aac,ac3,eac3,flac,ogg,mov,matroska,avi,asf,amr,mpeg,mpegts,flv';
const SAFE = ['-protocol_whitelist', 'file', '-format_whitelist', DEMUX];
const NAMES: Record<string, string> = { mp3: 'MP3', aac: 'AAC', flac: 'FLAC', vorbis: 'Ogg Vorbis', opus: 'Opus', alac: 'ALAC', wmav1: 'WMA', wmav2: 'WMA', amr_nb: 'AMR', amr_wb: 'AMR', ac3: 'AC-3', adpcm_ms: 'WAV ADPCM', gsm_ms: 'WAV GSM' };

const run = (cmd: string, args: string[]) => new Promise<string>((ok, ko) => {
  execFile(cmd, args, { timeout: 50_000, maxBuffer: 1024 * 1024 }, (e, out, err) => {
    if (!e) return ok(out);
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ko(new ServiceUnavailableException('La conversion des sons n’est pas installée sur le serveur'));
    if (e.killed) return ko(new BadRequestException('La conversion est trop longue, essaie avec un fichier plus court'));
    ko(new Error(String(err || e.message)));
  });
});

async function withFile<T>(input: Buffer, fn: (src: string, dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'telora-snd-'));
  try { const src = join(dir, 'in'); await writeFile(src, input); return await fn(src, dir); }
  finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
}

const khz = (r: number) => `${String(Math.round(r / 100) / 10).replace('.', ',')} kHz`;
const chan = (n: number) => (n === 1 ? 'mono' : n === 2 ? 'stéréo' : `${n} canaux`);

// En-tête d'un WAV PCM, sans lancer ffmpeg. null : autre chose qu'un WAV PCM.
export function wavInfo(b: Buffer): (AudioInfo & { dur: number }) | null {
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let rate = 0, ch = 0, bits = 0;
  for (let p = 12; p + 8 <= b.length;) {
    const id = b.toString('latin1', p, p + 4), len = b.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      if (p + 24 > b.length || b.readUInt16LE(p + 8) !== 1) return null;
      ch = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22);
    } else if (id === 'data') {
      if (!rate || !ch || !bits) return null;
      const dur = Math.min(len, b.length - p - 8) / (rate * ch * (bits / 8));
      return { fmt: `WAV · ${khz(rate)} · ${chan(ch)} · ${bits} bits`, dur, ok: rate === 8000 && ch === 1 && bits === 16 && dur > 0 };
    }
    p += 8 + len + (len % 2);
  }
  return null;
}

async function probe(src: string): Promise<AudioInfo> {
  let j: any;
  try { j = JSON.parse(await run('ffprobe', ['-v', 'error', ...SAFE, '-show_entries', 'stream=codec_type,codec_name,sample_rate,channels:format=duration', '-of', 'json', src])); }
  catch (e) { if (e instanceof Error && 'getStatus' in e) throw e; throw new BadRequestException('Fichier illisible : il est abîmé, ou ce n’est ni un son ni une vidéo'); }
  const a = (j.streams ?? []).find((s: any) => s.codec_type === 'audio');
  if (!a) throw new BadRequestException('Ce fichier ne contient aucun son');
  const video = (j.streams ?? []).some((s: any) => s.codec_type === 'video' && !['mjpeg', 'png'].includes(s.codec_name));
  const name = NAMES[a.codec_name] ?? (String(a.codec_name).startsWith('pcm_') ? 'WAV' : String(a.codec_name).toUpperCase());
  return { fmt: `${video ? `Vidéo, son ${name}` : name} · ${khz(Number(a.sample_rate))} · ${chan(Number(a.channels))}`, dur: Number(j.format?.duration) || null, ok: false };
}

export async function audioInfo(b: Buffer): Promise<AudioInfo> { return wavInfo(b) ?? withFile(b, probe); }

// Convertit n'importe quel son ou vidéo ; from décrit le fichier reçu, dur est la durée obtenue.
export async function toAsteriskWav(input: Buffer, max = MAX_SECONDS): Promise<{ wav: Buffer; from: string; dur: number }> {
  return withFile(input, async (src, dir) => {
    const from = wavInfo(input) ?? await probe(src);
    const out = join(dir, 'out.wav');
    try {
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...SAFE, '-i', src, '-map', '0:a:0', '-vn', '-map_metadata', '-1',
        '-t', String(max + 1), '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-bitexact', '-f', 'wav', out]);
    } catch (e) {
      if (e instanceof Error && 'getStatus' in e) throw e;
      throw new BadRequestException(`Conversion impossible (${from.fmt}) : le fichier est abîmé ou protégé contre la copie`);
    }
    const wav = await readFile(out), w = wavInfo(wav);
    if (!w || w.dur < 0.1) throw new BadRequestException('Ce fichier ne contient aucun son');
    if (w.dur > max) throw new BadRequestException(`Ce son dépasse ${max / 60} minutes, raccourcis-le`);
    return { wav, from: from.fmt, dur: w.dur };
  });
}
