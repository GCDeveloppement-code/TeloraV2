// Après une mise en ligne, une page restée ouverte demande des fichiers de l'ancienne version, qui
// n'existent plus : on la recharge une fois. Une feuille de style absente arrive sous forme d'Event.
const KEY = 'telora-recharge';

export function isStale(e: unknown): boolean {
  const x = e as { name?: string; message?: string } | null;
  return e instanceof Event || x?.name === 'ChunkLoadError' || /Loading (CSS )?chunk|\[object Event\]/i.test(x?.message ?? '');
}

// Vrai si la page se recharge. Pas deux fois en moins d'une minute : on ne tourne jamais en boucle.
export function reloadStale(e: unknown): boolean {
  if (!isStale(e)) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch { return false; }
  location.reload();
  return true;
}
