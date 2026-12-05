/**
 * Minimal CSV reader: handles quoted fields, escaped quotes, CRLF and a
 * trailing newline. No dependency, no surprises.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };

  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    if (quoted) {
      if (char === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += char;
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      pushField();
    } else if (char === "\n") {
      pushRow();
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length) pushRow();

  return rows;
}

export type LeadRow = {
  name: string;
  email: string;
  company: string;
  role: string;
  domain: string;
  city: string;
  sector: string;
};

const ALIASES: Record<keyof LeadRow, string[]> = {
  name: ["name", "full name", "founder", "founder name", "person", "contact"],
  email: ["email", "e-mail", "email address", "work email", "mail"],
  company: ["company", "startup", "organisation", "organization", "firm"],
  role: ["role", "title", "job title", "position", "designation"],
  domain: ["domain", "website", "site", "url", "company website"],
  city: ["city", "location", "hq", "base"],
  sector: ["sector", "industry", "category", "vertical"],
};

const normalise = (s: string) => s.trim().toLowerCase().replace(/[_-]+/g, " ");

export function mapLeads(rows: string[][]): { leads: LeadRow[]; header: string[]; unmapped: string[] } {
  if (!rows.length) return { leads: [], header: [], unmapped: [] };
  const header = rows[0].map((h) => h.trim());
  const index: Partial<Record<keyof LeadRow, number>> = {};

  header.forEach((raw, i) => {
    const key = normalise(raw);
    for (const [field, names] of Object.entries(ALIASES) as [keyof LeadRow, string[]][]) {
      if (names.includes(key) && index[field] === undefined) index[field] = i;
    }
  });

  const leads: LeadRow[] = [];
  for (const row of rows.slice(1)) {
    const get = (field: keyof LeadRow) => {
      const i = index[field];
      return i === undefined ? "" : (row[i] ?? "").trim();
    };
    const name = get("name");
    const email = get("email");
    if (!name && !email) continue;
    leads.push({
      name: name || email.split("@")[0],
      email,
      company: get("company"),
      role: get("role"),
      domain: get("domain"),
      city: get("city"),
      sector: get("sector"),
    });
  }

  const recognised = new Set(Object.keys(index));
  const unmapped = header.filter((h) => {
    const key = normalise(h);
    return !Object.values(ALIASES).some((names) => names.includes(key));
  });

  return { leads, header: header.filter((h) => recognised.has(normalise(h))), unmapped };
}
