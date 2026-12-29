import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repli } from '../lib/repli.ts';

const box = (id: string, name: string, kind = 'grp') => ({ id, name, kind });
const conf = (vm: ReturnType<typeof box>[], closed: { t: string; id?: string } | null = null) => ({ vm, plan: { open: null, closed } });

test('repli : messagerie générale du client, quel que soit son identifiant', () => {
  const vm = [box('v8', 'Dr Camus', 'perso'), box('v40', 'Compta'), box('v41', 'Messagerie générale')];
  assert.deepEqual(repli(conf(vm)), { t: 'vm', id: 'v41' }, 'jamais la boîte personnelle v8');
  assert.deepEqual(repli(conf(vm), 'vm', 'v41'), { t: 'vm', id: 'v40' }, 'supprimée : une autre boîte partagée');
  assert.deepEqual(repli(conf(vm), 'grp', 'v41'), { t: 'vm', id: 'v41' }, 'même identifiant, autre type');
});

test('repli : sinon la boîte du plan fermé, sinon la première partagée, sinon raccrocher', () => {
  const vm = [box('v2', 'Compta'), box('v3', 'Cabinet'), box('v9', 'Dr Camus', 'perso')];
  assert.deepEqual(repli(conf(vm, { t: 'vm', id: 'v3' })), { t: 'vm', id: 'v3' });
  assert.deepEqual(repli(conf(vm, { t: 'vm', id: 'v9' })), { t: 'vm', id: 'v2' }, 'plan vers une boîte personnelle : pas reprise');
  assert.deepEqual(repli(conf([vm[2]])), { t: 'hang' });
});
