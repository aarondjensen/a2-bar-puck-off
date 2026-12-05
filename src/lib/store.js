// One interface, two backends. With VITE_FIREBASE_* set it talks to Firestore; without,
// it keeps everything in this browser's localStorage so the app can be built and tried
// with no project behind it. Local mode is a development convenience only: nothing is
// shared between phones, and "Google" there signs in as an admin without checking anything.
//
// store = { mode, subscribe(cb), onAuth(cb), submit(id, result), override(id, result),
//           clear(id), signIn(email, pw), signUp(email, pw), signInGoogle(), signOut() }
// subscribeQuotes(cb) calls back with { quotes: [{ id, text, at }] newest first, locked } (locked: not signed in);
// addQuote(text) is for any signed-in user, removeQuote(id) is admin-only.
// subscribeWeeks(cb) calls back with the Set of finalized session numbers; finalizeWeek(n) and
// reopenWeek(n) are admin-only. Standings count only finalized weeks.
// subscribeConfig(cb) calls back with the director's saved config or null; saveConfig(cfg) is admin-only.
// resetPassword(email) sends a reset link; it reports success whether or not the email has an account.
// join(code) makes the signed-in user a league member when the code is right; saveCode(code) and
// getCode(), subscribeMembers(cb) and removeMember(uid) are admin-only. Only members and admins may submit a score.
// onAuth calls back with { user: { uid, email } | null, isAdmin, isMember }.
// submit never overwrites: a second submit for a match that has a result is refused.
// override and clear are admin-only, and so is every write by someone not signed in;
// that is enforced by firestore.rules, not by the UI.

const ENV = import.meta.env;
const FIREBASE_KEYS = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_APP_ID",
];

export async function createStore() {
  const present = FIREBASE_KEYS.filter((k) => ENV[k]);
  if (present.length === 0) {
    // A live site with no database settings would quietly become a fake, one-device copy where
    // "Sign in with Google" makes anyone an admin. Refuse instead; only a deliberate build allows it.
    if (ENV.PROD && !ENV.VITE_ALLOW_LOCAL) {
      throw new Error("This site isn't connected to its database. Please tell the league director.");
    }
    return createLocalStore();
  }
  if (present.length !== FIREBASE_KEYS.length) {
    throw new Error("Set every VITE_FIREBASE_* variable or none of them.");
  }
  return createFirebaseStore();
}

const ALREADY = "Already submitted";
const SIGN_IN_FIRST = "Sign in to enter scores";
const NOT_MEMBER = "Enter the league code first";
const WRONG_CODE = "Wrong league code";

function createLocalStore() {
  const KEY = "sbl_results";
  const USER = "sbl_user";
  const CONFIG = "sbl_config";
  const CODE = "sbl_code";
  const MEMBERS = "sbl_members";
  const WEEKS = "sbl_weeks";
  const QUOTES = "sbl_quotes";
  const quoteSubs = new Set();
  const quotes = () => (get(QUOTES) || []).sort((a, b) => b.at - a.at);
  const weekSubs = new Set();
  const weeks = () => new Set(Object.keys(get(WEEKS) || {}).map(Number));
  const setWeek = (n, on) => {
    const all = get(WEEKS) || {};
    if (on) all[n] = true; else delete all[n];
    put(WEEKS, all);
    weekSubs.forEach((f) => f());
  };
  const memSubs = new Set();
  const members = () => get(MEMBERS) || {};
  const cfgSubs = new Set();
  const get = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const put = (k, v) => {
    try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ }
  };
  const read = () => get(KEY) || {};
  const subs = new Set();
  const auths = new Set();
  const emit = () => subs.forEach((cb) => cb(read()));
  const session = () => {
    const u = get(USER);
    return u
      ? { user: { uid: u.uid, email: u.email }, isAdmin: !!u.admin, isMember: !!members()[u.uid] || !!u.admin }
      : { user: null, isAdmin: false, isMember: false };
  };
  const emitAuth = () => auths.forEach((cb) => cb(session()));
  const login = (email, admin) => { put(USER, { uid: email, email, admin }); emitAuth(); return { ok: true }; };
  const write = (id, result, extra = {}) => {
    put(KEY, { ...read(), [id]: { ...result, by: session().user.uid, at: Date.now(), ...extra } });
    emit();
    return { ok: true };
  };
  return {
    mode: "local",
    subscribe(cb) { subs.add(cb); cb(read()); return () => subs.delete(cb); },
    onAuth(cb) { auths.add(cb); cb(session()); return () => auths.delete(cb); },
    async submit(id, result) {
      if (!session().user) return { ok: false, error: SIGN_IN_FIRST };
      if (!session().isMember) return { ok: false, error: NOT_MEMBER };
      if (read()[id]) return { ok: false, error: ALREADY };
      return write(id, result);
    },
    async override(id, result) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      return write(id, result, { edited: true });
    },
    async clear(id) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      const all = read();
      delete all[id];
      put(KEY, all);
      emit();
      return { ok: true };
    },
    async join(code) {
      const u = get(USER);
      if (!u) return { ok: false, error: SIGN_IN_FIRST };
      if (String(code).trim() !== (get(CODE) || "puck")) return { ok: false, error: WRONG_CODE };
      put(MEMBERS, { ...members(), [u.uid]: { email: u.email } });
      memSubs.forEach((f) => f());
      emitAuth();
      return { ok: true };
    },
    subscribeQuotes(cb) {
      const f = () => cb(session().user ? { quotes: quotes(), locked: false } : { quotes: [], locked: true });
      quoteSubs.add(f); f();
      return () => quoteSubs.delete(f);
    },
    async addQuote(text) {
      if (!session().user) return { ok: false, error: SIGN_IN_FIRST };
      put(QUOTES, [...quotes(), { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, text, at: Date.now(), by: session().user.uid }]);
      quoteSubs.forEach((f) => f());
      return { ok: true };
    },
    async removeQuote(id) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      put(QUOTES, quotes().filter((q) => q.id !== id));
      quoteSubs.forEach((f) => f());
      return { ok: true };
    },
    subscribeWeeks(cb) {
      const f = () => cb(weeks());
      weekSubs.add(f); f();
      return () => weekSubs.delete(f);
    },
    async finalizeWeek(n) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      setWeek(n, true);
      return { ok: true };
    },
    async reopenWeek(n) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      setWeek(n, false);
      return { ok: true };
    },
    subscribeMembers(cb) {
      const f = () => cb(Object.entries(members()).map(([uid, m]) => ({ uid, email: m.email })));
      memSubs.add(f); f();
      return () => memSubs.delete(f);
    },
    async removeMember(uid) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      const all = members();
      delete all[uid];
      put(MEMBERS, all);
      memSubs.forEach((f) => f());
      emitAuth();
      return { ok: true };
    },
    async getCode() { return get(CODE) || "puck"; },
    async saveCode(code) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      put(CODE, code);
      return { ok: true };
    },
    subscribeConfig(cb) {
      const f = () => cb(get(CONFIG));
      cfgSubs.add(f); f();
      return () => cfgSubs.delete(f);
    },
    async saveConfig(cfg) {
      if (!session().isAdmin) return { ok: false, error: "Admin only" };
      put(CONFIG, cfg);
      cfgSubs.forEach((f) => f());
      return { ok: true };
    },
    async signIn(email) { return login(email, false); },
    async signUp(email) { return login(email, false); },
    async resetPassword() { return { ok: true }; },
    async signInGoogle() { return login("admin@local", true); },
    async signOut() { put(USER, null); emitAuth(); },
  };
}

async function createFirebaseStore() {
  const [{ initializeApp }, fs, au] = await Promise.all([
    import("firebase/app"),
    import("firebase/firestore"),
    import("firebase/auth"),
  ]);
  const app = initializeApp({
    apiKey: ENV.VITE_FIREBASE_API_KEY,
    authDomain: ENV.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: ENV.VITE_FIREBASE_PROJECT_ID,
    appId: ENV.VITE_FIREBASE_APP_ID,
  });
  const db = fs.getFirestore(app);
  const authRuns = new Set();
  const weekSubs = new Set();
  let weeksNow = new Set();
  const emitWeeks = () => weekSubs.forEach((f) => f(new Set(weeksNow)));
  const auth = au.getAuth(app);

  // A refused write is reported, never swallowed: the form must not look saved when it is not.
  const failure = (e, denied) =>
    e?.code === "permission-denied" ? denied : "Could not save. Check your connection.";
  const body = (r) => ({
    a: r.a, b: r.b, scoreA: r.scoreA, scoreB: r.scoreB,
    by: auth.currentUser?.uid, at: fs.serverTimestamp(),
  });

  const authError = (e) => {
    switch (e?.code) {
      case "auth/invalid-credential":
      case "auth/wrong-password":
      case "auth/user-not-found":
        return "Wrong email or password. New here? Tap Create account.";
      case "auth/operation-not-allowed": return "Email sign-in is switched off. Tell TJ (Firebase → Authentication → Sign-in method).";
      case "auth/network-request-failed": return "No connection. Try again.";
      case "auth/invalid-email": return "Enter a valid email";
      case "auth/email-already-in-use": return "That email already has an account";
      case "auth/weak-password": return "Password needs at least 6 characters";
      case "auth/too-many-requests": return "Too many tries. Wait a minute.";
      case "auth/popup-closed-by-user":
      case "auth/cancelled-popup-request": return null;
      default: return `Could not sign in (${e?.code || "unknown"}).`;
    }
  };
  const attempt = async (fn) => {
    try { await fn(); return { ok: true }; } catch (e) { return { ok: false, error: authError(e) }; }
  };

  return {
    mode: "firebase",
    subscribe(cb, onError) {
      return fs.onSnapshot(fs.collection(db, "results"), (snap) => {
        cb(Object.fromEntries(snap.docs.map((d) => [d.id, d.data()])));
      }, () => onError?.());
    },
    subscribeConfig(cb) {
      return fs.onSnapshot(fs.doc(db, "config", "league"), (snap) => cb(snap.exists() ? snap.data() : null));
    },
    async saveConfig(cfg) {
      try {
        await fs.setDoc(fs.doc(db, "config", "league"), {
          teams: cfg.teams, dates: cfg.dates, playoffs: cfg.playoffs,
          by: auth.currentUser?.uid, at: fs.serverTimestamp(),
        });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    async submit(id, result) {
      try {
        // Rules allow create to a signed-in user and update to the admin only, so this
        // is refused for a match that already has a result.
        await fs.setDoc(fs.doc(db, "results", id), body(result));
        return { ok: true };
      } catch (e) {
        if (e?.code !== "permission-denied") return { ok: false, error: failure(e) };
        // Refused: either the match already has a score, or the person is not (or no longer) a member.
        let taken = false;
        try { taken = (await fs.getDoc(fs.doc(db, "results", id))).exists(); } catch { /* assume not taken */ }
        return { ok: false, error: taken ? ALREADY : NOT_MEMBER };
      }
    },
    async override(id, result) {
      try {
        await fs.setDoc(fs.doc(db, "results", id), { ...body(result), edited: true });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    async clear(id) {
      try {
        await fs.deleteDoc(fs.doc(db, "results", id));
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    async join(code) {
      const u = auth.currentUser;
      if (!u) return { ok: false, error: SIGN_IN_FIRST };
      try {
        // Rules compare the code with the secret one; a wrong code is refused there.
        await fs.setDoc(fs.doc(db, "members", u.uid), { code: String(code).trim(), email: u.email, at: fs.serverTimestamp() });
      } catch (e) {
        return { ok: false, error: failure(e, WRONG_CODE) };
      }
      await Promise.all([...authRuns].map((f) => f()));
      return { ok: true };
    },
    subscribeQuotes(cb) {
      const q = fs.query(fs.collection(db, "quotes"), fs.orderBy("at", "desc"), fs.limit(300));
      return fs.onSnapshot(q, (snap) => {
        cb({
          quotes: snap.docs.map((d) => {
            const v = d.data({ serverTimestamps: "estimate" });
            return { id: d.id, text: v.text, at: v.at?.toMillis ? v.at.toMillis() : v.at };
          }),
          locked: false,
        });
      }, () => cb({ quotes: [], locked: true }));
    },
    async addQuote(text) {
      try {
        await fs.addDoc(fs.collection(db, "quotes"), { text, by: auth.currentUser?.uid, at: fs.serverTimestamp() });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Sign in again to post") };
      }
    },
    async removeQuote(id) {
      try {
        await fs.deleteDoc(fs.doc(db, "quotes", id));
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    subscribeWeeks(cb) {
      // A Firestore listener that errors is dead for good, so retry it. Writes below also update
      // the local set at once, so the screen never waits on the listener to show a change.
      let off = null;
      let timer = null;
      let stopped = false;
      const start = () => {
        off = fs.onSnapshot(fs.collection(db, "weeks"), (snap) => {
          weeksNow = new Set(snap.docs.map((d) => d.data().n));
          emitWeeks();
        }, () => {
          off = null;
          if (!stopped) timer = setTimeout(start, 5000);
        });
      };
      weekSubs.add(cb);
      cb(new Set(weeksNow));
      start();
      return () => { stopped = true; clearTimeout(timer); weekSubs.delete(cb); off?.(); };
    },
    async finalizeWeek(n) {
      try {
        await fs.setDoc(fs.doc(db, "weeks", `s${n}`), { n, by: auth.currentUser?.uid, at: fs.serverTimestamp() });
        weeksNow.add(n);
        emitWeeks();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    async reopenWeek(n) {
      try {
        await fs.deleteDoc(fs.doc(db, "weeks", `s${n}`));
        weeksNow.delete(n);
        emitWeeks();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    subscribeMembers(cb) {
      return fs.onSnapshot(fs.collection(db, "members"), (snap) => {
        cb(snap.docs.map((d) => ({ uid: d.id, email: d.data().email || "" })));
      }, () => cb([]));
    },
    async removeMember(uid) {
      try {
        await fs.deleteDoc(fs.doc(db, "members", uid));
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    async getCode() {
      try {
        const d = await fs.getDoc(fs.doc(db, "secret", "league"));
        return d.exists() ? d.data().code : "";
      } catch { return ""; }
    },
    async saveCode(code) {
      try {
        await fs.setDoc(fs.doc(db, "secret", "league"), { code });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: failure(e, "Admin only") };
      }
    },
    onAuth(cb) {
      let alive = true;
      const run = async () => {
        const u = auth.currentUser;
        if (!u) { cb({ user: null, isAdmin: false, isMember: false }); return; }
        const has = async (col) => {
          try { return (await fs.getDoc(fs.doc(db, col, u.uid))).exists(); } catch { return false; }
        };
        const [isAdmin, isMember] = await Promise.all([has("admins"), has("members")]);
        if (alive) cb({ user: { uid: u.uid, email: u.email }, isAdmin, isMember: isMember || isAdmin });
      };
      authRuns.add(run);
      const off = au.onAuthStateChanged(auth, run);
      return () => { alive = false; authRuns.delete(run); off(); };
    },
    signIn: (email, pw) => attempt(() => au.signInWithEmailAndPassword(auth, email, pw)),
    signUp: (email, pw) => attempt(() => au.createUserWithEmailAndPassword(auth, email, pw)),
    async resetPassword(email) {
      try {
        await au.sendPasswordResetEmail(auth, email);
        return { ok: true };
      } catch (e) {
        if (e?.code === "auth/user-not-found") return { ok: true };
        return { ok: false, error: authError(e) };
      }
    },
    signInGoogle: () => attempt(() => au.signInWithPopup(auth, new au.GoogleAuthProvider())),
    signOut: () => au.signOut(auth),
  };
}
