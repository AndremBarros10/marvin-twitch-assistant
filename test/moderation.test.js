import test from 'node:test';
import assert from 'node:assert/strict';
import { Moderator, findDomains } from '../src/moderation.js';
import { DEFAULTS } from '../src/config.js';

const make = (over = {}) => new Moderator(() => ({ ...DEFAULTS.moderation, ...over }));
let n = 0;
const msg = (text, roles = {}, user) => ({ userId: user ?? `u${++n}`, login: user ?? `u${n}`, text, roles });
const act = (text, over, roles) => make(over).evaluate(msg(text, roles)).action;

test('ordinary chat is left alone', () => {
  for (const t of ['hello!', 'that was sick', 'what do I do...then?', 'lol.me too', 'I main Node.js', 'ok.so what now', 'version 1.2.3', 'GG', 'my friend Kike says hi', 'he is from Niger', 'snigger', 'qué onda, ¿cómo están?', 'Olá, tudo bem? Não acredito', 'best stream ever', 'you are the best viewers ever', 'I want more followers', 'Best viewers', '🔥🔥🔥', 'https://www.youtube.com/watch?v=x', 'clips.twitch.tv/abc', 'free Palworld skin when', 'the followers of Hades are cheap mobs']) {
    const r = make().evaluate(msg(t));
    assert.equal(r.action, 'allow', `${t} -> ${JSON.stringify(r)}`);
  }
});
test('slurs time out even when disguised, and suggest a ban', () => {
  for (const t of ['faggot', 'f4ggot', 'f.a.g.g.o.t', 'FAAAGGGOT!!', 'fággots', 'f\u200baggot']) {
    const r = make().evaluate(msg(t));
    assert.equal(r.action, 'timeout', t);
    assert.ok(r.suggestBan);
  }
});
test('Portuguese: slurs time out, unclear phrases go to review, everyday words pass', () => {
  for (const t of ['seu viado', 'V1ADO', 'paneleiros', 'és um p.a.n.e.l.e.i.r.o', 'monhé', 'MONHE', 'preto de merda']) assert.equal(act(t), 'timeout', t);
  for (const t of ['mata-te', 'vai se matar', 'seu macaco', 'volta pra tua terra', 'que retardado', 'sapatao']) assert.equal(act(t), 'review', t);
  for (const t of ['o puto joga bem', 'a bicha do supermercado', 'vi um veado na estrada', 'falo crioulo', 'o macaco do Donkey Kong', 'camisola preta', 'ele se mata de rir', 'mata esse boss', 'que jogada do caralho', 'desviado', 'viaduto', 'atraso de meia hora', 'uma panela nova', 'minha terra é linda', 'sapato novo']) assert.equal(act(t), 'allow', t);
});
test('scams with a link time out; without one they go to review', () => {
  for (const t of ['Best viewers and followers on streamgrow dot com', 'Cheap viewers on streamboo.com', 'get real viewers at growfast.net', 'buy followers bigfollows . com']) assert.equal(act(t), 'timeout', t);
  for (const t of ['wanna buy followers lol', 'cheap viewers here']) assert.equal(act(t), 'review', t);
});
test('Portuguese scams: link times out, bare advert goes to review, normal talk passes', () => {
  for (const t of ['Compre seguidores baratos em segue.xyz', 'comprar visualizações segueja ponto com', 'compra seguidores segueja . com', 'Queres mais viewers? vê viewstop.net', 'skins grátis em skinfree.gg', 'Ganhe dinheiro fácil: rico.site/abc', 'jogo do tigrinho paga muito bet.com/x', 'os melhores viewers (ponto) com']) assert.equal(act(t), 'timeout', t);
  for (const t of ['Compre seguidores', 'vendo seguidores', 'seguidores muito baratos', 'compra seguidores lol. com certeza']) assert.equal(act(t), 'review', t);
  for (const t of ['vocês são os melhores viewers', 'quero mais seguidores um dia', 'skin grátis hoje no jogo', 'ganhei dinheiro no jogo', 'compra o escudo primeiro', 'parabéns pelos 100 seguidores', 'fui ali. com calma', 'compra a espada, os viewers agradecem muito mesmo']) {
    const r = make().evaluate(msg(t));
    assert.equal(r.action, 'allow', `${t} -> ${JSON.stringify(r)}`);
  }
});
test('links: allow list, subdomains, lookalikes, VIPs', () => {
  assert.equal(act('see coolclips.xyz/abc'), 'delete');
  assert.equal(act('https://twitch.tv@evil.com/x'), 'delete');
  assert.equal(act('https://twitch.tv.evil.com'), 'delete');
  assert.equal(act('nottwitch.tv'), 'delete');
  assert.equal(act('discord.gg/abc', {}, { vip: true }), 'allow');
  assert.deepEqual(findDomains('go to https://Example.com:8080/x'), ['example.com']);
});
test('permit allows exactly one link', () => {
  const m = make();
  m.permit('Bob', 0);
  assert.equal(m.evaluate(msg('foo.com', {}, 'bob'), 1000).action, 'allow');
  assert.equal(m.evaluate(msg('foo.com', {}, 'bob'), 2000).action, 'delete');
});
test('strikes lead to a timeout; repeats and floods are caught', () => {
  const m = make();
  const go = (t, at) => m.evaluate(msg(t, {}, 'spam'), at).action;
  assert.deepEqual([go('a.com', 0), go('b.com', 1000), go('c.com', 2000)], ['delete', 'delete', 'timeout']);
  const r = make();
  assert.deepEqual([0, 1, 2].map((i) => r.evaluate(msg('one more run', {}, 'x'), i * 1000).action), ['allow', 'allow', 'delete']);
  const f = make();
  assert.equal([...Array(7)].map((_, i) => f.evaluate(msg(`msg number ${'abcdefg'[i]}`, {}, 'y'), i * 100).action).at(-1), 'delete');
});
test('mods and streamer are exempt; custom and watched words work', () => {
  assert.equal(act('evil.com', {}, { mod: true }), 'allow');
  assert.equal(act('spoiler: B0SS dies', { blockedTerms: ['boss'] }), 'delete');
  assert.equal(act('bossy', { blockedTerms: ['boss'] }), 'allow');
  assert.equal(act('c++ (lol)', { blockedTerms: ['(lol)'] }), 'delete');
  assert.equal(act('kys'), 'review');
});
test('worst-case input stays fast', () => {
  const m = make({ blockedTerms: ['aaaaaaaa', 'a b c d'] });
  for (const s of ['a'.repeat(500), 'a.'.repeat(250), 'a_*-'.repeat(125), 'buy '.repeat(125), 'x-'.repeat(250), 'dot '.repeat(125), 'compra '.repeat(70), 'viewers '.repeat(60), 'ganha gratis '.repeat(38), 'abc ponto '.repeat(50), ' '.repeat(400) + 'abc' + ' '.repeat(90)]) {
    const t = performance.now();
    m.evaluate(msg(s));
    assert.ok(performance.now() - t < 50, `${s.slice(0, 12)} took ${performance.now() - t}ms`);
  }
});
test('mass tagging is deleted above the limit; email-like text and normal tags pass', () => {
  assert.equal(act('@a1 @b2 @c3 @d4 @e5 @f6 look'), 'delete');
  assert.equal(act('@a1 @b2 @c3 @d4 @e5 look'), 'allow');
  assert.equal(act('@a1 @b2 @c3 look', { mentionLimit: 2 }), 'delete');
  assert.equal(act('a@b a@b a@b a@b a@b a@b a@b'), 'allow');
});
test('layout-breaking text is deleted; accents and other scripts pass', () => {
  assert.equal(act(`h${'\u0335\u0321\u0322\u0327\u0328'}i there`), 'delete');
  for (const t of ['não é possível, coração', 'na\u0303o e\u0301', 'Tiếng Việt', 'สวัสดีครับ ที่นี่', 'नमस्ते दोस्तों', '👨‍👩‍👧‍👦 ❤️ 👍🏽']) assert.equal(act(t), 'allow', t);
});
test('capitals filter is off by default, and only catches long shouting when on', () => {
  const shout = 'THIS IS THE GREATEST RUN';
  assert.equal(act(shout), 'allow');
  assert.equal(act(shout, { capsFilter: true }), 'delete');
  for (const t of ['LETS GOOO', 'This Is Mostly Fine Text', '1234567890 1234567890', 'NÃO acredito que isto aconteceu']) assert.equal(act(t, { capsFilter: true }), 'allow', t);
});
