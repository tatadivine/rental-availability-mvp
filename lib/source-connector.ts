/**
 * Listing source connectors.
 *
 * Zillow is a BULK borough/search-URL source. This is intentional: the
 * supplied Zillow Actor output is a property-search schema with fields such
 * as zpid, propertyUrl, listingAddress, listingStatus, listingPrice,
 * datePosted, onMarketDate and listingPriceHistory. It is not safe to treat
 * a returned row as the result for the input address at the same array index.
 *
 * StreetEasy is the independent fallback source. If Zillow fails, StreetEasy
 * is still fetched and matched; a source outage never turns the whole run
 * into zero availability.
 */

import type { ListingCandidate, PropertyRecord, NormalizedAddress } from "./matching-engine";
import { normalizeAddress, scoreMatch } from "./matching-engine";

export interface BulkSourceConnector {
  name: string;
  fetchListings(boroughs: string[]): Promise<ListingCandidate[]>;
}

export interface DirectLookupConnector {
  name: string;
  lookupProperties(properties: PropertyRecord[]): Promise<Map<string, ListingCandidate>>;
}

export interface SourceFetchStats {
  source: string;
  requested: number;
  returned: number;
  active: number;
  failed: number;
}

export function createMockConnector(name: string, listingsPerBorough = 30): BulkSourceConnector {
  return {
    name,
    async fetchListings(boroughs) {
      const listings: ListingCandidate[] = [];
      for (const borough of boroughs) {
        for (let i = 0; i < listingsPerBorough; i++) {
          const streetNum = 100 + i * 17;
          listings.push({
            source: name,
            listingUrl: `https://example.com/${name.toLowerCase()}/${borough.toLowerCase()}/${streetNum}`,
            rawAddress: `${streetNum} Sample St, ${borough}`,
            rent: 1800 + (i % 12) * 175,
            beds: 1 + (i % 3),
            baths: 1,
            status: "active",
            discoveredAt: new Date().toISOString(),
          });
        }
      }
      return listings;
    },
  };
}

// ---------------------------------------------------------------------------
// Zillow
// ---------------------------------------------------------------------------

export const ZILLOW_BOROUGH_URLS: Record<string, string> = {
  BRONX: "https://www.zillow.com/bronx-new-york-ny/rentals/?searchQueryState=%7B%22isMapVisible%22%3Atrue%2C%22mapBounds%22%3A%7B%22north%22%3A40.916025943002616%2C%22south%22%3A40.78461958852864%2C%22east%22%3A-73.7570876791992%2C%22west%22%3A-73.94179532080076%7D%2C%22filterState%22%3A%7B%22fr%22%3A%7B%22value%22%3Atrue%7D%2C%22fsba%22%3A%7B%22value%22%3Afalse%7D%2C%22fsbo%22%3A%7B%22value%22%3Afalse%7D%2C%22nc%22%3A%7B%22value%22%3Afalse%7D%2C%22cmsn%22%3A%7B%22value%22%3Afalse%7D%2C%22auc%22%3A%7B%22value%22%3Afalse%7D%2C%22fore%22%3A%7B%22value%22%3Afalse%7D%7D%2C%22isListVisible%22%3Atrue%2C%22mapZoom%22%3A12%2C%22usersSearchTerm%22%3A%22Bronx%2C%20New%20York%2C%20NY%22%2C%22regionSelection%22%3A%5B%7B%22regionId%22%3A17182%2C%22regionType%22%3A17%7D%5D%7D",
  BROOKLYN: "https://www.zillow.com/brooklyn-new-york-ny/rentals/?searchQueryState=%7B%22isMapVisible%22%3Atrue%2C%22mapBounds%22%3A%7B%22north%22%3A40.78670430635088%2C%22south%22%3A40.52311848234917%2C%22east%22%3A-73.75300735839842%2C%22west%22%3A-74.12242264160155%7D%2C%22filterState%22%3A%7B%22fr%22%3A%7B%22value%22%3Atrue%7D%2C%22fsba%22%3A%7B%22value%22%3Afalse%7D%2C%22fsbo%22%3A%7B%22value%22%3Afalse%7D%2C%22nc%22%3A%7B%22value%22%3Afalse%7D%2C%22cmsn%22%3A%7B%22value%22%3Afalse%7D%2C%22auc%22%3A%7B%22value%22%3Afalse%7D%2C%22fore%22%3A%7B%22value%22%3Afalse%7D%7D%2C%22isListVisible%22%3Atrue%2C%22mapZoom%22%3A11%2C%22curatedCollection%22%3Anull%2C%22usersSearchTerm%22%3A%22Brooklyn%2C%20New%20York%2C%20NY%22%2C%22regionSelection%22%3A%5B%7B%22regionId%22%3A37607%2C%22regionType%22%3A17%7D%5D%7D",
  MANHATTAN: "https://www.zillow.com/manhattan-new-york-ny/rentals/?searchQueryState=%7B%22isMapVisible%22%3Atrue%2C%22mapBounds%22%3A%7B%22north%22%3A40.91219345911497%2C%22south%22%3A40.64910502390214%2C%22east%22%3A-73.79411485839842%2C%22west%22%3A-74.16353014160154%7D%2C%22filterState%22%3A%7B%22fr%22%3A%7B%22value%22%3Atrue%7D%2C%22fsba%22%3A%7B%22value%22%3Afalse%7D%2C%22fsbo%22%3A%7B%22value%22%3Afalse%7D%2C%22nc%22%3A%7B%22value%22%3Afalse%7D%2C%22cmsn%22%3A%7B%22value%22%3Afalse%7D%2C%22auc%22%3A%7B%22value%22%3Afalse%7D%2C%22fore%22%3A%7B%22value%22%3Afalse%7D%7D%2C%22isListVisible%22%3Atrue%2C%22mapZoom%22%3A11%2C%22curatedCollection%22%3Anull%2C%22usersSearchTerm%22%3A%22Manhattan%2C%20New%20York%2C%20NY%22%2C%22regionSelection%22%3A%5B%7B%22regionId%22%3A12530%2C%22regionType%22%3A17%7D%5D%7D",
  QUEENS: "https://www.zillow.com/queens-new-york-ny/rentals/?searchQueryState=%7B%22isMapVisible%22%3Atrue%2C%22mapBounds%22%3A%7B%22north%22%3A40.80297226749389%2C%22south%22%3A40.539450851474676%2C%22east%22%3A-73.64674435839845%2C%22west%22%3A-74.01615964160158%7D%2C%22filterState%22%3A%7B%22fr%22%3A%7B%22value%22%3Atrue%7D%2C%22fsba%22%3A%7B%22value%22%3Afalse%7D%2C%22fsbo%22%3A%7B%22value%22%3Afalse%7D%2C%22nc%22%3A%7B%22value%22%3Afalse%7D%2C%22cmsn%22%3A%7B%22value%22%3Afalse%7D%2C%22auc%22%3A%7B%22value%22%3Afalse%7D%2C%22fore%22%3A%7B%22value%22%3Afalse%7D%7D%2C%22isListVisible%22%3Atrue%2C%22mapZoom%22%3A11%2C%22curatedCollection%22%3Anull%2C%22usersSearchTerm%22%3A%22Queens%2C%20New%20York%2C%20NY%22%2C%22regionSelection%22%3A%5B%7B%22regionId%22%3A270915%2C%22regionType%22%3A17%7D%5D%7D",
  "STATEN ISLAND": "https://www.zillow.com/staten-island-new-york-ny/rentals/?searchQueryState=%7B%22isMapVisible%22%3Atrue%2C%22mapBounds%22%3A%7B%22north%22%3A40.70424511419118%2C%22south%22%3A40.440333147293366%2C%22east%22%3A-73.96923935839843%2C%22west%22%3A-74.33865464160155%7D%2C%22filterState%22%3A%7B%22fr%22%3A%7B%22value%22%3Atrue%7D%2C%22fsba%22%3A%7B%22value%22%3Afalse%7D%2C%22fsbo%22%3A%7B%22value%22%3Afalse%7D%2C%22nc%22%3A%7B%22value%22%3Afalse%7D%2C%22cmsn%22%3A%7B%22value%22%3Afalse%7D%2C%22auc%22%3A%7B%22value%22%3Afalse%7D%2C%22fore%22%3A%7B%22value%22%3Afalse%7D%7D%2C%22isListVisible%22%3Atrue%2C%22mapZoom%22%3A11%2C%22curatedCollection%22%3Anull%2C%22usersSearchTerm%22%3A%22Staten%20Island%2C%20New%20York%2C%20NY%22%2C%22regionSelection%22%3A%5B%7B%22regionId%22%3A27252%2C%22regionType%22%3A17%7D%5D%7D",
};

interface ZillowHistoryEvent { date?: string; event?: string; price?: number | null; }
interface ZillowItem {
  zpid?: number;
  propertyUrl?: string;
  listingAddress?: { street?: string; unit?: string | null; city?: string; state?: string; zipCode?: string; full?: string };
  address?: { street?: string; unit?: string | null; city?: string; state?: string; zipCode?: string; full?: string };
  listingStatus?: unknown;
  homeStatus?: unknown;
  listingType?: unknown;
  listingPrice?: number | { amount?: number; formatted?: string } | null;
  price?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  bathroomsDetail?: { full?: number; half?: number; threeQuarter?: number } | null;
  rentZestimate?: number | null;
  datePosted?: string | null;
  onMarketDate?: string | null;
  daysOnZillow?: number | null;
  listingPriceHistory?: ZillowHistoryEvent[];
  scrapedAt?: string;
}

function valueNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "object" && value && typeof (value as any).amount === "number") return (value as any).amount;
  return undefined;
}

function listingText(item: ZillowItem): string {
  const values = [item.listingStatus, item.homeStatus]
    .map((v) => typeof v === "string" ? v.toLowerCase() : "")
    .join(" ");

  // Zillow's listingType is sometimes a string and sometimes an object such
  // as { isFSBA, isFSBO, isComingSoon, isPending }. Never stringify the
  // object as "[object Object]" and accidentally lose the useful flags.
  let type = "";
  if (typeof item.listingType === "string") {
    type = item.listingType.toLowerCase();
  } else if (item.listingType && typeof item.listingType === "object") {
    type = Object.entries(item.listingType as Record<string, unknown>)
      .filter(([, value]) => value === true)
      .map(([key]) => key.toLowerCase())
      .join(" ");
  }

  return `${values} ${type}`.trim();
}

function hasExplicitNonRentalStatus(item: ZillowItem): boolean {
  const text = listingText(item);

  // These are hard negatives even when the record came from a rental search.
  // "other" by itself is deliberately NOT a negative: Zillow frequently uses
  // it for property records returned by a rental search.
  if (/sold|for.?sale|fsba|fsbo|off.?market|listing.?removed|removed.?listing/.test(text)) {
    return true;
  }

  // Pending/coming-soon records are not currently available rentals.
  if (/pending|coming.?soon/.test(text)) return true;

  if (item.listingType && typeof item.listingType === "object") {
    const type = item.listingType as Record<string, unknown>;
    if (type.isFSBA === true || type.isFSBO === true || type.isPending === true || type.isComingSoon === true) {
      return true;
    }
  }

  return false;
}

/**
 * Zillow rows are being returned from an explicit For Rent search URL.
 *
 * Important: the actor can return a property record whose item-level
 * `listingStatus` is "other" and whose `listingType` is an object. That does
 * NOT mean the row is a historical/off-market property. The search context is
 * the rental signal; only explicit sale/removed/pending signals are hard
 * negatives.
 */
function extractActiveRental(item: ZillowItem, searchContext: "rental" | "unknown" = "unknown"): { active: boolean; rent?: number } {
  if (hasExplicitNonRentalStatus(item)) return { active: false };

  const text = listingText(item);
  const explicitRental = /for.?rent|rentals?|rental/.test(text);

  if (explicitRental) {
    const rent = valueNumber(item.listingPrice) ?? item.price ?? undefined;
    return { active: true, rent };
  }

  // This function is only called for rows obtained from the Zillow For Rent
  // search URLs above. If the row is not explicitly non-rental, retain it as a
  // current rental-search candidate. This is the key fix for listingStatus
  // "other".
  if (searchContext === "rental") {
    const rent = valueNumber(item.listingPrice) ?? item.price ?? undefined;
    return { active: true, rent };
  }

  return historyRental(item);
}

function itemAddress(item: ZillowItem): { raw: string; borough?: string; zip?: string; unit?: string } | null {
  const a = item.listingAddress ?? item.address;
  if (!a) return null;
  const raw = a.full ?? [a.street, a.city, a.state, a.zipCode].filter(Boolean).join(", ");
  if (!raw) return null;
  return { raw, borough: a.city, zip: a.zipCode, unit: a.unit ?? undefined };
}

function toCandidate(item: ZillowItem): ListingCandidate | null {
  if (!item.zpid || !item.propertyUrl) return null;
  const address = itemAddress(item);
  if (!address) return null;
  const rental = extractActiveRental(item, "rental");
  if (!rental.active) return null;
  const baths = item.bathrooms ?? (item.bathroomsDetail
    ? (item.bathroomsDetail.full ?? 0) + (item.bathroomsDetail.half ?? 0) * 0.5 + (item.bathroomsDetail.threeQuarter ?? 0) * 0.75
    : undefined);
  return {
    source: "Zillow",
    listingUrl: item.propertyUrl,
    rawAddress: address.raw,
    unit: address.unit,
    rent: rental.rent,
    beds: item.bedrooms ?? undefined,
    baths,
    status: "active",
    discoveredAt: item.scrapedAt ?? item.datePosted ?? item.onMarketDate ?? new Date().toISOString(),
  };
}

function isLikelySearchResultArray(payload: unknown): payload is ZillowItem[] {
  return Array.isArray(payload);
}

function apifyActorId(actorId: string): string {
  // Apify REST paths use `~` between username and actor name. Accept either
  // `username/actor` or `username~actor` in environment variables.
  return actorId.trim().replace(/^https?:\/\/[^/]+\//, "").replace(/\//g, "~");
}

async function fetchJson(url: string, body: unknown, timeoutMs = 90000, retries = 2): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 500)}`);
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Source request failed");
}

export function createZillowConnector(actorId: string, apifyToken: string): BulkSourceConnector {
  const resultsLimit = Number(process.env.ZILLOW_RESULTS_LIMIT ?? 1000);

  return {
    name: "Zillow",
    async fetchListings(boroughs: string[]): Promise<ListingCandidate[]> {
      const unique = [...new Set(boroughs.map((b) => b.toUpperCase()))].filter((b) => ZILLOW_BOROUGH_URLS[b]);
      const searchUrls = unique.map((borough) => ({ url: ZILLOW_BOROUGH_URLS[borough] }));
      if (searchUrls.length === 0) return [];

      const endpoint = `https://api.apify.com/v2/acts/${apifyActorId(actorId)}/run-sync-get-dataset-items?token=${encodeURIComponent(apifyToken)}`;
      console.log(`[Zillow] Starting actor ${apifyActorId(actorId)} with ${searchUrls.length} borough search URLs (limit=${resultsLimit})`);

      const payload = await fetchJson(
        endpoint,
        {
          // IMPORTANT: maxcopell/zillow-scraper's search API uses `searchUrls`
          // and `resultsLimit`. `startUrls`/`maxResults` are not its search
          // inputs and can silently return the wrong dataset.
          searchUrls,
          resultsLimit,
        },
        Number(process.env.APIFY_REQUEST_TIMEOUT_MS ?? 120000),
        2
      );

      if (!isLikelySearchResultArray(payload)) {
        throw new Error("Zillow actor returned a non-array dataset");
      }

      let accepted = 0;
      const all: ListingCandidate[] = [];
      for (const item of payload) {
        const candidate = toCandidate(item);
        if (candidate) {
          all.push(candidate);
          accepted++;
        }
      }

      console.log(`[Zillow] Actor returned ${payload.length} rows; ${accepted} rental-search candidates survived filtering`);

      const seen = new Set<string>();
      return all.filter((candidate) => {
        const normalized = normalizeAddress(candidate.rawAddress);
        const key = `${candidate.listingUrl}|${normalized.streetNumber}|${normalized.streetName}|${candidate.unit ?? ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
  };
}

// ---------------------------------------------------------------------------
// StreetEasy fallback
// ---------------------------------------------------------------------------

const STREETEASY_BOROUGH_WIDE_URLS: Record<string, string> = {
  BRONX: "https://streeteasy.com/for-rent/bronx",
  QUEENS: "https://streeteasy.com/for-rent/queens",
  "STATEN ISLAND": "https://streeteasy.com/for-rent/staten-island",
  MANHATTAN: "https://streeteasy.com/for-rent/manhattan",
  BROOKLYN: "https://streeteasy.com/for-rent/brooklyn",
};

const STREETEASY_NEIGHBORHOOD_URLS: Record<string, string[]> = {
  BRONX: [
    "bronx", "concourse", "mott-haven", "fordham", "kingsbridge", "riverdale",
  ].map((slug) => `https://streeteasy.com/for-rent/${slug}`),
  QUEENS: [
    "queens", "astoria", "long-island-city", "flushing", "jamaica", "forest-hills", "jackson-heights",
  ].map((slug) => `https://streeteasy.com/for-rent/${slug}`),
  "STATEN ISLAND": [
    "staten-island", "st-george", "todt-hill", "new-springville",
  ].map((slug) => `https://streeteasy.com/for-rent/${slug}`),
  MANHATTAN: [
    "manhattan", "upper-west-side", "upper-east-side", "harlem", "east-village",
    "west-village", "chelsea", "midtown", "financial-district", "soho", "tribeca",
    "washington-heights", "inwood", "morningside-heights", "gramercy-park",
  ].map((slug) => `https://streeteasy.com/for-rent/${slug}`),
  BROOKLYN: [
    "brooklyn", "williamsburg", "park-slope", "bedford-stuyvesant", "bushwick",
    "crown-heights", "flatbush", "sunset-park", "greenpoint", "prospect-lefferts-gardens",
    "downtown-brooklyn", "brooklyn-heights", "bay-ridge", "east-new-york",
  ].map((slug) => `https://streeteasy.com/for-rent/${slug}`),
};

export function createStreetEasyConnector(actorId: string, apifyToken: string): BulkSourceConnector {
  const maxResults = Math.min(500, Number(process.env.STREETEASY_MAX_RESULTS ?? 500));
  const fullCoverage = process.env.STREETEASY_FULL_COVERAGE !== "false";

  return {
    name: "StreetEasy",
    async fetchListings(boroughs: string[]): Promise<ListingCandidate[]> {
      const uniqueBoroughs = [...new Set(boroughs.map((b) => b.toUpperCase()))];
      const urls: Array<{ borough: string; url: string }> = [];
      for (const borough of uniqueBoroughs) {
        const configured = fullCoverage
          ? STREETEASY_NEIGHBORHOOD_URLS[borough] ?? []
          : STREETEASY_BOROUGH_WIDE_URLS[borough]
            ? [STREETEASY_BOROUGH_WIDE_URLS[borough]]
            : [];
        for (const url of configured) urls.push({ borough, url });
      }
      if (urls.length === 0) return [];

      const endpoint = `https://api.apify.com/v2/acts/${apifyActorId(actorId)}/run-sync-get-dataset-items?token=${encodeURIComponent(apifyToken)}`;
      console.log(`[StreetEasy] Starting actor ${apifyActorId(actorId)} with ${urls.length} search URLs (maxResults=${maxResults} per URL)`);

      const payload = await fetchJson(
        endpoint,
        {
          startUrls: urls.map(({ url }) => ({ url })),
          maxResults,
          detailedMode: false,
        },
        Number(process.env.APIFY_REQUEST_TIMEOUT_MS ?? 120000),
        2
      );

      if (!Array.isArray(payload)) throw new Error("StreetEasy actor returned non-array data");

      const out: ListingCandidate[] = [];
      let rejectedNonRental = 0;

      for (const item of payload as any[]) {
        // These URLs are explicitly /for-rent/<area>. Some actor versions
        // omit listingType/propertyType, so absence of a type is not a reason
        // to discard a valid search result. Reject only explicit sale signals.
        const typeText = [
          item.listingType,
          item.propertyType,
          item.status,
          item.listingStatus,
        ]
          .map((v) => typeof v === "string" ? v.toLowerCase() : "")
          .join(" ");

        if (/\bsale\b|\bfor.?sale\b|sold|off.?market/.test(typeText)) {
          rejectedNonRental++;
          continue;
        }

        const rawAddress =
          typeof item.address === "string"
            ? item.address
            : typeof item.address?.full === "string"
              ? item.address.full
              : typeof item.listingAddress === "string"
                ? item.listingAddress
                : typeof item.listingAddress?.full === "string"
                  ? item.listingAddress.full
                  : "";

        const listingUrl = item.url ?? item.propertyUrl;
        if (!rawAddress || !listingUrl) continue;

        const price =
          typeof item.price === "number"
            ? item.price
            : typeof item.price === "string"
              ? Number(String(item.price).replace(/[$,]/g, ""))
              : undefined;

        out.push({
          source: "StreetEasy",
          listingUrl: String(listingUrl),
          rawAddress: String(rawAddress),
          rent: Number.isFinite(price) ? price : undefined,
          beds: typeof item.bedrooms === "number" ? item.bedrooms : undefined,
          baths: typeof item.bathrooms === "number" ? item.bathrooms : undefined,
          status: "active",
          discoveredAt: item.scrapedAt ?? new Date().toISOString(),
        });
      }

      console.log(`[StreetEasy] Actor returned ${payload.length} rows; ${out.length} rental candidates survived filtering; ${rejectedNonRental} explicit non-rental rows rejected`);

      const seen = new Set<string>();
      return out.filter((x) => {
        const key = x.listingUrl || `${x.rawAddress}|${x.rent ?? ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
  };
}

// Retained for optional AI verification of genuinely ambiguous matches.
export function createOpenAIResolver(apiKey: string) {
  return {
    async resolve(property: NormalizedAddress, candidate: ListingCandidate) {
      try {
        const response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: process.env.OPENAI_MATCH_MODEL ?? "gpt-4o-mini",
            response_format: { type: "json_object" },
            temperature: 0,
            messages: [
              { role: "system", content: 'Return JSON only: {"match":boolean,"confidence":number,"reason":string}. Match only if the building address is the same.' },
              { role: "user", content: `Target: ${property.streetNumber} ${property.streetName}, ${property.borough ?? ""} ${property.zip ?? ""}\nCandidate: ${candidate.rawAddress}, unit ${candidate.unit ?? ""}` },
            ],
          }),
        });
        if (!response.ok) return { match: false, confidence: 0, reason: "AI resolver request failed" };
        const data = await response.json();
        return JSON.parse(data.choices?.[0]?.message?.content ?? '{"match":false,"confidence":0,"reason":"No AI response"}');
      } catch {
        return { match: false, confidence: 0, reason: "AI resolver unavailable" };
      }
    },
  };
}
