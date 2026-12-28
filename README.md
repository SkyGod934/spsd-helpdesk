# Školní Helpdesk – SPŠ dopravní Motol

Webový helpdesk systém pro školy s **automatickým přiřazováním požadavků podle tématu/klíčových slov**, **chatem v každém tiketu** a **obousměrnou komunikací přes e-mail** (včetně vestavěného simulátoru pro okamžité předvedení bez nutnosti nastavovat poštovní server).

## Hlavní funkce
- **Portál pro učitele:** Zadání problému (učebna, předmět, popis, priorita) s živým náhledem automatického zařazení k vhodnému zaměstnanci.
- **Automatické směrování (Auto-Routing):** Rozpoznává česká klíčová slova i bez diakritiky, vyhodnocuje prioritu v předmětu a textu, a při dovolené řešitele automaticky přesměruje tiket na jeho záložního kolegu.
- **Komunikace v tiketu (Chat):** Učitel i řešitel vidí přehlednou historii zpráv, mění stavy (*Nový, V řešení, Čeká na učitele, Vyřešeno*) a vidí, které zprávy přišly přes web a které přes e-mail.
- **Obousměrná e-mailová brána:**
  - Každý tiket má v předmětu identifikátor `[Tiket #ID]`.
  - Odpověď řešitele se automaticky pošle učiteli na e-mail.
  - Odpověď učitele z e-mailu se automaticky ořízne od staré citace a připíše do chatu správného tiketu.
  - Nový e-mail bez `[Tiket #ID]` automaticky založí nový tiket a přiřadí řešitele.
  - **Bez zadání SMTP/IMAP** funguje plnohodnotný vestavěný **E-mailový simulátor** přímo v aplikaci.

## Přihlášení administrátora
- V sekci **Administrace** (nebo tlačítkem *Přihlásit se jako Admin* v levém menu) se přihlásíš jako administrátor.
- **Výchozí účet:** uživatel `admin`, heslo `admin123`.
- Administrátor může:
  - **přidávat a odebírat další administrátory** a měnit jejich hesla,
  - **přidávat, upravovat a mazat zaměstnance (řešitele)** i přepínat jejich dovolenou,
  - **upravovat a přidávat pravidla automatického směrování** (kategorie a klíčová slova),
  - **upravovat název školy a e-mail podpory** přímo z webu a mazat tikety.

## Jak aplikaci spustit
1. Na Windows stačí **dvakrát kliknout na soubor `START.bat`**.
2. Při prvním spuštění se automaticky nainstalují knihovny (`npm install`) a otevře se prohlížeč na adrese `http://localhost:3000`.

*(Ruční spuštění v terminálu: `npm install` a pak `node server.js`.)*

## Jak připojit reálný školní e-mail (volitelné)
1. Zkopíruj soubor `.env.example` jako `.env`.
2. Vyplň údaje pro `SMTP_*` (odesílání) a případně `IMAP_*` (automatické čtení odpovědí z e-mailu).
3. Restartuj server – aplikace automaticky přepne ze simulace na skutečné odesílání a příjem pošty.
