/**
 * Automatické přiřazování (Auto-Routing) tiketů k řešitelům.
 * Normalizuje českou diakritiku, boduje shody v předmětu (2x váha) a popisu (1x váha),
 * a při nepřítomnosti hlavního řešitele automaticky přesměruje na záložního řešitele.
 */

function normalizeCzech(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Kontroluje výskyt klíčového slova v normalizovaném textu bez falešných shod uvnitř jiných slov.
 * - Krátká slova (<= 3 znaky, např. "ip", "pc", "lan", "sit", "mys") musí stát jako samostatné slovo.
 * - Delší slova (>= 4 znaky) musí začínat na hranici slova (umožní české skloňování, např. "tisk" → "tiskárnou").
 */
function matchesKeyword(normalizedText, normalizedKeyword) {
  if (!normalizedText || !normalizedKeyword) return false;
  const escaped = escapeRegExp(normalizedKeyword);
  const pattern =
    normalizedKeyword.length <= 3
      ? new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`)
      : new RegExp(`(?:^|[^a-z0-9])${escaped}`);
  return pattern.test(normalizedText);
}

function pickAvailableAssignee(db, category) {
  const employees = Array.isArray(db.employees) ? db.employees : [];
  const primary = employees.find((e) => e.id === category?.assigneeId);
  const backup = employees.find((e) => e.id === category?.backupAssigneeId);

  if (primary && !primary.outOfOffice) {
    return { employee: primary, usedBackup: false, primaryName: primary.name };
  }
  if (backup && !backup.outOfOffice) {
    return {
      employee: backup,
      usedBackup: true,
      primaryName: primary ? primary.name : 'hlavní řešitel',
    };
  }
  const anyAvailable = employees.find((e) => !e.outOfOffice);
  if (anyAvailable) {
    return {
      employee: anyAvailable,
      usedBackup: true,
      primaryName: primary ? primary.name : 'hlavní řešitel',
    };
  }
  const fallback = primary || backup || employees[0] || {
    id: 0,
    name: 'Nepřiřazeno',
    role: 'Dispečink',
    email: '',
    initials: '??',
    color: '#64748b',
  };
  return { employee: fallback, usedBackup: false, primaryName: fallback.name || '' };
}

function routeTicket(db, { title = '', description = '', categoryId = null }) {
  const categories = Array.isArray(db.categories) ? db.categories : [];
  const defaultCategory =
    categories.find((c) => c.isDefault) ||
    categories[categories.length - 1] || {
      id: 0,
      name: 'Ostatní / Dispečink IT',
      assigneeId: null,
      backupAssigneeId: null,
      keywords: [],
    };

  // 1. Pokud učitel ručně vybral konkrétní kategorii
  if (categoryId && String(categoryId) !== 'auto') {
    const manualCat = categories.find((c) => Number(c.id) === Number(categoryId));
    if (manualCat) {
      const pick = pickAvailableAssignee(db, manualCat);
      const reason = pick.usedBackup
        ? `Vybrána kategorie „${manualCat.name}“ – ${pick.primaryName} je mimo kancelář, proto přesměrováno na záložního řešitele ${pick.employee.name}`
        : `Vybrána kategorie „${manualCat.name}“ → přiřazeno řešiteli ${pick.employee.name}`;
      return {
        category: manualCat,
        assignee: pick.employee,
        matchedKeywords: [],
        confidence: 100,
        usedBackup: pick.usedBackup,
        reason,
      };
    }
  }

  // 2. Automatické rozpoznání podle klíčových slov v předmětu a popisu
  const normTitle = normalizeCzech(title);
  const normDesc = normalizeCzech(description);

  let bestCategory = null;
  let bestScore = 0;
  let bestMatches = [];

  for (const cat of categories) {
    if (!Array.isArray(cat.keywords) || cat.keywords.length === 0) continue;

    let score = 0;
    const matched = [];

    for (const rawKw of cat.keywords) {
      const kw = normalizeCzech(rawKw).trim();
      if (!kw) continue;

      const inTitle = matchesKeyword(normTitle, kw);
      const inDesc = matchesKeyword(normDesc, kw);

      if (inTitle || inDesc) {
        matched.push(String(rawKw).trim());
        score += (inTitle ? 2 : 0) + (inDesc ? 1 : 0);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestCategory = cat;
      bestMatches = matched;
    }
  }

  if (bestCategory && bestScore > 0) {
    const pick = pickAvailableAssignee(db, bestCategory);
    const confidence = Math.min(99, 60 + bestScore * 12);
    const kwList = bestMatches.slice(0, 5).join(', ');
    const reason = pick.usedBackup
      ? `Automaticky rozpoznána klíčová slova (${kwList}) → kategorie „${bestCategory.name}“. ${pick.primaryName} má dovolenou, přesměrováno na záložního řešitele ${pick.employee.name}`
      : `Automaticky rozpoznána klíčová slova: ${kwList}`;

    return {
      category: bestCategory,
      assignee: pick.employee,
      matchedKeywords: bestMatches,
      confidence,
      usedBackup: pick.usedBackup,
      reason,
    };
  }

  // 3. Fallback na výchozí dispečink
  const pick = pickAvailableAssignee(db, defaultCategory);
  return {
    category: defaultCategory,
    assignee: pick.employee,
    matchedKeywords: [],
    confidence: 35,
    usedBackup: pick.usedBackup,
    reason: `Nebyla rozpoznána žádná specifická klíčová slova – přiřazeno na „${defaultCategory.name}“ (${pick.employee.name})`,
  };
}

module.exports = {
  routeTicket,
  normalizeCzech,
};
