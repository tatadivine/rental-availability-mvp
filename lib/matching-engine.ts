/**
 * Core matching engine.
 *
 * Sources are fetched in bulk and matched locally. The matcher is deliberately
 * conservative about the house number, but tolerant of NYC street-name
 * formatting differences (3 AVENUE vs 3rd Ave, EAST 82ND STREET vs E 82nd St,
 * punctuation, city/ZIP suffixes, etc.).
 */

export type MatchConfidence = "exact" | "high" | "ambiguous" | "none";

export interface PropertyRecord {
  id: string;
  rawAddress: string;
  borough?: string;
  zip?: string;
  bin?: string;
}

export interface NormalizedAddress {
  streetNumber: string;
  streetName: string;
  borough?: string;
  zip?: string;
  unit?: string;
}

export interface ListingCandidate {
  source: string;
  listingUrl: string;
  rawAddress: string;
  unit?: string;
  rent?: number;
  beds?: number;
  baths?: number;
  status: "active" | "unknown";
  discoveredAt: string;
}

export interface MatchResult {
  propertyId: string;
  available: boolean;
  source: string | null;
  listingUrl: string | null;
  confidence: MatchConfidence;
  confidenceScore: number | null;
  reason: string;
  sourcesChecked: string[];
  evidence: ListingCandidate | null;
  lastVerified: string;
}

const STREET_TYPES: Record<string, string> = {
  street: "st", st: "st",
  avenue: "ave", ave: "ave", av: "ave",
  boulevard: "blvd", blvd: "blvd",
  road: "rd", rd: "rd",
  drive: "dr", dr: "dr",
  lane: "ln", ln: "ln",
  parkway: "pkwy", pkwy: "pkwy",
  terrace: "ter", ter: "ter",
  court: "ct", ct: "ct",
  circle: "cir", cir: "cir",
  highway: "hwy", hwy: "hwy",
  expressway: "expy", expy: "expy",
};

const DIRECTIONS: Record<string, string> = {
  north: "n", n: "n", south: "s", s: "s", east: "e", e: "e", west: "w", w: "w",
};

const BOROUGH_ALIASES: Record<string, string> = {
  bronx: "bronx", "the bronx": "bronx",
  brooklyn: "brooklyn", kings: "brooklyn", "kings county": "brooklyn",
  manhattan: "manhattan", "new york": "manhattan", "new york city": "manhattan",
  queens: "queens", "queens county": "queens",
  "staten island": "staten island", richmond: "staten island", "richmond county": "staten island",
};

function canonicalBorough(value?: string): string | undefined {
  if (!value) return undefined;
  const key = value.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  return (BOROUGH_ALIASES[key] ?? key) || undefined;
}

function canonicalToken(token: string): string {
  const ordinal = token.match(/^(\d+)(st|nd|rd|th)$/i);
  if (ordinal) return ordinal[1];
  if (DIRECTIONS[token]) return DIRECTIONS[token];
  if (STREET_TYPES[token]) return STREET_TYPES[token];
  return token;
}

function cleanTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9#\- ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(canonicalToken);
}

/** Extracts the street portion from either a bare address or a full Zillow/StreetEasy address. */
export function normalizeAddress(raw: string, borough?: string, zip?: string): NormalizedAddress {
  const input = String(raw ?? "").trim();
  const commaParts = input.split(",").map((p) => p.trim()).filter(Boolean);
  const first = commaParts[0] ?? input;

  const zipMatch = input.match(/\b(\d{5})(?:-\d{4})?\b/);
  const effectiveZip = zip?.trim() || zipMatch?.[1];

  let streetPart = first;
  let detectedBorough = canonicalBorough(borough);

  // Full address formats often have "street, City, NY ZIP".
  if (!detectedBorough && commaParts.length > 1) {
    detectedBorough = canonicalBorough(commaParts[1]);
  }

  // Bare inputs sometimes contain city/state/ZIP without commas.
  const tokens = cleanTokens(streetPart);
  const streetNumber = tokens[0] ?? "";
  let streetTokens = tokens.slice(1);

  // Remove a unit marker from the street name; units are not part of the building match.
  let unit: string | undefined;
  const unitIdx = streetTokens.findIndex((t) => /^(apt|apartment|unit|#|ste|suite)$/.test(t));
  if (unitIdx >= 0) {
    unit = streetTokens.slice(unitIdx + 1).join(" ") || undefined;
    streetTokens = streetTokens.slice(0, unitIdx);
  } else {
    const hashIdx = streetTokens.findIndex((t) => t.startsWith("#"));
    if (hashIdx >= 0) {
      unit = streetTokens[hashIdx].slice(1) || undefined;
      streetTokens = streetTokens.slice(0, hashIdx);
    }
  }

  return {
    streetNumber: streetNumber.replace(/[^0-9a-z\-]/g, ""),
    streetName: streetTokens.join(" "),
    borough: detectedBorough,
    zip: effectiveZip,
    unit,
  };
}

function tokenSet(value: string): Set<string> {
  return new Set(value.split(" ").filter(Boolean));
}

/** Returns 0-100. House-number mismatch is always disqualifying. */
export function scoreMatch(property: NormalizedAddress, candidate: NormalizedAddress): number {
  if (!property.streetNumber || !candidate.streetNumber) return 0;
  if (property.streetNumber !== candidate.streetNumber) return 0;

  const p = tokenSet(property.streetName);
  const c = tokenSet(candidate.streetName);
  if (!p.size || !c.size) return 0;

  let score = 45; // exact house number
  const intersection = [...p].filter((t) => c.has(t)).length;
  const union = new Set([...p, ...c]).size;
  const overlap = union ? intersection / union : 0;

  if (property.streetName === candidate.streetName) score += 40;
  else if (overlap >= 0.8) score += 32;
  else if (overlap >= 0.6) score += 25;
  else if (overlap >= 0.4) score += 15;
  else return 0;

  if (property.borough && candidate.borough) {
    if (property.borough === candidate.borough) score += 10;
    else return Math.min(score, 59); // wrong borough must never become a high-confidence match
  }

  if (property.zip && candidate.zip) {
    if (property.zip === candidate.zip) score += 5;
    else score -= 3; // ZIP disagreement can happen around boundaries, so don't hard-fail it.
  }

  return Math.max(0, Math.min(100, score));
}

export function classifyConfidence(score: number): MatchConfidence {
  if (score >= 90) return "exact";
  if (score >= 75) return "high";
  if (score >= 55) return "ambiguous";
  return "none";
}

export interface SourceListingIndex {
  sourceName: string;
  listings: Array<{ candidate: ListingCandidate; normalized: NormalizedAddress }>;
}

export function buildListingIndex(sourceName: string, listings: ListingCandidate[]): SourceListingIndex {
  return {
    sourceName,
    listings: listings
      .filter((l) => l.status === "active" && l.rawAddress)
      .map((candidate) => ({ candidate, normalized: normalizeAddress(candidate.rawAddress) })),
  };
}

export interface AmbiguousResolver {
  resolve(
    property: NormalizedAddress,
    candidate: ListingCandidate
  ): Promise<{ match: boolean; confidence: number; reason: string }>;
}

function exactKey(a: NormalizedAddress): string {
  return `${a.streetNumber}|${a.streetName}|${a.borough ?? ""}|${a.zip ?? ""}`;
}

export async function findAvailability(
  property: PropertyRecord,
  sourceIndexes: SourceListingIndex[],
  resolver: AmbiguousResolver,
  directLookup?: { sourceName: string; matches: Map<string, ListingCandidate> }
): Promise<MatchResult> {
  const normalizedProperty = normalizeAddress(property.rawAddress, property.borough, property.zip);
  const sourcesChecked: string[] = [];

  if (directLookup) {
    sourcesChecked.push(directLookup.sourceName);
    const candidate = directLookup.matches.get(property.id);
    if (candidate) {
      return {
        propertyId: property.id,
        available: true,
        source: directLookup.sourceName,
        listingUrl: candidate.listingUrl,
        confidence: "exact",
        confidenceScore: 100,
        reason: `Verified address match on ${directLookup.sourceName}`,
        sourcesChecked,
        evidence: candidate,
        lastVerified: new Date().toISOString(),
      };
    }
  }

  for (const index of sourceIndexes) {
    sourcesChecked.push(index.sourceName);

    // First pass: exact normalized key, then scored fallback.
    const exact = index.listings.find(({ normalized }) => exactKey(normalized) === exactKey(normalizedProperty));
    if (exact) {
      return {
        propertyId: property.id,
        available: true,
        source: index.sourceName,
        listingUrl: exact.candidate.listingUrl,
        confidence: "exact",
        confidenceScore: 100,
        reason: `Exact normalized address match on ${index.sourceName}`,
        sourcesChecked,
        evidence: exact.candidate,
        lastVerified: new Date().toISOString(),
      };
    }

    let bestScore = 0;
    let bestCandidate: ListingCandidate | null = null;
    for (const { candidate, normalized } of index.listings) {
      const score = scoreMatch(normalizedProperty, normalized);
      if (score > bestScore) {
        bestScore = score;
        bestCandidate = candidate;
      }
    }

    if (bestCandidate) {
      const confidence = classifyConfidence(bestScore);
      if (confidence === "exact" || confidence === "high") {
        return {
          propertyId: property.id,
          available: true,
          source: index.sourceName,
          listingUrl: bestCandidate.listingUrl,
          confidence,
          confidenceScore: bestScore,
          reason: `${confidence === "exact" ? "Exact" : "High-confidence"} address match on ${index.sourceName}`,
          sourcesChecked,
          evidence: bestCandidate,
          lastVerified: new Date().toISOString(),
        };
      }

      if (confidence === "ambiguous") {
        const aiResult = await resolver.resolve(normalizedProperty, bestCandidate);
        if (aiResult.match && aiResult.confidence >= 75) {
          return {
            propertyId: property.id,
            available: true,
            source: index.sourceName,
            listingUrl: bestCandidate.listingUrl,
            confidence: "ambiguous",
            confidenceScore: aiResult.confidence,
            reason: aiResult.reason,
            sourcesChecked,
            evidence: bestCandidate,
            lastVerified: new Date().toISOString(),
          };
        }
      }
    }
  }

  return {
    propertyId: property.id,
    available: false,
    source: null,
    listingUrl: null,
    confidence: "none",
    confidenceScore: null,
    reason: sourcesChecked.length ? `No confident active rental match found after checking ${sourcesChecked.join(" and ")}` : "No listing sources were available",
    sourcesChecked,
    evidence: null,
    lastVerified: new Date().toISOString(),
  };
}

export async function runBatch(
  properties: PropertyRecord[],
  sourceIndexes: SourceListingIndex[],
  resolver: AmbiguousResolver,
  concurrency = 30,
  onResult?: (r: MatchResult) => void,
  directLookup?: { sourceName: string; matches: Map<string, ListingCandidate> }
): Promise<MatchResult[]> {
  const results: MatchResult[] = new Array(properties.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= properties.length) return;
      const result = await findAvailability(properties[idx], sourceIndexes, resolver, directLookup);
      results[idx] = result;
      onResult?.(result);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, properties.length)) }, worker));
  return results;
}
