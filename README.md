# Lightweight Trading Chart

Charting-App im TradingView-Stil auf Basis der Open-Source-Library
[TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts) (v5) mit Kursdaten von Yahoo Finance –
inklusive Zeichenwerkzeugen und Indikatoren.

![Stack](https://img.shields.io/badge/stack-Vite%20%2B%20TypeScript%20%2B%20Express-2962ff)

## Features

**Daten**
- Beliebige Yahoo-Symbole: Aktien (`AAPL`, `SAP.DE`), Indizes (`^GSPC`, `^GDAXI`), Krypto (`BTC-USD`), Forex (`EURUSD=X`), Futures (`GC=F`) …
- Symbolsuche mit Autocomplete (einfach irgendwo lostippen)
- Intervalle: 1m, 5m, 15m, 30m, 1H, 4H (aus 1H aggregiert), 1D, 1W, 1M
- Auto-Refresh (Intraday alle 15 s, sonst alle 60 s), Zeitachse in Börsen-Ortszeit

**Chart**
- Candles, Hollow Candles, Heikin Ashi, OHLC-Bars, Line, Area
- Volumen-Overlay, Log-Skala, Screenshot als PNG
- Legende mit OHLC, Veränderung und Indikatorwerten unter dem Fadenkreuz

**Indikatoren** (Parameter + Farben einstellbar, ein-/ausblendbar)
- Overlays: SMA, EMA, WMA, Bollinger Bands, Donchian Channels, VWAP, Supertrend
- Eigene Panes: RSI, MACD, Stochastic, ATR, OBV

**Zeichenwerkzeuge**
- Trendlinie, Ray, Extended Line, Pfeil, Horizontale Linie, Horizontaler Ray, Vertikale Linie
- Paralleler Kanal, Rechteck, Fibonacci-Retracement, Price/Date-Range-Messung, Text, Pinsel (Freihand)
- Auswählen, verschieben, Ankerpunkte ziehen, Farbe/Linienstärke/Stil ändern, löschen
- Magnet-Modus (snapt auf Open/High/Low/Close), „Im Zeichenmodus bleiben“, alle ausblenden
- Undo/Redo, Zeichnungen werden pro Symbol im Browser (localStorage) gespeichert

## Starten

Voraussetzung: Node.js ≥ 18.17

```bash
npm install
npm run dev          # http://localhost:5173 – Frontend + Yahoo-Proxy in einem
```

Produktion:

```bash
npm run build
npm start            # http://localhost:3000 (PORT über Umgebungsvariable änderbar)
```

Ohne Internet / zum Testen gibt es Fake-Daten:

```bash
npm run dev:mock
```

### Deployment

- **Node-Host** (Render, Railway, Fly.io, eigener Server): `npm run build && npm start`
- **Vercel**: Repo importieren – `api/chart.js` und `api/search.js` werden automatisch zu Serverless-Functions,
  das Frontend wird mit `npm run build` gebaut (Output: `dist`).
- **GitHub Pages funktioniert nicht allein**, weil Yahoo keine CORS-Header schickt – die Daten müssen über den kleinen
  Proxy in `server/` laufen.

## Bedienung

| Aktion | Shortcut |
| --- | --- |
| Symbol suchen | einfach Buchstaben tippen |
| Indikatoren öffnen | `/` |
| Trendlinie / Horizontale / Vertikale | `Alt+T` / `Alt+H` / `Alt+V` |
| Rechteck / Fibonacci / Messen / Pinsel | `Alt+R` / `Alt+F` / `Alt+M` / `Alt+B` |
| Zeichnung löschen | `Entf` / `Backspace` |
| Rückgängig / Wiederholen | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Abbrechen / Cursor-Werkzeug | `Esc` |

Linien kann man per Klick-Klick oder per Ziehen erstellen. Doppelklick auf einen Text bearbeitet ihn.

## Projektstruktur

```
server/
  yahoo.js            Yahoo-Finance-Proxy (Chart + Suche), Caching, Mock-Daten
  index.js            Express-Server für Produktion
api/                  Optionale Vercel-Functions (nutzen server/yahoo.js)
src/
  main.ts             App: Chart, Toolbar, Legenden, Dialoge, Live-Refresh
  api.ts              Frontend → /api/*
  indicators/
    calc.ts           Indikator-Mathematik (SMA, EMA, RSI, MACD, …)
    registry.ts       Indikator-Definitionen (Parameter, Farben, Outputs)
    manager.ts        Serien + Panes für aktive Indikatoren
  drawings/
    types.ts          Datenmodell + Werkzeugliste
    geometry.ts       Zeit/Preis → Pixel-Shapes, Hit-Testing
    primitive.ts      Lightweight-Charts-Plugin (Series Primitive), das zeichnet
    manager.ts        Maus/Tastatur-Interaktion, Auswahl, Drag, Undo
```

Zeichnungen werden als Zeit/Preis-Anker gespeichert (nicht als Pixel), deshalb bleiben sie beim Zoomen, Scrollen und
Wechseln des Intervalls an der richtigen Stelle. Punkte rechts vom letzten Bar (in der Zukunft) werden über den
durchschnittlichen Bar-Abstand extrapoliert.

## Hinweise

- Die Yahoo-Endpunkte (`query1.finance.yahoo.com/v8/finance/chart`, `/v1/finance/search`) sind inoffiziell und
  können sich ändern oder gedrosselt werden. Daten nur für private/Lernzwecke verwenden – siehe Yahoos Nutzungsbedingungen.
- Intraday-Historie ist von Yahoo begrenzt: 1m ≈ 7 Tage, 5m–30m ≈ 60 Tage, 1H/4H ≈ 2 Jahre.
- Lightweight Charts™ steht unter Apache 2.0 und verlangt einen Hinweis auf TradingView – das Logo unten links im Chart
  erfüllt das, bitte nicht entfernen.

## Lizenz

MIT – siehe [LICENSE](LICENSE). Lightweight Charts™ © TradingView, Inc. (Apache 2.0).
