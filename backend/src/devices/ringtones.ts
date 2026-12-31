// Sonneries Telora des téléphones fixes Yealink : fichiers de frontend/public/sonneries,
// servis aux postes par l'adresse de provisioning (deploy/apache-prov.conf), dont le
// certificat est déjà accepté par les vieux firmwares.
// Format demandé par Yealink : WAV PCMU, 8 kHz, mono, 100 Ko au plus (écrans noir et blanc).
export const DEFAULT_RING = 'Telora-Onde.wav';
export const TELORA_RINGS: [string, string][] = [
  [DEFAULT_RING, 'Onde (Telora)'],
  ['Telora-Bureau.wav', 'Bureau (Telora)'], ['Telora-Accueil.wav', 'Accueil (Telora)'], ['Telora-Ligne.wav', 'Ligne (Telora)'],
  ['Telora-Standard.wav', 'Standard (Telora)'], ['Telora-Direct.wav', 'Direct (Telora)'], ['Telora-Appel-doux.wav', 'Appel doux (Telora)'],
  ['Telora-Atelier.wav', 'Atelier (Telora)'], ['Telora-Rivage.wav', 'Rivage (Telora)'], ['Telora-Tempo.wav', 'Tempo (Telora)'], ['Telora-Cap.wav', 'Cap (Telora)'],
  ['Telora-Lanterne.wav', 'Lanterne (Telora)'], ['Telora-Salon.wav', 'Salon (Telora)'], ['Telora-Escale.wav', 'Escale (Telora)'],
  ['Telora-Retro.wav', 'Rétro (Telora)'], ['Telora-Discret.wav', 'Discret (Telora)'], ['Telora-Club.wav', 'Club (Telora)'], ['Telora-Neon.wav', 'Néon (Telora)'],
  ['Telora-Savane.wav', 'Savane (Telora)'], ['Telora-Bistrot.wav', 'Bistrot (Telora)'], ['Telora-Carillon.wav', 'Carillon (Telora)'], ['Telora-Pixel.wav', 'Pixel (Telora)'],
  ['Telora-Plume.wav', 'Plume (Telora)'], ['Telora-Horizon.wav', 'Horizon (Telora)'], ['Telora-Souffle.wav', 'Souffle (Telora)'],
];
const FILES = new Set(TELORA_RINGS.map(([f]) => f));
const base = () => (process.env.TELORA_RINGS_URL || 'https://prov.appgcd.fr/sonneries').replace(/\/+$/, '');

// Le poste télécharge le fichier avant de le choisir. Les sonneries Yealink sont déjà dedans.
export const ringLines = (file: string): string[] => (FILES.has(file) ? [`ringtone.url = ${base()}/${file}`] : []);
