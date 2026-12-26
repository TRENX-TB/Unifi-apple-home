/* The first start, starting the setup again, and erasing everything. Whoever already had a console connected when they updated never sees any of it (config.js). */
import { Protect } from './protect.js';

const no = (why, answer) => Object.assign(new Error(why), { answer });                  // answer: the HTTP status, 400 if there's none

/** Everything on a console, without keeping anything. */
export async function look({ host, key }) {
  const u = new Protect(); u.configure(host, key);
  try { await u.meta().catch((e) => { if (e.kind !== 'missing') throw e; }); return { version: u.api.version, cameras: await u.cameras() }; } finally { u.agent.destroy(); }
}

export const setup = (b) => {
  const cfg = () => b.cfg.v, needed = () => !cfg().setup.done;
  const done = () => { cfg().setup = { done: true, again: false }; b.cfg.save(); b.changed(); };
  return {
    needed,
    /** What the page starts from. Of the key only that there is one. */
    state: () => (needed() ? { needed: true, again: cfg().setup.again, host: cfg().console.host, keySet: !!cfg().console.key, doorbell: cfg().doorbell.id, out: cfg().cams.list.filter((c) => c.off).map((c) => c.id) } : { needed: false }),
    /** Try an address and a key, and see what's there. */
    async test(d) {
      const { version, cameras } = await look(b.login(d.host, d.key));
      return { version, cameras: cameras.map(({ id, name, model, online, score }) => ({ id, name, model, online, score })) };
    },
    /** Everything is looked at before anything is kept, so a mistake leaves nothing half done. */
    async complete(d) {
      if (!needed()) throw no('The app is already set up.', 409);
      if (d.cancel === true) { if (!cfg().setup.again) throw no('Set the app up first.'); done(); return; }                 // started again by mistake
      if (d.demo === true) { cfg().app.demo = true; done(); return; }
      const login = b.login(d.host, d.key), out = d.out ?? [], { cameras } = await look(login);
      if (!cameras.some((c) => c.id === d.doorbell)) throw no('Choose your doorbell.');
      if (!Array.isArray(out) || out.length > 500 || !out.every((id) => cameras.some((c) => c.id === id))) throw no('One of those cameras isn’t on the console.');
      if (!needed()) throw no('The app is already set up.', 409);                                                            // somebody else was quicker
      cfg().app.demo = false; b.take(login, cameras, d.doorbell, out); done();
    },
    /** 'setup': the setup page again, with everything kept. 'everything': as if newly installed. */
    async reset(d) {
      if (d.what === 'setup') { cfg().setup = { done: false, again: true }; b.cfg.save(); b.changed(); return; }
      if (d.what !== 'everything') throw no('Pick what to reset.');
      if (d.confirm !== 'ERASE') throw no('Type ERASE to confirm.');
      await b.erase();
    },
  };
};
