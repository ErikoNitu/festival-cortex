# data/history: ediții trecute sintetice (owner: models)

Totul se regenerează determinist cu `make -C models seed`. Mai jos sunt cele două părți: vânzările (înainte de festival) și datele on-site (zilele de festival).

## Istoric sintetic: vânzări de bilete

Generat determinist (seed 2027) de `models/octa_models/synth_sales.py`
(`uv run python -m octa_models.synth_sales`). Edițiile 2023-2026 sunt complete. Pentru 2027
există calendarul complet planificat (anunțuri, campanii, etape de preț) și vânzările reale doar
până la `OCTA_AS_OF` (implicit 2026-12-12).

### Fișiere

| fișier | coloane |
|---|---|
| `sales_daily.csv` | edition, date, ticket_type, sold, price_eur (efectiv, după reducere), revenue_eur |
| `announcements.csv` | edition, date, artist, popularity (0-1), headliner |
| `campaigns.csv` | edition, kind (`discount`, `1+1`, `flash`), name, start, end, discount_pct, ticket_types (`;`) |
| `price_changes.csv` | edition, date, stage, multiplier |
| `attendance_daily.csv` | edition, date, day_index (0=mie … 4=dum), people, pass, vip, day |

Tipuri de bilete: `pass` (abonament 5 zile), `vip` și `day-wed` … `day-sun`. Artiștii și
popularitatea lor vin din `mapdata.generate_lineup(year)`, deci sunt aceiași cu cei din programul
folosit pentru prezența pe zone.

### Tipare puse intenționat (pe care modelul trebuie să le găsească)

1. **Difuzie Bass cu saturație.** `n = (p(t) + q·N/M)·(M − N)`, cu q = 0.012/zi. Piața M crește
   de la o ediție la alta: 95k, 112k, 128k, 154k, 166k (calibrat pe Beach, Please! real, vezi mai jos). La final se vinde cam 93% din M
   (89k bilete în 2023, 119k în 2025, 144k în 2026). Vânzările nu ajung la sold-out, deci campaniile aduc și
   cumpărători în plus, nu doar mută cumpărările mai devreme.
2. **Salturi la anunțuri.** Anunțurile vin în 6 valuri (deschidere cu 2 headlineri, apoi câte un
   headliner în valurile următoare). Efectul este `0.003·Σ popularitate²·e^(−zile/4)`, deci un
   headliner face un vârf de câteva zile.
3. **Campanii.** Black Friday (25% la pass și vip, 4 zile), Valentine's (1+1 la pass, 2 zile) și
   1-2 reduceri flash de 30% la bilete de o zi (martie-mai). Efectul este
   `0.06·reducere·√(cota de bază a tipurilor vizate)`. Tipurile vizate primesc și o cotă de
   `e^(2.5·reducere)` ori mai mare în zilele campaniei.
4. **Etape de preț.** Multiplicatorii sunt 1.0, 1.25, 1.5, 1.75 și 1.9. Prețul urcă la ~10 zile
   după al 3-lea, al 4-lea și al 5-lea headliner, plus o etapă la sfârșitul primăverii.
   Elasticitatea este `e^(−0.4·(mult − 1))`. Creșterile sunt anunțate dinainte, deci cu ~10 zile
   înainte apare un val de cumpărători grăbiți: `0.0035·e^(−zile_rămase/2)`.
5. **Finalul sezonului.** Efectul este `0.012·e^(−zile_până_la_festival/30)`. Prin martie se
   vânduse ~70% din bilete.
6. **Mixul de bilete.** Cotele de bază sunt: pass 70%, vip 5%, mie 3%, joi 4%, vin 5%, sâm 9%,
   dum 4% (Beach, Please! vinde mai ales abonamente). La începutul sezonului se vând mai multe abonamente (bonus log
   `0.6·(1 − progres)` la pass și 0.4 la vip).
7. **Prezența.** Deținătorii de pass și vip vin cu rate diferite pe zile: pass 0.82, 0.86, 0.90,
   0.95 și 0.85, iar vip puțin mai mult. Biletele de o zi sunt folosite în proporție de 97%.
   Sâmbăta este mereu ziua de vârf (75k în 2023, 121k în 2026, oameni cu bilet plătit).
8. **Zgomot.** Fiecare zi are zgomot lognormal (σ = 0.07) și zgomot Poisson. Împărțirea pe tipuri
   de bilete este multinomială.

### Calibrare pe cifrele reale (ediția 2025)

| | real (sursă) | model |
|---|---|---|
| bilete vândute | peste 100k cu o lună înainte, „98% vândute” (organizatorii) | 119k |
| preț abonament | 130 € early bird, apoi 999-1.099 lei (~200-220 €); VIP 1.499-1.999 lei; o zi 449-699 lei | 120 € la etapa 1, ×1,9 la ultima |
| încasări din bilete | ediția: ~16 mil. € cost + ~10% profit (Selly) = ~17,6 mil. € din toate sursele | ~16,7 mil. € brut (~15,3 fără TVA 9%), restul din sponsori și F&B |
| prezență | „500k participanți”, vârf 155k sâmbăta (declarat) | 447k zile-om plătite, sâmbăta ~100k |

Cifrele declarate de prezență nu pot fi toate oameni cu bilet plătit: cu ~120k bilete, 155k într-o zi înseamnă și staff,
invitați, artiști, sau cifre de PR. Modelul ține de bani și de bilete (bilanțuri, prețuri publicate, declarații despre
vânzări). Surse: money.ro (cost și profit 2025), romaniatv.net, stiridiaspora.ro (65k bilete în decembrie 2024),
newsweek.ro și radioimpuls.ro (prețuri), rhn.ro și g4media.ro (prezența declarată), revistabiz.ro (600k în 2026).

## Istoric on-site (zilele de festival): tipare puse intenționat

Generat de `models/octa_models/synth_onsite.py` (determinist, seed 2027) din `attendance_daily.csv`,
harta (`data/map/festival.geojson` sau harta de rezervă din `mapdata.py`) și lineup-ul fiecărei
ediții (`mapdata.generate_lineup`). Ore locale 0-23; orele 0-5 sunt după miezul nopții aceleiași
seri de festival. `time` e UTC.

| Fișier | Ce conține | Tipare puse intenționat |
|---|---|---|
| `occupancy_hourly.csv` | oameni pe zonă și oră | sosiri puține după-amiaza, vârf 22-23, plecări după headliner; scenele trag publicul după popularitatea artistului (fiecare zonă atrage oameni proporțional cu capacitatea × atractivitatea (scenele: exp(4.5·(popularitate−1)) cât cântă cineva)); food după orele de masă, bar noaptea; porțile se aglomerează la sosiri/plecări; campingul se golește seara. Main stage sâmbătă la headliner: ~110-120% din capacitate, golden circle ~130%. |
| `weather_hourly.csv` | temperatura pe ore | ciclu zilnic (vârf la 15:00, amplitudine 5°C, medie 26°C); ~30% din zile sunt caniculare (+2-4°C, vârf ≥31°C). |
| `power_hourly.csv` | kW pe zonă și oră | bază pe tip de zonă + kW/persoană + iluminat după 21:00 + vârf de concert la scene (main ~950 kW × (0.6 + 0.4·popularitate)); zgomot 4%. |
| `food_hourly.csv` | porții pe oră (food, bar) | porții = oameni × rată × profil de masă (prânz 13-14, cină 18-20) × (1 + 2.5%/°C peste 25°C), zgomot Poisson. |
| `incidents.csv` | incidente (tip, zonă, oră, severitate) | Poisson: log λ = −4.6 + 0.8·log(1 + oameni/1000) + 4·max(0, ocupare − 0.8) + 0.22·max(0, T − 28) + 0.55·headliner + 0.3·noapte. Tipul depinde de cauză (crowd la supra-aglomerare, heat la caniculă, security noaptea). |
| `procurement.csv` | comenzi (normal și urgență) | comanda normală se face cu 3-5 luni înainte, dimensionată după nevoia ediției trecute; diferența se cumpără în ultima săptămână la 1.9-2.5× preț. **Gardurile sunt planificate sistematic la 45-65% din necesar**: povestea lui Selly, banii pierduți pe garduri luate în grabă. Inflație ~5%/an. |

Calibrarea (`octa_models/calibrate.py`) recuperează coeficienții din aceste fișiere și îi
salvează în `models/artifacts/derived_calib.json`. Regulile de dimensionare a achizițiilor sunt
aceleași în generator și în `derived/procurement.py` (1 m de gard la 55 de oameni (minus barierele deja în planul hărții) peste 80% din
capacitate la scene și porți, 1 toaletă la 100 de oameni, generatoare de 400 kW cu rezervă 20%,
1 echipaj de pază la 1000 de oameni la scene, 1 ambulanță la 10.000 de oameni + 1).

## Harta și programul

Zonele vin din harta reală a twin-ului (`data/map/festival.geojson`, 28 de zone), iar programul
din `data/scenarios/lineup.yaml` (5 scene × 6 sloturi pe seară). Edițiile trecute folosesc aceeași
structură de program, cu popularitate re-trasă pe ediție. `occupancy_hourly.csv` are și coloana
`hour_utc` (cerere twin: `edition,date,hour_utc,zone,people`).
