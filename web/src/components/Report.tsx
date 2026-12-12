// The status report (#raport): what the dispatch does now and how to test it, the crowd model, the Saturday
// simulations and the real Beach, Please! / Nibiru figures. Static text, written on 12.12.2026.
import { Panel } from './Panel'

const TEST: [string, string, string][] = [
  ['Alex', 'Bogdan Stoica: cară 40 kg, stivuitor, Backstage', '„trebuie mutate 2 butoaie de bere la bar”'],
  ['Eriko', 'Ioana Rusu: 8 kg, en/fr/de, Poarta Nord', '„un turist german s-a rătăcit la poarta nord”'],
  ['Ioan', 'Radu Enache: prim ajutor, Main Stage', '„cineva are o tăietură mică la mână lângă main stage”'],
  ['Matei', 'Elena Matei: electrician, nu la înălțime, Arena', '„nu merge o priză la Arena”'],
  ['Octavian', 'Mihai Dobre: steward 35 kg, doar ziua, Food Court 1', '„aglomerație la coadă la food court 1, trebuie organizată”'],
  ['Paul', 'Ana-Maria Lazăr: copii, limbaj mimico-gestual, Plajă', '„un copil își caută părinții la plajă”'],
]

const MODEL: [string, string, string][] = [
  ['Eroare sâmbătă (oameni pe zonă)', '153', '112'],
  ['Eroare pe 5 zile', '118', '88'],
  ['Alee închisă (prinde efectul?)', 'invers (−0,12)', '0,73'],
  ['Poarta Nord închisă', '0,80', '0,86'],
  ['Headliner decalat', '0,75', '0,74'],
]

const SIMS: [string, string, string, string][] = [
  ['De bază, 140k', '123k la 22:32', '5.470', '02:20'],
  ['Sold out, 155k (sâmbăta reală 2025)', '134k', '7.364 (+35%)', '02:27'],
  ['170k', '140k', '10.376 (+90%)', '02:35'],
  ['Headliner cu 60 min întârziere', '126k', '7.613', '03:14'],
  ['Aleea principală închisă la headliner', '124k', '5.450', '02:22'],
  ['Ploaie', '124k', '6.154', '02:32'],
]

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="report-table">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>
              {r.map((c, i) => (
                <td key={i}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const A = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
)

export function Report() {
  return (
    <Panel label="Raport" wide>
      <article className="sheet report">
        <h2 className="panel-title">Raport</h2>
        <p className="lead">Starea la 12 decembrie 2026: dispeceratul de voluntari, modelul de mulțime, simulările de sâmbătă și cifrele reale.</p>

        <h3>1. Dispeceratul de voluntari: gata de test pe WhatsApp</h3>
        <p>
          Fiecare voluntar are un profil: cât poate căra, ce știe să facă, ce limbi vorbește, ce limite are (fără greutăți, fără înălțime, fără tură
          de noapte) și zona lui. Când botul face un task dintr-un mesaj din grup, află și ce cere taskul: greutate, abilități, limbi. Primește taskul
          doar cine poate, iar dintre ei cel mai apropiat și mai puțin ocupat. Dacă nu poate nimeni, taskul merge la coordonatori, cu motivul („cere:
          cară ~40 kg”).
        </p>
        <p>În producție sunt 30 de voluntari în 20 de zone (vezi Voluntari). Șase au numerele echipei:</p>
        <Table head={['Numărul lui', 'Profil', 'Încearcă într-un grup']} rows={TEST} />
        <ul>
          <li>Nu primești propriul task: dacă Alex scrie mesajul cu butoaiele, merge la Mihai (35 kg), nu la Bogdan.</li>
          <li>Răspunde „preiau” sau „nu pot”. „Nu pot” (sau tăcerea) mută taskul la următorul care poate.</li>
          <li>Incidentele grave nu ajung la voluntari: ce botul socotește critic merge direct la coordonatori.</li>
          <li>Toți cei șase rămân coordonatori în bot.</li>
          <li>Coordonatorii pot întreba: „cine poate căra 30 kg la bar?” arată profilul fiecăruia.</li>
        </ul>

        <h3>2. Modelul de mulțime reantrenat: mai bun, în producție</h3>
        <Table head={['', 'înainte', 'după']} rows={MODEL} />
        <p>Prinde direcția unei schimbări, dar îi subestimează mărimea: cu aleea închisă prezice 51k la Main Stage, simulatorul dă 42k.</p>

        <h3>3. Simulări (sâmbătă, 5 rulări pe scenariu)</h3>
        <Table head={['Scenariu', 'Vârf înăuntru', 'Peste capacitate (om·ore)', '90% ieșiți până la']} rows={SIMS} />
        <ul>
          <li>
            Riscul e în zone și la Poarta Nord la plecare, nu pe alei: aleile rămân sub 1 om/m² chiar la 170k. Se umplu Main Bar (de la 19:00, cam
            4,7 ore), Golden Circle la headliner, Sports Court, Food Court 3 după miezul nopții și Poarta Nord pe la 23:50.
          </li>
          <li>Mai multe bilete lovesc întâi Poarta Nord: la 170k ajunge la 156% din capacitate la plecare, deci are nevoie de culoare de ieșire în plus.</li>
          <li>Headliner cu 60 de minute întârziere: locul se golește cu 54 de minute mai târziu. Navetele merg cu o oră mai mult, iar Sports Court stă peste capacitate de trei ori mai mult.</li>
          <li>Nu închideți aleea principală la headliner: nu face înghesuială, dar 16k oameni (58k → 42k) ratează show-ul.</li>
          <li>Poarta Nord închisă 17:00–18:00 nu schimbă aproape nimic înăuntru; coada de afară nu e măsurată, deci întârzierea nu se vede.</li>
        </ul>
        <p className="report-note">
          Cât de sigure sunt: vitezele de mers vin din date reale (Lyon, Jülich), dar alegerea destinației nu e potrivită pe Beach, Please!. Main Bar și
          Food Court 3 au contururi estimate. ~115% înseamnă „cerere peste capacitate” (plafonul simulatorului), nu o valoare exactă.
        </p>

        <h3>4. De ce cresc costurile de API</h3>
        <p>
          Nu de la servere: botul și aplicația de tichete au cheltuit cam 0,07 $ în două zile, o fracțiune de cent pe mesaj. Totalul contului nu l-am
          putut vedea (OpenRouter refuză endpoint-ul de usage). Sursa probabilă sunt sesiunile Claude Code, lungi și cu capturi de ecran, ale noastre și
          ale colegilor. Verificați pagina Activity din OpenRouter sau consola contului Claude.
        </p>

        <h3>5. Cifrele reale: Beach, Please! și Nibiru</h3>
        <ul>
          <li>Beach Please Festival SRL, 2025: cifră de afaceri 22,84 mil. lei (~4,6 mil. €), profit net 1,65 mil. lei.</li>
          <li>Selly, despre ediția 2025: ~16 mil. € cost total și ~1,6 mil. € profit.</li>
          <li>2024: firmele celor doi organizatori, împreună, aproape 10 mil. € (Urban Nights ~37 mil. lei).</li>
          <li>
            Modelul de vânzări e recalibrat pe aceste cifre: 2025 iese ~119k bilete, ~16,7 mil. € brut din bilete (~140 €/bilet, 77% abonamente);
            prognoza 2027: ~162k bilete, ~23 mil. €. Înainte avea 239k bilete la 86 €/bilet.
          </li>
          <li>Nibiru Real Estate SRL, 2025: cifră de afaceri ~1,5 mil. lei, pierdere ~2,2 mil. lei, datorii peste 93 mil. lei, 8 angajați.</li>
          <li>Nibiru: investiție peste 50 mil. €; Global Records majoritar, Selly ~15%, a intrat și Iulian Stanciu.</li>
          <li>Impactul de 400 mil. € în județul Constanța și cele 2,6 mil. de vizite sunt estimările organizatorilor, nu bilanțuri.</li>
        </ul>

        <h3>6. Alte schimbări</h3>
        <ul>
          <li>Tichetele apar pe harta 3D, cu aceleași pini roșii ca în 2D; clic pe unul deschide incidentul.</li>
          <li>Harta 3D a preluat-o Octavian. O copie fidelă a modelului 3D de pe nibiru.net ar folosi munca lor fără permisiune; reconstrucția noastră din OpenStreetMap e mai sigură.</li>
          <li>
            Încă nefăcut: panoul „Cine e aproape” din Octa nu folosește profilurile; costul triajului pe mesaj din grup nu e logat separat;
            temporizatoarele taskurilor sunt în memorie (un restart al botului pierde taskurile care așteaptă confirmare).
          </li>
        </ul>

        <p className="report-note">
          Surse: <A href="https://newscenter.ro/2026/07/11/afacerile-din-spatele-festivalului-beach-please-se-apropie-de-60-milioane-de-de-lei">newscenter.ro</A> ·{' '}
          <A href="https://www.totalfirme.ro/beach-please-festival-srl-51195543">totalfirme</A> ·{' '}
          <A href="https://www.money.ro/stiri/selly-lauda-un-succes-financiar-cu-beach-please">money.ro</A> ·{' '}
          <A href="https://profit.ro/povesti-cu-profit/beach-please-afaceri-de-aproape-10-milioane-euro-pentru-cei-doi-organizatori-evolutia-lui-selly-22097883">profit.ro</A> ·{' '}
          <A href="https://economedia.ro/?p=275017">economedia</A> ·{' '}
          <A href="https://termene.ro/articole/afacerile-selly-ce-este-nibiru-noua-statiune-litoral-cel-mai-mare-club-mall-urias-spatiu-evenimente-parc">termene.ro</A> ·{' '}
          <A href="https://www.revistabiz.ro/cat-de-mare-este-succesul-nibiru-in-primul-an-peste-400-mil-euro-in-economia-judetului-constanta/">revistabiz</A> ·{' '}
          <A href="https://jurnalul.ro/bani-afaceri/selly-atrage-un-investitor-important-nibiru-iulian-stanciu-intra-afacere-costinesti-1047267.html">jurnalul.ro</A> ·{' '}
          <A href="https://funkytravel.ro/2026/09/01/nibiru-pariul-nebunesc-care-a-mutat-un-oras-intreg-la-costinesti-26-milioane-de-vizite-si-un-impact-estimat-la-400-de-milioane-de-euro/">funkytravel</A> ·{' '}
          <A href="https://rhn.ro/en/beach-please-2025-audience-and-economic-impact-figures-declared-by-the-organizers/">rhn.ro</A>
        </p>
      </article>
    </Panel>
  )
}
