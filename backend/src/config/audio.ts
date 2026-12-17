import { BadRequestException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Asterisk ne lit proprement qu'un WAV PCM 16 bits, mono, 8 kHz : un WAV
// stéréo, 44,1 kHz, flottant ou avec des métadonnées reste muet. Tout fichier
// envoyé est donc converti ici avant de partir chez Wazo.
export async function toAsteriskWav(input: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'telora-snd-'));
  try {
    const src = join(dir, 'in'), out = join(dir, 'out.wav');
    await writeFile(src, input);
    await new Promise<void>((ok, ko) => {
      execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vn', '-map_metadata', '-1', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-bitexact', '-f', 'wav', out],
        { timeout: 60_000 }, (e, _o, err) => (e ? ko(new Error(String(err || e.message).slice(0, 200))) : ok()));
    }).catch((e: Error) => { throw new BadRequestException(/ENOENT/.test(e.message) ? 'Conversion audio indisponible sur le serveur' : 'Fichier audio illisible : envoie un WAV ou un MP3'); });
    const wav = await readFile(out);
    if (wav.length < 100) throw new BadRequestException('Fichier audio vide');
    return wav;
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
}
