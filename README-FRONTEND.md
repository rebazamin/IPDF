# IPDF Studio – frontendoverdragelse

Udpak ZIP-filen i roden af `rebazamin/IPDF` på `feat/ipdf-studio-ui`. Grundlaget er commit `93b451bb46879901eaa2d16f49ddb809404771fe`. Kør `npm install`, `npm run typecheck` og `npm run dev` fra repoets rod. Leverancen bruger de eksisterende afhængigheder.

## Brug og eksport

- Tegn eller træk på en side. Tekst åbner en editor, og Billede åbner en PNG/JPEG-vælger. Markér flytter en annotation, og hjørnehåndtaget skalerer den. Dobbeltklik redigerer tekst eller skifter et afkrydsningsfelt. Delete sletter den valgte annotation. Docken og Ctrl/Cmd+Z samt Shift+Ctrl/Cmd+Z styrer historikken pr. fane.
- Gem og Gem som eksporterer den valgte revision. Gentagen gemning bruger samme kilde, så rotation og annotationer kun anvendes én gang. Formularfelter oprettet i editoren brændes ind med deres viste værdi. Tekst med tegn uden for standardfonten bevarer sit udseende som et billedstempel.
- **Bortredigering gælder den eksporterede fil.** Hvis dokumentet indeholder en bortredigering, bygger eksporten en ny PDF af alle bevarede sider. Maskerne skrives som uigennemsigtige sorte pixels, efter at alle annotationer er tegnet. Det forhindrer, at en delt originalressource, vedhæftning eller et gammelt tekstlag følger med. Hele eksporten mister herved søgbar tekst, vektorer og interaktive felter. Opløsningen er op til 216 dpi med højst 16 megapixels og 8192 pixels pr. led. Gem som bevarer kildefilen. I den åbne fane kan bortredigeringen stadig fortrydes.

## Testet

| Område | Resultat |
| --- | --- |
| Byg og opstart | Typecheck, udviklingsserver, web-build og Electron-build bestået. Prøvet med Node 24, PDF.js 5.7.284 og pdf-lib 1.17.1. |
| Browser | Chromium 140 og 145. Åbn, træk og slip, faneskift, alle ni værktøjer, flyt, skalér, slet, historik, Gem og Gem som. Synlige sider fik canvas og tekstlag, og miniaturer blev genbrugt fra cachen. |
| PDF | Rotation, slettede sider, fletning, komprimering, forskudte MediaBox- og CropBox-originer, UserUnit, zoom og DPR. Bortredigering blev kontrolleret ved tekstudtræk og inspektion af de dekomprimerede billedpixels. |
| Platform | Gem til kendt sti, annullering, skrivefejl, krypteret output og forsinket OCR blev testet med en testdobbelt for platform-API’et. |
| Bygget renderer | Produktionsbuildet åbnede PDF og viste tekstlag via både HTTP og den byggede Electron-renderers lokale HTML i Chromium. |

Kør bortredigeringstesten i udviklingsserverens browserkonsol med følgende kommando.

```js
await (await import('/engines/__tests__/redaction.ts')).checkRedaction()
```

## Mangler native kontrol

Kør Åbn, Gem, Gem som, kodeordsbeskyttelse med QPDF og OCR med OCRmyPDF gennem den installerede Electron-app. Kontrollér også åbning af den beskyttede fil med den valgte kode. Testmiljøet tillod ikke den lokale socket, som Electron bruger ved opstart. Krypterede kildefiler har endnu ingen kodeordsdialog i editoren.
