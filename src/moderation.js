// Rules-based chat moderation. evaluate() is pure apart from its short per-user memory,
// so it can be tested without Twitch.

const HOMOGLYPHS = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', і: 'i', у: 'y', к: 'k', м: 'm', т: 't' };
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

const strip = (s) => s.normalize('NFKD').replace(/[\p{M}\u200b-\u200f\u2060\ufeff\u{e0000}-\u{e007f}]/gu, '').toLowerCase();

export function normalize(s) {
  return strip(s)
    .replace(/[а-яі]/g, (c) => HOMOGLYPHS[c] ?? c)
    // "!" only counts as a letter inside a word, so "hello!" keeps its ending.
    .replace(/!(?=[\p{L}\p{N}])/gu, 'i')
    .replace(/[013457@$]/g, (c) => LEET[c]);
}

const esc = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Twitch's own word lists use * at either end for "anything may be attached here". */
export const bare = (term) => term.trim().replace(/^\*+|\*+$/g, '').trim();

/** Match a word despite l33t, accents, st-re-tched letters and s.e.p.a.r.a.t.o.r.s, but not inside longer words, unless it has a * at that end. */
export function termRegex(term) {
  const core = normalize(bare(term)).trim();
  if (!core) return /(?!)/; // never matches
  const body = [...core]
    .map((c) => (/\s/.test(c) ? '\\s+' : `${esc(c)}+[._*\\-]*`)).join('');
  const t = term.trim();
  return new RegExp(`${t.startsWith('*') ? '' : '(?<![\\p{L}\\p{N}])'}${body}${t.endsWith('*') ? '' : 's?(?![\\p{L}\\p{N}])'}`, 'u');
}

// Small starter list of unambiguous slurs in English and Portuguese (Portugal and Brazil). Add your own in the dashboard.
// Words that are also names or have innocent meanings are left out on purpose.
// For example "bicha", "puto", "veado", "crioulo" and "macaco" are everyday words in some places.
const SLURS = [
  'nigger', 'nigga', 'faggot',
  'paneleiro', 'panasca', 'viado', 'boiola', 'baitola', 'bichona', 'traveco', 'monhé', 'preto de merda', 'preta de merda',
].map(termRegex);

// Endings that are also common words ("lol.me") only count as a link when a path follows.
const TLDS = 'com|net|org|gg|tv|io|ru|xyz|shop|site|store|online|info|biz|cc|ly|club|click|website|vip';
const WORDY_TLDS = 'co|me|to|be|br|pt|es|uk|de|fr|top|link|live|app|dev|pro|fun|space|gift|ws';
const LINK = new RegExp(`((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:(?:${TLDS})(?![a-z0-9-]|\\.[a-z0-9])|(?:${WORDY_TLDS})(?=\\/\\S)))`, 'gi');
const RAW_URL = /https?:\/\/([^\s/?#]+)/gi;
const HIDDEN_TLD = '(?:com|net|ru|xyz|top|shop|store|site|online)\\b';
const HIDDEN_LINK = [
  new RegExp(`\\b[a-z0-9-]{3,}\\s*(?:\\(dot\\)|\\[dot\\]|\\(ponto\\)|\\[ponto\\]|\\sdot\\s)\\s*${HIDDEN_TLD}`, 'i'),
  // "com" is also Portuguese for "with", so here it can't be followed by another word.
  new RegExp(`\\b[a-z0-9-]{3,}\\s*(?:\\sponto\\s|\\s\\.\\s?|\\.\\s)\\s*${HIDDEN_TLD}(?!\\s+[\\p{L}\\p{N}])`, 'iu'),
];

const PT_AUDIENCE = '(?:seguidores|viewers?|views|espectadores|visualizacoes|inscritos|viewbots?)';
// Adverts for fake viewers and followers. Suspicious even without a link. Matched with accents removed.
const SCAM = [
  /\b(?:buy|cheap)\b.{0,25}\b(?:viewers?|followers?|primes?|viewbots?)\b/,
  /\b(?:streamboo|bigfollows|viewerlabs?|streamrise)\b/,
  new RegExp(`\\b(?:compr(?:a|ar|e|em)|vend(?:o|e|emos))\\s+(?:[^\\s,.;!?]+\\s+){0,3}${PT_AUDIENCE}\\b`),
  new RegExp(`\\b${PT_AUDIENCE}\\s+(?:\\S+\\s+){0,2}(?:baratos?|baratas?|a venda)\\b`),
];
// Common in normal chat, so these only count when a link comes with them.
const SCAM_WITH_LINK = [
  /\b(?:best|get|want|free|real)\b.{0,25}\b(?:viewers?|followers?|primes?|viewbots?)\b/,
  /\bfree\b.{0,15}\b(?:nitro|skins?|v-?bucks|robux|giftcards?)\b/,
  /\b(?:nitro|skins?|v-?bucks|robux|gift ?cards?|pix)\b.{0,15}\b(?:gratis|gratuit[oa]s?|de graca)\b/,
  /\b(?:gratis|ganh(?:a|ar|e))\b.{0,20}\b(?:nitro|skins?|v-?bucks|robux|gift ?cards?|pix|dinheiro)\b/,
  /\b(?:dinheiro facil|renda extra|tigrinho)\b/,
  new RegExp(`\\b(?:ganh(?:a|ar|e)|melhores|mais|quer(?:es)?|aument(?:a|ar|e)|gratis)\\b.{0,25}\\b${PT_AUDIENCE}\\b`),
];

export function findDomains(text) {
  const out = new Set();
  for (const m of text.matchAll(RAW_URL)) {
    // Real host is what follows the last "@", so https://twitch.tv@evil.com is evil.com.
    out.add(m[1].split('@').pop().replace(/:\d+$/, '').toLowerCase());
  }
  for (const m of text.replace(RAW_URL, ' ').matchAll(LINK)) out.add(m[1].toLowerCase());
  return [...out];
}

export class Moderator {
  constructor(getConfig) {
    this.getConfig = getConfig;
    this.users = new Map();
    this.permits = new Map();
    this.termCache = new Map();
  }

  permit(login, now = Date.now()) {
    this.permits.set(login.toLowerCase(), now + this.getConfig().permitSeconds * 1000);
  }

  hasTerm(text, terms) {
    return terms.find((t) => {
      if (!this.termCache.has(t)) this.termCache.set(t, termRegex(t));
      return normalize(t).trim() && this.termCache.get(t).test(text);
    });
  }

  /** Is this text safe to show on screen (sub messages, reward text)? Doesn't count strikes. */
  isClean(text) {
    return !this.checkContent(text, this.getConfig(), true);
  }

  checkContent(text, c, linksCount) {
    const norm = normalize(text);
    if (c.slurFilter && SLURS.some((r) => r.test(norm))) return { rule: 'slur', reason: 'Slur', severe: true, suggestBan: true };
    const domains = findDomains(text);
    const allowed = c.allowedDomains.map((d) => d.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?/, '').replace(/\/.*$/, ''));
    const badDomains = domains.filter((d) => !allowed.some((a) => d === a || d.endsWith(`.${a}`)));
    const plain = strip(text);
    const matches = (list) => list.some((r) => r.test(plain));
    if (c.scamFilter) {
      const advert = matches(SCAM);
      const linked = badDomains.length > 0 || HIDDEN_LINK.some((r) => r.test(text));
      if (linked && (advert || matches(SCAM_WITH_LINK))) return { rule: 'scam', reason: 'Scam or bot advert with a link', severe: true, suggestBan: true };
      // The phrase alone may be a joke, so a person decides.
      if (advert) return { rule: 'scam', reason: 'Looks like a scam advert, but has no link', unclear: true };
    }
    const blocked = this.hasTerm(norm, c.blockedTerms);
    if (blocked) return { rule: 'blocked', reason: `Blocked term: ${blocked}` };
    if (linksCount && c.linkFilter && badDomains.length) return { rule: 'link', reason: `Link not on your allowed list: ${badDomains[0]}` };
    const watched = this.hasTerm(norm, c.watchTerms);
    if (watched) return { rule: 'watch', reason: `Watched term: ${watched}`, unclear: true };
    return null;
  }

  /**
   * msg: { userId, login, text, roles: {broadcaster, mod, vip} }
   * Returns { action: 'allow'|'delete'|'timeout'|'review', seconds?, rule?, reason?, suggestBan? }
   */
  evaluate(msg, now = Date.now()) {
    const c = this.getConfig();
    if (!c.enabled || msg.roles?.broadcaster || msg.roles?.mod) return { action: 'allow' };
    const vip = c.exemptVips && msg.roles?.vip;

    const u = this.users.get(msg.userId) ?? { msgs: [], strikes: [] };
    this.users.set(msg.userId, u);
    const norm = strip(msg.text).replace(/\s+/g, ' ').trim();
    u.msgs = u.msgs.filter((m) => now - m.at < 30_000);
    u.msgs.push({ at: now, norm });
    u.strikes = u.strikes.filter((t) => now - t < 600_000);
    if (this.users.size > 5000) this.prune(now);

    const permitted = (this.permits.get(msg.login?.toLowerCase()) ?? 0) > now;
    let hit = this.checkContent(msg.text, c, !vip && !permitted);
    if (hit?.unclear) return { action: 'review', ...hit };
    if (permitted && !hit && findDomains(msg.text).length) this.permits.delete(msg.login.toLowerCase());
    if (!hit && !vip) hit = this.checkSpam(msg.text, norm, u, c, now);
    if (!hit) return { action: 'allow' };
    if (hit.severe) return { action: 'timeout', seconds: c.severeTimeout, ...hit };

    u.strikes.push(now);
    if (u.strikes.length >= c.strikesBeforeTimeout) {
      u.strikes = [];
      return { action: 'timeout', seconds: c.spamTimeout, ...hit, reason: `${hit.reason} (repeated)` };
    }
    return { action: 'delete', ...hit };
  }

  checkSpam(text, norm, u, c, now) {
    if (c.floodFilter && u.msgs.filter((m) => now - m.at < 10_000).length >= c.floodCount) return { rule: 'flood', reason: 'Sending messages too fast' };
    if (c.repeatFilter && norm.length > 3 && u.msgs.filter((m) => m.norm === norm).length >= c.repeatCount) return { rule: 'repeat', reason: 'Repeating the same message' };
    if ((text.match(/(?:^|\s)@\w/g) ?? []).length > c.mentionLimit) return { rule: 'mentions', reason: 'Tagging too many people' };
    if (/\p{M}{4,}/u.test(text)) return { rule: 'zalgo', reason: 'Text that breaks the chat layout' };
    if (c.capsFilter) {
      const letters = text.match(/\p{L}/gu) ?? [];
      const caps = text.match(/\p{Lu}/gu) ?? [];
      if (letters.length >= 15 && caps.length / letters.length > 0.8) return { rule: 'caps', reason: 'Mostly capitals' };
    }
    return null;
  }

  prune(now) {
    for (const [id, u] of this.users) {
      if (!u.msgs.some((m) => now - m.at < 30_000) && !u.strikes.some((t) => now - t < 600_000)) this.users.delete(id);
    }
  }
}
