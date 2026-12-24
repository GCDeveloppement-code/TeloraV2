# Musiques et annonces dans un vrai navigateur : envoi de plusieurs formats, écoute réelle,
# remplacement, réparation, messages d'erreur. Mêmes prérequis que test_ui.py, plus ffmpeg.
# Usage : python3 tests/e2e/test_sons.py [dossier_captures]
import os, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

BASE = os.environ.get('TELORA_URL', 'http://localhost:3002')
SHOTS = sys.argv[1] if len(sys.argv) > 1 else 'e2e-captures'
os.makedirs(SHOTS, exist_ok=True)
errs, fails, D = [], [], tempfile.mkdtemp()

def check(cond, what):
    print(('OK     ' if cond else 'ÉCHEC  ') + what)
    if not cond: fails.append(what)

def son(name, *a):
    f = os.path.join(D, name); subprocess.run(['ffmpeg', '-v', 'error', '-y', *a, f], check=True); return f
sine = lambda d: ('-f', 'lavfi', '-i', f'sine=d={d}:r=44100')
image = ('-f', 'lavfi', '-i', 'testsrc=d=3', '-c:v', 'mpeg4')
MP4 = son('Musique_été.mp4', *sine(3), *image, '-c:a', 'aac'); MP3 = son('predec.mp3', *sine(5))
MUET = son('muet.mp4', *image); GROS = son('gros.wav', *sine(70), '-ac', '2')
TXT = os.path.join(D, 'faux.mp3'); open(TXT, 'w').write('ceci est un texte')

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1440, 'height': 900}, color_scheme='dark', locale='fr-FR'); pg.set_default_timeout(12000)
    pg.on('pageerror', lambda x: errs.append(str(x))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'Failed to load' not in m.text else None)
    # Garde les lecteurs créés par la page, pour vérifier que le son avance vraiment.
    pg.add_init_script('const A = window.Audio; window.sons = []; window.Audio = function (u) { const a = new A(u); window.sons.push(a); return a; };')
    shot = lambda n: pg.screenshot(path=os.path.join(SHOTS, n + '.png'))
    pg.goto(BASE + '/clients/11111111-1111-4111-8111-111111111111'); pg.wait_for_selector('.rail .mi')
    pg.locator('.rail .mi', has_text='Sons et messageries').click(); pg.locator('.sbn button', has_text='Musiques et annonces').click()
    row = lambda n: pg.locator('.lrow', has_text=n)
    box = pg.locator('.sfl'); err = pg.locator('.sup .hint.err'); envoyer = pg.get_by_role('button', name='Envoyer')
    def ouvrir(n): row(n).first.click(); pg.locator('#edt', has_text=n).wait_for(state='attached'); box.locator('.num, .hint.err').first.wait_for()
    def ajouter(f): pg.get_by_role('button', name='Ajouter un son').first.click(); pg.get_by_label('Fichier audio ou vidéo').set_input_files(f)

    ouvrir('bienvenue'); check('0:06' in box.inner_text() and '8 kHz · mono · 16 bits' in box.inner_text(), 'durée et format d’un son affichés')
    check(box.get_by_role('button', name='Convertir').count() == 0, 'son au bon format : rien à convertir')
    box.get_by_role('button', name='Écouter').click(); pg.wait_for_timeout(1500)
    check(pg.evaluate('window.sons.at(-1)?.currentTime > 0.3') and box.get_by_role('button', name='Arrêter').count() == 1, 'le son se joue vraiment'); shot('sons_ecoute')
    box.get_by_role('button', name='Arrêter').click(); check(pg.evaluate('window.sons.at(-1).paused') and box.get_by_role('button', name='Écouter').count() == 1, 'arrêter coupe le son')

    ouvrir('fermeture'); check('44,1 kHz · stéréo' in box.inner_text() and 'ne passe pas au téléphone' in box.inner_text(), 'ancien son au mauvais format signalé'); pg.wait_for_timeout(700); shot('sons_a_convertir')
    box.get_by_role('button', name='Convertir').click(); box.locator('small', has_text='8 kHz · mono').wait_for(); check(box.get_by_role('button', name='Convertir').count() == 0, 'ancien son converti sur place')

    ajouter(MP4); check(pg.get_by_label('Nom', exact=True).last.input_value() == 'Musique été', 'nom repris du fichier')
    envoyer.click(); check('Choisis Annonce' in err.inner_text(), 'type demandé, plus d’annonce par défaut'); shot('sons_type_demande')
    pg.locator('.sup').get_by_role('button', name='Musique d’attente').click(); envoyer.click(); pg.locator('.sup').wait_for(state='detached'); pg.locator('#edt', has_text='Musique été').wait_for(state='attached'); box.locator('.num').wait_for()
    check('0:03' in box.inner_text() and 'Musique d’attente' in row('Musique été').inner_text(), 'vidéo MP4 ajoutée en musique d’attente'); check('Vidéo, son AAC' in pg.inner_text('body'), 'format d’origine annoncé'); shot('sons_ajoute')

    ajouter(TXT); pg.locator('.sup').get_by_role('button', name='Annonce', exact=True).click(); envoyer.click(); err.wait_for(); check('illisible' in err.inner_text(), 'faux MP3 refusé avec la raison'); shot('sons_erreur')
    pg.get_by_label('Fichier audio ou vidéo').set_input_files(MUET); envoyer.click(); err.wait_for(); check('aucun son' in err.inner_text(), 'vidéo muette refusée avec la raison')
    pg.get_by_label('Fichier audio ou vidéo').set_input_files(MP3); pg.get_by_label('Nom', exact=True).last.fill('bienvenue'); envoyer.click(); err.wait_for(); check('déjà ce nom' in err.inner_text(), 'annonce du même nom jamais écrasée')
    pg.get_by_label('Nom', exact=True).last.fill('gros'); pg.get_by_label('Fichier audio ou vidéo').set_input_files(GROS)
    check(os.path.getsize(GROS) > 10 * 1024 * 1024, 'fichier de plus de 10 Mo'); envoyer.click(); pg.locator('.sup').wait_for(state='detached', timeout=30000); pg.locator('#edt', has_text='gros').wait_for(state='attached'); box.locator('.num').wait_for()
    check('1:10' in box.inner_text(), 'plus de 10 Mo : allégé dans le navigateur, durée gardée')

    n = pg.locator('.lrow').count(); ouvrir('Classique doux'); box.get_by_role('button', name='Remplacer').click(); pg.get_by_label('Fichier audio ou vidéo').set_input_files(MP3); envoyer.click(); pg.locator('.sup').wait_for(state='detached'); box.locator('.num', has_text='0:05').wait_for()
    check(pg.locator('.lrow').count() == n and 'Utilisé nulle part' not in row('Classique doux').inner_text(), 'remplacer garde le même son et ses liens')
    pg.route('**/sounds/*/audio*', lambda r: r.fulfill(status=502, content_type='application/json', body='{"message":"Wazo injoignable"}'))
    box.get_by_role('button', name='Écouter').click(); box.locator('.hint.err').wait_for(); check('Wazo injoignable' in box.inner_text(), 'écoute impossible : la raison est affichée'); pg.unroute('**/sounds/*/audio*')
    ouvrir('gros'); pg.locator('.edf').get_by_role('button', name='Supprimer').click(); pg.locator('.delc').get_by_role('button', name='Supprimer').click(); row('gros').wait_for(state='detached'); check(True, 'son supprimé')

    pg.emulate_media(color_scheme='light'); pg.set_viewport_size({'width': 360, 'height': 780}); pg.wait_for_timeout(500); ouvrir('bienvenue'); pg.wait_for_timeout(500); box.scroll_into_view_if_needed(); check(pg.evaluate('document.documentElement.scrollWidth - innerWidth') <= 1, 'téléphone : rien ne dépasse'); shot('sons_mobile')
    pg.get_by_role('button', name='Remplacer').click(); pg.locator('.supz').wait_for(); pg.wait_for_timeout(500); shot('sons_mobile_envoi')
    b.close()
check(not errs, f'aucune erreur dans la page {errs[:3]}')
print(f'\n{len(fails)} échec(s)'); sys.exit(1 if fails else 0)
