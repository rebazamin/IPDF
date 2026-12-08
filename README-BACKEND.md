# IPDF Studio – backend (Electron main, preload, IPC)

## Native værktøjer

Appen virker uden dem. Fletning og komprimering bruger så pdf-lib, og kryptering og OCR slås fra via `getCapabilities()`.

| Værktøj | Bruges til | Krav | Windows | macOS | Linux (Debian/Ubuntu) |
| --- | --- | --- | --- | --- | --- |
| QPDF | Komprimering (low/medium/high), AES-256-kryptering | 11.7 eller nyere til kryptering | Installer fra github.com/qpdf/qpdf/releases | `brew install qpdf` | `apt install qpdf` |
| OCRmyPDF | OCR | – | `pip install ocrmypdf` (kræver Python) | `brew install ocrmypdf` | `apt install ocrmypdf` |
| Tesseract + sprogpakker | OCR-motor | Én pakke pr. valgt sprog | UB Mannheim-installer, vælg sprogene | `brew install tesseract tesseract-lang` | `apt install tesseract-ocr tesseract-ocr-dan tesseract-ocr-swe` |
| Ghostscript | Bruges af OCRmyPDF | – | Installeren fra ghostscript.com | følger med `ocrmypdf` | følger med `ocrmypdf` |

Main finder værktøjerne i disse mapper: `<resources>/bin`, `PATH`, `/opt/homebrew/bin`, `/usr/local/bin` og `/opt/local/bin`. På Windows søges der også i `Program Files\qpdf*\bin`, `Program Files\Tesseract-OCR` og `Program Files\gs\*\bin`. Samme mapper sendes med i `PATH` til børneprocesser, så OCRmyPDF kan finde Tesseract og Ghostscript, også når appen startes fra Finder. Værktøjerne findes én gang ved opstart, så appen skal genstartes efter en installation.

## Ændringer i denne runde

- **Gem og Gem som** skriver præcis de bytes, frontenden sender. Skrivningen sker til en midlertidig fil med `fsync` og bliver derefter omdøbt over den gamle. Fejler et trin, er den eksisterende fil urørt, og den midlertidige fil bliver fjernet. Filrettigheder bevares, og et symlink følges. Fil-dialogerne starter i den sidst brugte mappe.
- **Progress ved alle udfald.** Alle fire operationer går gennem én fælles indgang (`handleOperation`). Også valideringsfejl og manglende værktøjer sender en `failed`-hændelse med samme `taskId` som resultatet. Før returnerede de uden progress.
- **Komprimering.** På niveau medium genkomprimeres der nu på niveau 9 i stedet for 6, fordi niveau 6 gav en større fil end kilden. Fejler QPDF på en fil, bruges pdf-lib i stedet, og beskeden viser de faktiske størrelser før og efter.
- **OCR.** Tesseract og dens installerede sprog bliver fundet, og `canRunOcr` kræver nu både OCRmyPDF og Tesseract. Mangler et valgt sprog, får brugeren en dansk fejl, der nævner sproget, før noget køres. Fejlen bliver også genkendt i OCRmyPDF's eget output.
- **Renderer serveres fra `app://renderer/`** i stedet for `file://`, så pdf.js' fetch, module worker, cmaps, fonts og wasm samt CSP `'self'` opfører sig som i browseren. Der er beskyttelse mod sti-traversering, og IPC-afsender og navigation kontrolleres mod denne oprindelse.
- **CI og røgtest.** `src/main/smoke-test.ts` starter den byggede app i et rigtigt vindue og kontrollerer den. CI installerer de native værktøjer og kører alle tests, før installationsfilerne bygges.
- Uændret: contextIsolation, sandbox, validering af IPC-input, at stier kun godkendes via dialog, at værktøjer startes uden shell, og at adgangskoder kun findes i en midlertidig argumentfil med rettighed 0600, som slettes igen.

## Test

Kør `npm run test:backend`. Testen bundler `src/main`, laver testfiler og kører main-handlerne med rigtige filer og de værktøjer, der er installeret. Electron er en testdobbelt (`tests/backend/electron-stub.cjs`), som styrer dialogsvar og fanger IPC og progress.

### Verificeret med rigtige filer og rigtige værktøjer (QPDF 11.9, Tesseract 5.3, Linux)

| Område | Resultat |
| --- | --- |
| Åbn | Annullering, ikke-PDF, fil over 1 GB (afvist uden at blive læst), manglende fil, gyldig fil med præcise bytes. Ved flere filer rapporteres de ugyldige enkeltvis. |
| Gem og Gem som | Ikke-godkendt sti afvises. Præcise bytes skrives. Ikke-PDF-data afvises. Simuleret diskfejl bevarer den gamle fil og efterlader ingen midlertidig fil. Gem som returnerer den faktiske sti og tilføjer `.pdf`. Den nye sti godkendes. Rettigheder bevares. |
| Flet | Rækkefølgen C, B, A bevares og er kontrolleret med tekstudtræk. Sti uden godkendelse afvises. Valideringsfejl giver `failed`-progress. |
| Komprimer | Billedtung PDF på 2,6 MB: low 2 720 730 B, medium 2 708 946 B, high 78 609 B. Uden QPDF bruges pdf-lib. En beskadiget PDF giver en fejl uden crash. |
| Kryptér | Filen kan ikke åbnes uden kode eller med forkert kode. Den åbner med brugerkoden, AES-256 R6. Ejerkoden genkendes. Alle rettigheder i `PdfPermissions` er kontrolleret med `qpdf --show-encryption`, og pdf.js åbner kun med den korrekte kode. Tom brugerkode giver en fil, der kan åbnes, men med låste rettigheder. Adgangskoder optræder ikke i logs. Linjeskift i en kode afvises. |
| OCR | Manglende sprog giver en forståelig fejl og `failed`-progress. |
| Generelt | `taskId` bevares i resultat og progress. Midlertidige mapper ryddes efter både succes og fejl. Ikke-betroede afsendere og iframes afvises. `app://` serverer index.html og afviser traversering og fremmede værter. |

### Rigtig frontend og rigtig main-kode i Chromium (Electron-transporten er en testdobbelt)

Frontendens produktionskode blev bundlet og kørt i Chromium. `window.electronAPI` sendte kaldene videre til de rigtige main-handlere via Playwright, og dialogerne var styret af testen. Alle 23 kontroller bestod:

- **Rediger og Gem som.** Åbn A.pdf, tegn en annotation, rotér side 2, slet side 3 og vælg Gem som. Den genåbnede fil har 2 sider, side 2 er roteret 90°, og annotationen er med (21 → 34 tegneoperationer). Originalfilen er urørt.
- **Bortredigering.** Bortredigér CPR-linjen og gem. Hverken tekstudtræk eller de rå bytes indeholder CPR-nummeret. Det bekræfter, at backenden skriver frontendens eksporterede bytes og ikke originalen.
- **Beskyttelse.** Beskyt dokumentet og vælg Gem (via dialog), rotér side 1 og gem igen uden dialog. Den seneste fil kræver stadig kode, er AES-256 og indeholder rotationen.
- **Faneskift.** Komprimering i fane A med 2,5 sekunders kunstig forsinkelse, mens fane B er aktiv. Der er ét `taskId` hele vejen (queued → reading → done). Fane B er urørt, og fane A fik resultatet.
- **Konsol.** Ingen fejl i browserkonsollen.

Testen bruger Playwright og et midlertidigt zustand-shim, fordi pakkerne ikke kunne installeres i agent-miljøet, og ligger derfor ikke i repoet.

### Verificeret i CI med rigtige pakker, rigtig OCRmyPDF og rigtig Electron

Hvert push til `main` og `feat/**` kører jobbet **Verify** på Ubuntu 24.04 med Electron 38.8.6, QPDF 11.9.0, OCRmyPDF 15.2 og Tesseract med dansk og engelsk (`.github/workflows/build.yml`):

| Trin | Resultat (kørsel 48066595680) |
| --- | --- |
| `npm ci`, `npm run typecheck`, `npm run build:web`, `npm run build` | Bestået med de rigtige typer og pakker |
| `npm run test:backend` | 41/41. Ved OCR med dansk og engelsk samt deskew gennem rigtig OCRmyPDF bliver den scannede side søgbar. |
| Røgtest i et rigtigt Electron-vindue under Xvfb (`IPDF_SMOKE_TEST=1`) | Bestået. Renderer indlæses fra `app://renderer/`, og preload og IPC svarer. pdf.js' hjælpefiler hentes, og en rigtig PDF åbnes via træk og slip og tegnes med canvas og tekstlag. |
| Installationsfiler | Windows `.exe` (NSIS) og macOS `.dmg` (arm64 + x64) bygget og uploadet som artefakter |

`package-lock.json` er genereret i CI og committet, så alle builds bruger de samme versioner.

## Mangler

- **Manuel test af installationsfilerne** på en rigtig Windows- og Mac-maskine: åbn en fil og vælg Gem som i native dialoger, og prøv OCR med OCRmyPDF installeret. CI dækker Linux.
- **macOS:** Appen er ikke kodesigneret. Ved første start skal man højreklikke og vælge Åbn, eller køre `xattr -cr "/Applications/PDF Editor.app"`.

## Kendte begrænsninger

- Fletning bruger rækkefølgen fra fil-dialogen. Brugeren kan endnu ikke ændre rækkefølgen i UI'et.
- OCR kører med `--skip-text`, så sider, der allerede har tekst, springes over.
- Krypterede kildefiler kan ikke åbnes, fordi frontenden endnu ikke har en dialog til adgangskode.
