/**
 * app/api/runs/route.ts
 *
 * POST /api/runs — accepts a parsed property list, fetches bulk listings
 * once per unique borough, then matches every property locally.
 *
 * Streams progress back to the client as newline-delimited JSON (NDJSON) —
 * one JSON object per line — so the UI can show real live progress instead
 * of a fake timer. Also writes results to Supabase in chunks AS THEY'RE
 * COMPUTED (not all at the end), so a crash partway through a large run
 * doesn't lose everything already processed.
 *
 * Message types sent down the stream:
 *   { type: "status", stage, ... }   — source-fetching progress
 *   { type: "init", total, runId }   — matching is starting
 *   { type: "result", result }       — one property's match result
 *   { type: "done", availableCount, total }
 *   { type: "error", message }
 */

import { NextRequest } from "next/server";
import { runBatch, buildListingIndex, type PropertyRecord, type SourceListingIndex, type MatchResult } from "@/lib/matching-engine";
import { getZillowConnector, getStreetEasyConnector } from "@/lib/sources.config";
import { createOpenAIResolver } from "@/lib/source-connector";
import { getSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase";

// Force the Node.js runtime (not Edge) — needed for the Supabase client and
// for streaming responses to behave predictably on Vercel.
export const runtime = "nodejs";

// Vercel's default serverless function timeout is 10s (Hobby) / 15s (Pro
// default, configurable up to 300s on Pro+). A run with several Apify
// calls plus OpenAI resolution can exceed 10s easily — raise this here and
// confirm your Vercel plan actually allows it (Hobby projects may need to
// keep test batches small, or upgrade to Pro for headroom). See README
// "Deploying to Vercel" for the full explanation.
export const maxDuration = 300;

const noopResolver = {
  async resolve() {
    return { match: false, confidence: 0, reason: "AI verification not configured" };
  },
};

const CHUNK_SIZE = 25;

export async function POST(req: NextRequest) {
  const body = await req.json();
  const properties: PropertyRecord[] = body.properties;
  const fileName: string = body.fileName ?? "uploaded_file.xlsx";

  if (!Array.isArray(properties) || properties.length === 0) {
    return new Response(JSON.stringify({ error: "No properties provided" }), { status: 400 });
  }

  const uniqueBoroughs = Array.from(
    new Set(properties.map((p) => p.borough).filter((b): b is string => Boolean(b)))
  );

  if (uniqueBoroughs.length === 0) {
    return new Response(
      JSON.stringify({ error: "Every property needs a borough for bulk source fetching to work" }),
      { status: 400 }
    );
  }

  const zillowConnector = getZillowConnector();
  const streetEasyConnector = getStreetEasyConnector();
  const resolver = process.env.OPENAI_API_KEY
    ? createOpenAIResolver(process.env.OPENAI_API_KEY)
    : noopResolver;

  const supabaseReady = isSupabaseConfigured();
  const supabase = supabaseReady ? getSupabaseServerClient() : null;
  const propertyById = new Map(properties.map((p) => [p.id, p]));

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      };

      try {
        // ---- Create the run record up front, so it exists even if the
        // process crashes before any results are written. ----
        let runId: string | null = null;
        if (supabase) {
          const { data, error } = await supabase
            .from("runs")
            .insert({ file_name: fileName, total_properties: properties.length, status: "processing" })
            .select("id")
            .single();
          if (error) console.error("Failed to create run record:", error);
          else runId = data.id;
        }

        // ---- Fetch every real source independently. A failure in Zillow must
        // NEVER prevent the independent StreetEasy fallback from running.
        const sourceIndexes: SourceListingIndex[] = [];
        const sourceJobs: Promise<void>[] = [];

        if (zillowConnector) {
          send({ type: "status", stage: "fetching_sources", source: zillowConnector.name, boroughs: uniqueBoroughs });
          sourceJobs.push((async () => {
            try {
              const listings = await zillowConnector.fetchListings(uniqueBoroughs);
              const index = buildListingIndex(zillowConnector.name, listings);
              sourceIndexes.push(index);
              send({
                type: "status",
                stage: "source_fetched",
                source: zillowConnector.name,
                count: listings.length,
                indexed: index.listings.length,
              });
              console.log(`[Zillow] Candidates indexed for matching: ${index.listings.length}`);
            } catch (err) {
              console.error(`Source "${zillowConnector.name}" failed:`, err);
              send({ type: "status", stage: "source_failed", source: zillowConnector.name, message: err instanceof Error ? err.message : "Unknown source error" });
            }
          })());
        } else {
          send({ type: "status", stage: "source_failed", source: "Zillow", message: "Zillow is not configured" });
        }

        if (streetEasyConnector) {
          send({ type: "status", stage: "fetching_sources", source: streetEasyConnector.name, boroughs: uniqueBoroughs });
          sourceJobs.push((async () => {
            try {
              const listings = await streetEasyConnector.fetchListings(uniqueBoroughs);
              const index = buildListingIndex(streetEasyConnector.name, listings);
              sourceIndexes.push(index);
              send({
                type: "status",
                stage: "source_fetched",
                source: streetEasyConnector.name,
                count: listings.length,
                indexed: index.listings.length,
              });
              console.log(`[StreetEasy] Candidates indexed for matching: ${index.listings.length}`);
            } catch (err) {
              console.error(`Source "${streetEasyConnector.name}" failed:`, err);
              send({ type: "status", stage: "source_failed", source: streetEasyConnector.name, message: err instanceof Error ? err.message : "Unknown source error" });
            }
          })());
        } else {
          send({ type: "status", stage: "source_failed", source: "StreetEasy", message: "StreetEasy is not configured" });
        }

        await Promise.all(sourceJobs);

        // Preserve source priority even though the two fetches run in parallel.
        sourceIndexes.sort((a, b) => (a.sourceName === "Zillow" ? -1 : b.sourceName === "Zillow" ? 1 : 0));

        send({ type: "init", total: properties.length, runId });

        // ---- Match every property locally, streaming + persisting as we go. ----
        let availableCount = 0;
        const matchedBySource: Record<string, number> = {};
        let unmatchedCount = 0;
        let buffer: MatchResult[] = [];
        const pendingWrites: Promise<void>[] = [];

        const flush = () => {
          if (buffer.length === 0 || !supabase || !runId) {
            buffer = [];
            return;
          }
          const toWrite = buffer;
          buffer = [];

          const write = (async () => {
            const propertyRows = toWrite.map((result) => {
              const property = propertyById.get(result.propertyId)!;
              return {
                run_id: runId,
                raw_address: property.rawAddress,
                borough: property.borough,
                zip: property.zip,
                bin: property.bin,
                available: result.available,
                source: result.source,
                listing_url: result.listingUrl,
                confidence: result.confidence,
                confidence_score: result.confidenceScore,
                rent: result.evidence?.rent,
                unit: result.evidence?.unit,
                beds: result.evidence?.beds,
                reason: result.reason,
                sources_checked: result.sourcesChecked,
                last_verified: result.lastVerified,
              };
            });

            const { data, error } = await supabase.from("properties").insert(propertyRows).select("id");
            if (error) {
              console.error("Chunk insert failed:", error);
              return;
            }

            const evidenceRows = toWrite
              .map((result, i) => {
                if (!result.evidence || !data[i]) return null;
                return {
                  property_id: data[i].id,
                  source: result.evidence.source,
                  listing_url: result.evidence.listingUrl,
                  listing_address: result.evidence.rawAddress,
                  unit: result.evidence.unit,
                  rent: result.evidence.rent,
                  beds: result.evidence.beds,
                  baths: result.evidence.baths,
                  status: result.evidence.status,
                  discovered_at: result.evidence.discoveredAt,
                };
              })
              .filter((row): row is NonNullable<typeof row> => row !== null);

            if (evidenceRows.length > 0) {
              const { error: evError } = await supabase.from("evidence").insert(evidenceRows);
              if (evError) console.error("Evidence chunk insert failed:", evError);
            }
          })();

          pendingWrites.push(write);
        };

        await runBatch(properties, sourceIndexes, resolver, 20, (result) => {
          if (result.available) {
            availableCount++;
            const source = result.source ?? "unknown";
            matchedBySource[source] = (matchedBySource[source] ?? 0) + 1;
          } else {
            unmatchedCount++;
          }
          send({ type: "result", result });
          buffer.push(result);
          if (buffer.length >= CHUNK_SIZE) flush();
        });

        console.log(
          `[Matcher] Completed ${properties.length} properties; ${availableCount} available; ` +
          `Zillow matches=${matchedBySource.Zillow ?? 0}; StreetEasy matches=${matchedBySource.StreetEasy ?? 0}; ` +
          `unmatched=${unmatchedCount}`
        );
        send({
          type: "status",
          stage: "matching_summary",
          message:
            `Matched ${availableCount}/${properties.length} properties — ` +
            `Zillow ${matchedBySource.Zillow ?? 0}, StreetEasy ${matchedBySource.StreetEasy ?? 0}, ` +
            `unmatched ${unmatchedCount}`,
        });

        flush(); // flush any remainder under CHUNK_SIZE
        await Promise.all(pendingWrites);

        if (supabase && runId) {
          await supabase
            .from("runs")
            .update({ status: "complete", available_count: availableCount, completed_at: new Date().toISOString() })
            .eq("id", runId);
        }

        send({ type: "done", availableCount, total: properties.length, persisted: supabaseReady });
        controller.close();
      } catch (err) {
        console.error("Run failed:", err);
        send({ type: "error", message: err instanceof Error ? err.message : "Unknown error" });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}
