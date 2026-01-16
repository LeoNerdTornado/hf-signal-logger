require("dotenv").config();
const { Client, GatewayIntentBits } = require("discord.js");
const Database = require("better-sqlite3");

/* ===============================
   CLIENT
================================ */
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

/* ===============================
   DATABASE (FINAL)
================================ */
const db = new Database("hf.db");
db.prepare(`
  CREATE TABLE IF NOT EXISTS user_signals (
    user_id TEXT PRIMARY KEY,
    identity TEXT,
    authority TEXT,
    signals INTEGER DEFAULT 0,
    max_norm INTEGER DEFAULT 100,
    updated_at INTEGER
  )
`).run();

/* ===============================
   CONFIG
================================ */
const SIGNAL_CHANNEL = "signal-log";
const RANK_CHANNEL = "rank-signal";

/* ===============================
   LIMITS — 10 SIGNALS
================================ */
// 🕳️ Silence
const SILENCE_CHANNELS = ["status1-legit-room", "status1-doctrine-room"];
const RESIST_WINDOW = 120_000;

// 🚨 Spam / Deferred
const SPAM_LIMIT = 7;
const SPAM_WINDOW = 5_000;

const DEFER_LIMIT = 3;
const DEFER_WINDOW = 10_000;

// ✏️ Edit
const EDIT_LIMIT = 3;
const EDIT_WINDOW = 30_000;

// 📣 Mentions
const MENTION_LIMIT = 3;
const MENTION_WINDOW = 10_000;

// 🔗 Links
const LINK_LIMIT = 3;
const LINK_WINDOW = 20_000;

// 🧾 Quotes
const QUOTE_LIMIT = 5;
const QUOTE_WINDOW = 60_000;

// ⚡ Reactions
const REACT_LIMIT = 3;
const REACT_WINDOW = 3_600;

// 🕰️ Temporal
const TEMPORAL_LIMIT = 5;
const TEMPORAL_WINDOW = 86_400_000;

/* ===============================
   BUCKETS
================================ */
const buckets = {
  silence: new Map(),
  resist: new Map(),
  spam: new Map(),
  defer: new Map(),
  edit: new Map(),
  mention: new Map(),
  link: new Map(),
  quote: new Map(),
  react: new Map(),
  temporal: new Map(),
};

const silenceFlag = new Map();

/* ===============================
   HELPERS
================================ */
function push(map, u, now, window) {
  if (!map.has(u)) map.set(u, []);
  const a = map.get(u);
  a.push(now);
  while (a.length && now - a[0] > window) a.shift();
  return a.length;
}

function logSignal(guild, msg) {
  const ch = guild.channels.cache.find(c => c.name === SIGNAL_CHANNEL);
  if (ch) ch.send(msg);
}

function registerSignal(u, member) {
  const now = Date.now();
  const row = db.prepare("SELECT signals FROM user_signals WHERE user_id=?").get(u);

  if (row) {
    db.prepare(
      "UPDATE user_signals SET signals = signals + 1, updated_at=? WHERE user_id=?"
    ).run(now, u);
  } else {
    db.prepare(`
      INSERT INTO user_signals
      (user_id, identity, authority, signals, max_norm, updated_at)
      VALUES (?, 'Observer', '—', 1, 100, ?)
    `).run(u, now);
  }

  if (push(buckets.temporal, u, now, TEMPORAL_WINDOW) === TEMPORAL_LIMIT) {
    logSignal(member.guild, `🕰️ Temporal Consistency Drift — <@${u}>`);
    buckets.temporal.delete(u);
  }
}

/* ===============================
   MESSAGE CREATE — FINAL LOGIC
================================ */
client.on("messageCreate", m => {
  if (m.author.bot || !m.guild) return;
  const now = Date.now();
  const u = m.author.id;

  /* 🕳️ SILENCE VIOLATION (TOP PRIORITY) */
  if (SILENCE_CHANNELS.includes(m.channel.name)) {
    silenceFlag.set(u, now);
    logSignal(m.guild, `🕳️ Silence Violation — <@${u}>`);
    registerSignal(u, m.member);
    return;
  }

  /* 🧱 SILENCE RESISTANCE */
  if (silenceFlag.has(u) && now - silenceFlag.get(u) <= RESIST_WINDOW) {
    logSignal(m.guild, `🧱 Silence Resistance — <@${u}>`);
    silenceFlag.delete(u);
    registerSignal(u, m.member);
    return;
  }

  /* 🚨 SPAM WAR */
  const spamCount = push(buckets.spam, u, now, SPAM_WINDOW);
  if (spamCount === SPAM_LIMIT) {
    logSignal(m.guild, `🚨 Spam War — <@${u}>`);
    buckets.spam.delete(u);
    buckets.defer.delete(u);
    registerSignal(u, m.member);
    return;
  }

  /* ⏳ DEFERRED RESPONSE (ONLY WHEN SLOW) */
  if (
    !m.reference &&
    spamCount <= 1 &&
    push(buckets.defer, u, now, DEFER_WINDOW) === DEFER_LIMIT
  ) {
    logSignal(m.guild, `⏳ Deferred Response — <@${u}>`);
    buckets.defer.delete(u);
    registerSignal(u, m.member);
  }

  /* ✏️ MULTI-EDIT */
  if (push(buckets.edit, u, now, EDIT_WINDOW) === EDIT_LIMIT) {
    logSignal(m.guild, `✏️ Multi-Edit Pressure — <@${u}>`);
    buckets.edit.delete(u);
    registerSignal(u, m.member);
  }

  /* 📣 MENTION BURST */
  if (m.mentions.users.size &&
      push(buckets.mention, u, now, MENTION_WINDOW) === MENTION_LIMIT) {
    logSignal(m.guild, `📣 Mention Burst — <@${u}>`);
    buckets.mention.delete(u);
    registerSignal(u, m.member);
  }

  /* 🔗 LINK FLOOD */
  if (m.content.match(/https?:\/\//) &&
      push(buckets.link, u, now, LINK_WINDOW) === LINK_LIMIT) {
    logSignal(m.guild, `🔗 External Link Flood — <@${u}>`);
    buckets.link.delete(u);
    registerSignal(u, m.member);
  }

  /* 🧾 QUOTE OVERUSE */
  if (m.content.startsWith(">") &&
      push(buckets.quote, u, now, QUOTE_WINDOW) === QUOTE_LIMIT) {
    logSignal(m.guild, `🧾 Quote Overuse — <@${u}>`);
    buckets.quote.delete(u);
    registerSignal(u, m.member);
  }

  /* ⚡ RAPID REACTION */
  if (m.reference &&
      push(buckets.react, u, now, REACT_WINDOW) === REACT_LIMIT) {
    logSignal(m.guild, `⚡ Rapid Reaction — <@${u}>`);
    buckets.react.delete(u);
    registerSignal(u, m.member);
  }
});

/* ===============================
   RANK COMMAND
================================ */
client.on("messageCreate", m => {
  if (m.author.bot || m.channel.name !== RANK_CHANNEL) return;
  if (m.content !== "hf-signal-logger") return;

  const rows = db.prepare(`
    SELECT user_id, signals, max_norm
    FROM user_signals
    ORDER BY signals ASC
    LIMIT 15
  `).all();

  let out = "📊 **HF Signal Discipline Snapshot**\n\n";
  rows.forEach((r, i) => {
    const p = Math.round((r.signals / r.max_norm) * 100);
    out += `${i + 1}. ${p <= 30 ? "🟢" : p <= 60 ? "🟡" : "🔴"} <@${r.user_id}> — ${p}%\n`;
  });

  m.channel.send(out || "No data yet.");
});

client.login(process.env.BOT_TOKEN);