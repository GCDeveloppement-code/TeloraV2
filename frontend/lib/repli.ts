// Où envoyer les appels qui arrivaient sur un élément supprimé, ou qu'un nouveau groupe ne
// prend pas : la messagerie générale du client, sinon raccrocher. Une boîte personnelle n'est
// jamais choisie. Les identifiants viennent de Wazo : ils changent d'un client à l'autre.
interface Box { id: string; name: string; kind: string }
type Dest = { t: string; id?: string } | null;
interface Conf { vm: Box[]; plan: { open: Dest; closed: Dest } }

// t, id : l'élément en cours de suppression, qui ne peut pas être sa propre destination.
export function repli(c: Conf, t = '', id = ''): { t: 'vm'; id: string } | { t: 'hang' } {
  const boxes = c.vm.filter((v) => v.kind === 'grp' && !(t === 'vm' && v.id === id));
  const closed = c.plan.closed;
  const v = boxes.find((b) => /g[ée]n[ée]rale?\b/i.test(b.name)) ?? boxes.find((b) => closed?.t === 'vm' && closed.id === b.id) ?? boxes[0];
  return v ? { t: 'vm', id: v.id } : { t: 'hang' };
}
