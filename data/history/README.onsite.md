# Istoric on-site (zilele de festival): tipare puse intenționat

Generat de `models/octa_models/synth_onsite.py` (determinist, seed 2027) din `attendance_daily.csv`,
harta (`data/map/festival.geojson` sau harta de rezervă din `mapdata.py`) și lineup-ul fiecărei
ediții (`mapdata.generate_lineup`). Ore locale 0-23; orele 0-5 sunt după miezul nopții aceleiași
seri de festival. `time` e UTC.

| Fișier | Ce conține | Tipare puse intenționat |
|---|---|---|
| `occupancy_hourly.csv` | oameni pe zonă și oră | sosiri puține după-amiaza, vârf 22-23, plecări după headliner; scenele trag publicul după popularitatea artistului (softmax, temperatură 4); food după orele de masă, bar noaptea; porțile se aglomerează la sosiri/plecări; campingul se golește seara. Main stage sâmbătă la headliner: 120-135% din capacitate. |
| `weather_hourly.csv` | temperatura pe ore | ciclu zilnic (vârf la 15:00, amplitudine 5°C, medie 26°C); ~30% din zile sunt caniculare (+2-4°C, vârf ≥31°C). |
| `power_hourly.csv` | kW pe zonă și oră | bază pe tip de zonă + kW/persoană + iluminat după 21:00 + vârf de concert la scene (main ~950 kW × (0.6 + 0.4·popularitate)); zgomot 4%. |
| `food_hourly.csv` | porții pe oră (food, bar) | porții = oameni × rată × profil de masă (prânz 13-14, cină 18-20) × (1 + 2.5%/°C peste 25°C), zgomot Poisson. |
| `incidents.csv` | incidente (tip, zonă, oră, severitate) | Poisson: log λ = −4.6 + 0.8·log(1 + oameni/1000) + 4·max(0, ocupare − 0.8) + 0.22·max(0, T − 28) + 0.55·headliner + 0.3·noapte. Tipul depinde de cauză (crowd la supra-aglomerare, heat la caniculă, security noaptea). |
| `procurement.csv` | comenzi (normal și urgență) | comanda normală se face cu 3-5 luni înainte, dimensionată după nevoia ediției trecute; diferența se cumpără în ultima săptămână la 1.9-2.5× preț. **Gardurile sunt planificate sistematic la 45-65% din necesar**: povestea lui Selly, banii pierduți pe garduri luate în grabă. Inflație ~5%/an. |

Calibrarea (`octa_models/calibrate.py`) recuperează coeficienții din aceste fișiere și îi
salvează în `models/artifacts/derived_calib.json`. Regulile de dimensionare a achizițiilor sunt
aceleași în generator și în `derived/procurement.py` (1 m de gard la 50 de oameni peste 80% din
capacitate la scene și porți, 1 toaletă la 100 de oameni, generatoare de 400 kW cu rezervă 20%,
1 echipaj de pază la 1000 de oameni la scene, 1 ambulanță la 10.000 de oameni + 1).
