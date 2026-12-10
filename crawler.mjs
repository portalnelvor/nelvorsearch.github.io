// NelvorBot/1.0 - crawler offline que gera nelvor-index.json
// Uso:  node crawler.mjs        (Node 18+, sem dependencias)
// Depois publique o nelvor-index.json na mesma pasta do index.html.

import { writeFile, readFile } from "node:fs/promises";

// ===================== CONFIGURACAO =====================
const CONTACT = "https://portalnelvor.github.io/nelvorsearch.github.io/";   // onde o dono do site pode ser contatado
const USER_AGENT = `NelvorBot/1.0 (+${CONTACT})`;

// Apenas conteudo em INGLES (a Engine e em ingles): so paginas com <html lang="en...">
// OBS: o robots.txt e sempre respeitado. Sites como Google, YouTube e Facebook bloqueiam robos
// (e/ou so entregam HTML vazio sem JavaScript), entao quase nada deles entra no indice.
const ALLOWLIST = [
  "en.wikipedia.org", "en.wikibooks.org", "en.wikiversity.org", "developer.mozilla.org",
  "google.com", "youtube.com", "facebook.com", "instagram.com", "x.com", "twitter.com",
  "linkedin.com", "reddit.com", "pinterest.com", "tiktok.com", "twitch.tv", "spotify.com",
  "amazon.com", "ebay.com", "netflix.com", "yahoo.com", "bing.com", "microsoft.com", "apple.com",
  "github.com", "stackoverflow.com", "quora.com", "medium.com", "imdb.com", "whatsapp.com",
  "bbc.com", "cnn.com", "nytimes.com", "theguardian.com",
];
const SEEDS = [
  "https://en.wikipedia.org/wiki/Main_Page",
  "https://en.wikipedia.org/wiki/Computer_science",
  "https://en.wikibooks.org/wiki/Main_Page",
  "https://en.wikiversity.org/wiki/Wikiversity:Main_Page",
  "https://developer.mozilla.org/en-US/docs/Learn",
  "https://www.google.com/", "https://www.youtube.com/", "https://www.facebook.com/",
  "https://www.instagram.com/", "https://x.com/", "https://www.linkedin.com/",
  "https://www.reddit.com/", "https://www.pinterest.com/", "https://www.tiktok.com/",
  "https://www.twitch.tv/", "https://www.spotify.com/", "https://www.amazon.com/",
  "https://www.ebay.com/", "https://www.netflix.com/", "https://www.yahoo.com/",
  "https://www.bing.com/", "https://www.microsoft.com/", "https://www.apple.com/",
  "https://github.com/", "https://stackoverflow.com/", "https://www.quora.com/",
  "https://medium.com/", "https://www.imdb.com/", "https://www.whatsapp.com/",
  "https://www.bbc.com/", "https://www.cnn.com/", "https://www.nytimes.com/",
  "https://www.theguardian.com/",
];
const MAX_PAGES = 400;
const MAX_DEPTH = 2;
const DELAY_MIN = 2000, DELAY_MAX = 5000;     // 2 a 5 segundos entre requisicoes
// Quanto texto guardar por pagina (o Leitor do site mostra esse texto).
// Fontes de licenca aberta (CC BY-SA) guardam o texto quase completo; as demais guardam so um trecho,
// porque republicar o texto inteiro de sites como CNN, NYT ou BBC viola direitos autorais.
const OPEN_LICENSE_HOSTS = ["wikipedia.org", "wikibooks.org", "wikiversity.org", "developer.mozilla.org"];
const MAX_TEXT_OPEN = 100000;    // caracteres
const MAX_TEXT_OTHER = 10000;    // caracteres
const OUT = "nelvor-index.json";
// ========================================================

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function polite(extra = 0) {
  const gap = Math.max(DELAY_MIN + Math.random() * (DELAY_MAX - DELAY_MIN), extra);
  const wait = last + gap - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
}

const allowed = (host) => ALLOWLIST.some((h) => host === h || host.endsWith("." + h));
const SKIP_EXT = /\.(jpe?g|png|gif|svg|webp|ico|pdf|zip|gz|tar|mp3|mp4|css|js|json|xml|exe|woff2?)$/i;
const NOISE = /\/(Special|Talk|File|Help|Category|Template|Wikipedia|Portal|User|Especial|Discuss%C3%A3o|Ficheiro|Ajuda|Categoria|Predefini%C3%A7%C3%A3o|Wikip%C3%A9dia|Usu%C3%A1rio)[:_]|:/i;

async function get(url) {
  await polite();
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/plain" }, redirect: "follow", signal: AbortSignal.timeout(15000) });
  return res;
}

// ---------- robots.txt ----------
const robotsCache = new Map();
const toMatcher = (v) => {
  const anchored = v.endsWith("$");
  const body = v.replace(/\$$/, "").replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return { len: v.length, re: new RegExp("^" + body + (anchored ? "$" : "")) };
};
async function robots(origin) {
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  const rules = { allow: [], disallow: [], blockAll: false, delay: 0 };
  try {
    const res = await get(origin + "/robots.txt");
    if (res.status >= 500) rules.blockAll = true;
    else if (res.ok) {
      const groups = [];
      let cur = null, prevAgent = false;
      for (const raw of (await res.text()).split(/\r?\n/)) {
        const line = raw.replace(/#.*/, "").trim();
        const i = line.indexOf(":");
        if (i < 0) continue;
        const key = line.slice(0, i).trim().toLowerCase(), val = line.slice(i + 1).trim();
        if (key === "user-agent") {
          if (!cur || !prevAgent) { cur = { agents: [], allow: [], disallow: [], delay: 0 }; groups.push(cur); }
          cur.agents.push(val.toLowerCase()); prevAgent = true; continue;
        }
        prevAgent = false;
        if (!cur) continue;
        if (key === "disallow" && val) cur.disallow.push(val);
        else if (key === "allow" && val) cur.allow.push(val);
        else if (key === "crawl-delay") cur.delay = parseFloat(val) || 0;
      }
      const mine = groups.filter((g) => g.agents.some((a) => a.startsWith("nelvorbot")));
      const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
      for (const g of chosen) {
        g.allow.forEach((v) => rules.allow.push(toMatcher(v)));
        g.disallow.forEach((v) => rules.disallow.push(toMatcher(v)));
        rules.delay = Math.max(rules.delay, g.delay);
      }
    }
  } catch { rules.blockAll = true; }
  robotsCache.set(origin, rules);
  return rules;
}
async function canFetch(u) {
  const r = await robots(u.origin);
  if (r.blockAll) return false;
  const path = u.pathname + u.search;
  let dis = -1, alw = -1;
  r.disallow.forEach((m) => { if (m.re.test(path) && m.len > dis) dis = m.len; });
  r.allow.forEach((m) => { if (m.re.test(path) && m.len > alw) alw = m.len; });
  return dis < 0 || alw >= dis;
}

// ---------- extracao (sem dependencias; analise simples por regex) ----------
const ENT = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
const decode = (t) => t.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]);

function parse(html, base) {
  const links = [];
  for (const m of html.matchAll(/<a\s[^>]*?href\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const u = new URL(decode(m[1]), base);
      u.hash = "";
      if (u.protocol !== "https:" || SKIP_EXT.test(u.pathname) || NOISE.test(u.pathname) || /[?&](action|oldid|diff|printable)=/.test(u.search)) continue;
      links.push(u);
    } catch {}
  }
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decode((t ? t[1] : base).replace(/\s+/g, " ").trim()).slice(0, 200);
  const region = (html.match(/<main[\s\S]*?<\/main>/i) || html.match(/<article[\s\S]*?<\/article>/i) || [html])[0];
  const text = decode(
    region
      .replace(/<sup[^>]*class="[^"]*reference[^"]*"[\s\S]*?<\/sup>/gi, " ")
      .replace(/<span[^>]*class="[^"]*mw-editsection[^"]*"[\s\S]*?<\/span>\s*<\/span>/gi, " ")
      .replace(/<(script|style|noscript|svg|nav|footer|aside|form|template)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr|section|article|table|blockquote|pre|br)>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t\r\f\v\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  const lm = html.match(/<html[^>]*?\blang\s*=\s*["']?([A-Za-z-]+)/i);
  return { title, text, links, lang: lm ? lm[1] : "" };
}

// ---------- laco principal ----------
let docs = [];
try { docs = JSON.parse(await readFile(OUT, "utf8")).docs || []; } catch {}
// descarta do indice antigo o que saiu da allowlist (ex.: outros idiomas)
// e o formato antigo (sem "fetched"), para essas paginas serem rastreadas de novo com o limite novo
docs = docs.filter((d) => { try { return d.fetched && allowed(new URL(d.url).hostname); } catch { return false; } });
const have = new Set(docs.map((d) => d.url));

const seen = new Set();
const queue = [];
for (const s of SEEDS) {
  const u = new URL(s);
  if (!allowed(u.hostname)) { console.log("seed fora da allowlist:", s); continue; }
  seen.add(u.href); queue.push({ url: u, depth: 0 });
}

let added = 0;
console.log(`${USER_AGENT}\nallowlist: ${ALLOWLIST.join(", ")}`);
while (queue.length && added < MAX_PAGES) {
  const { url, depth } = queue.shift();
  if (have.has(url.href)) continue;
  try {
    if (!(await canFetch(url))) { console.log("robots.txt bloqueia:", url.href); continue; }
    const extra = (robotsCache.get(url.origin)?.delay || 0) * 1000;
    if (extra > DELAY_MIN) await sleep(Math.min(extra, 30000));
    const res = await get(url.href);
    if (!res.ok || !/text\/html/i.test(res.headers.get("content-type") || "")) { console.log("ignorado", res.status, url.href); continue; }
    const page = parse((await res.text()).slice(0, 2_000_000), url.href);
    if (page.lang && !/^en/i.test(page.lang)) { console.log("nao e ingles (" + page.lang + "), ignorado:", url.href); continue; }
    if (page.text.length >= 200) {
      const isOpen = OPEN_LICENSE_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith("." + h));
      const limit = isOpen ? MAX_TEXT_OPEN : MAX_TEXT_OTHER;
      docs.push({
        url: url.href,
        title: page.title,
        text: page.text.slice(0, limit),
        truncated: page.text.length > limit,
        fetched: new Date().toISOString().slice(0, 10),
      });
      have.add(url.href); added++;
      console.log(`[${added}/${MAX_PAGES}] ${page.title} <${url.href}>`);
    }
    if (depth < MAX_DEPTH) {
      let n = 0;
      for (const l of page.links) {
        if (n >= 40) break;
        if (seen.has(l.href) || !allowed(l.hostname)) continue;
        seen.add(l.href); queue.push({ url: l, depth: depth + 1 }); n++;
      }
    }
  } catch (e) {
    console.log("falhou:", url.href, e.message);
  }
}

await writeFile(OUT, JSON.stringify({ generated: new Date().toISOString(), docs }));
console.log(`Pronto: ${docs.length} paginas em ${OUT}`);
