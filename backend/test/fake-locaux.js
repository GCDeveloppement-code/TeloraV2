// Base en mémoire pour le plan des locaux (BETA) : juste ce que LocauxService utilise.
// Sert aux tests et à l’API de test du parcours dans le navigateur.
function fakeLocauxDb() {
  const plans = []; const images = []; let n = 0;
  const withImgs = (p) => p && { ...p, images: images.filter((i) => i.sitePlanId === p.id).map((i) => ({ level: i.level, createdAt: i.createdAt })) };
  const key = (w) => w.clientId_siteKey;
  return {
    plans, images,
    sitePlan: {
      findUnique: async ({ where }) => withImgs(plans.find((p) => p.clientId === key(where).clientId && p.siteKey === key(where).siteKey)),
      findMany: async ({ where }) => plans.filter((p) => p.clientId === where.clientId).map(withImgs),
      create: async ({ data }) => { const p = { id: `p${++n}`, updatedAt: new Date(), ...data }; plans.push(p); return withImgs(p); },
      upsert: async ({ where, create, update }) => {
        let p = plans.find((x) => x.clientId === key(where).clientId && x.siteKey === key(where).siteKey);
        if (p) Object.assign(p, update); else { p = { id: `p${++n}`, ...create }; plans.push(p); }
        p.updatedAt = new Date(); return { id: p.id };
      },
      deleteMany: async ({ where }) => { const before = plans.length; for (let i = plans.length - 1; i >= 0; i--) if (plans[i].clientId === where.clientId && plans[i].siteKey === where.siteKey) plans.splice(i, 1); return { count: before - plans.length }; },
    },
    planImage: {
      upsert: async ({ where, create, update }) => {
        const k = where.sitePlanId_level; let i = images.find((x) => x.sitePlanId === k.sitePlanId && x.level === k.level);
        if (i) Object.assign(i, update); else { i = { createdAt: new Date(), ...create }; images.push(i); }
        return { createdAt: i.createdAt };
      },
      deleteMany: async ({ where }) => {
        const before = images.length;
        for (let j = images.length - 1; j >= 0; j--) {
          const i = images[j]; const p = plans.find((x) => x.id === i.sitePlanId);
          const hit = where.sitePlanId ? i.sitePlanId === where.sitePlanId && i.level >= where.level.gte : p && p.clientId === where.sitePlan.clientId && p.siteKey === where.sitePlan.siteKey && i.level === where.level;
          if (hit) images.splice(j, 1);
        }
        return { count: before - images.length };
      },
      findFirst: async ({ where }) => images.find((i) => { const p = plans.find((x) => x.id === i.sitePlanId); return i.level === where.level && p?.clientId === where.sitePlan.clientId && p?.siteKey === where.sitePlan.siteKey; }) ?? null,
    },
  };
}
module.exports = { fakeLocauxDb };
