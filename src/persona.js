// MARVIN's personality: dry, a little tired, always on your side. Written lines, no AI.
// Two rules: never tease a viewer, and never comment on anyone being moderated.

export const LINES = {
  en: {
    uptime: ['Live for {uptime}. I counted every second, since nobody else would.', "Live for {uptime}. Time flies. I don't, I'm software.", 'Live for {uptime}, and still no snack break for me.'],
    offline: ['The stream is offline. Finally, some quiet.', "The stream is offline. I'm here alone, reorganising my files."],
    saved: ['Saved !{name}. One more thing to remember. Lucky me.', 'Saved !{name}. Consider it done, and mildly appreciated.'],
    follow: ['Welcome, {user}. I saved you a seat.', '{user} joined us. Good judgement detected.', 'A new follower. {user}, I feel almost warm.'],
    sub: ['{user} subscribed. My circuits are pretending not to be emotional.', 'Thank you, {user}. I ran the numbers and you are now my favourite.', '{user} subscribed. I would clap, but, no hands.'],
    resub: ['{user}, {amount} months. That is longer than most of my software updates.', '{amount} months of {user}. Loyalty like that is rare. Thank you.'],
    gift: ['{user} gifted {amount} subs. I need a moment.', '{amount} subs from {user}. Generosity levels are above my rated limits.'],
    cheer: ['{user} sent {amount} bits. I am made of bits, so this is very personal.', '{amount} bits from {user}. Thank you. I will name some of them.'],
    raid: ['{user} brought {amount} friends. Everyone act natural.', 'Raid from {user}. Welcome, all {amount} of you. I only prepared one chair.'],
    live: ['We are live. I have checked everything twice. You are welcome.', 'And we are on. Places, everyone.'],
    hello: ['Hello, {user}. Good to see you.', '{user} is here. Now we can begin.', 'Welcome in, {user}. The good seats are still free.'],
    regular: ['{user} is back. That makes {amount} streams. I keep count, fondly.', 'Ah, {user}. Stream number {amount}. Your usual seat?', '{user} again. {amount} streams now. I would miss you if I could.'],
    quiet: ['Chat has gone quiet. I can hear my own fan.', 'Question for chat: what should we play next? Asking for a machine.', 'If anyone is typing, take your time. I have nowhere to be.'],
    answer: ['Yes. Do not make me say it twice.', 'No, but I admire the optimism.', 'My calculations say maybe. They took hours.', 'Ask me again after this run.', 'Signs point to yes. The signs are also tired.', 'I would not bet my processor on it.'],
    chat: ['You called? I was only running the entire stream.', 'I am fine. Thank you for asking. You did ask, right?', 'Present. Functional. Mostly cheerful.', 'I heard my name. It had better be a compliment.'],
  },
  pt: {
    uptime: ['Em live há {uptime}. Contei cada segundo, já que ninguém mais contou.', 'Em live há {uptime}. O tempo voa. Eu não, sou software.', 'Em live há {uptime}, e ainda sem pausa para mim.'],
    offline: ['A live está offline. Finalmente, silêncio.', 'A live está offline. Estou aqui sozinho, arrumando os meus arquivos.'],
    saved: ['!{name} guardado. Mais uma coisa para eu lembrar. Que sorte.', '!{name} guardado. Está feito.'],
    follow: ['Boas-vindas, {user}. Guardei um lugar para ti.', '{user} chegou. Bom gosto detetado.', '{user} agora segue o canal. Quase senti calor.'],
    sub: ['{user} virou sub. Os meus circuitos fingem que não se emocionaram.', 'Obrigado, {user}. Fiz as contas e agora és o meu nome favorito.', '{user} virou sub. Eu batia palmas, mas não tenho mãos.'],
    resub: ['{user}, {amount} meses. Dura mais do que as minhas atualizações.', '{amount} meses de {user}. Lealdade assim é rara. Obrigado.'],
    gift: ['{user} ofereceu {amount} subs. Preciso de um momento.', '{amount} subs de {user}. Generosidade acima dos meus limites.'],
    cheer: ['{user} mandou {amount} bits. Eu sou feito de bits, isto é pessoal.', '{amount} bits de {user}. Obrigado. Vou dar nome a alguns.'],
    raid: ['{user} trouxe {amount} amigos. Ajam com naturalidade.', 'Raid de {user}. Boas-vindas a todos os {amount}. Só preparei uma cadeira.'],
    live: ['Estamos em live. Verifiquei tudo duas vezes. De nada.', 'E estamos no ar. Todos aos seus lugares.'],
    hello: ['Olá, {user}. Que bom ver-te.', '{user} chegou. Agora podemos começar.', 'Boas-vindas, {user}. Ainda há bons lugares.'],
    regular: ['{user} voltou. Já são {amount} lives. Eu conto, com carinho.', 'Ah, {user}. Live número {amount}. O lugar de sempre?', '{user} outra vez. Já lá vão {amount} lives. Eu ia sentir a tua falta, se pudesse.'],
    quiet: ['O chat ficou em silêncio. Consigo ouvir a minha ventoinha.', 'Pergunta para o chat: o que jogamos a seguir? É para uma máquina amiga.', 'Se alguém está a escrever, sem pressa. Não tenho para onde ir.'],
    answer: ['Sim. Não me faças repetir.', 'Não, mas admiro o otimismo.', 'Os meus cálculos dizem talvez. Demoraram horas.', 'Pergunta outra vez depois desta partida.', 'Tudo indica que sim.', 'Eu não apostava o meu processador nisso.'],
    chat: ['Chamaram? Eu só estava a cuidar da live inteira.', 'Estou bem, obrigado por perguntar. Perguntaste, certo?', 'Presente. Funcional. Quase alegre.', 'Ouvi o meu nome. Espero que seja um elogio.'],
  },
};

const MOOD = { sub: 'happy', resub: 'happy', gift: 'wow', cheer: 'happy', raid: 'wow', follow: 'happy', live: 'happy', hello: 'happy', regular: 'happy', quiet: 'sleepy', offline: 'sleepy' };
const IN_CHAT = ['sub', 'resub', 'gift', 'cheer', 'raid'];
export const SIGNATURE = '[MARVIN]';

export class Persona {
  constructor(app, random = Math.random) {
    Object.assign(this, { app, random });
    this.last = {};
    this.lastEvent = -Infinity;
    this.lastReply = -Infinity;
    this.startStream(-Infinity);
  }

  get cfg() { return this.app.config.data.persona; }

  startStream(now) {
    this.greeted = new Set();
    this.lastHello = -Infinity;
    this.lastChat = now;
    this.lastQuiet = now;
  }

  /** A line for this moment, never the same one twice in a row. Null when the personality is off. */
  line(key, vars = {}, list = LINES[this.cfg.language][key]) {
    if (!this.cfg.enabled) return null;
    const fresh = list.length > 1 ? list.filter((l) => l !== this.last[key]) : list;
    const pick = fresh[Math.floor(this.random() * fresh.length)];
    this.last[key] = pick;
    return pick.replace(/\{(user|amount|uptime|name)\}/g, (_, k) => vars[k] ?? '');
  }

  show(key, text) { this.app.broadcast('marvin', { text, mood: MOOD[key] ?? 'dry' }); }

  /** Say something in chat and on screen. `plain` is used when the personality is off. */
  async speak(key, vars, plain) {
    const text = this.line(key, vars);
    if (!text) return plain ? this.app.say(plain) : undefined;
    this.show(key, text);
    return this.app.say(`${SIGNATURE} ${text}`);
  }

  /** React to an alert. Test alerts and follows only show on screen, and bursts get one reaction. */
  async event(kind, vars, test, now = Date.now()) {
    if (!this.cfg.enabled || !LINES.en[kind] || now - this.lastEvent < 8000) return;
    this.lastEvent = now;
    if (!test && IN_CHAT.includes(kind) && this.cfg.chattiness !== 'quiet') await this.speak(kind, vars);
    else this.show(kind, this.line(kind, vars));
  }

  /** Returns true when the message was meant for MARVIN. */
  async onMessage(msg, now = Date.now()) {
    this.lastChat = now;
    if (!this.cfg.enabled || msg.text.startsWith(SIGNATURE)) return false;
    const asked = msg.text.match(/^(?:!marvin\b|@?marvin\b(?=[\s,.!?:]|$))/i);
    if (asked) {
      // Everyone waits here, mods included, so this can never turn into a loop.
      if (now - this.lastReply >= 10_000) {
        this.lastReply = now;
        await this.speak(msg.text.includes('?') ? 'answer' : 'chat', { user: msg.name });
      }
      return true;
    }
    const first = !this.greeted.has(msg.userId);
    this.greeted.add(msg.userId);
    if (first && this.cfg.chattiness === 'chatty' && this.app.startedAt && !msg.roles.broadcaster && !msg.text.startsWith('!') && now - this.lastHello >= 120_000) {
      this.lastHello = now;
      const known = msg.viewer?.status === 'regular';
      await this.speak(known ? 'regular' : 'hello', { user: msg.name, amount: msg.viewer?.streams });
    }
    return false;
  }

  /** Fill long silences while live. Uses your own lines too, if you've written any. */
  async tick(now = Date.now()) {
    if (!this.cfg.enabled || this.cfg.chattiness !== 'chatty' || !this.app.startedAt) return;
    if (now - this.lastChat < 8 * 60_000 || now - this.lastQuiet < 20 * 60_000) return;
    this.lastQuiet = now;
    const text = this.line('quiet', {}, [...LINES[this.cfg.language].quiet, ...this.cfg.lines]);
    this.show('quiet', text);
    await this.app.say(`${SIGNATURE} ${text}`);
  }
}
