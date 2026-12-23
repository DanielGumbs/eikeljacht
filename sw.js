// Offline spelen. De pagina registreert dit als sw.js?v=<bouw>&f=<bestand>&f=...&g=<geluid>&g=..., dus elke
// nieuwe versie van het spel krijgt een nieuwe worker met een eigen, verse voorraad. Geluid (g) hoeft er niet meteen te zijn.
const vraag = new URL(self.location.href).searchParams
const BOUW = vraag.get('v')
const NAAM = 'eikeljacht-' + BOUW
/** Milliseconden. Zo lang mag het net over de pagina doen: met half bereik (in de trein) hing het spel anders op het laden. */
const GEDULD = 3000

async function haalVers(url) {
  const antwoord = await fetch(url, { cache: 'no-cache' })
  if (!antwoord.ok) throw new Error(antwoord.status + ' ' + url)
  return antwoord
}

async function installeer() {
  const voorraad = await caches.open(NAAM)
  const pagina = await haalVers('./')
  const html = await pagina.clone().text()
  // De bouwbestanden hebben een wisselende naam; die staan in de pagina zelf.
  const bouw = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1])
  await voorraad.put('./', pagina)
  // De beelden met hetzelfde ?v= als het spel ze vraagt: dan haalt de telefoon ze niet twee keer op.
  await Promise.all([
    ...bouw.map(async (pad) => voorraad.put(pad, await haalVers(pad))),
    ...vraag.getAll('f').map(async (pad) => voorraad.put(pad, await haalVers(pad + '?v=' + BOUW))),
  ])
  await self.skipWaiting()
}

/** Geluid dat nu binnenkomt: het spel en de voorraad vragen soms tegelijk hetzelfde bestand. */
const onderweg = new Map()

/** Uit de voorraad, en anders van het net en dan bewaren. */
async function haalGeluid(pad) {
  const voorraad = await caches.open(NAAM)
  const hit = await voorraad.match(pad)
  if (hit) return hit
  if (!onderweg.has(pad)) {
    const bezig = haalVers(pad + '?v=' + BOUW).then(async (antwoord) => {
      // Is de opslag vol, dan klinkt het nu toch.
      await voorraad.put(pad, antwoord.clone()).catch(() => {})
      return antwoord
    })
    onderweg.set(pad, bezig)
    const klaar = () => onderweg.delete(pad)
    bezig.then(klaar, klaar)
  }
  return (await onderweg.get(pad)).clone()
}

/** Eén voor één, zodat het spel zelf voorgaat. Wat mislukt komt bij de volgende keer openen. */
async function haalAlleGeluid() {
  for (const pad of vraag.getAll('g')) await haalGeluid(pad).catch(() => {})
}

async function ruimOp() {
  for (const naam of await caches.keys()) {
    if (naam.startsWith('eikeljacht-') && naam !== NAAM) await caches.delete(naam)
  }
  await self.clients.claim()
}

/** Duurt het net te lang, dan de bewaarde pagina; is die er niet, dan toch op het net wachten. */
async function naGeduld(bewaard, net) {
  await new Promise((klaar) => setTimeout(klaar, GEDULD))
  return (await bewaard()) || net
}

async function beantwoord(verzoek) {
  const voorraad = await caches.open(NAAM)
  const isPagina = verzoek.mode === 'navigate'
  const bewaard = () => voorraad.match(isPagina ? './' : verzoek, { ignoreSearch: true, ignoreVary: true })
  // Bestanden in assets/ veranderen nooit onder dezelfde naam, en beelden met ?v= van deze bouw ook niet: eerst de voorraad.
  if (verzoek.url.includes('/assets/') || new URL(verzoek.url).searchParams.get('v') === BOUW) {
    const hit = await bewaard()
    if (hit) return hit
  }
  // De rest eerst van het net, zodat na een nieuwe versie niets ouds blijft hangen. Het antwoord gaat niet de voorraad in:
  // die hoort bij één bouw, en een nieuwe pagina zonder zijn nieuwe spelbestand is offline een kapot spel.
  try {
    const net = fetch(verzoek.url, { cache: 'no-cache' })
    const antwoord = await (isPagina ? Promise.race([net, naGeduld(bewaard, net)]) : net)
    // Een doorgestuurd antwoord mag niet direct op een paginaverzoek terug.
    if (isPagina && antwoord.redirected) return Response.redirect(antwoord.url)
    if (antwoord.status === 200) return antwoord
    return (antwoord.status >= 500 && (await bewaard())) || antwoord
  } catch (fout) {
    const hit = await bewaard()
    if (hit) return hit
    throw fout
  }
}

self.addEventListener('install', (e) => e.waitUntil(installeer()))
// Het geluid niet in waitUntil: zolang dat loopt wachten alle verzoeken van het spel.
self.addEventListener('activate', (e) => e.waitUntil(ruimOp().then(() => void haalAlleGeluid())))
self.addEventListener('fetch', (e) => {
  const { method, url } = e.request
  if (method !== 'GET' || !url.startsWith(self.registration.scope)) return
  const { searchParams, href } = new URL(url)
  const pad = href.slice(self.registration.scope.length).split('?')[0]
  if (searchParams.get('v') === BOUW && vraag.getAll('g').includes(pad)) return e.respondWith(haalGeluid(pad))
  const antwoord = beantwoord(e.request)
  e.respondWith(antwoord)
  // Aanvullen wat er nog niet is, pas als de pagina er is. In de voorraad kijken kost bijna niets.
  if (e.request.mode === 'navigate') e.waitUntil(antwoord.then(haalAlleGeluid, () => {}))
})
