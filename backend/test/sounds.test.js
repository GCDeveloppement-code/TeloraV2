// Sons : conversion de n'importe quel fichier, écoute, remplacement et réparation (vrai ffmpeg, faux Wazo).
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
require('reflect-metadata');
const { SoundsService } = require('../dist/config/sounds.service.js');
const { wavInfo, toAsteriskWav } = require('../dist/config/audio.js');
const { createSounds } = require('./fake-sounds.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sons-')), S = {};
const ff = (name, ...a) => { const f = path.join(dir, name); execFileSync('ffmpeg', ['-v', 'error', '-y', ...a, f]); S[name] = fs.readFileSync(f); };
const sine = (d = 2) => ['-f', 'lavfi', '-i', `sine=d=${d}:r=44100`];
const U = { id: 'u', name: 'Quentin' };
const setup = () => { const F = createSounds(), logs = []; const s = new SoundsService(F.wazo, { log: async (e) => logs.push(e.action) }, { get: async () => ({ id: 'c1', wazoTenantUuid: F.tenant }) }); return { F, s, logs }; };
const msg = (re) => (e) => { assert.match(e.message, re); return true; };

before(() => {
  ff('a.mp3', ...sine()); ff('a.wav', ...sine(), '-ac', '2'); ff('float.wav', ...sine(), '-c:a', 'pcm_f32le'); ff('a.m4a', ...sine()); ff('a.ogg', ...sine()); ff('a.flac', ...sine());
  ff('a.mp4', ...sine(), '-f', 'lavfi', '-i', 'testsrc=d=2', '-c:v', 'mpeg4', '-c:a', 'aac'); ff('muet.mp4', '-f', 'lavfi', '-i', 'testsrc=d=2', '-c:v', 'mpeg4'); ff('long.mp3', ...sine(610), '-b:a', '32k');
  ff('ok.wav', ...sine(), '-ac', '1', '-ar', '8000', '-bitexact');
});

test('tout format devient un WAV 8 kHz mono 16 bits, durée gardée', async () => {
  for (const [f, re] of [['a.mp3', /^MP3 · 44,1 kHz/], ['a.wav', /^WAV · 44,1 kHz · stéréo · 16 bits$/], ['float.wav', /^WAV · /], ['a.m4a', /^AAC/], ['a.ogg', /^(Ogg|FLAC|Opus)/], ['a.flac', /^FLAC/], ['a.mp4', /^Vidéo, son AAC/]]) {
    const r = await toAsteriskWav(S[f]), w = wavInfo(r.wav);
    assert.equal(w.ok, true, f); assert.equal(w.fmt, 'WAV · 8 kHz · mono · 16 bits'); assert.ok(Math.abs(w.dur - 2) < 0.15, `${f} ${w.dur}`); assert.match(r.from, re);
  }
});

test('chaque refus dit pourquoi', async () => {
  await assert.rejects(toAsteriskWav(Buffer.from('ceci est un texte')), msg(/illisible/));
  await assert.rejects(toAsteriskWav(S['muet.mp4']), msg(/aucun son/));
  await assert.rejects(toAsteriskWav(S['long.mp3']), msg(/dépasse 10 minutes/));
  const secret = path.join(dir, 'ok.wav');
  await assert.rejects(toAsteriskWav(Buffer.from(`#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${secret}\n#EXT-X-ENDLIST\n`)), msg(/illisible/));
  await assert.rejects(toAsteriskWav(Buffer.from(`ffconcat version 1.0\nfile ${secret}\n`)), msg(/illisible/));
});

test('ajout : musique acceptée par Wazo, annonce sans doublon, rien de vide après un refus', async () => {
  const { F, s, logs } = setup();
  const m = await s.add(U, 'c', 'moh', 'Été à la mer', S['a.mp4'], ''); assert.match(m.id, /^m:/);
  assert.deepEqual([...F.moh.values()][0].files.has('Ete-a-la-mer.wav'), true);
  assert.equal((await s.add(U, 'c', 'ann', 'predec', S['a.mp3'], '')).id, 's:telora/predec');
  await assert.rejects(s.add(U, 'c', 'ann', 'predec', S['a.mp3'], ''), msg(/déjà ce nom/));
  await assert.rejects(s.add(U, 'c', '', 'x', S['a.mp3'], ''), msg(/Choisis/));
  await assert.rejects(s.add(U, 'c', 'ann', '???', S['a.mp3'], ''), msg(/nom/));
  await assert.rejects(s.add(U, 'c', 'ann', 'vide', {}, ''), msg(/vide/));
  F.st.refuse = 'Wazo a refusé le fichier (400)';
  await assert.rejects(s.add(U, 'c', 'moh', 'b', S['a.mp3'], ''), msg(/refusé/)); assert.equal(F.moh.size, 1);
  assert.deepEqual(logs, ['Son ajouté : Été à la mer', 'Son ajouté : predec']);
});

test('écoute, durée et format, remplacement sur place', async () => {
  const { F, s } = setup();
  const { id } = await s.add(U, 'c', 'moh', 'attente', S['a.mp3'], '');
  const i = await s.info(U, 'c', id); assert.equal(i.files.length, 1); assert.equal(i.files[0].ok, true); assert.ok(Math.abs(i.files[0].dur - 2) < 0.15);
  assert.equal(wavInfo(await s.audio(U, 'c', id, i.files[0].f)).ok, true);
  assert.equal((await s.replace(U, 'c', id, '', S['a.ogg'], '')).id, id);
  assert.deepEqual([...[...F.moh.values()][0].files.keys()], ['attente.wav']); assert.equal(F.moh.size, 1);
  await assert.rejects(s.info(U, 'c', 's:../x'), msg(/inconnu/)); await assert.rejects(s.info(U, 'c', 's:telora/absent'));
  await s.remove(U, 'c', id, ''); assert.equal(F.moh.size, 0);
});

test('sons déjà mal rangés : repérés, écoutables, convertis sans changer de nom', async () => {
  const { F, s } = setup();
  F.cats.set('telora', new Map([['vieux.wav', S['a.wav']], ['brut.mp3', S['a.mp3']], ['fr_FR/accueil.mp3', S['a.mp3']], ['net.wav', S['ok.wav']], ['central.gsm', Buffer.alloc(330)], ['casse.wav', Buffer.from('rien')]]));
  const one = async (n) => (await s.info(U, 'c', `s:telora/${n}`)).files[0];
  assert.equal((await one('vieux')).ok, false); assert.equal((await one('net')).ok, true); assert.equal((await one('central')).ok, true); assert.match((await one('casse')).err, /illisible/);
  assert.equal(wavInfo(await s.audio(U, 'c', 's:telora/brut', '')).ok, true);
  for (const n of ['vieux', 'brut', 'accueil']) { assert.equal((await s.convert(U, 'c', `s:telora/${n}`, '')).converted, 1); assert.equal((await one(n)).ok, true, n); }
  assert.deepEqual([...F.cats.get('telora').keys()].sort(), ['brut.wav', 'casse.wav', 'central.gsm', 'fr_FR/accueil.wav', 'net.wav', 'vieux.wav']);
  assert.equal((await s.convert(U, 'c', 's:telora/net', '')).converted, 0);
  await assert.rejects(s.convert(U, 'c', 's:telora/casse', ''), msg(/illisible/));
});
