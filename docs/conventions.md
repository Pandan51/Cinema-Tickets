## Konvence

- Jazyk kódu a identifikátorů: angličtina. Komentáře a commit messages klidně anglicky.
- Env proměnné přes `.env` + validace (`@nestjs/config` s Joi/zod schématem).
- Nikdy necommitovat secrets.

### Commit konvence (Conventional Commits)

Tvar:

```
<typ>(<scope>): <předmět>        ← ≤ ~50 znaků, rozkazovací způsob, malé písmeno, bez tečky
                                  ← prázdný řádek (když je body)
<body: PROČ + kontext, ~72/řádek> ← jen u netriviálních změn
                                  ← prázdný řádek
<footer: BREAKING CHANGE:, #123>  ← volitelné
```

- **typy:** `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `perf`, `ci`, `build`, `style`.
- **scope:** oblast (`inventory`, `redis`, `config`) — nepovinný.
- **rozkazovací způsob:** `add`, ne `added`/`adds`. Test: „This commit will \_\_\_".
- **předmět a diff říkají CO; body říká PROČ.** Do body: rationale, trade-off, důsledky, jak ověřeno. Vynech: převyprávění diffu, samozřejmosti, „myslím/asi".
- **atomicita:** jedno logické „proč" na commit. Slovo „a"/„also"/„updated X, added Y" v předmětu = signál, že to mají být dva commity.

**Jak mě u commitů vést (od 2026-08-04):** message **píšeš ty, hotovou** — žádný
kvíz na strukturu, žádná místa k doplnění. Konvence výš platí dál, ale je to tvoje
práce, ne moje cvičení. Na konci hotového kusu práce dodej příkaz ke spuštění
(`! git commit -m "..."`), body pod ním, když ho změna zaslouží. Spouštím ho já.
Když řeknu „commitni", uděláš to sám.
