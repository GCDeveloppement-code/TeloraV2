# Usage réel : ce qu'un bouton ouvre se voit sans chercher, sur grand écran et sur portable,
# et chaque bulle d'aide affiche bien un texte. Mêmes prérequis que test_ui.py.
# Usage : python3 tests/e2e/test_pratique.py [dossier_captures]
import os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get('TELORA_URL', 'http://localhost:3002')
SHOTS = sys.argv[1] if len(sys.argv) > 1 else 'e2e-captures'
os.makedirs(SHOTS, exist_ok=True)
errs, fails = [], []

def check(cond, what):
    print(('OK     ' if cond else 'ÉCHEC  ') + what)
    if not cond: fails.append(what)

with sync_playwright() as p:
    b = p.chromium.launch()
    # Le parcours qui précède peut laisser le site fermé : « Fermer maintenant » n'existerait plus.
    b.new_context().request.delete(BASE + '/api/clients/11111111-1111-4111-8111-111111111111/closure')
    for w, h in ((1920, 932), (1366, 657)):
        pg = b.new_page(viewport={'width': w, 'height': h}, locale='fr-FR', reduced_motion='reduce'); pg.set_default_timeout(12000)
        pg.on('pageerror', lambda x: errs.append(str(x)))
        def aller(menu, onglet):
            pg.goto(BASE + '/clients/11111111-1111-4111-8111-111111111111'); pg.wait_for_selector('.rail .mi')
            pg.locator('.rail .mi', has_text=menu).first.click(); pg.locator('.sbn button', has_text=onglet).click(); pg.wait_for_timeout(700)
        def visible(l):
            r = l.bounding_box(); return bool(r) and r['x'] >= 0 and r['y'] >= 0 and r['x'] + r['width'] <= w + 1 and r['y'] + r['height'] <= h + 1
        def voir(l, what): pg.wait_for_timeout(500); check(visible(l), f'{w}x{h} : {what}')

        aller('Plan d’appel', 'Chemin des appels')
        for bloc in ('Groupe · 600', 'File d’attente · 650', 'Principal'):
            n = pg.locator('.react-flow__node', has_text=bloc).first; n.dispatch_event('click'); dock = pg.locator('.sx-dock')
            voir(dock, f'réglages de « {bloc} » entiers à l’écran')
            c, d = pg.locator('.react-flow').bounding_box(), dock.bounding_box()
            check(d['x'] >= c['x'] + c['width'] - 2, f'{w}x{h} : réglages de « {bloc} » à côté du schéma')
        pg.screenshot(path=os.path.join(SHOTS, f'pratique_schema_{w}.png'))

        # Numéros entrants : « Arrive sur » ouvre la destination du numéro choisi, quel qu'il soit.
        for num, onglet in (('30 12', 'Chemin des appels'), ('30 13', 'Utilisateurs')):
            aller('Plan d’appel', 'Numéros entrants'); pg.locator('.lrow', has_text=num).click()
            c = pg.locator('.nrow.on .xlink'); nom = c.locator('b').inner_text()
            if num == '30 12': pg.screenshot(path=os.path.join(SHOTS, f'pratique_numeros_{w}.png'))
            c.click(); pg.wait_for_timeout(700)
            check(pg.locator('.sbn button[aria-current="page"]').inner_text().startswith(onglet), f'{w}x{h} : « Arrive sur {nom} » ouvre {onglet}')
            if onglet == 'Utilisateurs': check(nom in pg.locator('.lph').inner_text(), f'{w}x{h} : la fiche de {nom} est ouverte')

        aller('Plan d’appel', 'Horaires')
        pg.locator('.hb').first.click(); voir(pg.locator('.hbe'), 'saisie d’une plage sous son jour')
        r, e = pg.locator('.wr2').first.bounding_box(), pg.locator('.hbe').bounding_box()
        check(0 <= e['y'] - r['y'] - r['height'] < 30, f'{w}x{h} : la saisie touche la ligne du jour')
        pg.evaluate('scrollTo(0, 260)'); pg.get_by_role('button', name='Fermer maintenant').first.click(); voir(pg.locator('.clp'), '« Fermer maintenant » vient à l’écran')

        aller('Postes', 'Touches de fonction')
        pg.get_by_role('button', name='Touche 2').first.click(); voir(pg.locator('.fkact'), 'touche : Enregistrer à l’écran')
        check(pg.locator('.fktile').count() == 0 and pg.locator('.fkty').count() == 1, 'touche programmée : ses réglages d’abord, les types à la demande')
        pg.get_by_role('button', name='Changer de type').click(); pg.locator('.fktile', has_text='Numéro rapide').click(); check(pg.get_by_label('Numéro à composer').count() == 1, 'touche : changer de type')
        pg.screenshot(path=os.path.join(SHOTS, f'pratique_touches_{w}.png'))
        aller('Utilisateurs', 'Présence et renvois'); pg.locator('.pz-p').last.locator('.pz-v').last.click(); voir(pg.locator('.pop'), 'renvois : choix de la destination à l’écran')
        aller('Utilisateurs', 'Filtrage d’appels'); pg.get_by_role('button', name='Nouveau filtrage').click(); voir(pg.locator('.edf'), 'filtrage : Créer à l’écran')
        aller('Utilisateurs', 'Utilisateurs'); pg.get_by_role('button', name='Ajouter un utilisateur').click(); pg.wait_for_timeout(600)
        i, f = pg.locator('.edb input').first.bounding_box(), pg.locator('.edf').bounding_box(); check(i['y'] + i['height'] <= f['y'], f'{w}x{h} : le nom à saisir n’est pas caché par la barre du bas')

        if w == 1920:
            for menu, onglet in (('Plan d’appel', 'Files d’attente'), ('Plan d’appel', 'Groupes'), ('Utilisateurs', 'Présence'), ('Postes', 'Touches'), ('Postes', 'Postes'), ('Opérateur', 'Droits')):
                aller(menu, onglet); vides = []
                aides = pg.locator('.hlpb:visible, .mode:visible')
                for k in range(aides.count()):
                    pg.mouse.move(2, 2); aides.nth(k).hover(); pg.wait_for_timeout(350); t = pg.locator('.hlpt')
                    if t.count() != 1 or not t.inner_text().strip() or not visible(t): vides.append(k)
                check(aides.count() > 0 and not vides, f'{menu} > {onglet} : {aides.count()} bulles, toutes lisibles {vides or ""}')
            aller('Plan d’appel', 'Files d’attente'); pg.get_by_role('button', name='Groupe ou file d’attente ?').hover(); pg.wait_for_timeout(350)
            t = pg.locator('.hlpt').inner_text(); check('patiente' in t and 'Groupe' in t and 'Lequel choisir' in t, 'file d’attente : la différence avec un groupe est expliquée')
            pg.screenshot(path=os.path.join(SHOTS, 'pratique_bulle.png'))
        pg.close()
    b.close()
check(not errs, f'aucune erreur dans la page {errs[:3]}')
print(f'\n{len(fails)} échec(s)'); sys.exit(1 if fails else 0)
