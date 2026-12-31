import { ValidateBy } from 'class-validator';

// Sept jours, chacun fait de couples [début, fin] en minutes. Le sens (ordre, chevauchements)
// est contrôlé dans config/week.ts, avec une phrase pour le client.
const minute = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1440;
const isWeek = (v: unknown) => Array.isArray(v) && v.length === 7 && v.every((d) => Array.isArray(d) && d.length <= 24 && d.every((r) => Array.isArray(r) && r.length === 2 && r.every(minute)));
export const IsWeek = () => ValidateBy({ name: 'isWeek', validator: { validate: isWeek, defaultMessage: () => 'Indiquez des heures valables' } });
