# Parcours de l'interface dans un vrai navigateur (CI). Prérequis : Next sur 3000,
# tests/e2e/mock.js lancé (API 3001, mandataire 3002). Code de sortie 1 si un contrôle échoue.
# Usage : python3 tests/e2e/test_ui.py [dossier_captures]
import os, re, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get('TELORA_URL', 'http://localhost:3002')
URL = BASE + '/clients/11111111-1111-4111-8111-111111111111'
SHOTS = sys.argv[1] if len(sys.argv) > 1 else 'e2e-captures'
os.makedirs(SHOTS, exist_ok=True)
errs, fails = [], []

def check(cond, what):
    print(('OK     ' if cond else 'ÉCHEC  ') + what)
    if not cond: fails.append(what)

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' else None)
    pg.on('response', lambda r: errs.append(f'HTTP {r.status} {r.url}') if r.status >= 400 else None)
    shot = lambda n: pg.screenshot(path=os.path.join(SHOTS, n + '.png'), full_page=True)
    pg.goto(URL); pg.wait_for_selector('.rail .mi'); pg.wait_for_timeout(1200)
    check(pg.locator('.mi.soon').count() == 0, 'aucune entrée « bientôt » dans le menu')

    def sub(group, tab=None):
        pg.locator('.rail .mi', has_text=group).click(); pg.wait_for_timeout(300)
        if tab: pg.locator('.sbn button', has_text=tab).click()
        pg.wait_for_timeout(800)

    # ===== Services : brouillon, glisser-déposer, horaires, publication =====
    sub('Features')
    pg.locator('.xhead').first.click(); pg.wait_for_timeout(500)
    pg.locator('.edp .seg button', has_text='30 s').click(); pg.wait_for_timeout(400)
    # l'inspecteur se referme en glissant : on attend la fin de l'animation
    pg.locator('.edf .btn', has_text='Fermer').click(); pg.wait_for_timeout(1200)
    before = pg.locator('.xcard').first.locator('.gmN').count()
    pg.locator('.pac', has_text='Dr Caillaud').first.drag_to(pg.locator('.xcard').first.locator('.xhead')); pg.wait_for_timeout(800)
    after = pg.locator('.xcard').first.locator('.gmN').count()
    check(after == before + 1, f'glisser une personne dans un groupe ({before} puis {after} membres)')
    pg.get_by_role('button', name='Voir les changements').click(); pg.wait_for_timeout(500)
    diff = ' '.join(pg.locator('.pzr').all_inner_texts())
    check('30 s' in diff and 'Dr Caillaud' in diff, f'la liste des changements décrit les modifications ({diff[:120]!r})')
    shot('services_diff')
    sub('Plan d’appel', 'Horaires')
    row = pg.locator('.wt2').nth(5); row.scroll_into_view_if_needed(); pg.wait_for_timeout(300); bb = row.bounding_box()
    pg.mouse.move(bb['x'] + bb['width'] * 9 / 24, bb['y'] + 20); pg.mouse.down()
    pg.mouse.move(bb['x'] + bb['width'] * 12 / 24, bb['y'] + 20, steps=8); pg.mouse.up(); pg.wait_for_timeout(600)
    hb = pg.locator('.wr2').nth(5).locator('.hb').all_inner_texts()
    check(any('09:00' in t for t in hb), f'dessiner une plage horaire à la souris ({hb})')
    pg.get_by_role('button', name='Publier').click(); pg.wait_for_timeout(3500)
    check('publié' in ' '.join(pg.locator('.pbar').all_inner_texts()).lower() or pg.locator('.pbar').count() == 0, 'publication terminée')
    pg.locator('.clbtn').first.click(); pg.wait_for_timeout(300)
    pg.locator('.clp .btn.dang').click(); pg.wait_for_timeout(1000)
    check('undefined' not in ' '.join(pg.locator('.clbar').all_inner_texts()) and pg.locator('.clbar').count() > 0, 'fermer maintenant affiche le bandeau')
    sub('Historique', 'Versions')
    check(pg.locator('.tab2').first.inner_text().strip() != '', 'les versions s’affichent')

    # ===== Exploitation : chaque écran lit les données =====
    tabs = [('Postes', 'À attribuer', 'prov'), ('Postes', 'Touches de fonction', 'keys'), ('Utilisateurs', 'Présence et renvois', 'pres'), ('Utilisateurs', 'Lignes SIP', 'lines'),
            ('Utilisateurs', 'Patron et secrétaire', 'filt'), ('Features', 'Standard', 'sb'), ('Features', 'Interception', 'pick'), ('Services', 'Conférences', 'conf'), ('Services', 'Parking', 'park'),
            ('Services', 'Interphone', 'page'), ('Services', 'Annuaire', 'dir'), ('Services', 'Fax', 'fax'), ('Services', 'Codes de service', 'codes'), ('Activité', 'En direct', 'live'),
            ('Activité', 'Journal d’appels', 'cdr'), ('Activité', 'Enregistrements', 'rec'), ('Activité', 'Rapports', 'stats'), ('Sécurité', 'Droits d’appel', 'perm'),
            ('Sécurité', 'Liste noire', 'block'), ('Sécurité', 'Alertes', 'alerts'), ('Raccordement opérateur', None, 'trunks')]
    for g, t, k in tabs:
        sub(g, t)
        txt = pg.locator('.tab2').first.inner_text()
        check('Lecture dans Wazo' not in txt and 'route ops' not in txt and 'Échec' not in txt, f'écran {k}')
        shot(k)

    # ===== Exploitation : actions =====
    sub('Postes', 'À attribuer')
    r = pg.locator('.hrow', has_text='00:15:65:aa:bb:cc')
    r.locator('select').select_option(label='110 · Ligne libre'); r.get_by_role('button', name='Attribuer').click(); pg.wait_for_timeout(800)
    check(pg.locator('.hrow', has_text='00:15:65:aa:bb:cc').count() == 0, 'attribuer un poste détecté')
    sub('Postes', 'Touches de fonction')
    check(pg.locator('.kN.bad2').count() == 1, 'touche vers le poste lui-même signalée')
    pg.get_by_role('button', name='Ajouter les collègues').click(); pg.wait_for_timeout(900)
    check(pg.locator('.kN.bad2').count() == 0 and pg.locator('.kN').count() == 5, 'touches de supervision générées')
    sub('Utilisateurs', 'Présence et renvois')
    pg.locator('.pcol').nth(0).locator('.pu', has_text='Dr Lefèvre').click(); pg.wait_for_timeout(800)
    check(pg.locator('.pcol').nth(1).locator('.pu', has_text='Dr Lefèvre').count() == 1, 'Ne pas déranger')
    sub('Sécurité', 'Droits d’appel')
    pg.locator('.permN', has_text='International pour la direction').click(); pg.wait_for_timeout(700)
    check('on' in (pg.locator('.permN', has_text='International pour la direction').get_attribute('class') or ''), 'activer un droit d’appel')
    sub('Activité', 'Enregistrements')
    check(pg.locator('.okN', has_text='sortants').is_disabled(), 'enregistrement bloqué sans message d’information')
    pg.locator('.annN select').select_option(label='information-enregistrement'); pg.wait_for_timeout(800)
    pg.locator('.okN', has_text='sortants').click(); pg.wait_for_timeout(800)
    check('on' in (pg.locator('.okN', has_text='sortants').get_attribute('class') or ''), 'enregistrement activé après le message')
    sub('Sécurité', 'Alertes')
    pg.locator('.alN', has_text='plus d’une heure').click(); pg.wait_for_timeout(800)
    check(pg.locator('.tle', has_text='plus d’une heure').count() >= 1, 'alerte activée et détectée')

    # ===== Raccordement opérateur : diagnostic, réparation, trunk, sortie, test =====
    sub('Raccordement opérateur')
    pg.get_by_role('button', name='Tester').click(); pg.wait_for_timeout(900)
    check(pg.locator('.rk-res.bad').count() == 1, 'raccordement : problèmes détectés sans contexte sortant')
    pg.locator('.rk-res').get_by_role('button', name='Réparer').click(); pg.wait_for_timeout(1500)
    pg.locator('.rk-add', has_text='Trunk').click(); pg.wait_for_timeout(400)
    pg.get_by_label('Serveur').fill('sip.operateur.test')
    pg.get_by_label('Identifiant', exact=True).fill('0241873012')
    pg.get_by_label('Mot de passe', exact=True).fill('Secr3t-Pass')
    pg.locator('.edf').get_by_role('button', name='Enregistrer').click(); pg.wait_for_timeout(900)
    check(pg.locator('.rk-trk .node', has_text='sip.operateur.test').count() == 1, 'trunk créé')
    check('Secr3t-Pass' not in pg.content(), 'mot de passe SIP jamais renvoyé au navigateur')
    pg.locator('.rk-add', has_text='Sortie').click(); pg.wait_for_timeout(400)
    pg.locator('.edf').get_by_role('button', name='Enregistrer').click(); pg.wait_for_timeout(1500)
    check(pg.locator('.rk-flow').count() == 1, 'sortie créée avec le trunk')
    pg.get_by_role('button', name='Tester').click(); pg.wait_for_timeout(1200)
    check(pg.locator('.rk-res.ok').count() == 1, 'raccordement : prêt à appeler')
    shot('trunks-ok')

    # ===== Postes : lien de provisioning, préparation depuis le stock, accès au poste =====
    pg.goto(URL); pg.wait_for_selector('.rail .mi'); pg.wait_for_timeout(600)
    sub('Postes', 'Arborescence') if pg.locator('.sbn button', has_text='Arborescence').count() else sub('Postes')
    pg.wait_for_selector('.pvl'); pg.wait_for_timeout(500)
    pvt = pg.locator('.pvl').inner_text()
    check(re.search(r'http://51\.210\.247\.63:8667/[A-Za-z0-9_-]{32}/', pvt) is not None, 'lien de provisioning avec la clé du client')
    check('clé de ce client' in pvt, 'avertissement sur la clé affiché')
    pg.get_by_role('button', name='Préparer un poste').click()
    pg.get_by_label('Adresse MAC').fill('80-5E-C0-AA-BB-CC'); pg.get_by_label('Numéro de série (facultatif)').fill('SN1234')
    pg.locator('.pvf').get_by_role('button', name='Préparer').click(); pg.wait_for_timeout(900)
    check(pg.locator('.pvf').count() == 0, 'poste préparé depuis le stock')
    pg.locator('.node.leaf').first.click(); pg.wait_for_selector('.dacc'); pg.wait_for_timeout(500)
    check('commun' in pg.locator('.dacs').inner_text(), 'poste signalé avec le mot de passe commun')
    pg.locator('.dacc').get_by_role('button', name='Donner un mot de passe propre').click(); pg.wait_for_timeout(900)
    check('propre à ce poste' in pg.locator('.dacs').inner_text(), 'mot de passe propre donné au poste')
    pg.get_by_role('button', name='Afficher le mot de passe').click()
    pg.get_by_label('Code de double authentification').fill('000000'); pg.locator('.dcode').get_by_role('button', name='Afficher').click(); pg.wait_for_timeout(800)
    check('••••' in pg.locator('.dpw').inner_text(), 'mauvais code : mot de passe toujours masqué')
    pg.get_by_label('Code de double authentification').fill('123456'); pg.locator('.dcode').get_by_role('button', name='Afficher').click(); pg.wait_for_timeout(800)
    import re as _re
    check(_re.search(r'[A-Za-z2-9]{16}', pg.locator('.dpw').inner_text()) is not None and 'masqué dans' in pg.locator('.dpw').inner_text(), 'mot de passe affiché après le code, avec compte à rebours')
    shot('poste_acces')
    pg.keyboard.press('Escape'); pg.locator('.scrim').click() if pg.locator('.scrim').count() else None; pg.wait_for_timeout(400)

    # ===== Annuaire téléphonique : annuaire, contacts, import CSV =====
    pg.goto(URL); pg.wait_for_selector('.rail .mi'); pg.wait_for_timeout(600)
    sub('Services', 'Annuaire')
    pg.get_by_role('button', name='Nouvel annuaire').click()
    pg.get_by_label('Nom de l’annuaire').fill('Laboratoires'); pg.get_by_role('button', name='Créer').click(); pg.wait_for_timeout(900)
    check('sur les postes' in pg.locator('.abb', has_text='Laboratoires').inner_text(), 'annuaire créé et publié sur les postes')
    pg.get_by_role('button', name='Ajouter un contact').click()
    pg.get_by_label('Prénom').fill('Jean'); pg.get_by_label('Nom', exact=True).fill('Durand'); pg.get_by_label('Société').fill('Labo Ouest'); pg.get_by_label('Téléphone').fill('02 41 55 66 77')
    pg.locator('.abcf').get_by_role('button', name='Ajouter').click(); pg.wait_for_timeout(900)
    check(pg.locator('.abcr', has_text='Jean Durand (Labo Ouest)').count() == 1, 'contact ajouté')
    import tempfile
    f = tempfile.NamedTemporaryFile('w', suffix='.csv', delete=False, encoding='utf-8'); f.write('Prénom;Nom;Société;Téléphone;Mobile;E-mail\nMarie;Petit;;0240112233;;marie@ex.fr\n;;Pharmacie Centrale;0241000000;;\nSans;Numéro;;;;\n'); f.close()
    pg.locator('.abt input[type=file]').set_input_files(f.name); pg.wait_for_timeout(1200)
    check('2 importés, 1 ligne ignorée' in pg.locator('.abr').inner_text(), 'import CSV avec ligne refusée expliquée')
    pg.get_by_label('Rechercher un contact').fill('pharma'); pg.wait_for_timeout(700)
    check(pg.locator('.abcr').count() == 1, 'recherche dans l’annuaire')
    pg.get_by_label('Rechercher un contact').fill(''); pg.wait_for_timeout(700)
    pg.once('dialog', lambda d: d.accept())
    pg.get_by_role('button', name='Supprimer Marie Petit').click(); pg.wait_for_timeout(800)
    check(pg.locator('.abcr').count() == 2, 'contact supprimé')
    shot('annuaire')

    # ===== Comptes : ajout d'un compte partenaire, invitation, désactivation =====
    pg.goto(BASE + '/'); pg.wait_for_selector('.side'); pg.wait_for_timeout(600)
    pg.locator('.side a', has_text='Comptes').click(); pg.wait_for_selector('.acr'); pg.wait_for_timeout(500)
    pg.get_by_role('button', name='Ajouter un compte').click()
    pg.get_by_role('radio', name='Partenaire').click()
    pg.get_by_label('Prénom et nom').fill('Léa Martin'); pg.get_by_label('Adresse e-mail').fill('lea@vip-telecom.fr')
    check(pg.get_by_role('button', name='Créer et obtenir le lien').is_disabled(), 'partenaire obligatoire pour un compte partenaire')
    pg.get_by_label('Partenaire').select_option(label='VIP Telecom')
    pg.get_by_role('button', name='Créer et obtenir le lien').click(); pg.wait_for_selector('.alink code'); pg.wait_for_timeout(500)
    invite = pg.locator('.alink code').inner_text().strip()
    check('/invitation#' in invite and pg.locator('.acr', has_text='Léa Martin').count() == 1, 'compte créé avec un lien d’accès')
    check('Invitation envoyée' in pg.locator('.acr', has_text='Léa Martin').inner_text(), 'compte en attente d’invitation')
    shot('comptes')
    inv = b.new_page(viewport={'width': 1440, 'height': 900})
    inv.goto(invite); inv.wait_for_selector('text=Bonjour Léa'); inv.wait_for_timeout(400)
    check('#' not in inv.url, 'le jeton disparaît de la barre d’adresse')
    inv.get_by_label('Mot de passe (12 caractères au moins)').fill('Une phrase assez longue 7')
    inv.get_by_label('Confirmation').fill('Une phrase assez longue 7')
    inv.screenshot(path=os.path.join(SHOTS, 'invitation.png'))
    inv.get_by_role('button', name='Continuer').click(); inv.wait_for_url('**/login?step=setup', timeout=8000); inv.wait_for_timeout(800)
    check('double authentification' in inv.inner_text('body').lower(), 'après l’invitation : activation de la double authentification')
    inv.goto(invite.replace(BASE, BASE)); inv.wait_for_timeout(1500)
    check('plus valable' in inv.inner_text('body'), 'le lien ne sert qu’une fois')
    inv.close()
    pg.reload(); pg.wait_for_selector('.acr'); pg.wait_for_timeout(400)
    row = pg.locator('.acr', has_text='Léa Martin')
    check('Invitation envoyée' not in row.inner_text(), 'invitation utilisée')
    row.get_by_role('button', name='Désactiver').click(); pg.wait_for_timeout(800)
    check('Désactivé' in pg.locator('.acr', has_text='Léa Martin').inner_text(), 'désactiver un compte')
    check(pg.locator('.acr', has_text='(toi)').get_by_role('button', name='Désactiver').count() == 0, 'impossible de se désactiver soi-même')

    # ===== Annuaire : un partenaire puis un client, créés dans Wazo =====
    pg.goto(BASE + '/'); pg.wait_for_selector('.side'); pg.wait_for_timeout(600)
    pg.get_by_role('button', name='Nouveau partenaire').click()
    pg.get_by_label('Nom du partenaire').fill('Ouest Télécom')
    pg.get_by_role('radio', name='#0E7F73').click()
    pg.wait_for_timeout(600); shot('nouveau_partenaire')
    pg.get_by_role('button', name='Ajouter le partenaire').click(); pg.wait_for_timeout(1000)
    check(pg.locator('.side .sp', has_text='Ouest Télécom').count() == 1, 'partenaire ajouté dans la liste')
    check(pg.locator('.hdr h1', has_text='Ouest Télécom').count() == 1, 'son espace s’ouvre')
    check('Aucun client chez Ouest Télécom' in pg.inner_text('body'), 'espace vide expliqué')
    pg.locator('.empty2').get_by_role('button', name='Créer un client').click()
    pg.get_by_label('Nom du client').fill('Pharmacie du Centre'); pg.get_by_label('Ville').fill('Cholet')
    pg.get_by_label('Numéro principal').fill('123')
    check(pg.get_by_role('button', name='Créer le client').is_disabled(), 'numéro invalide refusé avant envoi')
    pg.get_by_label('Numéro principal').fill('0241000000'); pg.get_by_label('Identifiant Synapse').fill('CLI-4242')
    pg.wait_for_timeout(600); shot('nouveau_client')
    pg.get_by_role('button', name='Créer le client').click(); pg.wait_for_url('**/clients/*', timeout=8000); pg.wait_for_selector('.rail .mi'); pg.wait_for_timeout(1200)
    check(pg.locator('.chd h1', has_text='Pharmacie du Centre').count() == 1, 'le client créé s’ouvre')
    check(pg.locator('.cacts a', has_text='Synapse').get_attribute('href') == 'https://synapse.test/clients/CLI-4242', 'lien Synapse actif')
    pg.locator('.cacts button', has_text='Modifier').click(); pg.get_by_label('Ville').fill('Angers')
    pg.get_by_role('button', name='Enregistrer').click(); pg.wait_for_timeout(1000)
    check('Angers' in pg.locator('.cid').inner_text(), 'fiche client modifiée')

    # ===== Mobile =====
    pg.goto(URL); pg.wait_for_selector('.rail .mi'); pg.wait_for_timeout(800)
    pg.set_viewport_size({'width': 390, 'height': 844}); sub('Activité', 'Journal d’appels'); shot('mobile_cdr')
    check(pg.evaluate('document.documentElement.scrollWidth') <= 392, 'pas de défilement horizontal sur mobile')
    b.close()

# Le 403 du mauvais code de double authentification est attendu (testé plus haut).
errs = [e for e in errs if '/reveal' not in e and not (e.startswith('console: Failed to load resource') and '403' in e)]
check(not errs, 'aucune erreur dans la console du navigateur' + (f' ({errs[:3]})' if errs else ''))
print(f'\n{len(fails)} échec(s)')
sys.exit(1 if fails else 0)
