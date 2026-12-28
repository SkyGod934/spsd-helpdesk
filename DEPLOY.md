# Jak nahrát Helpdesk zdarma na internet (Render.com)

Nejjednodušší způsob, jak získat veřejnou adresu (např. `https://spsd-helpdesk.onrender.com`), kterou můžeš rovnou poslat učiteli — **zdarma a bez platební karty**.

---

## Postup krok za krokem (cca 5 minut)

### 1. Nahraj složku na GitHub
1. Přihlas se na [github.com](https://github.com) a klikni na **New repository** (např. název `spsd-helpdesk`, může být *Public* i *Private*).
2. Nahraj obsah složky `spsd-helpdesk` (přes tlačítko **uploading an existing file** na webu GitHubu, nebo přes Git).
   - **Důležité:** Nenahrávej složku `node_modules` ani `data` (Git je automaticky ignoruje díky `.gitignore`).

### 2. Spusť zdarma na Render.com
1. Otevři [render.com](https://render.com) a přihlas se přes svůj **GitHub účet** (není potřeba platební karta).
2. Klikni vpravo nahoře na **+ New** → **Web Service** *(nebo **Blueprint**, protože projekt už obsahuje soubor `render.yaml`)*.
3. Vyber své repozitář `spsd-helpdesk` a zkontroluj nastavení:
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** `Free`
4. Klikni na **Create Web Service** a počkej cca 1–2 minuty, než se web sestaví.
5. Nahoře se objeví tvoje živá adresa `https://spsd-helpdesk-xxxx.onrender.com` — tu rovnou pošli učiteli!

---

## Co vědět o bezplatném tarifu Render
- **Přihlášení pro učitele:**
  - Portál pro učitele i chat fungují rovnou bez přihlášení.
  - Do sekce **Administrace** se přihlásí jako `admin` / `admin123` (nebo účtem, který mu předem přidáš).
- **Uspávání na Free tarifu:** Pokud na web 15 minut nikdo neklikne, Render server uspí a při dalším otevření mu trvá asi 20–40 sekund, než se probudí. Pak už jede bleskově.
- **Reálný e-mail (volitelné):** Kdybyste později chtěli skutečné odesílání e-mailů, stačí v Renderu v záložce **Environment** doplnit proměnné `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (a případně `IMAP_*`).
